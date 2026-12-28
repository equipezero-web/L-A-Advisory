export type PaymentOrderSnapshot = {
  total: number | string;
  currency: string;
  status?: string | null;
  payment_status?: string | null;
};

export function toCents(value: unknown): number | null {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function validateApprovedPayment(
  order: PaymentOrderSnapshot,
  amount: unknown,
  currency: unknown,
): string | null {
  const expectedCents = toCents(order?.total);
  const paidCents = toCents(amount);
  const expectedCurrency = String(order?.currency || '').trim().toUpperCase();
  const paidCurrency = String(currency || '').trim().toUpperCase();

  if (!expectedCurrency || expectedCurrency !== 'BRL') return 'Moeda do pedido não é BRL.';
  if (!paidCurrency || paidCurrency !== expectedCurrency) return 'Moeda do pagamento não corresponde ao pedido.';
  if (expectedCents === null || expectedCents <= 0) return 'Total do pedido inválido.';
  if (paidCents === null || paidCents !== expectedCents) return 'Valor pago não corresponde ao total do pedido.';
  return null;
}

export function isOrderTerminal(order: PaymentOrderSnapshot): boolean {
  const paymentStatus = String(order?.payment_status || '').toLowerCase();
  const orderStatus = String(order?.status || '').toLowerCase();
  return paymentStatus === 'approved' ||
    paymentStatus === 'refunded' ||
    paymentStatus === 'chargeback' ||
    paymentStatus === 'cancelled' ||
    orderStatus === 'cancelled' ||
    orderStatus === 'refunded';
}
