-- 2026-12-26 Planilla de datos del contingente (visita diaria)
--
-- Guarda una fila por persona de una reserva de visita diaria. La cantidad
-- de filas debe coincidir con reservas_visitas.cantidad; la primera fila es,
-- por convención de la interfaz, el/la responsable de la reserva.
--
-- La planilla es opcional: una reserva puede no tener filas. Solo se guarda
-- completa (todas las personas con nombre, apellido y DNI de 8 dígitos).
--
-- Idempotente: puede ejecutarse más de una vez sin errores.
--
-- Ejecutar con:
--   php api/tests/aplicar_migracion.php api/migrations/2026-12-26_planilla_visita.sql

BEGIN;

CREATE TABLE IF NOT EXISTS reserva_visita_personas (
    id          serial PRIMARY KEY,
    reserva_id  integer NOT NULL REFERENCES reservas_visitas(id) ON DELETE CASCADE,
    orden       integer NOT NULL,
    nombre      text NOT NULL,
    apellido    text NOT NULL,
    dni         text NOT NULL,
    created_at  timestamp with time zone NOT NULL DEFAULT now(),
    updated_at  timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT reserva_visita_personas_orden_check
        CHECK (orden > 0),
    CONSTRAINT reserva_visita_personas_nombre_check
        CHECK (btrim(nombre) <> ''),
    CONSTRAINT reserva_visita_personas_apellido_check
        CHECK (btrim(apellido) <> ''),
    CONSTRAINT reserva_visita_personas_dni_check
        CHECK (dni ~ '^[0-9]{8}$'),
    CONSTRAINT reserva_visita_personas_reserva_orden_key
        UNIQUE (reserva_id, orden),
    CONSTRAINT reserva_visita_personas_reserva_dni_key
        UNIQUE (reserva_id, dni)
);

CREATE INDEX IF NOT EXISTS idx_visita_personas_reserva
    ON reserva_visita_personas (reserva_id);

COMMIT;
