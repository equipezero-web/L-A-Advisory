import {
  isOrderTerminal,
  validateApprovedPayment,
} from '../_shared/payment-validation.ts';

Deno.test('accepts an exact BRL payment', () => {
  if (validateApprovedPayment({ total: '125.90', currency: 'BRL' }, '125.90', 'BRL') !== null) {
    throw new Error('Exact BRL payment should be accepted.');
  }
});

Deno.test('rejects underpayment and overpayment', () => {
  const order = { total: '125.90', currency: 'BRL' };
  if (!validateApprovedPayment(order, '125.89', 'BRL')) throw new Error('Underpayment was accepted.');
  if (!validateApprovedPayment(order, '125.91', 'BRL')) throw new Error('Overpayment was accepted.');
});

Deno.test('rejects missing or foreign currency', () => {
  const order = { total: '50.00', currency: 'BRL' };
  if (!validateApprovedPayment(order, '50.00', 'ARS')) throw new Error('Foreign currency was accepted.');
  if (!validateApprovedPayment(order, '50.00', '')) throw new Error('Missing currency was accepted.');
});

Deno.test('rejects invalid or zero order totals', () => {
  if (!validateApprovedPayment({ total: '0', currency: 'BRL' }, '0', 'BRL')) {
    throw new Error('Zero total should not be accepted for paid orders.');
  }
  if (!validateApprovedPayment({ total: 'not-a-number', currency: 'BRL' }, '10', 'BRL')) {
    throw new Error('Invalid order total should not be accepted.');
  }
});

Deno.test('blocks approved, cancelled, refunded, and charged-back orders', () => {
  for (const order of [
    { total: '10', currency: 'BRL', payment_status: 'approved' },
    { total: '10', currency: 'BRL', payment_status: 'cancelled' },
    { total: '10', currency: 'BRL', payment_status: 'refunded' },
    { total: '10', currency: 'BRL', payment_status: 'chargeback' },
    { total: '10', currency: 'BRL', status: 'cancelled' },
    { total: '10', currency: 'BRL', status: 'refunded' },
  ]) {
    if (!isOrderTerminal(order)) throw new Error('Terminal order was not blocked.');
  }
  if (isOrderTerminal({ total: '10', currency: 'BRL', status: 'pending', payment_status: 'pending' })) {
    throw new Error('Pending order was incorrectly marked terminal.');
  }
});
