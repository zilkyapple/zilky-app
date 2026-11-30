// Los saldos a favor que ya existían antes de que el saldo se descuente solo en la
// próxima compra quedan "reservados": no se tocan ni se descuentan automáticamente.
// Solo el saldo a favor que se genere de ahora en adelante se descuenta solo.
// Corre una sola vez: las filas nuevas nacen con 0 reservado.
export const saldoFavorSchema = `
ALTER TABLE saldo_favor ADD COLUMN IF NOT EXISTS reservado_previo_centavos INTEGER;
UPDATE saldo_favor SET reservado_previo_centavos=GREATEST(COALESCE(monto_centavos,0),0) WHERE reservado_previo_centavos IS NULL;
ALTER TABLE saldo_favor ALTER COLUMN reservado_previo_centavos SET DEFAULT 0;
ALTER TABLE saldo_favor ALTER COLUMN reservado_previo_centavos SET NOT NULL;
`;
