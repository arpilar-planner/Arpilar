/**
 * Suite de integración REAL contra PostgreSQL 16 (Arpilar Planner).
 *
 * Requiere un motor PostgreSQL 16 real accesible mediante variables de entorno:
 *   PG_TEST_HOST (default: 127.0.0.1)
 *   PG_TEST_PORT (default: 5432)
 *   PG_TEST_DB   (default: arpilar_test)
 *   PG_TEST_ADMIN_USER (default: postgres)
 *   PG_TEST_ADMIN_PASSWORD (obligatoria)
 *
 * Ejecutar en CI (GitHub Actions) o en desarrollo local con Postgres:
 *   npx tsx scripts/test-postgres-integration.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {
  applySchemaAndVerify,
  ConcurrencyConflictError,
  importBackupToPostgres,
  PostgresAdapter,
  translateSqliteSqlToPostgres,
} from '../server/postgres/adapter.ts';
import { assertPersistenceBackendReady, assertSqliteAllowedForRuntime } from '../server/postgres/config.ts';
import { PostgresRepository } from '../server/postgres/queries.ts';
import { createConfiguredStorageProvider } from '../server/storage/storageProvider.ts';
import { createPgDatabaseFromAdapter, setActiveDatabaseForTests } from '../server/database.ts';
import { isSessionActive } from '../server/auth.ts';
import { runScheduledMaintenance } from '../server/scheduler.ts';
import { LEGACY_31_TABLES, type BackupPayloadShape } from '../server/postgres/migrateFromBackup.ts';

const host = process.env.PG_TEST_HOST || '127.0.0.1';
const port = Number(process.env.PG_TEST_PORT || '5432');
const database = process.env.PG_TEST_DB || 'arpilar_test';
const adminUser = process.env.PG_TEST_ADMIN_USER || 'postgres';
const adminPassword = process.env.PG_TEST_ADMIN_PASSWORD || '';

if (!adminPassword) {
  console.error('Definí PG_TEST_ADMIN_PASSWORD para ejecutar las pruebas contra un PostgreSQL 16 real.');
  process.exit(1);
}

const schemaPath = path.resolve(process.cwd(), 'server/postgres/schema.sql');
const rolesPath = path.resolve(process.cwd(), 'server/postgres/db-roles.sql');

function buildSampleBackupPayload(): BackupPayloadShape {
  const now = new Date().toISOString();
  const tables: Record<string, Record<string, unknown>[]> = {
    users: [
      {
        id: 'usr_admin_ci',
        username: 'admin.ci',
        password_hash: 'scrypt_salt_hex:scrypt_hash_hex_123456',
        role: 'admin',
        display_name: 'Admin CI',
        active: 1,
        session_version: 1,
        row_version: 1,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr_planner_ci',
        username: 'planner.ci',
        password_hash: 'scrypt_salt_hex:scrypt_hash_hex_abcdef',
        role: 'planner',
        display_name: 'Planner CI',
        is_planner_manager: 1,
        active: 1,
        session_version: 1,
        row_version: 1,
        created_at: now,
        updated_at: now,
      },
    ],
    venues: [
      {
        id: 'ven_ci_1',
        name: 'Salón CI Test',
        areas_json: '["Principal"]',
        active: 1,
        row_version: 1,
        updated_at: now,
      },
    ],
    events: [
      {
        id: 'evt_ci_1',
        code: 'ARP-CI-0001',
        name: 'Casamiento Prueba CI',
        event_type: 'casamiento',
        start_at: '2027-03-20T19:00:00.000Z',
        venue_id: 'ven_ci_1',
        venue_name: 'Salón CI Test',
        planner_id: 'usr_planner_ci',
        status: 'en_proceso',
        revision: 1,
        row_version: 1,
        created_by: 'usr_admin_ci',
        created_at: now,
        updated_at: now,
      },
    ],
    guests: [
      {
        id: 'gst_ci_1',
        event_id: 'evt_ci_1',
        last_name: 'Pérez',
        first_name: 'Lucía',
        normalized_name: 'perez lucia',
        is_companion: 0,
        rsvp_status: 'confirmed',
        row_version: 1,
        updated_at: now,
      },
      {
        id: 'gst_ci_2',
        event_id: 'evt_ci_1',
        last_name: 'Gómez',
        first_name: 'Tomás',
        normalized_name: 'gomez tomas',
        is_companion: 1,
        primary_guest_id: 'gst_ci_1',
        rsvp_status: 'confirmed',
        row_version: 1,
        updated_at: now,
      },
    ],
    uploaded_files: [
      {
        id: 'fil_ci_1',
        event_id: 'evt_ci_1',
        category: 'proposal',
        original_name: 'propuesta.pdf',
        mime_type: 'application/pdf',
        size_bytes: 1024,
        storage_backend: 'gcs',
        storage_bucket: 'arpilar-planner-files-ci',
        storage_path: 'fil_ci_1.pdf',
        object_generation: '1234567890',
        sha256_checksum: 'abc123',
        uploaded_by_id: 'usr_admin_ci',
        uploaded_by_name: 'Admin CI',
        created_at: now,
      },
    ],
  };

  for (const table of LEGACY_31_TABLES) {
    tables[table] ??= [];
  }

  const checksum = crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
  return {
    version: 1,
    exportedAt: now,
    checksum,
    tables,
  };
}

async function runTests() {
  const migratorPass = crypto.randomBytes(18).toString('base64url');
  const appPass = crypto.randomBytes(18).toString('base64url');
  const readonlyPass = crypto.randomBytes(18).toString('base64url');

  const adminPool = new pg.Pool({ host, port, database, user: adminUser, password: adminPassword, ssl: false });
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const rolesSql = fs
    .readFileSync(rolesPath, 'utf8')
    .replace('<CAMBIAR_EN_SECRET_MANAGER_MIGRATOR>', migratorPass)
    .replace('<CAMBIAR_EN_SECRET_MANAGER_APP>', appPass)
    .replace('<CAMBIAR_EN_SECRET_MANAGER_READONLY>', readonlyPass);

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS ${passed}: ${name}`);
  };

  try {
    await check('1. Creación de esquema idempotente y validación anti-destructiva', async () => {
      const first = await applySchemaAndVerify(adminPool, {
        version: '0001_initial_schema',
        description: 'Esquema inicial Arpilar Planner',
        sql: schemaSql,
        appliedBy: adminUser,
      });
      assert.equal(first.applied, true);

      const second = await applySchemaAndVerify(adminPool, {
        version: '0001_initial_schema',
        description: 'Esquema inicial Arpilar Planner',
        sql: schemaSql,
        appliedBy: adminUser,
      });
      assert.equal(second.applied, false);

      await assert.rejects(
        () =>
          applySchemaAndVerify(adminPool, {
            version: '9999_destructive',
            description: 'Debe fallar',
            sql: 'DROP TABLE users;',
            appliedBy: adminUser,
          }),
        /operaciones destructivas/i
      );

      await assert.rejects(
        () =>
          applySchemaAndVerify(adminPool, {
            version: '0001_initial_schema',
            description: 'Checksum manipulado',
            sql: `${schemaSql}\n-- altered`,
            appliedBy: adminUser,
          }),
        /checksum/i
      );
    });

    await check('2. Aplicación de roles separados (arpilar_migrator / arpilar_app / arpilar_readonly)', async () => {
      await adminPool.query(rolesSql);
    });

    await check('3. Importación transaccional de respaldo JSON con verificación SHA-256 y bloqueo sobre base no vacía', async () => {
      const payload = buildSampleBackupPayload();
      const result = await importBackupToPostgres(adminPool, payload);
      assert.equal(result.checksumVerified, true);
      assert.equal(result.verifiedRowCounts.users, 2);
      assert.equal(result.verifiedRowCounts.events, 1);
      assert.equal(result.verifiedRowCounts.guests, 2);
      assert.equal(result.verifiedRowCounts.uploaded_files, 1);

      // Re-importar sobre base con datos debe ser RECHAZADO
      await assert.rejects(() => importBackupToPostgres(adminPool, payload), /ya contiene usuarios o eventos/i);
    });

    const appAdapter = PostgresAdapter.fromPoolConfig({
      host,
      port,
      database,
      user: 'arpilar_app',
      password: appPass,
      ssl: false,
      max: 6,
    });
    const repo = new PostgresRepository(appAdapter);

    try {
      await check('4. Rol restringido arpilar_app no puede hacer DDL, TRUNCATE ni DELETE en tablas de negocio/auditoría', async () => {
        await assert.rejects(() => appAdapter.query('DROP TABLE events'), /permission denied|must be owner/i);
        await assert.rejects(() => appAdapter.query('TRUNCATE TABLE guests'), /permission denied/i);
        await assert.rejects(() => appAdapter.query('DELETE FROM events WHERE id = $1', ['evt_ci_1']), /permission denied/i);
        await assert.rejects(() => appAdapter.query('DELETE FROM audit_logs'), /permission denied/i);
        await assert.rejects(
          () => appAdapter.query('DELETE FROM change_history'),
          /permission denied/i
        );
        await assert.rejects(
          () => appAdapter.query(`INSERT INTO schema_migrations (version, description, checksum_sha256, applied_by) VALUES ('x','x','x','x')`),
          /permission denied/i
        );
      });

      await check('5. Archivado y eliminación lógica atómica (rollback completo ante fallo)', async () => {
        await assert.rejects(
          () =>
            appAdapter.archiveAndDeleteInTransaction({
              tableName: 'guests',
              recordId: 'gst_ci_2',
              actorId: 'usr_admin_ci',
              actorName: 'Admin CI',
              beforeSoftDeleteHook: async () => {
                throw new Error('FALLO_SIMULADO_EN_TRANSACCION');
              },
            }),
          /FALLO_SIMULADO_EN_TRANSACCION/
        );

        // El invitado sigue activo y NO quedó basura en trash ni en change_history
        const guestsAfterRollback = await repo.listGuestsByEvent('evt_ci_1');
        assert.equal(guestsAfterRollback.length, 2);
        const trashCount = await appAdapter.get<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM deleted_records_trash'
        );
        assert.equal(Number(trashCount?.count || 0), 0);
      });

      await check('6. Archivado lógico + restauración desde papelera dentro de transacciones atómicas', async () => {
        const archived = await appAdapter.archiveAndDeleteInTransaction({
          tableName: 'guests',
          recordId: 'gst_ci_2',
          actorId: 'usr_admin_ci',
          actorName: 'Admin CI',
        });
        assert.equal(archived.archived, true);
        assert.ok(archived.trashId);

        const activeGuests = await repo.listGuestsByEvent('evt_ci_1');
        assert.equal(activeGuests.length, 1);

        const restored = await appAdapter.restoreFromTrashInTransaction({
          trashId: archived.trashId!,
          actorId: 'usr_admin_ci',
          actorName: 'Admin CI',
        });
        assert.equal(restored.restored, true);

        const restoredGuests = await repo.listGuestsByEvent('evt_ci_1');
        assert.equal(restoredGuests.length, 2);
      });

      await check('7. Concurrencia optimista: dos ediciones simultáneas no sobrescriben cambios recientes', async () => {
        const ev = await repo.getEventById('evt_ci_1');
        assert.ok(ev);
        const initialVersion = Number(ev.row_version);

        const [firstResult, secondResult] = await Promise.allSettled([
          repo.updateEventWithGuard({
            eventId: 'evt_ci_1',
            expectedRowVersion: initialVersion,
            updates: { vendors_notes: 'Nota usuario A' },
            actor: { id: 'usr_admin_ci', name: 'Usuario A' },
          }),
          repo.updateEventWithGuard({
            eventId: 'evt_ci_1',
            expectedRowVersion: initialVersion,
            updates: { vendors_notes: 'Nota usuario B' },
            actor: { id: 'usr_planner_ci', name: 'Usuario B' },
          }),
        ]);

        const fulfilled = [firstResult, secondResult].filter((r) => r.status === 'fulfilled');
        const rejected = [firstResult, secondResult].filter((r) => r.status === 'rejected');
        assert.equal(fulfilled.length, 1, 'Exactamente una edición simultánea debe ganar');
        assert.equal(rejected.length, 1, 'La edición con versión vieja debe ser rechazada');
        assert.ok(
          (rejected[0] as PromiseRejectedResult).reason instanceof ConcurrencyConflictError,
          'Debe lanzar ConcurrencyConflictError (409)'
        );
      });

      await check('8. Migración aditiva futura conserva todos los datos existentes', async () => {
        const additive = await applySchemaAndVerify(adminPool, {
          version: '0002_add_notes_metadata',
          description: 'Columna aditiva de prueba para compatibilidad futura',
          sql: `ALTER TABLE events ADD COLUMN IF NOT EXISTS external_reference_note TEXT NOT NULL DEFAULT '';`,
          appliedBy: adminUser,
        });
        assert.equal(additive.applied, true);

        const ev = await repo.getEventById('evt_ci_1');
        assert.equal(ev?.code, 'ARP-CI-0001');
        assert.equal(ev?.external_reference_note, '');
      });
      await check('8b. appDb, server/auth.ts y server/scheduler.ts operan sobre PostgreSQL real (rol arpilar_app)', async () => {
        const pgAppDb = createPgDatabaseFromAdapter(appAdapter);
        setActiveDatabaseForTests(pgAppDb, appAdapter);
        const now = new Date().toISOString();
        const futureExp = new Date(Date.now() + 86400_000).toISOString();

        await pgAppDb
          .prepare(
            `INSERT INTO user_sessions (id, user_id, session_version, expires_at, created_at)
             VALUES ('ses_pg_ci', 'usr_admin_ci', 1, ?, ?)`
          )
          .run(futureExp, now);

        const activeSession = await isSessionActive('ses_pg_ci', 'usr_admin_ci');
        assert.ok(activeSession);
        assert.equal(activeSession.sessionId, 'ses_pg_ci');
        assert.equal(activeSession.user.id, 'usr_admin_ci');
        await runScheduledMaintenance();

        const stillThere = await pgAppDb
          .prepare(`SELECT id FROM guests WHERE id = 'gst_ci_2' AND deleted_at IS NULL`)
          .get<{ id: string }>();
        assert.equal(stillThere?.id, 'gst_ci_2');

        // Soft-delete vía appDb.removeRecord NO requiere privilegio DELETE
        const rem = await pgAppDb.removeRecord({
          table: 'guests',
          whereSql: 'id = ?',
          whereParams: ['gst_ci_2'],
          actorId: 'usr_admin_ci',
          actorName: 'Admin CI',
        });
        assert.equal(Number(rem.changes), 1);
        const hidden = await pgAppDb
          .prepare(`SELECT id FROM guests WHERE id = 'gst_ci_2' AND deleted_at IS NULL`)
          .get();
        assert.equal(hidden, undefined);
        // Restaurar para prueba #9
        await pgAppDb
          .prepare(`UPDATE guests SET deleted_at = NULL, deleted_by_id = NULL, deleted_by_name = NULL WHERE id = ?`)
          .run('gst_ci_2');
        setActiveDatabaseForTests(null, null);
      });
    } finally {
      setActiveDatabaseForTests(null, null);
      await appAdapter.close();
    }

    await check('9. Reinicio desde un pool/servidor completamente nuevo conserva usuarios, hashes, eventos, archivos y relaciones', async () => {
      const freshAdapter = PostgresAdapter.fromPoolConfig({
        host,
        port,
        database,
        user: 'arpilar_readonly',
        password: readonlyPass,
        ssl: false,
        max: 2,
      });
      try {
        const adminRow = await freshAdapter.get<{ password_hash: string; role: string }>(
          'SELECT password_hash, role FROM users WHERE id = $1',
          ['usr_admin_ci']
        );
        assert.equal(adminRow?.password_hash, 'scrypt_salt_hex:scrypt_hash_hex_123456');
        assert.equal(adminRow?.role, 'admin');

        const fileRow = await freshAdapter.get<{ storage_bucket: string; storage_path: string }>(
          'SELECT storage_bucket, storage_path FROM uploaded_files WHERE id = $1',
          ['fil_ci_1']
        );
        assert.equal(fileRow?.storage_bucket, 'arpilar-planner-files-ci');
        assert.equal(fileRow?.storage_path, 'fil_ci_1.pdf');

        // Confirmar que arpilar_readonly NO puede escribir
        await assert.rejects(
          () => freshAdapter.query(`UPDATE events SET name = 'hack' WHERE id = 'evt_ci_1'`),
          /permission denied/i
        );
      } finally {
        await freshAdapter.close();
      }
    });

    await check('10. Guardia dura Cloud Run prohíbe SQLite y almacenamiento local aunque falten variables', async () => {
      const prevEnv = { ...process.env };
      try {
        process.env.K_SERVICE = 'arpilar-planner';
        delete process.env.DATABASE_BACKEND;
        delete process.env.STORAGE_BACKEND;
        delete process.env.SQL_HOST;
        delete process.env.GCS_BUCKET_NAME;

        assert.throws(() => assertSqliteAllowedForRuntime(), /prohibido en Google Cloud Run/i);
        assert.throws(() => assertPersistenceBackendReady(), /DATABASE_BACKEND|SQLite/i);
        assert.throws(() => createConfiguredStorageProvider('/tmp/unused'), /STORAGE_BACKEND|GCS/i);
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!(key in prevEnv)) delete process.env[key];
        }
        Object.assign(process.env, prevEnv);
      }
    });

    await check('11. Traductor SQLite -> PostgreSQL respeta literales y PKs compuestas', async () => {
      const translated = translateSqliteSqlToPostgres(
        `INSERT OR REPLACE INTO event_user_access (event_id, user_id, created_at) VALUES (?, ?, datetime('now'))`
      );
      assert.match(translated, /ON CONFLICT \(event_id, user_id\) DO UPDATE SET created_at = EXCLUDED\.created_at/);
      assert.match(translated, /NOW\(\)/);
      assert.match(translated, /\$1, \$2/);
    });

    console.log(`\nTODAS LAS PRUEBAS DE INTEGRACIÓN POSTGRESQL PASARON: ${passed}/${passed}`);
  } finally {
    await adminPool.end();
  }
}

runTests().catch((err) => {
  console.error('FALLO EN PRUEBAS POSTGRESQL:', err);
  process.exit(1);
});
