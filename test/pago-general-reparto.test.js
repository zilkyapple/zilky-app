import test from 'node:test';
import assert from 'node:assert/strict';
import { repartirPagoEntreCompras } from '../src/lib/repartoPago.js';

const cuentas = [
  { credito_id: 'nueva', fecha_inicio: '2026-11-20', pendiente_centavos: 3_000_000 },
  { credito_id: 'vieja', fecha_inicio: '2026-10-05', pendiente_centavos: 2_000_000 },
];

test('pago general: 50 cancela la compra vieja (20) y la nueva (30)', () => {
  assert.deepEqual(repartirPagoEntreCompras(cuentas, 5_000_000), [
    { credito_id: 'vieja', monto_centavos: 2_000_000 },
    { credito_id: 'nueva', monto_centavos: 3_000_000 },
  ]);
});

test('pago general: 40 termina la vieja y deja 20 aplicados a la nueva', () => {
  assert.deepEqual(repartirPagoEntreCompras(cuentas, 4_000_000), [
    { credito_id: 'vieja', monto_centavos: 2_000_000 },
    { credito_id: 'nueva', monto_centavos: 2_000_000 },
  ]);
});

test('pago general: 15 solo toca la compra más vieja', () => {
  assert.deepEqual(repartirPagoEntreCompras(cuentas, 1_500_000), [{ credito_id: 'vieja', monto_centavos: 1_500_000 }]);
});

test('pago general: si sobra, el sobrante va a la última compra (queda como saldo a favor)', () => {
  assert.deepEqual(repartirPagoEntreCompras(cuentas, 6_000_000), [
    { credito_id: 'vieja', monto_centavos: 2_000_000 },
    { credito_id: 'nueva', monto_centavos: 4_000_000 },
  ]);
});

test('pago general: ignora compras saldadas y desempata por creación', () => {
  const r = repartirPagoEntreCompras([
    { credito_id: 'b', fecha_inicio: '2026-11-01', created_at: '2026-11-01 12:00', pendiente_centavos: 100 },
    { credito_id: 'saldada', fecha_inicio: '2026-01-01', pendiente_centavos: 0 },
    { credito_id: 'a', fecha_inicio: '2026-11-01', created_at: '2026-11-01 09:00', pendiente_centavos: 100 },
  ], 150);
  assert.deepEqual(r, [{ credito_id: 'a', monto_centavos: 100 }, { credito_id: 'b', monto_centavos: 50 }]);
  assert.deepEqual(repartirPagoEntreCompras([{ credito_id: 'x', fecha_inicio: '2026-01-01', pendiente_centavos: 0 }], 100), []);
  assert.throws(() => repartirPagoEntreCompras(cuentas, 0));
});
