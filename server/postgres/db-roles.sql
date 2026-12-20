-- Arpilar Planner · Separación estricta de privilegios en PostgreSQL
-- Ejecutar una sola vez como administrador de la instancia (por ejemplo `postgres`)
-- luego de crear las bases `arpilar_dev` y `arpilar_prod`.
--
-- Principio fundamental:
--   1. `arpilar_migrator`: rol exclusivo para ejecutar migraciones versionadas manualmente.
--      La aplicación en Cloud Run NUNCA usa este usuario ni su contraseña.
--   2. `arpilar_app`: rol diario de la aplicación. Puede leer, insertar y actualizar registros,
--      pero NO puede ejecutar DROP TABLE, TRUNCATE, ALTER TABLE, CREATE TABLE, ni borrar
--      registros históricos/auditoría/eventos/usuarios.
--   3. `arpilar_readonly`: rol de solo lectura para auditorías o verificación de respaldos.
--
-- Reemplazá <CAMBIAR_EN_SECRET_MANAGER_*> por contraseñas aleatorias largas antes de ejecutar.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arpilar_migrator') THEN
    CREATE ROLE arpilar_migrator LOGIN PASSWORD '<CAMBIAR_EN_SECRET_MANAGER_MIGRATOR>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arpilar_app') THEN
    CREATE ROLE arpilar_app LOGIN PASSWORD '<CAMBIAR_EN_SECRET_MANAGER_APP>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arpilar_readonly') THEN
    CREATE ROLE arpilar_readonly LOGIN PASSWORD '<CAMBIAR_EN_SECRET_MANAGER_READONLY>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- Bloquear creación de objetos en schema public para usuarios no migradores
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO arpilar_migrator;
GRANT USAGE ON SCHEMA public TO arpilar_app;
GRANT USAGE ON SCHEMA public TO arpilar_readonly;

-- Permisos de lectura y escritura comercial para el usuario diario (SIN DELETE NI TRUNCATE NI DDL)
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO arpilar_app;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM arpilar_app;

-- Historial y auditoría: estrictamente solo agregado (append-only) para la app
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE change_history FROM arpilar_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM arpilar_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE rsvp_submissions FROM arpilar_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE schema_migrations FROM arpilar_app;

-- Excepción mínima controlada: limpieza técnica de sesiones vencidas o revocadas
GRANT DELETE ON TABLE user_sessions TO arpilar_app;

-- Solo lectura para auditoría/reportes
GRANT SELECT ON ALL TABLES IN SCHEMA public TO arpilar_readonly;

-- Asegurar que futuras tablas creadas por `arpilar_migrator` hereden permisos seguros automáticamente
ALTER DEFAULT PRIVILEGES FOR ROLE arpilar_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO arpilar_app;
ALTER DEFAULT PRIVILEGES FOR ROLE arpilar_migrator IN SCHEMA public
  REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM arpilar_app;
ALTER DEFAULT PRIVILEGES FOR ROLE arpilar_migrator IN SCHEMA public
  GRANT SELECT ON TABLES TO arpilar_readonly;
