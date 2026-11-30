// Reparte un pago general del cliente entre sus compras con deuda,
// de la compra más vieja a la más nueva. Cada compra recibe como máximo
// lo que debe (capital + mora). Si sobra dinero después de cancelar todo,
// el sobrante se suma a la última compra con deuda, y el motor de pagos lo
// deja como saldo a favor (mismo comportamiento que un pago individual).
//
// cuentas: [{ credito_id, fecha_inicio, created_at?, pendiente_centavos }]
// Devuelve: [{ credito_id, monto_centavos }] en el orden en que se aplican.
export function repartirPagoEntreCompras(cuentas, montoCentavos) {
  if (!Number.isSafeInteger(montoCentavos) || montoCentavos <= 0) throw new Error('Monto inválido');
  const conDeuda = (cuentas || [])
    .filter((c) => Number(c.pendiente_centavos) > 0)
    .sort((a, b) => String(a.fecha_inicio).localeCompare(String(b.fecha_inicio))
      || String(a.created_at || '').localeCompare(String(b.created_at || ''))
      || String(a.credito_id).localeCompare(String(b.credito_id)));
  if (!conDeuda.length) return [];
  const reparto = [];
  let restante = montoCentavos;
  for (const c of conDeuda) {
    if (restante <= 0) break;
    const parte = Math.min(restante, Number(c.pendiente_centavos));
    reparto.push({ credito_id: c.credito_id, monto_centavos: parte });
    restante -= parte;
  }
  if (restante > 0) reparto[reparto.length - 1].monto_centavos += restante;
  return reparto;
}
