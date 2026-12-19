// Additive only. Records failed attempts to create a new Zilky garment in
// Tiendanube, so the worker backs off instead of retrying every tick.
export const tiendanubeAltasSchema = `
CREATE TABLE IF NOT EXISTS tiendanube_altas (
 producto_id TEXT PRIMARY KEY REFERENCES productos(id),
 negocio_id TEXT NOT NULL REFERENCES negocios(id),
 error TEXT NOT NULL,
 intentos INTEGER NOT NULL DEFAULT 1,
 proximo_intento TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 actualizado_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tiendanube_altas_negocio_idx ON tiendanube_altas(negocio_id,proximo_intento);
`;
