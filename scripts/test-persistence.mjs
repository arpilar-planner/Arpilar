/**
 * Pruebas automatizadas de persistencia e integridad de Arpilar Planner (capa asíncrona appDb).
 * Se ejecutan en un directorio temporal aislado (/tmp) — NUNCA modifican data/arpilar.db.
 *
 * Uso: npx tsx scripts/test-persistence.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arpilar-persistence-test-'));
process.env.ARPILAR_DATA_DIR = tempDir;
process.env.APP_ENV = 'development';
process.env.DATABASE_BACKEND = 'sqlite';
process.env.STORAGE_BACKEND = 'local';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS · ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL · ${name}`);
    console.error(err);
  }
}

try {
  const dbMod = await import('../server/db.ts');
  const databaseMod = await import('../server/database.ts');
  const migMod = await import('../server/postgres/migrations.ts');
  const pgCfg = await import('../server/postgres/config.ts');
  const storageMod = await import('../server/storage/storageProvider.ts');
  const backupInspector = await import('../server/postgres/migrateFromBackup.ts');

  const appDb = dbMod.appDb;

  // 1. Inicialización en entorno aislado + creación de usuario con hash scrypt y evento
  await test('1. Inicializa esquema, usuario con hash scrypt, evento, invitado y proveedor (async appDb)', async () => {
    await dbMod.initSchema();
    await dbMod.seedInitialCatalogs();

    const hash = await dbMod.hashPasswordAsync('ClaveSegura2026!');
    const now = dbMod.nowIso();
    await appDb
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', ?, '', 'admin@prueba.local', '#3F4C3B', 1, 1, ?, ?)`
      )
      .run('usr_test_admin', 'admin.prueba', hash, 'Admin Prueba', now, now);

    await appDb
      .prepare(
        `INSERT INTO events (id, code, name, event_type, start_at, status, revision, created_by, created_at, updated_at)
         VALUES (?, '0999', 'Casamiento Prueba', 'casamiento', '2027-06-15T19:00', 'en_proceso', 1, 'usr_test_admin', ?, ?)`
      )
      .run('evt_test_1', now, now);

    await appDb
      .prepare(
        `INSERT INTO guests (id, event_id, last_name, first_name, normalized_name, rsvp_status, invite_token, updated_at)
         VALUES (?, ?, 'Pérez', 'Laura', 'perez laura', 'confirmed', 'tok123', ?)`
      )
      .run('gst_test_1', 'evt_test_1', now);

    assert.equal(await dbMod.verifyPasswordAsync('ClaveSegura2026!', hash), true);
    assert.equal(await dbMod.saveDatabaseBackupSync({ forceHistory: true, historyPrefix: 'auto' }), true);
  });

  // 2. Actualización de código / re-seed no sobrescribe proveedores ni salones personalizados
  await test('2. Re-ejecutar seedInitialCatalogs NO sobrescribe proveedores ni salones editados', async () => {
    const sampleVendor = await appDb.prepare(`SELECT id FROM vendors LIMIT 1`).get();
    assert.ok(sampleVendor?.id);
    await appDb
      .prepare(`UPDATE vendors SET name = 'Proveedor Personalizado Real' WHERE id = ?`)
      .run(sampleVendor.id);
    // Simular counter ausente como si fuera una actualización nueva
    await appDb.prepare(`DELETE FROM counters WHERE key = 'official_vendors_2026_v3'`).run();
    await dbMod.seedInitialCatalogs();
    const after = await appDb.prepare(`SELECT name FROM vendors WHERE id = ?`).get(sampleVendor.id);
    assert.equal(after?.name, 'Proveedor Personalizado Real');
  });

  // 3. Reinicio simulado (nuevo proceso Node abriendo la misma base aislada)
  await test('3. Reinicio del proceso conserva usuarios, password_hash, eventos e invitados', () => {
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { DatabaseSync } from 'node:sqlite';
         import path from 'node:path';
         const d = new DatabaseSync(path.join(process.env.ARPILAR_DATA_DIR, 'arpilar.db'), { readOnly: true });
         const u = d.prepare('SELECT id, username, password_hash FROM users WHERE id = ?').get('usr_test_admin');
         const e = d.prepare('SELECT id, code FROM events WHERE id = ?').get('evt_test_1');
         const g = d.prepare('SELECT id, rsvp_status FROM guests WHERE id = ?').get('gst_test_1');
         console.log(JSON.stringify({ u, e, g }));`,
      ],
      { env: { ...process.env, ARPILAR_DATA_DIR: tempDir }, encoding: 'utf8' }
    );
    assert.equal(child.status, 0, child.stderr);
    const parsed = JSON.parse(child.stdout.trim());
    assert.equal(parsed.u.username, 'admin.prueba');
    assert.ok(parsed.u.password_hash.includes(':'));
    assert.equal(parsed.e.code, '0999');
    assert.equal(parsed.g.rsvp_status, 'confirmed');
  });

  // 4. Eliminación lógica (papelera) y recuperación exacta con registro en historial dentro de transacción
  await test('4. Archivado en papelera dentro de withTransaction recupera registro borrado e historial', async () => {
    let trashId = '';
    await appDb.withTransaction(async (tx) => {
      const guestRow = await tx.prepare(`SELECT * FROM guests WHERE id = 'gst_test_1'`).get();
      trashId = await dbMod.archiveRecordBeforeDelete(
        {
          tableName: 'guests',
          recordId: 'gst_test_1',
          eventId: 'evt_test_1',
          label: 'Pérez Laura',
          row: guestRow,
          actorId: 'usr_test_admin',
          actorName: 'Admin Prueba',
        },
        tx
      );
      await tx.removeRecord({
        table: 'guests',
        whereSql: 'id = ?',
        whereParams: ['gst_test_1'],
        actorId: 'usr_test_admin',
        actorName: 'Admin Prueba',
      });
    });

    assert.equal(await appDb.prepare(`SELECT id FROM guests WHERE id = 'gst_test_1' AND deleted_at IS NULL`).get(), undefined);

    const restored = await dbMod.restoreArchivedRecord(trashId, 'usr_test_admin', 'Admin Prueba');
    assert.equal(restored.recordId, 'gst_test_1');
    const back = await appDb.prepare(`SELECT id, last_name, rsvp_status FROM guests WHERE id = 'gst_test_1'`).get();
    assert.equal(back.last_name, 'Pérez');
    assert.equal(back.rsvp_status, 'confirmed');

    const history = await dbMod.listChangeHistory({ tableName: 'guests', recordId: 'gst_test_1' });
    const actions = history.map((h) => h.action);
    assert.ok(actions.includes('archive') && actions.includes('restore'));
  });

  // 5. Edición simultánea / protección contra sobrescritura antigua
  await test('5. Control de concurrencia detecta actualización simultánea basada en revision', async () => {
    const before = await appDb.prepare(`SELECT revision FROM events WHERE id = 'evt_test_1'`).get();
    assert.equal(before.revision, 1);
    const upd1 = await appDb
      .prepare(`UPDATE events SET name = 'Editado por Planner 1', revision = revision + 1 WHERE id = ? AND revision = ?`)
      .run('evt_test_1', 1);
    assert.equal(Number(upd1.changes), 1);
    const upd2 = await appDb
      .prepare(`UPDATE events SET name = 'Editado por Planner 2 (viejo)', revision = revision + 1 WHERE id = ? AND revision = ?`)
      .run('evt_test_1', 1);
    assert.equal(Number(upd2.changes), 0);
    const current = await appDb.prepare(`SELECT name, revision FROM events WHERE id = 'evt_test_1'`).get();
    assert.equal(current.name, 'Editado por Planner 1');
    assert.equal(current.revision, 2);
  });

  // 6. Respaldo dañado es rechazado y respaldo válido se restaura en base vacía + pre-restore snapshot
  await test('6. Respaldo con checksum inválido es rechazado; respaldo válido restaura y guarda pre-restore', async () => {
    const payload = await dbMod.exportDatabaseBackupPayload();
    const tampered = structuredClone(payload);
    tampered.tables.users[0].display_name = 'ALTERADO';
    await assert.rejects(() => dbMod.restoreDatabaseBackupFromPayload(tampered, { onlyIfEmpty: false }), /SHA-256/);

    const validPath = path.join(tempDir, 'backups', 'arpilar-backup-latest.json');
    const summary = backupInspector.inspectBackupForPostgresMigration(validPath).summary;
    assert.equal(summary.validChecksum, true);
    assert.equal(summary.usersWithPasswordHash, 1);

    const res = await dbMod.restoreDatabaseBackupFromPayload(payload, { onlyIfEmpty: false });
    assert.equal(res.restoredUsers, 1);
    const histFiles = fs.readdirSync(path.join(tempDir, 'backups', 'history'));
    assert.ok(histFiles.some((f) => f.startsWith('arpilar-pre-restore-')));
  });

  // 7. Validador de migraciones bloquea operaciones destructivas y aprueba schema.sql real
  await test('7. Migration guard aprueba schema.sql real y bloquea DROP TABLE / TRUNCATE / DELETE sin WHERE', () => {
    const realSchemaSql = fs.readFileSync(path.resolve('server/postgres/schema.sql'), 'utf8');
    const realCheck = migMod.validateMigrationSqlIsNonDestructive(realSchemaSql);
    assert.equal(realCheck.safe, true, `Violations: ${realCheck.violations.join(', ')}`);

    assert.throws(() => migMod.assertMigrationSafeOrThrow('bad_1', 'DROP TABLE users;'), /bloqueada/i);
    assert.throws(() => migMod.assertMigrationSafeOrThrow('bad_2', 'TRUNCATE guests;'), /bloqueada/i);
    assert.throws(() => migMod.assertMigrationSafeOrThrow('bad_3', 'DELETE FROM events;'), /bloqueada/i);
  });

  // 8. Desconexión / config faltante de PostgreSQL falla cerrado (nunca crea SQLite vacía)
  await test('8. DATABASE_BACKEND=postgres sin credenciales falla cerrado y bloquea mezcla prod/dev', () => {
    const saved = { ...process.env };
    try {
      process.env.DATABASE_BACKEND = 'postgres';
      delete process.env.SQL_HOST;
      delete process.env.SQL_USER;
      delete process.env.SQL_PASSWORD;
      delete process.env.SQL_DB_NAME;
      assert.throws(() => pgCfg.loadPostgresRuntimeConfig(), /incompleta/i);

      process.env.APP_ENV = 'production';
      process.env.SQL_HOST = '/cloudsql/gen-lang-client-0991797460:us-west1:arpilar';
      process.env.SQL_USER = 'arpilar_migrator';
      process.env.SQL_PASSWORD = 'fake-test-password';
      process.env.SQL_DB_NAME = 'arpilar_prod';
      assert.throws(() => pgCfg.loadPostgresRuntimeConfig(), /arpilar_app/i);

      process.env.SQL_USER = 'arpilar_app';
      process.env.SQL_DB_NAME = 'arpilar_dev';
      assert.throws(() => pgCfg.loadPostgresRuntimeConfig(), /pruebas/i);
    } finally {
      process.env = saved;
    }
  });

  // 9. Proveedor de almacenamiento bloquea path traversal y verifica checksum SHA-256
  await test('9. StorageProvider local confina archivos y verifica checksum SHA-256', async () => {
    const provider = storageMod.createLocalStorageProvider(path.join(tempDir, 'uploads'));
    const sample = Buffer.from('PDF_TEST_CONTENT_ARPILAR');
    const saved = await provider.putObject({
      storagePath: 'events/evt_test_1/propuesta.pdf',
      buffer: sample,
      mimeType: 'application/pdf',
    });
    assert.equal(saved.sizeBytes, sample.length);
    assert.equal(saved.sha256Checksum.length, 64);
    assert.equal(await provider.exists('events/evt_test_1/propuesta.pdf'), true);
    const readBack = await provider.getObject('events/evt_test_1/propuesta.pdf');
    assert.deepEqual(readBack, sample);
    await assert.rejects(
      () => provider.getObject('../../etc/passwd'),
      /inválida|bloqueado/i
    );
  });

  // 10. Compatibilidad de respaldo anterior de 31 tablas -> nuevo esquema de 34 tablas (user_sessions incluida; schema_migrations aparte)
  await test('10. Respaldo legado de 31 tablas (sin trash/change_history ni columnas nuevas) restaura al esquema de 34 tablas', async () => {
    const fullPayload = await dbMod.exportDatabaseBackupPayload();
    assert.equal(Object.keys(fullPayload.tables).length, 34);
    const legacyTables = structuredClone(fullPayload.tables);

    // Simular respaldo antiguo de 31 tablas: omitir tablas nuevas (deleted_records_trash, change_history, user_sessions)
    delete legacyTables.deleted_records_trash;
    delete legacyTables.change_history;
    delete legacyTables.user_sessions;

    // Además quitar columnas aditivas nuevas (row_version, deleted_at, storage_backend, etc.)
    const stripNewCols = (rows) =>
      (rows || []).map((r) => {
        const copy = { ...r };
        delete copy.row_version;
        delete copy.deleted_at;
        delete copy.deleted_by_id;
        delete copy.deleted_by_name;
        delete copy.storage_backend;
        delete copy.storage_bucket;
        delete copy.object_generation;
        delete copy.sha256_checksum;
        return copy;
      });
    for (const k of Object.keys(legacyTables)) {
      legacyTables[k] = stripNewCols(legacyTables[k]);
    }

    const legacyPayload = {
      version: 1,
      exportedAt: fullPayload.exportedAt,
      tables: legacyTables,
      checksum: crypto.createHash('sha256').update(JSON.stringify(legacyTables)).digest('hex'),
    };

    const legacyFile = path.join(tempDir, 'legacy-31-backup.json');
    fs.writeFileSync(legacyFile, JSON.stringify(legacyPayload), 'utf8');

    const inspected = backupInspector.inspectBackupForPostgresMigration(legacyFile);
    assert.equal(inspected.summary.validChecksum, true);
    assert.equal(inspected.summary.usersWithPasswordHash, 1);

    const restored = await dbMod.restoreDatabaseBackupFromPayload(legacyPayload, { onlyIfEmpty: false });
    assert.equal(restored.restoredUsers, 1);
    assert.equal(restored.restoredEvents, 1);

    // Confirmar que las columnas nuevas recibieron valores por defecto seguros y los datos siguen intactos
    const ev = await appDb.prepare(`SELECT id, code, name, row_version, deleted_at FROM events WHERE id = 'evt_test_1'`).get();
    assert.equal(ev.code, '0999');
    assert.equal(Number(ev.row_version), 1);
    assert.equal(ev.deleted_at, null);

    const g = await appDb.prepare(`SELECT id, last_name, rsvp_status, deleted_at FROM guests WHERE id = 'gst_test_1'`).get();
    assert.equal(g.last_name, 'Pérez');
    assert.equal(g.rsvp_status, 'confirmed');
    assert.equal(g.deleted_at, null);

    const trashRows = await appDb.prepare(`SELECT COUNT(*) as c FROM deleted_records_trash`).get();
    assert.equal(Number(trashRows.c), 0);
  });

  // 11. Fallos provocados de respaldo: tabla ilegible aborta y conserva último respaldo válido; SHA-256 inválido/ausente, columna extra y FK rota son rechazados
  await test('11. Respaldos: tabla ilegible aborta sin vaciar ni pisar respaldo válido; SHA-256 ausente y FK huérfana se rechazan', async () => {
    assert.equal(await dbMod.saveDatabaseBackupSync({ forceHistory: true, historyPrefix: 'valid' }), true);
    const latestBackupPath = path.join(tempDir, 'backups', 'arpilar-backup-latest.json');
    const validBytesBefore = fs.readFileSync(latestBackupPath, 'utf8');

    // Simular tabla ilegible durante exportación (p.ej. pérdida de permiso SELECT en una tabla)
    const { DatabaseSync } = await import('node:sqlite');
    const rawConn = new DatabaseSync(databaseMod.getSqliteFilePath());
    rawConn.exec('ALTER TABLE notes RENAME TO notes_unreadable_tmp;');
    try {
      await assert.rejects(() => dbMod.exportDatabaseBackupPayload(), /Backup Abortado|no existe/i);
      const saveOk = await dbMod.saveDatabaseBackupSync();
      assert.equal(saveOk, false, 'Un respaldo fallido NUNCA debe reemplazar el respaldo válido anterior');
      const latestBytesAfter = fs.readFileSync(latestBackupPath, 'utf8');
      assert.equal(latestBytesAfter, validBytesBefore, 'El respaldo previo válido debe conservarse byte por byte');
    } finally {
      rawConn.exec('ALTER TABLE notes_unreadable_tmp RENAME TO notes;');
      rawConn.close();
    }

    const basePayload = await dbMod.exportDatabaseBackupPayload();

    // Rechazar respaldo sin SHA-256
    const missingSha = structuredClone(basePayload);
    missingSha.checksum = '';
    await assert.rejects(
      () => dbMod.restoreDatabaseBackupFromPayload(missingSha, { onlyIfEmpty: false }),
      /SHA-256/i
    );

    // Rechazar respaldo v1 coherente con 0 usuarios
    const zeroUsers = {
      version: 1,
      exportedAt: basePayload.exportedAt,
      tables: { ...structuredClone(basePayload.tables), users: [] },
      checksum: '',
    };
    zeroUsers.checksum = crypto.createHash('sha256').update(JSON.stringify(zeroUsers.tables)).digest('hex');
    await assert.rejects(
      () => dbMod.restoreDatabaseBackupFromPayload(zeroUsers, { onlyIfEmpty: false }),
      /usuarios/i
    );

    // Rechazar respaldo con relación huérfana (FK rota aunque tenga versión v1 y SHA-256 válidos)
    const brokenTables = structuredClone(basePayload.tables);
    brokenTables.guests = [
      ...brokenTables.guests,
      {
        id: 'gst_orphan_fail',
        event_id: 'evt_inexistente',
        last_name: 'Huérfano',
        first_name: 'Fallo',
        normalized_name: 'huerfano fallo',
        is_companion: 0,
        rsvp_status: 'pending',
        invite_token: 'tok_orphan',
        updated_at: dbMod.nowIso(),
      },
    ];
    const brokenFk = {
      version: 1,
      exportedAt: basePayload.exportedAt,
      tables: brokenTables,
      checksum: crypto.createHash('sha256').update(JSON.stringify(brokenTables)).digest('hex'),
    };
    await assert.rejects(
      () => dbMod.restoreDatabaseBackupFromPayload(brokenFk, { onlyIfEmpty: false }),
      /inconsistencias FK|FOREIGN KEY/i
    );

    // Verificar que la base sigue intacta sin el registro huérfano tras el rollback
    const orphanAfter = await appDb.prepare(`SELECT id FROM guests WHERE id = 'gst_orphan_fail'`).get();
    assert.equal(orphanAfter, undefined);
  });

  // 12. Fallos provocados de almacenamiento: dev->prod bucket bloqueado e integridad SHA-256/tamaño/bucket/generación
  await test('12. Storage: bloquea bucket de producción o sin sufijo dev en desarrollo y detecta corrupción de bytes/bucket/backend', async () => {
    const saved = { ...process.env };
    try {
      process.env.APP_ENV = 'development';
      process.env.STORAGE_BACKEND = 'gcs';

      process.env.GCS_BUCKET_NAME = 'arpilar-planner-files-prod';
      assert.throws(() => pgCfg.assertPersistenceBackendReady(), /producción|entorno/i);

      process.env.GCS_BUCKET_NAME = 'arpilar-planner-files';
      assert.throws(() => pgCfg.assertPersistenceBackendReady(), /entorno de pruebas\/desarrollo/i);

      process.env.GCS_BUCKET_NAME = 'arpilar-planner-files-dev';
      process.env.DATABASE_BACKEND = 'sqlite';
      assert.equal(pgCfg.assertPersistenceBackendReady().storageBackend, 'gcs');
    } finally {
      process.env = saved;
    }

    const uploadsDir = path.join(tempDir, 'uploads-integrity');
    const provider = storageMod.createLocalStorageProvider(uploadsDir);
    const original = Buffer.from('%PDF-1.4\nOriginal Arpilar Bytes');
    const stored = await provider.putObject({
      storagePath: 'fil_integrity_1.pdf',
      buffer: original,
      mimeType: 'application/pdf',
    });

    // Lectura íntegra pasa
    const okBuf = await provider.getObject(stored.storagePath, {
      expectedBackend: 'local',
      expectedBucket: '',
      expectedSha256: stored.sha256Checksum,
      expectedSizeBytes: stored.sizeBytes,
    });
    assert.deepEqual(okBuf, original);

    // Mismatch de bucket o backend rechazado con StorageIntegrityError
    await assert.rejects(
      () =>
        provider.getObject(stored.storagePath, {
          expectedBackend: 'gcs',
          expectedSha256: stored.sha256Checksum,
        }),
      (err) => err instanceof storageMod.StorageIntegrityError && err.statusCode === 409
    );
    await assert.rejects(
      () =>
        provider.getObject(stored.storagePath, {
          expectedBucket: 'arpilar-planner-files-prod',
          expectedSha256: stored.sha256Checksum,
        }),
      (err) => err instanceof storageMod.StorageIntegrityError && err.statusCode === 409
    );

    // Corromper bytes físicos en disco -> debe lanzar StorageIntegrityError (409)
    fs.writeFileSync(path.join(uploadsDir, 'fil_integrity_1.pdf'), Buffer.from('%PDF-1.4\nCORRUPTO!'));
    await assert.rejects(
      () =>
        provider.getObject(stored.storagePath, {
          expectedSha256: stored.sha256Checksum,
          expectedSizeBytes: stored.sizeBytes,
        }),
      (err) => err instanceof storageMod.StorageIntegrityError && err.statusCode === 409
    );
  });

  // 13. Fallos provocados de arranque PostgreSQL (verifyRuntimeReadiness bloquea base vacía, sin migraciones o entorno cruzado)
  await test('13. PostgresAdapter.verifyRuntimeReadiness bloquea base vacía, sin migraciones, entorno cruzado o con datos sin usuarios', async () => {
    const { PostgresAdapter } = await import('../server/postgres/adapter.ts');
    const { CURRENT_34_TABLES } = await import('../server/postgres/migrateFromBackup.ts');

    const makeMockAdapter = (handlers) => {
      const fakePool = {
        async query(sql, params) {
          return handlers(sql, params);
        },
        async connect() {
          throw new Error('connect not expected');
        },
        async end() {},
      };
      return new PostgresAdapter(fakePool);
    };

    const fullTables = ['schema_migrations', ...CURRENT_34_TABLES].map((t) => ({ table_name: t }));

    // A) Base vacía sin tablas
    const emptyDbAdapter = makeMockAdapter((sql) => {
      if (sql.includes('SELECT current_database()')) {
        return { rows: [{ db: 'arpilar_dev', usr: 'arpilar_app' }] };
      }
      if (sql.includes('FROM information_schema.tables')) {
        return { rows: [] };
      }
      return { rows: [] };
    });
    await assert.rejects(() => emptyDbAdapter.verifyRuntimeReadiness(), /esquema incompleto o vacío/i);

    // B) Con tablas pero sin migraciones
    const noMigrationsAdapter = makeMockAdapter((sql) => {
      if (sql.includes('SELECT current_database()')) return { rows: [{ db: 'arpilar_dev', usr: 'arpilar_app' }] };
      if (sql.includes('FROM information_schema.tables')) return { rows: fullTables };
      if (sql.includes('FROM schema_migrations')) return { rows: [] };
      return { rows: [] };
    });
    await assert.rejects(() => noMigrationsAdapter.verifyRuntimeReadiness(), /no tiene migraciones aplicadas/i);

    // C) Base de producción conectada desde entorno development -> bloqueado
    const wrongEnvAdapter = makeMockAdapter((sql) => {
      if (sql.includes('SELECT current_database()')) return { rows: [{ db: 'arpilar_prod', usr: 'arpilar_app' }] };
      if (sql.includes('FROM information_schema.tables')) return { rows: fullTables };
      if (sql.includes('FROM schema_migrations')) return { rows: [{ version: '0001_initial_schema' }] };
      if (sql.includes('has_table_privilege')) {
        return {
          rows: [{
            can_read_users: true,
            can_write_events: true,
            can_update_guests: true,
            can_delete_events: false,
            can_delete_guests: false,
            can_delete_audit: false,
            can_delete_history: false,
          }],
        };
      }
      if (sql.includes('FROM app_settings')) {
        return { rows: [{ key: 'installation_env', value: 'production' }] };
      }
      return { rows: [] };
    });
    await assert.rejects(() => wrongEnvAdapter.verifyRuntimeReadiness(), /Identidad de entorno inconsistente/i);

    // D) 0 usuarios con eventos previos (incluso con allowBootstrap=true) -> bloqueado
    const wipedUsersAdapter = makeMockAdapter((sql) => {
      if (sql.includes('SELECT current_database()')) return { rows: [{ db: 'arpilar_dev', usr: 'arpilar_app' }] };
      if (sql.includes('FROM information_schema.tables')) return { rows: fullTables };
      if (sql.includes('FROM schema_migrations')) return { rows: [{ version: '0001_initial_schema' }] };
      if (sql.includes('has_table_privilege')) {
        return {
          rows: [{
            can_read_users: true,
            can_write_events: true,
            can_update_guests: true,
            can_delete_events: false,
            can_delete_guests: false,
            can_delete_audit: false,
            can_delete_history: false,
          }],
        };
      }
      if (sql.includes('FROM app_settings')) {
        return { rows: [{ key: 'installation_env', value: 'development' }] };
      }
      if (sql.includes('FROM users')) return { rows: [{ count: '0' }] };
      if (sql.includes('events_count')) return { rows: [{ events_count: '3', audit_count: '1' }] };
      return { rows: [] };
    });
    await assert.rejects(
      () => wipedUsersAdapter.verifyRuntimeReadiness({ allowBootstrap: true }),
      /0 usuarios|base dañada/i
    );
  });

  await databaseMod.closeAppDb();
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log(`\nRESULTADO: ${passed} pruebas aprobadas · ${failed} fallidas`);
if (failed > 0) process.exit(1);
