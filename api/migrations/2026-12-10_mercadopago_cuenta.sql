-- 2026-12-10 Cuenta Mercado Pago vinculada (OAuth) para cobro de reservas.
--
-- Cambios:
--   1) Tabla mercadopago_cuenta: almacena UNA cuenta MP vinculada (tokens OAuth
--      y datos visibles de la cuenta). Solo debe existir 0 o 1 fila.
--   2) Claves en configuracion_sistema para credenciales de la aplicacion MP
--      (client_id / client_secret) usadas para iniciar el OAuth.
--
-- Idempotente.
-- Ejecutar con:
--   php api/tests/aplicar_migracion.php api/migrations/2026-12-10_mercadopago_cuenta.sql

BEGIN;

CREATE TABLE IF NOT EXISTS mercadopago_cuenta (
    id               SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    mp_user_id       BIGINT,
    email            TEXT,
    nickname         TEXT,
    first_name       TEXT,
    last_name        TEXT,
    site_id          TEXT,
    access_token     TEXT,
    refresh_token    TEXT,
    public_key       TEXT,
    live_mode        BOOLEAN,
    scope            TEXT,
    token_expires_at TIMESTAMPTZ,
    connected_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE mercadopago_cuenta IS 'Cuenta Mercado Pago vinculada por OAuth (fila unica, id=1).';
COMMENT ON COLUMN mercadopago_cuenta.access_token IS 'Access token OAuth del vendedor vinculado. Sensible.';
COMMENT ON COLUMN mercadopago_cuenta.refresh_token IS 'Refresh token OAuth. Sensible.';

INSERT INTO configuracion_sistema (clave, valor) VALUES ('mp_client_id', '')
ON CONFLICT (clave) DO NOTHING;
INSERT INTO configuracion_sistema (clave, valor) VALUES ('mp_client_secret', '')
ON CONFLICT (clave) DO NOTHING;

COMMIT;
