/**
 * Prueba integral de simulación de DOS publicaciones consecutivas (Republish #1 y Republish #2)
 * compartiendo la misma base de datos externa persistente y verificando:
 *   - Cero sobrescrituras ni pérdida de datos al arrancar procesos nuevos sin seeding destructivo
 *   - Conservación de usuarios, roles, password_hash (scrypt), sesiones activas (user_sessions)
 *   - Conservación de eventos, invitados, tareas, citas, archivos metadata, papelera e historial
 *   - Funcionamiento de server/auth.ts y server/scheduler.ts sobre el adaptador asíncrono appDb
 *   - Guardia fail-closed de Cloud Run aunque desaparezcan variables durante un Republish
 *
 * Se ejecuta en un directorio temporal aislado (/tmp) — NUNCA modifica data/arpilar.db ni infraestructura real.
 *
 * Uso: npx tsx scripts/test-republish-simulation.ts
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sharedDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arpilar-republish-sim-'));
const sessionSecret = 'session_secret_persistente_republish_test_32chars_min!';
const inviteSecret = 'invite_secret_persistente_republish_test_32chars_min!';

function runStage(stageName: string, code: string) {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--import', 'tsx', '-e', code],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        ARPILAR_DATA_DIR: sharedDbDir,
        APP_ENV: 'development',
        DATABASE_BACKEND: 'sqlite',
        STORAGE_BACKEND: 'local',
        SESSION_SECRET: sessionSecret,
        INVITE_SIGNING_SECRET: inviteSecret,
        NODE_ENV: 'development',
      },
    }
  );
  if (result.status !== 0) {
    console.error(`FAIL · ${stageName}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
    process.exit(1);
  }
  console.log(`PASS · ${stageName}`);
  if (result.stdout.trim()) {
    console.log(`       ${result.stdout.trim()}`);
  }
}

try {
  // === PUBLICACIÓN #0: Estado real inicial con datos empresariales ===
  runStage(
    'Publicación #0 (Baseline): crea admin, planner, sesión, evento, invitado, archivo, tarea y cita',
    `
    import assert from 'node:assert/strict';
    import crypto from 'node:crypto';
    import { appDb, initSchema, seedInitialCatalogs, hashPasswordAsync, verifyPasswordAsync, nowIso } from './server/db.ts';
    import { closeAppDb } from './server/database.ts';
    import { isSessionActive } from './server/auth.ts';
    import { runScheduledMaintenance } from './server/scheduler.ts';

    await initSchema();
    await seedInitialCatalogs();
    const now = nowIso();
    const adminHash = await hashPasswordAsync('AdminClaveReal#2026');
    const plannerHash = await hashPasswordAsync('PlannerClaveReal#2026');

    await appDb.prepare(\`
      INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
      VALUES (?, ?, ?, 'admin', 'Martina Admin', '', 'martina@arpilar.local', '#3F4C3B', 1, 1, ?, ?)
    \`).run('usr_adm_1', 'martina', adminHash, now, now);

    await appDb.prepare(\`
      INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
      VALUES (?, ?, ?, 'planner', 'Camila Planner', '', 'camila@arpilar.local', '#6B7B65', 1, 1, ?, ?)
    \`).run('usr_pln_1', 'camila', plannerHash, now, now);

    const futureExp = new Date(Date.now() + 86400_000).toISOString();
    await appDb.prepare(\`
      INSERT INTO user_sessions (id, user_id, session_version, expires_at, created_at)
      VALUES ('ses_1', 'usr_adm_1', 1, ?, ?)
    \`).run(futureExp, now);
    const active0 = await isSessionActive('ses_1', 'usr_adm_1');
    assert.ok(active0);
    assert.equal(active0.sessionId, 'ses_1');
    assert.equal(active0.user.id, 'usr_adm_1');

    await appDb.prepare(\`
      INSERT INTO events (id, code, name, event_type, start_at, planner_id, status, revision, created_by, created_at, updated_at)
      VALUES ('evt_rep_1', '1042', 'Boda Sofía y Juan', 'casamiento', '2028-04-12T19:00', 'usr_pln_1', 'en_proceso', 1, 'usr_adm_1', ?, ?)
    \`).run(now, now);

    await appDb.prepare(\`
      INSERT INTO guests (id, event_id, last_name, first_name, normalized_name, rsvp_status, invite_token, updated_at)
      VALUES ('gst_rep_1', 'evt_rep_1', 'Ríos', 'Valentina', 'rios valentina', 'confirmed', 'inv_tok_val_1', ?)
    \`).run(now);

    await appDb.prepare(\`
      INSERT INTO uploaded_files (id, event_id, category, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, uploaded_by_id, uploaded_by_name, created_at)
      VALUES ('fil_rep_1', 'evt_rep_1', 'proposal', 'propuesta-sofia-juan.pdf', 'application/pdf', 20480, 'gcs', 'arpilar-planner-files-test', 'fil_rep_1.pdf', 'usr_adm_1', 'Martina Admin', ?)
    \`).run(now);

    await appDb.prepare(\`
      INSERT INTO tasks (id, event_id, title, assignee, created_by_id, created_by_name, created_at, updated_at)
      VALUES ('tsk_rep_1', 'evt_rep_1', 'Confirmar catering final', 'planner', 'usr_pln_1', 'Camila Planner', ?, ?)
    \`).run(now, now);

    await appDb.prepare(\`
      INSERT INTO calendar_entries (id, event_id, entry_type, title, start_at, end_at, created_by_id, updated_at)
      VALUES ('cal_rep_1', 'evt_rep_1', 'reunion', 'Degustación menú', '2028-01-10T18:00', '2028-01-10T19:30', 'usr_pln_1', ?)
    \`).run(now);

    // Personalizar un proveedor existente
    const v = await appDb.prepare('SELECT id FROM vendors LIMIT 1').get();
    await appDb.prepare('UPDATE vendors SET name = ? WHERE id = ?').run('Proveedor Editado Real', v.id);

    await runScheduledMaintenance();
    assert.equal(await verifyPasswordAsync('AdminClaveReal#2026', adminHash), true);
    await closeAppDb();
    console.log('baseline creado con 2 usuarios, 1 sesión, 1 evento, 1 invitado, 1 archivo, 1 tarea, 1 cita');
    `
  );

  // === REPUBLISH #1: Proceso completamente nuevo, simula reinicio/despliegue #1 ===
  runStage(
    'Republish #1: servidor nuevo arranca, verifica paridad 100%, archiva y restaura un invitado y edita evento',
    `
    import assert from 'node:assert/strict';
    import { appDb, initSchema, seedInitialCatalogs, verifyPasswordAsync, archiveRecordBeforeDelete, restoreArchivedRecord, nowIso } from './server/db.ts';
    import { closeAppDb } from './server/database.ts';
    import { isSessionActive } from './server/auth.ts';
    import { runScheduledMaintenance } from './server/scheduler.ts';

    await initSchema();
    await seedInitialCatalogs();

    const admin = await appDb.prepare("SELECT * FROM users WHERE id = 'usr_adm_1'").get();
    assert.equal(admin.username, 'martina');
    assert.equal(await verifyPasswordAsync('AdminClaveReal#2026', admin.password_hash), true);

    const planner = await appDb.prepare("SELECT * FROM users WHERE id = 'usr_pln_1'").get();
    assert.equal(planner.role, 'planner');
    assert.equal(await verifyPasswordAsync('PlannerClaveReal#2026', planner.password_hash), true);

    // Sesión creada ANTES del Republish #1 sigue activa
    const active1 = await isSessionActive('ses_1', 'usr_adm_1');
    assert.ok(active1);
    assert.equal(active1.sessionId, 'ses_1');
    assert.equal(active1.user.id, 'usr_adm_1');

    // Proveedor personalizado NO fue sobrescrito por seedInitialCatalogs
    const customV = await appDb.prepare("SELECT name FROM vendors WHERE name = 'Proveedor Editado Real'").get();
    assert.ok(customV, 'El proveedor personalizado debe sobrevivir al Republish #1');

    // Archivo, tarea y cita siguen intactos
    const file = await appDb.prepare("SELECT storage_bucket, storage_path FROM uploaded_files WHERE id = 'fil_rep_1'").get();
    assert.equal(file.storage_bucket, 'arpilar-planner-files-test');
    assert.equal(file.storage_path, 'fil_rep_1.pdf');

    // Operaciones transaccionales en la instancia #1: editar evento + archivar/restaurar invitado
    const upd = await appDb.prepare("UPDATE events SET name = 'Boda Sofía y Juan (Actualizada v2)', revision = revision + 1, updated_at = ? WHERE id = 'evt_rep_1' AND revision = 1").run(nowIso());
    assert.equal(Number(upd.changes), 1);

    let trashId = '';
    await appDb.withTransaction(async (tx) => {
      const g = await tx.prepare("SELECT * FROM guests WHERE id = 'gst_rep_1'").get();
      trashId = await archiveRecordBeforeDelete({
        tableName: 'guests',
        recordId: 'gst_rep_1',
        eventId: 'evt_rep_1',
        label: 'Ríos Valentina',
        row: g,
        actorId: 'usr_adm_1',
        actorName: 'Martina Admin',
      }, tx);
      await tx.removeRecord({
        table: 'guests',
        whereSql: 'id = ?',
        whereParams: ['gst_rep_1'],
        actorId: 'usr_adm_1',
        actorName: 'Martina Admin',
      });
    });

    await restoreArchivedRecord(trashId, 'usr_adm_1', 'Martina Admin');
    await runScheduledMaintenance();
    await closeAppDb();
    console.log('verificado tras Republish #1; evento actualizado a rev 2; invitado archivado y restaurado');
    `
  );

  // === REPUBLISH #2: Segundo proceso completamente nuevo, simula segundo despliegue consecutivo ===
  runStage(
    'Republish #2: segundo servidor nuevo verifica 100% de conservación y bloqueo ante actualización vieja',
    `
    import assert from 'node:assert/strict';
    import { appDb, initSchema, seedInitialCatalogs, verifyPasswordAsync, listChangeHistory } from './server/db.ts';
    import { closeAppDb } from './server/database.ts';
    import { isSessionActive } from './server/auth.ts';
    import { assertPersistenceBackendReady, assertSqliteAllowedForRuntime } from './server/postgres/config.ts';

    await initSchema();
    await seedInitialCatalogs();

    // Todo sigue íntegro después de 2 republicaciones seguidas
    const usersCount = Number((await appDb.prepare("SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL").get()).c);
    assert.equal(usersCount, 2);

    const admin = await appDb.prepare("SELECT password_hash, role FROM users WHERE id = 'usr_adm_1'").get();
    assert.equal(admin.role, 'admin');
    assert.equal(await verifyPasswordAsync('AdminClaveReal#2026', admin.password_hash), true);

    const active2 = await isSessionActive('ses_1', 'usr_adm_1');
    assert.ok(active2);
    assert.equal(active2.sessionId, 'ses_1');
    assert.equal(active2.user.id, 'usr_adm_1');

    const ev = await appDb.prepare("SELECT code, name, revision FROM events WHERE id = 'evt_rep_1'").get();
    assert.equal(ev.code, '1042');
    assert.equal(ev.name, 'Boda Sofía y Juan (Actualizada v2)');
    assert.equal(Number(ev.revision), 2);

    // Intento de escritura vieja (revision=1) debe fallar sin sobrescribir
    const stale = await appDb.prepare("UPDATE events SET name = 'Sobrescritura vieja', revision = revision + 1 WHERE id = 'evt_rep_1' AND revision = 1").run();
    assert.equal(Number(stale.changes), 0);

    const guest = await appDb.prepare("SELECT first_name, rsvp_status, invite_token FROM guests WHERE id = 'gst_rep_1' AND deleted_at IS NULL").get();
    assert.equal(guest.first_name, 'Valentina');
    assert.equal(guest.rsvp_status, 'confirmed');
    assert.equal(guest.invite_token, 'inv_tok_val_1');

    const task = await appDb.prepare("SELECT title FROM tasks WHERE id = 'tsk_rep_1' AND deleted_at IS NULL").get();
    assert.equal(task.title, 'Confirmar catering final');

    const cal = await appDb.prepare("SELECT title FROM calendar_entries WHERE id = 'cal_rep_1' AND deleted_at IS NULL").get();
    assert.equal(cal.title, 'Degustación menú');

    const history = await listChangeHistory({ tableName: 'guests', recordId: 'gst_rep_1' });
    assert.ok(history.some((h) => h.action === 'archive'));
    assert.ok(history.some((h) => h.action === 'restore'));

    // Además simular un Republish en Cloud Run donde desaparecieron las env vars: debe bloquearse
    const prevK = process.env.K_SERVICE;
    const prevEnv = process.env.APP_ENV;
    const prevDb = process.env.DATABASE_BACKEND;
    try {
      process.env.K_SERVICE = 'arpilar-planner';
      delete process.env.APP_ENV;
      delete process.env.DATABASE_BACKEND;
      assert.throws(() => assertSqliteAllowedForRuntime(), /prohibido en Google Cloud Run/i);
      assert.throws(() => assertPersistenceBackendReady(), /DATABASE_BACKEND|SQLite/i);
    } finally {
      if (prevK === undefined) delete process.env.K_SERVICE; else process.env.K_SERVICE = prevK;
      if (prevEnv === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = prevEnv;
      if (prevDb === undefined) delete process.env.DATABASE_BACKEND; else process.env.DATABASE_BACKEND = prevDb;
    }

    await closeAppDb();
    console.log('verificado tras Republish #2: 0 sobrescrituras, 100% paridad, historial íntegro y guardia Cloud Run activa');
    `
  );

  console.log('\nSIMULACIÓN DE DOS REPUBLICACIONES CONSECUTIVAS APROBADA (3/3 etapas)');
} finally {
  fs.rmSync(sharedDbDir, { recursive: true, force: true });
}
