import { createClient } from 'npm:@supabase/supabase-js@2';
import { isOrderTerminal, validateApprovedPayment } from '../_shared/payment-validation.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': 'https://equipezero-web.github.io',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Content-Type': 'application/json',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SECRET_KEYS = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
const SERVICE = SECRET_KEYS.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const MP_ACCESS_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') || '';
const MP_WEBHOOK_SECRET = Deno.env.get('MP_WEBHOOK_SECRET') || '';
const SHEETS_WEBHOOK_URL = Deno.env.get('SHEETS_WEBHOOK_URL') || '';
const SHEETS_WEBHOOK_SECRET = Deno.env.get('SHEETS_WEBHOOK_SECRET') || '';

function createAdminClient() {
  return createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}

async function validateMercadoPagoSignature(req: Request): Promise<boolean> {
  if (!MP_WEBHOOK_SECRET) return false;
  const xSignature = req.headers.get('x-signature') || '';
  const xRequestId = req.headers.get('x-request-id') || '';
  const url = new URL(req.url);
  const dataId = (url.searchParams.get('data.id') || '').toLowerCase();
  let ts = '';
  let v1 = '';
  for (const part of xSignature.split(',')) {
    const [key, ...rest] = part.split('=');
    const value = rest.join('=').trim();
    if (key?.trim() === 'ts') ts = value;
    if (key?.trim() === 'v1') v1 = value;
  }
  if (!ts || !v1) return false;
  const manifestParts: string[] = [];
  if (dataId) manifestParts.push(`id:${dataId}`);
  if (xRequestId) manifestParts.push(`request-id:${xRequestId}`);
  manifestParts.push(`ts:${ts}`);
  const manifest = manifestParts.join(';') + ';';
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(MP_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(manifest));
  const computed = Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0')).join('');
  if (computed.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}

async function logSaleToSheet(admin: ReturnType<typeof createAdminClient>, orderId: string, paidAtIso: string) {
  if (!SHEETS_WEBHOOK_URL || !SHEETS_WEBHOOK_SECRET) return;
  try {
    const { data: order } = await admin.from('orders').select('code,affiliate_code').eq('id', orderId).maybeSingle();
    const { data: items } = await admin.from('order_items').select('product_name,quantity,unit_price,subtotal').eq('order_id', orderId);
    if (!order || !items?.length) return;
    const paidAt = new Date(paidAtIso);
    const tz = 'America/Sao_Paulo';
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(paidAt);
    const time = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(paidAt);
    const rows = items.map((item: any) => [order.code, item.product_name, Number(item.quantity), Number(item.unit_price), Number(item.subtotal), order.affiliate_code || '', date, time]);
    // A payment notification must not duplicate spreadsheet rows. Do not retry
    // automatically unless the receiving Google Apps Script supports idempotency.
    const response = await fetch(SHEETS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: SHEETS_WEBHOOK_SECRET, rows }),
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.error('Sincronização Google Sheets não confirmada:', response.status, 'pedido:', orderId);
      return;
    }
    const receipt = await response.json().catch(() => null);
    if (!receipt || receipt.ok !== true) {
      // The Apps Script may return HTTP 200 even when the secret is wrong or
      // the spreadsheet write fails. Never report this as a successful sync.
      console.error('Google Sheets não confirmou gravação do pedido:', orderId);
    }
  } catch (error) {
    console.error('Falha ao registrar venda na planilha:', error instanceof Error ? error.message : error);
  }
}

function normalizeStatus(value: unknown) {
  const map: Record<string, string> = {
    processed: 'approved', approved: 'approved', pending: 'pending', in_process: 'pending', action_required: 'pending',
    rejected: 'rejected', cancelled: 'cancelled', refunded: 'refunded', charged_back: 'chargeback',
  };
  return map[String(value || '').toLowerCase()] || 'pending';
}

async function savePayment(admin: ReturnType<typeof createAdminClient>, orderId: string, paymentId: string, status: string, amount: number, currency: string, method: string, providerStatus: unknown, detail: unknown) {
  if (!paymentId) return;
  const { data: existing, error: existingError } = await admin.from('payments').select('id,status,paid_at').eq('provider_payment_id', paymentId).maybeSingle();
  if (existingError) throw new Error(`Falha ao consultar pagamento existente: ${existingError.message}`);
  const isReversal = status === 'refunded' || status === 'chargeback';
  const existingIsTerminal = existing?.status === 'approved' || existing?.status === 'refunded' || existing?.status === 'chargeback';
  if (existingIsTerminal && status !== 'approved' && !isReversal) return;
  if ((existing?.status === 'refunded' || existing?.status === 'chargeback') && status === 'approved') return;
  const row = {
    order_id: orderId,
    provider: 'mercado_pago',
    provider_payment_id: paymentId,
    status,
    amount: Number.isFinite(amount) ? amount : 0,
    currency: currency || 'UNKNOWN',
    payment_method: method || 'mercado_pago',
    provider_status: providerStatus ? String(providerStatus) : null,
    provider_status_detail: detail ? String(detail) : null,
    paid_at: status === 'approved' ? (existing?.paid_at || new Date().toISOString()) : (isReversal ? (existing?.paid_at || null) : null),
  };
  const result = existing
    ? await admin.from('payments').update(row).eq('id', existing.id)
    : await admin.from('payments').insert({ id: crypto.randomUUID(), ...row });
  if (result.error) throw new Error(`Falha ao salvar pagamento: ${result.error.message}`);
}

