-- 2026-12-13 Pagos de Mercado Pago persistidos (badge del panel).
--
-- Cambios:
--   1) Tabla pagos_mp: un registro por pago informado por Mercado Pago
--      (webhook o conciliación). payment_id es único, así que los avisos
--      repetidos no duplican filas.
--   2) El panel admin lee de acá el badge "Pagado con MP" (no consulta MP en
--      vivo). La reserva se confirma sola cuando el pago aprobado llega en
--      término (ver api/index.php: mpPagoProcesar).
--
-- Idempotente.
-- Ejecutar con:
--   php api/tests/aplicar_migracion.php api/migrations/2026-12-13_pagos_mp.sql

BEGIN;

CREATE TABLE IF NOT EXISTS pagos_mp (
    payment_id        TEXT PRIMARY KEY,
    codigo_reserva    TEXT,
    modalidad         TEXT CHECK (modalidad IN ('visita', 'alojamiento')),
    reserva_pk        BIGINT,
    status            TEXT NOT NULL,
    status_detail     TEXT,
    monto             NUMERIC(12, 2),
    metodo            TEXT,
    fecha_aprobado    TIMESTAMPTZ,
    fecha_creado_mp   TIMESTAMPTZ,
    payload           JSONB,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pagos_mp_codigo ON pagos_mp (codigo_reserva);
CREATE INDEX IF NOT EXISTS idx_pagos_mp_status ON pagos_mp (status);
CREATE INDEX IF NOT EXISTS idx_pagos_mp_aprobado ON pagos_mp (fecha_aprobado);

COMMENT ON TABLE pagos_mp IS 'Pagos de Mercado Pago recibidos por webhook o conciliación. Fuente de verdad para el badge del panel.';
COMMENT ON COLUMN pagos_mp.payment_id IS 'ID del pago en Mercado Pago (único; hace idempotente el webhook).';
COMMENT ON COLUMN pagos_mp.codigo_reserva IS 'external_reference de la preferencia: código público de la reserva.';
COMMENT ON COLUMN pagos_mp.status IS 'Estado del pago en Mercado Pago: approved, pending, rejected, refunded, etc.';
COMMENT ON COLUMN pagos_mp.payload IS 'Respuesta cruda del pago en Mercado Pago, para auditoría.';

COMMIT;
