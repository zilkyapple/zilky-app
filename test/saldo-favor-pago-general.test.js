import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app.js';
import { pool } from '../src/db/connection.js';
import { migrate } from '../src/db/migrate.js';
import { crearNegocio } from '../src/repositories/negocios.js';
import { crearCliente } from '../src/repositories/clientes.js';
import { crearUsuario, asignarNegocio } from '../src/repositories/usuarios.js';
import { anularComprobante } from '../src/services/comprobantesService.js';
import { vistaVentaError, eliminarVentaError } from '../src/services/ventaErrorService.js';
import { guardarCaja } from '../src/services/cajaService.js';
import { firmarToken } from '../src/lib/auth.js';
import { todayAR, addDays } from '../src/lib/dates.js';

// Pago general desde la deuda total, saldo a favor descontado en la próxima compra
// y detalle de productos sin catálogo. Todo por la API real, como la app.
await migrate();
await pool.query('TRUNCATE organizaciones,usuarios,negocios,clientes,auditoria,invitaciones RESTART IDENTITY CASCADE');
const negocio = await crearNegocio({ nombre: 'QA saldo a favor', mora_valor: 0 });
const otro = await crearNegocio({ nombre: 'QA otro negocio', mora_valor: 0 });
const admin = await crearUsuario({ email: 'admin@saldo-favor.invalid', password_hash: 'unused' });
const sinPermiso = await crearUsuario({ email: 'vendedor@saldo-favor.invalid', password_hash: 'unused', rol: 'empleado' });
await asignarNegocio(sinPermiso.id, negocio.id, { 'clientes.ver': true });
await guardarCaja(null, { nombre: 'Caja QA saldo', activa: true, arqueo: false, modalidad: 'negocio', negocios: [negocio.id] }, admin.id);
const hoy = todayAR();
const server = await new Promise(resolve => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
test.after(async () => { await new Promise(r => server.close(r)); await pool.end(); });

async function api(path, method = 'GET', body, user = admin) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method, headers: { Authorization: `Bearer ${firmarToken(user)}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}
async function cliente(nombre) { return crearCliente({ nombre, apellido: 'QA', negocio_id: negocio.id }); }
async function venta(c, monto, { fecha = hoy, descripcion = 'Remera', n = negocio } = {}) {
  const r = await api('/ventas', 'POST', {
    negocio_id: n.id, cliente_id: c.id, fecha, modalidad: 'libre', monto_total_centavos: monto, entrega_inicial_centavos: 0,
    items: [{ descripcion, cantidad: 1, precio_unitario_centavos: monto }], plan: {}, solicitud_id: randomUUID(),
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const pagoGeneral = (c, monto, extra = {}) => api('/pagos/cliente', 'POST', {
  cliente_id: c.id, negocio_id: negocio.id, monto_centavos: monto, medio_pago: 'efectivo', fecha_hora: `${hoy}T15:00:00-03:00`, ...extra,
});
const deuda = async creditoId => Number((await pool.query('SELECT COALESCE(SUM(saldo_pendiente_centavos),0) s FROM cuotas WHERE credito_id=$1', [creditoId])).rows[0].s);
const saldoFavor = async (c, n = negocio) => (await pool.query('SELECT monto_centavos FROM saldo_favor WHERE cliente_id=$1 AND negocio_id=$2', [c.id, n.id])).rows[0]?.monto_centavos ?? 0;
const pagos = async creditoId => (await pool.query('SELECT * FROM pagos WHERE credito_id=$1 AND tipo=$2 ORDER BY created_at,id', [creditoId, 'cuota'])).rows;

test('pago general: debe 20 (vieja) + 30 (nueva), entrega 40 → salda la vieja y deja 10 en la nueva', async () => {
  const c = await cliente('Cuarenta');
  const nueva = await venta(c, 3_000_000, { descripcion: 'Jean' });               // cargada primero pero más nueva
  const vieja = await venta(c, 2_000_000, { fecha: addDays(hoy, -20) });
  const r = await pagoGeneral(c, 4_000_000);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.reparto.map(x => [x.credito_id, x.monto_centavos]), [[vieja.credito.id, 2_000_000], [nueva.credito.id, 2_000_000]]);
  assert.equal(await deuda(vieja.credito.id), 0);
  assert.equal(await deuda(nueva.credito.id), 1_000_000);
  // Cada compra queda con su propio pago y comprobante.
  for (const cr of [vieja.credito.id, nueva.credito.id]) {
    const ps = await pagos(cr);
    assert.equal(ps.length, 1);
    assert.equal((await pool.query("SELECT count(*)::int n FROM comprobantes WHERE pago_id=$1 AND estado<>'anulado'", [ps[0].id])).rows[0].n, 1);
  }
  assert.equal((await pool.query('SELECT estado FROM creditos WHERE id=$1', [vieja.credito.id])).rows[0].estado, 'finalizado');
  assert.equal(await saldoFavor(c), 0);
  // La ficha muestra lo que retiró en cada compra.
  const ficha = await api(`/clientes/${c.id}?negocio_id=${negocio.id}`);
  assert.deepEqual(ficha.body.creditos.map(x => x.items[0].descripcion).sort(), ['Jean', 'Remera']);
});

test('pago general: entrega 50 cancela las dos; entrega de más queda como saldo a favor', async () => {
  const c = await cliente('Cincuenta');
  const a = await venta(c, 2_000_000, { fecha: addDays(hoy, -10) }), b = await venta(c, 3_000_000);
  assert.equal((await pagoGeneral(c, 5_000_000)).status, 201);
  assert.equal(await deuda(a.credito.id), 0);
  assert.equal(await deuda(b.credito.id), 0);
  assert.equal(await saldoFavor(c), 0);

  const d = await cliente('Sesenta');
  await venta(d, 2_000_000, { fecha: addDays(hoy, -10) }); await venta(d, 3_000_000);
  const r = await pagoGeneral(d, 6_000_000);
  assert.equal(r.body.saldo_a_favor_centavos, 1_000_000);
  assert.equal(await saldoFavor(d), 1_000_000);
});

test('saldo a favor se descuenta solo en la próxima compra, sin entrar a caja ni contarse como cobrado', async () => {
  const c = await cliente('Proxima');
  await venta(c, 2_000_000, { fecha: addDays(hoy, -5) });
  await pagoGeneral(c, 3_000_000);                                // 10.000 a favor
  assert.equal(await saldoFavor(c), 1_000_000);
  const cobradoAntes = (await api(`/clientes/${c.id}?negocio_id=${negocio.id}`)).body.historial.totalCobradoCentavos;
  const cajaAntes = (await pool.query('SELECT count(*)::int n FROM caja_asientos WHERE negocio_id=$1', [negocio.id])).rows[0].n;

  const v = await venta(c, 2_500_000, { descripcion: 'Remera negra' });
  assert.equal(v.saldoFavorAplicado.monto_centavos, 1_000_000);
  assert.ok(v.advertencias.some(x => x.includes('saldo a favor')));
  assert.equal(await deuda(v.credito.id), 1_500_000);
  assert.equal(await saldoFavor(c), 0);
  const [p] = await pagos(v.credito.id);
  assert.equal(p.medio_pago, 'saldo_a_favor');
  assert.equal(p.monto_centavos, 1_000_000);
  assert.equal((await pool.query('SELECT count(*)::int n FROM caja_asientos WHERE negocio_id=$1', [negocio.id])).rows[0].n, cajaAntes, 'no entra a caja');
  const ficha = (await api(`/clientes/${c.id}?negocio_id=${negocio.id}`)).body;
  assert.equal(ficha.historial.totalCobradoCentavos, cobradoAntes, 'no se cuenta dos veces como cobrado');
  assert.equal(ficha.deudaTotalCentavos, 1_500_000);
  assert.equal(ficha.creditos.find(x => x.id === v.credito.id).items[0].descripcion, 'Remera negra');
});

test('saldo a favor mayor que la compra: la deja pagada y guarda el resto para la siguiente', async () => {
  const c = await cliente('Grande');
  await venta(c, 1_000_000, { fecha: addDays(hoy, -5) });
  await pagoGeneral(c, 4_000_000);                                // 30.000 a favor
  const v = await venta(c, 2_000_000);
  assert.equal(v.saldoFavorAplicado.monto_centavos, 2_000_000);
  assert.equal(await deuda(v.credito.id), 0);
  assert.equal(v.credito.estado, 'finalizado');
  assert.equal(await saldoFavor(c), 1_000_000);
  const sig = await venta(c, 500_000);
  assert.equal(sig.saldoFavorAplicado.monto_centavos, 500_000);
  assert.equal(await saldoFavor(c), 500_000);
});

test('sin saldo a favor la venta queda igual que antes; el saldo de otro negocio no se mezcla', async () => {
  const c = await cliente('Normal');
  const v = await venta(c, 1_000_000);
  assert.equal(v.saldoFavorAplicado, null);
  assert.equal(await deuda(v.credito.id), 1_000_000);
  await pool.query('INSERT INTO saldo_favor(cliente_id,negocio_id,monto_centavos) VALUES($1,$2,500000)', [c.id, otro.id]);
  const v2 = await venta(c, 1_000_000);
  assert.equal(v2.saldoFavorAplicado, null);
  assert.equal(await saldoFavor(c, otro), 500_000);
});

test('anular el comprobante del saldo descontado devuelve el saldo y reabre la deuda', async () => {
  const c = await cliente('Anula');
  await venta(c, 1_000_000, { fecha: addDays(hoy, -5) });
  await pagoGeneral(c, 1_800_000);
  const v = await venta(c, 2_000_000);
  const [p] = await pagos(v.credito.id);
  const comp = (await pool.query('SELECT id FROM comprobantes WHERE pago_id=$1', [p.id])).rows[0];
  await anularComprobante(comp.id, { motivo: 'prueba', usuarioId: admin.id });
  assert.equal(await saldoFavor(c), 800_000);
  assert.equal(await deuda(v.credito.id), 2_000_000);
});

test('eliminar una venta cargada por error que usó saldo a favor devuelve ese saldo', async () => {
  const c = await cliente('Error');
  await venta(c, 1_000_000, { fecha: addDays(hoy, -5) });
  await pagoGeneral(c, 1_600_000);
  const v = await venta(c, 2_000_000);
  assert.equal(await saldoFavor(c), 0);
  const vista = await vistaVentaError(negocio.id, v.venta.id);
  assert.equal(vista.permitido, true, vista.motivo_bloqueo);
  await eliminarVentaError(negocio.id, v.venta.id, { version: vista.version, solicitud_id: randomUUID(), motivo: 'prueba', confirmar: true, confirmar_pagos_erroneos: true }, admin.id);
  assert.equal(await saldoFavor(c), 600_000);
});

test('pago general: validaciones y permisos', async () => {
  const c = await cliente('Valida');
  assert.equal((await pagoGeneral(c, 1_000)).status, 400, 'sin deuda no se registra');
  const v = await venta(c, 1_000_000);
  assert.equal((await pagoGeneral(c, 0)).status, 400);
  assert.equal((await api('/pagos/cliente', 'POST', { cliente_id: c.id, negocio_id: negocio.id, monto_centavos: 1000 }, sinPermiso)).status, 403);
  assert.equal((await api(`/pagos/cliente?negocio_id=${otro.id}`, 'POST', { cliente_id: c.id, negocio_id: negocio.id, monto_centavos: 1000 })).status, 400);
  assert.equal(await deuda(v.credito.id), 1_000_000, 'nada se descontó');
});

test('saldos a favor que ya existían antes del cambio no se descuentan solos; solo el saldo nuevo', async () => {
  const c = await cliente('Previo');
  await venta(c, 1_000_000, { fecha: addDays(hoy, -5) });
  // Simula un saldo viejo (anterior al cambio): queda reservado y no se toca.
  await pool.query('INSERT INTO saldo_favor(cliente_id,negocio_id,monto_centavos,reservado_previo_centavos) VALUES($1,$2,700000,700000)', [c.id, negocio.id]);
  const v = await venta(c, 1_000_000);
  assert.equal(v.saldoFavorAplicado, null, 'el saldo viejo no se descuenta');
  assert.equal(await saldoFavor(c), 700_000);
  assert.equal(await deuda(v.credito.id), 1_000_000);
  // Entrega de más hoy: 2 compras de 10.000, entrega 23.000 → 3.000 nuevos a favor.
  await pagoGeneral(c, 2_300_000);
  assert.equal(await saldoFavor(c), 1_000_000);
  const ficha = (await api(`/clientes/${c.id}?negocio_id=${negocio.id}`)).body;
  assert.equal(ficha.saldosFavorAplicables[negocio.id], 300_000);
  const sig = await venta(c, 2_000_000);
  assert.equal(sig.saldoFavorAplicado.monto_centavos, 300_000, 'solo se descuenta lo nuevo');
  assert.equal(await saldoFavor(c), 700_000, 'el saldo viejo sigue igual');
  assert.equal(await deuda(sig.credito.id), 1_700_000);
});

test('la migración reserva los saldos existentes una sola vez', async () => {
  const c = await cliente('Migra');
  await pool.query('INSERT INTO saldo_favor(cliente_id,negocio_id,monto_centavos) VALUES($1,$2,400000)', [c.id, negocio.id]);
  const fila = async () => (await pool.query('SELECT monto_centavos,reservado_previo_centavos r FROM saldo_favor WHERE cliente_id=$1', [c.id])).rows[0];
  assert.equal((await fila()).r, 0, 'una fila nueva no nace reservada');
  await pool.query('ALTER TABLE saldo_favor ALTER COLUMN reservado_previo_centavos DROP NOT NULL');
  await pool.query('UPDATE saldo_favor SET reservado_previo_centavos=NULL WHERE cliente_id=$1', [c.id]);
  await migrate();
  assert.equal((await fila()).r, 400_000, 'lo que ya existía queda reservado');
  await migrate();
  assert.equal((await fila()).r, 400_000);
  assert.equal((await fila()).monto_centavos, 400_000, 'el saldo no cambia');
});