async function applyOrderStatus(admin: ReturnType<typeof createAdminClient>, orderId: string, paymentStatus: string) {
  if (paymentStatus === 'approved') {
    const paidAt = new Date().toISOString();
    const { data: applied, error } = await admin.rpc('fulfill_paid_order_atomic', { p_order_id: orderId, p_paid_at: paidAt });
    if (error) throw new Error(`Falha no fulfillment atômico: ${error.message}`);
    if (applied === true) await logSaleToSheet(admin, orderId, paidAt);
    return;
  }
  const isReversal = paymentStatus === 'refunded' || paymentStatus === 'chargeback';
  const status = isReversal ? 'refunded' : (paymentStatus === 'rejected' || paymentStatus === 'cancelled') ? 'cancelled' : 'pending';
  let update = admin.from('orders').update({ payment_status: paymentStatus, status }).eq('id', orderId);
  if (!isReversal) update = update.neq('payment_status', 'approved');
  const { error } = await update;
  if (error) throw new Error(`Falha ao atualizar status do pedido: ${error.message}`);
}

Deno.serve(async (req) => {
  try {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'Método não permitido.' }, 405);
    if (!SUPABASE_URL || !SERVICE || !MP_ACCESS_TOKEN) return json({ error: 'Servidor não configurado corretamente.' }, 503);
    if (!(await validateMercadoPagoSignature(req))) return json({ error: 'Assinatura do Webhook inválida.' }, 401);

    const payload = await req.json().catch(() => ({}));
    const type = String(payload?.type || payload?.topic || '').toLowerCase();
    if (type === 'mp-connect' || type === 'application.authorized') return json({ received: true });
    const admin = createAdminClient();

    if (type === 'order' || type === 'orders') {
      const mpOrderId = String(payload?.data?.id || payload?.id || '').trim();
      if (!mpOrderId) return json({ received: true });
      const response = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(mpOrderId)}`, { headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}`, Accept: 'application/json' } });
      const mpOrder = await response.json().catch(() => ({}));
      if (!response.ok || !mpOrder?.id) return json({ received: true });
      const orderId = String(mpOrder.external_reference || '').trim();
      if (!orderId) return json({ received: true });
      const { data: order } = await admin.from('orders').select('id,total,currency,status,payment_status').eq('id', orderId).maybeSingle();
      if (!order) return json({ received: true });
      const payments = Array.isArray(mpOrder?.transactions?.payments) ? mpOrder.transactions.payments : [];
      const payment = payments[0] || {};
      const paymentStatus = normalizeStatus(mpOrder.status || payment.status);
      const paymentId = String(payment.id || '').trim();
      const paidAmount = mpOrder.total_paid_amount ?? payment.paid_amount ?? payment.amount;
      const paidCurrency = mpOrder.currency_id || payment.currency_id || '';
      if (paymentStatus === 'approved') {
        const invalidReason = validateApprovedPayment(order, paidAmount, paidCurrency);
        if (invalidReason) {
          console.error('Pagamento Mercado Pago não aprovado por divergência:', { orderId, paymentId, reason: invalidReason });
          return json({ received: true, ignored: true });
        }
        if (order.payment_status === 'approved') {
          await savePayment(admin, orderId, paymentId, paymentStatus, Number(paidAmount || 0), paidCurrency, payment?.payment_method?.type || payment?.payment_method?.id || 'mercado_pago', payment.status || mpOrder.status, payment.status_detail || mpOrder.status_detail);
          return json({ received: true });
        }
        if (order.payment_status === 'refunded' || order.payment_status === 'chargeback' || order.status === 'refunded') {
          console.error('Notificação de aprovação recebida após estorno/chargeback; requer revisão manual.', { orderId, paymentId, paymentStatus: order.payment_status, orderStatus: order.status });
          return json({ received: true, ignored: true });
        }
        if (isOrderTerminal(order)) {
          // Keep an audit record of money received for an order that must not be fulfilled.
          await savePayment(admin, orderId, paymentId, paymentStatus, Number(paidAmount || 0), paidCurrency, payment?.payment_method?.type || payment?.payment_method?.id || 'mercado_pago', payment.status || mpOrder.status, payment.status_detail || mpOrder.status_detail);
          console.error('Pagamento aprovado requer revisão manual: pedido cancelado.', { orderId, paymentId, paymentStatus: order.payment_status, orderStatus: order.status });
          return json({ received: true, ignored: true });
        }
      } else if (isOrderTerminal(order)) {
        if (paymentStatus === 'refunded' || paymentStatus === 'chargeback') {
          await savePayment(admin, orderId, paymentId, paymentStatus, Number(paidAmount || 0), paidCurrency, payment?.payment_method?.type || payment?.payment_method?.id || 'mercado_pago', payment.status || mpOrder.status, payment.status_detail || mpOrder.status_detail);
          await applyOrderStatus(admin, orderId, paymentStatus);
          console.error('Estorno/chargeback recebido para pedido já finalizado; estoque e comissão exigem reconciliação manual.', { orderId, paymentId, paymentStatus });
        }
        return json({ received: true });
      }
      await savePayment(admin, orderId, paymentId, paymentStatus, Number(paidAmount || 0), paidCurrency, payment?.payment_method?.type || payment?.payment_method?.id || 'mercado_pago', payment.status || mpOrder.status, payment.status_detail || mpOrder.status_detail);
      await applyOrderStatus(admin, orderId, paymentStatus);
      return json({ received: true });
    }

    const paymentId = String(payload?.data?.id || payload?.id || '').trim();
    if (!paymentId || (type && !type.includes('payment'))) return json({ received: true });
    const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` } });
    const payment = await response.json().catch(() => ({}));
    if (!response.ok || !payment?.id) return json({ error: 'Não foi possível verificar o pagamento.' }, 502);
    const orderId = String(payment.external_reference || '').trim();
    if (!orderId) return json({ received: true });
    const { data: order } = await admin.from('orders').select('id,total,currency,status,payment_status').eq('id', orderId).maybeSingle();
    if (!order) return json({ received: true });
    const paymentStatus = normalizeStatus(payment.status);
    const paidAmount = Number(payment.transaction_amount);
    const paidCurrency = String(payment.currency_id || '');
    if (paymentStatus === 'approved') {
      const invalidReason = validateApprovedPayment(order, paidAmount, paidCurrency);
      if (invalidReason) {
        console.error('Pagamento Mercado Pago não aprovado por divergência:', { orderId, paymentId, reason: invalidReason });
        return json({ received: true, ignored: true });
      }
      if (order.payment_status === 'approved') {
        await savePayment(admin, orderId, String(payment.id), paymentStatus, paidAmount, paidCurrency, payment.payment_type_id || 'mercado_pago', payment.status, payment.status_detail);
        return json({ received: true });
      }
      if (order.payment_status === 'refunded' || order.payment_status === 'chargeback' || order.status === 'refunded') {
        console.error('Notificação de aprovação recebida após estorno/chargeback; requer revisão manual.', { orderId, paymentId, paymentStatus: order.payment_status, orderStatus: order.status });
        return json({ received: true, ignored: true });
      }
      if (isOrderTerminal(order)) {
        await savePayment(admin, orderId, String(payment.id), paymentStatus, paidAmount, paidCurrency, payment.payment_type_id || 'mercado_pago', payment.status, payment.status_detail);
        console.error('Pagamento aprovado requer revisão manual: pedido cancelado.', { orderId, paymentId, paymentStatus: order.payment_status, orderStatus: order.status });
        return json({ received: true, ignored: true });
      }
    } else if (isOrderTerminal(order)) {
      if (paymentStatus === 'refunded' || paymentStatus === 'chargeback') {
        await savePayment(admin, orderId, String(payment.id), paymentStatus, paidAmount, paidCurrency, payment.payment_type_id || 'mercado_pago', payment.status, payment.status_detail);
        await applyOrderStatus(admin, orderId, paymentStatus);
        console.error('Estorno/chargeback recebido para pedido já finalizado; estoque e comissão exigem reconciliação manual.', { orderId, paymentId, paymentStatus });
      }
      return json({ received: true });
    }
    await savePayment(admin, orderId, String(payment.id), paymentStatus, paidAmount, paidCurrency, payment.payment_type_id || 'mercado_pago', payment.status, payment.status_detail);
    await applyOrderStatus(admin, orderId, paymentStatus);
    return json({ received: true });
  } catch (error) {
    console.error('Erro no webhook Mercado Pago:', error instanceof Error ? error.message : error);
    return json({ error: 'Falha ao processar a notificação de pagamento.' }, 500);
  }
});
