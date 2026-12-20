/**
 * Servicio de persistencia y utilidades de dominio (Arpilar Planner).
 * Totalmente asíncrono sobre `appDb` (PostgreSQL 16 vía `pg.Pool` en Cloud Run/producción,
 * o SQLite local únicamente en desarrollo `ais-dev-*`).
 *
 * No contiene ningún import estático de `node:sqlite`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ORGANIZATION_PHASES } from '../src/lib/phases.ts';
import {
  appDb,
  type AppDbExecutor,
  type DbParamValue,
  getActivePostgresAdapter,
  getBackupsDirPath,
  getSqliteFilePath,
  getUploadsDirPath,
  initAppDatabase,
  isPostgresBackend,
} from './database.ts';
import { resolveAppEnvironment } from './postgres/config.ts';
import { assertSafeIdentifier, importBackupToPostgres } from './postgres/adapter.ts';
import {
  assertValidBackupPayload,
  type BackupIntegrityChecks,
  type BackupManifest,
  type BackupTableManifestEntry,
  LEGACY_31_TABLES,
  validateBackupPayloadStructure,
} from './postgres/migrateFromBackup.ts';
import {
  generateInviteToken,
  getBuenosAiresNowParts,
  hashPassword,
  hashPasswordAsync,
  isValidUsername,
  normalizePersonName,
  normalizeText,
  normalizeUsername,
  nowIso,
  verifyPassword,
  verifyPasswordAsync,
} from './utils.ts';

export {
  appDb,
  getActivePostgresAdapter,
  initAppDatabase,
  isPostgresBackend,
  generateInviteToken,
  getBuenosAiresNowParts,
  hashPassword,
  hashPasswordAsync,
  isValidUsername,
  normalizePersonName,
  normalizeText,
  normalizeUsername,
  nowIso,
  verifyPassword,
  verifyPasswordAsync,
};

export const UPLOADS_DIR = getUploadsDirPath();

const MAX_BACKUP_HISTORY_FILES = 15;

export const BACKUP_TABLE_ORDER = [
  'app_settings',
  'counters',
  'users',
  'access_tokens',
  'user_sessions',
  'venues',
  'vendors',
  'events',
  'event_assignments',
  'event_user_access',
  'tables_seating',
  'guests',
  'rsvp_submissions',
  'uploaded_files',
  'event_vendors',
  'event_schedule_items',
  'event_layout_notes',
  'event_production_sheets',
  'catering_subfolders',
  'catering_subfolder_files',
  'notes',
  'event_phases',
  'tasks',
  'calendar_entries',
  'reminders',
  'notifications',
  'venue_visits',
  'personal_calendar_tasks',
  'executive_deals',
  'executive_deal_notes',
  'improvement_suggestions',
  'deleted_records_trash',
  'change_history',
  'audit_logs',
] as const;

export const ARCHIVABLE_TABLES = new Set([
  'events',
  'guests',
  'tables_seating',
  'uploaded_files',
  'catering_subfolder_files',
  'event_vendors',
  'event_schedule_items',
  'event_layout_notes',
  'notes',
  'event_phases',
  'tasks',
  'calendar_entries',
  'venue_visits',
  'personal_calendar_tasks',
  'executive_deals',
  'executive_deal_notes',
]);

/**
 * Inicializa el esquema local en SQLite de desarrollo.
 * En PostgreSQL / Cloud Run es un no-op deliberado: las migraciones corren únicamente
 * con `arpilar_migrator`, nunca al arrancar o republicar la aplicación.
 */
export async function initSchema(): Promise<void> {
  if (isPostgresBackend()) {
    await initAppDatabase();
    return;
  }
  const { runSqliteBootstrap } = await import('./sqliteBootstrap.ts');
  await runSqliteBootstrap({ seedCatalogs: false });
  await initAppDatabase();
  await restoreDatabaseBackupIfEmpty();
}

/**
 * Carga catálogos iniciales únicamente en SQLite local de desarrollo.
 * En PostgreSQL nunca inserta ni sobrescribe catálogos al arrancar.
 */
export async function seedInitialCatalogs(): Promise<void> {
  if (isPostgresBackend()) return;
  const { runSqliteBootstrap } = await import('./sqliteBootstrap.ts');
  await runSqliteBootstrap({ seedCatalogs: true });
}

export async function reserveNextWeddingCode(): Promise<string> {
  return appDb.withTransaction(async (tx) => {
    const existingCounter = await tx
      .prepare(`SELECT value FROM counters WHERE key = 'wedding_code'`)
      .get<{ value: number }>();

    let nextNum = existingCounter ? Math.max(100, Number(existingCounter.value)) : 100;
    const usedNums = new Set<number>();
    const rows = await tx.prepare(`SELECT code FROM events`).all<{ code: string }>();
    for (const r of rows) {
      if (/^\d{4}$/.test(r.code)) {
        const parsed = parseInt(r.code, 10);
        usedNums.add(parsed);
        if (parsed >= nextNum) {
          nextNum = parsed + 1;
        }
      }
    }
    while (usedNums.has(nextNum)) {
      nextNum++;
    }
    if (nextNum > 9999) {
      throw new Error('Se alcanzó el límite máximo de códigos de casamiento (9999). Contactá a administración.');
    }

    const codeStr = String(nextNum).padStart(4, '0');
    await tx
      .prepare(
        `INSERT INTO counters (key, value) VALUES ('wedding_code', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(nextNum + 1);
    return codeStr;
  });
}

export async function logAudit(
  actorId: string | null,
  actorName: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {},
  executor: AppDbExecutor = appDb
): Promise<void> {
  await executor
    .prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(crypto.randomUUID(), actorId, actorName, action, entityType, entityId, JSON.stringify(details), nowIso());
}

export async function seedDefaultEventTasks(
  eventId: string,
  createdById: string,
  createdByName: string,
  executor: AppDbExecutor = appDb
): Promise<void> {
  const evFlag = await executor
    .prepare(`SELECT phases_initialized FROM events WHERE id = ? AND deleted_at IS NULL`)
    .get<{ phases_initialized: number }>(eventId);
  if (evFlag && evFlag.phases_initialized === 1) return;

  const now = nowIso();
  const existingPhasesRow = await executor
    .prepare(`SELECT COUNT(*) as c FROM event_phases WHERE event_id = ? AND deleted_at IS NULL`)
    .get<{ c: number | string }>(eventId);
  const existingPhasesCount = Number(existingPhasesRow?.c || 0);

  if (existingPhasesCount === 0) {
    for (let idx = 0; idx < ORGANIZATION_PHASES.length; idx++) {
      const p = ORGANIZATION_PHASES[idx];
      await executor
        .prepare(
          `INSERT INTO event_phases (id, event_id, phase_number, short_title, title, subtitle, sort_order, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(`phs_${crypto.randomUUID()}`, eventId, p.phase, p.shortTitle, p.title, p.subtitle, idx + 1, now);
    }
  }

  const existingPhasedRow = await executor
    .prepare(`SELECT COUNT(*) as c FROM tasks WHERE event_id = ? AND phase > 0 AND deleted_at IS NULL`)
    .get<{ c: number | string }>(eventId);
  const existingPhased = Number(existingPhasedRow?.c || 0);

  if (existingPhased === 0) {
    for (const phaseDef of ORGANIZATION_PHASES) {
      for (const t of phaseDef.defaultTasks) {
        await executor
          .prepare(
            `INSERT INTO tasks (
              id, event_id, title, description, assignee, completed, due_date, due_time,
              link_url, source_note_id, phase, invited_people, created_by_id, created_by_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, '', '', '', NULL, ?, '', ?, ?, ?, ?)`
          )
          .run(
            `tsk_${crypto.randomUUID()}`,
            eventId,
            t.title,
            t.description,
            t.assignee,
            phaseDef.phase,
            createdById,
            createdByName,
            now,
            now
          );
      }
    }
  }

  await executor.prepare(`UPDATE events SET phases_initialized = 1 WHERE id = ?`).run(eventId);
}

export async function syncPastEventsStatus(): Promise<void> {
  const { dateStr, timeStr } = getBuenosAiresNowParts();
  const currentIsoMinute = `${dateStr}T${timeStr.slice(0, 5)}`;
  const rows = await appDb
    .prepare(
      `SELECT id, start_at, end_at FROM events WHERE status = 'en_proceso' AND manual_status_override = 0 AND deleted_at IS NULL`
    )
    .all<{ id: string; start_at: string; end_at: string }>();

  if (rows.length === 0) return;
  const now = nowIso();
  for (const r of rows) {
    const ref = (r.end_at || r.start_at || '').trim();
    if (!ref) continue;
    const isPast = ref.includes('T')
      ? ref.slice(0, 16) < currentIsoMinute
      : ref.slice(0, 10) < dateStr;
    if (isPast) {
      await appDb
        .prepare(`UPDATE events SET status = 'finalizado', updated_at = ? WHERE id = ? AND status = 'en_proceso' AND deleted_at IS NULL`)
        .run(now, r.id);
    }
  }
}

export async function recordChangeHistory(
  params: {
    tableName: string;
    recordId: string;
    eventId?: string | null;
    action: 'create' | 'update' | 'archive' | 'restore';
    actorId: string | null;
    actorName: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    rowVersion?: number | null;
  },
  executor: AppDbExecutor = appDb
): Promise<void> {
  const beforeObj = params.before || null;
  const afterObj = params.after || null;
  const changedFields: string[] = [];
  if (beforeObj && afterObj) {
    const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
    for (const k of keys) {
      if (k === 'password_hash' || k === 'token_hash') {
        if (beforeObj[k] !== afterObj[k]) changedFields.push(k);
        continue;
      }
      if (JSON.stringify(beforeObj[k]) !== JSON.stringify(afterObj[k])) {
        changedFields.push(k);
      }
    }
  }
  const redactSecrets = (obj: Record<string, unknown> | null) => {
    if (!obj) return null;
    const copy = { ...obj };
    if ('password_hash' in copy) {
      copy.password_hash = copy.password_hash ? '[REDACTED]' : null;
    }
    if ('token_hash' in copy) {
      copy.token_hash = copy.token_hash ? '[REDACTED]' : null;
    }
    return copy;
  };

  await executor
    .prepare(
      `INSERT INTO change_history (
        id, table_name, record_id, event_id, action, actor_id, actor_name,
        changed_fields_json, before_json, after_json, row_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `chg_${crypto.randomUUID()}`,
      params.tableName,
      params.recordId,
      params.eventId || null,
      params.action,
      params.actorId,
      (params.actorName || '').slice(0, 120),
      JSON.stringify(changedFields),
      beforeObj ? JSON.stringify(redactSecrets(beforeObj)) : null,
      afterObj ? JSON.stringify(redactSecrets(afterObj)) : null,
      params.rowVersion ?? null,
      nowIso()
    );
}

export async function archiveRecordBeforeDelete(
  params: {
    tableName: string;
    recordId: string;
    eventId?: string | null;
    label?: string;
    row: Record<string, unknown>;
    actorId: string | null;
    actorName: string;
  },
  executor: AppDbExecutor = appDb
): Promise<string> {
  if (!ARCHIVABLE_TABLES.has(params.tableName)) {
    throw new Error(`Tabla no habilitada para archivado seguro: ${params.tableName}`);
  }
  const trashId = `tr_${crypto.randomUUID()}`;
  const now = nowIso();
  await executor
    .prepare(
      `INSERT INTO deleted_records_trash (
        id, table_name, record_id, event_id, label, snapshot_json,
        deleted_by_id, deleted_by_name, deleted_at, restored_at, restored_by_id, restored_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`
    )
    .run(
      trashId,
      params.tableName,
      params.recordId,
      params.eventId || null,
      (params.label || '').slice(0, 200),
      JSON.stringify(params.row),
      params.actorId,
      (params.actorName || '').slice(0, 120),
      now
    );

  await recordChangeHistory(
    {
      tableName: params.tableName,
      recordId: params.recordId,
      eventId: params.eventId || null,
      action: 'archive',
      actorId: params.actorId,
      actorName: params.actorName,
      before: params.row,
      after: null,
    },
    executor
  );
  return trashId;
}

export async function listArchivedRecords(options?: {
  tableName?: string;
  includeRestored?: boolean;
  limit?: number;
}) {
  const limit = Math.min(200, Math.max(1, options?.limit || 80));
  const clauses: string[] = [];
  const params: DbParamValue[] = [];
  if (options?.tableName && ARCHIVABLE_TABLES.has(options.tableName)) {
    clauses.push('table_name = ?');
    params.push(options.tableName);
  }
  if (!options?.includeRestored) {
    clauses.push('restored_at IS NULL');
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return appDb
    .prepare(
      `SELECT id, table_name, record_id, event_id, label, deleted_by_id, deleted_by_name, deleted_at, restored_at, restored_by_name
       FROM deleted_records_trash
       ${whereSql}
       ORDER BY deleted_at DESC
       LIMIT ?`
    )
    .all(...params, limit);
}

export interface RestoreLinkConflict {
  recordId: string;
  reason: string;
  currentTargetId?: string | null;
}

export async function restoreArchivedRecord(
  trashId: string,
  actorId: string | null,
  actorName: string
): Promise<{
  tableName: string;
  recordId: string;
  alreadyRestored: boolean;
  restoredLinksCount: number;
  conflicts: RestoreLinkConflict[];
}> {
  return appDb.withTransaction(async (tx) => {
    const entry = await tx
      .prepare(`SELECT * FROM deleted_records_trash WHERE id = ?`)
      .get<{
        id: string;
        table_name: string;
        record_id: string;
        event_id: string | null;
        snapshot_json: string;
        restored_at: string | null;
      }>(trashId);
    if (!entry) {
      throw new Error('Registro archivado no encontrado.');
    }
    if (entry.restored_at) {
      return {
        tableName: entry.table_name,
        recordId: entry.record_id,
        alreadyRestored: true,
        restoredLinksCount: 0,
        conflicts: [],
      };
    }
    if (!ARCHIVABLE_TABLES.has(entry.table_name)) {
      throw new Error('Tabla no permitida para restauración.');
    }

    const tableName = assertSafeIdentifier(entry.table_name, 'tabla');
    const snapshot =
      typeof entry.snapshot_json === 'string'
        ? (JSON.parse(entry.snapshot_json) as Record<string, unknown>)
        : (entry.snapshot_json as unknown as Record<string, unknown>);
    const now = nowIso();

    const effectiveSnapshot: Record<string, unknown> = { ...snapshot };
    if (tableName === 'guests') {
      if (typeof effectiveSnapshot.table_id === 'string' && effectiveSnapshot.table_id) {
        const activeTable = await tx
          .prepare(`SELECT id FROM tables_seating WHERE id = ? AND deleted_at IS NULL`)
          .get<{ id: string }>(effectiveSnapshot.table_id);
        if (!activeTable) {
          effectiveSnapshot.table_id = null;
        }
      }
      if (typeof effectiveSnapshot.primary_guest_id === 'string' && effectiveSnapshot.primary_guest_id) {
        const activePrimary = await tx
          .prepare(`SELECT id FROM guests WHERE id = ? AND deleted_at IS NULL`)
          .get<{ id: string }>(effectiveSnapshot.primary_guest_id);
        if (!activePrimary) {
          effectiveSnapshot.primary_guest_id = null;
          effectiveSnapshot.is_companion = 0;
        }
      }
    }

    if (tx.backend === 'postgres') {
      // En PostgreSQL los registros se archivan con eliminación lógica (`deleted_at`).
      const validCols = await tx.getTableColumns(tableName);
      const hasRowVersion = validCols.includes('row_version');
      const setVersion = hasRowVersion ? ', row_version = row_version + 1' : '';
      let extraGuestReset = '';
      if (tableName === 'guests') {
        if (effectiveSnapshot.table_id === null && snapshot.table_id) {
          extraGuestReset += ', table_id = NULL';
        }
        if (effectiveSnapshot.primary_guest_id === null && snapshot.primary_guest_id) {
          extraGuestReset += ', primary_guest_id = NULL, is_companion = 0';
        }
      }
      const restoreRes = await tx
        .prepare(
          `UPDATE ${tableName}
           SET deleted_at = NULL, deleted_by_id = NULL, deleted_by_name = NULL${extraGuestReset}${setVersion}
           WHERE id = ? AND deleted_at IS NOT NULL`
        )
        .run(entry.record_id);
      if (restoreRes.changes === 0) {
        throw new Error(
          'Ya existe un registro activo con el mismo identificador o no fue encontrado en la base. No se sobrescribió ningún dato reciente.'
        );
      }
    } else {
      const validCols = await tx.getTableColumns(tableName);
      const presentCols = validCols.filter((c) => Object.prototype.hasOwnProperty.call(effectiveSnapshot, c));
      if (presentCols.length === 0) {
        throw new Error('El snapshot archivado no contiene columnas válidas.');
      }
      const placeholders = presentCols.map(() => '?').join(', ');
      const colSql = presentCols.map((c) => `"${c}"`).join(', ');
      const values = presentCols.map((c) => {
        const val = effectiveSnapshot[c];
        return val === undefined ? null : (val as DbParamValue);
      });
      const inserted = await tx
        .prepare(`INSERT OR IGNORE INTO ${tableName} (${colSql}) VALUES (${placeholders})`)
        .run(...values);
      if (inserted.changes === 0) {
        throw new Error(
          'Ya existe un registro activo con el mismo identificador. No se sobrescribió para proteger datos más recientes.'
        );
      }
    }

    let restoredLinksCount = 0;
    const conflicts: RestoreLinkConflict[] = [];
    const rawLinks = snapshot.__restorationLinks as
      | {
          type?: string;
          tableId?: string;
          primaryGuestId?: string;
          items?: Array<Record<string, unknown>>;
        }
      | undefined;

    if (rawLinks && Array.isArray(rawLinks.items)) {
      if (rawLinks.type === 'table_guests' && rawLinks.tableId) {
        for (const item of rawLinks.items) {
          const guestId = typeof item.id === 'string' ? item.id : '';
          if (!guestId) continue;
          const currentGuest = await tx
            .prepare(`SELECT id, table_id, deleted_at FROM guests WHERE id = ?`)
            .get<{ id: string; table_id: string | null; deleted_at: string | null }>(guestId);
          if (!currentGuest || currentGuest.deleted_at) {
            conflicts.push({
              recordId: guestId,
              reason: 'guest_deleted_or_missing',
              currentTargetId: null,
            });
            continue;
          }
          if (currentGuest.table_id && currentGuest.table_id !== rawLinks.tableId) {
            conflicts.push({
              recordId: guestId,
              reason: 'guest_reassigned_to_another_table',
              currentTargetId: currentGuest.table_id,
            });
            continue;
          }
          if (!currentGuest.table_id) {
            const linkUpd = await tx
              .prepare(
                `UPDATE guests
                 SET table_id = ?, row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND table_id IS NULL AND deleted_at IS NULL`
              )
              .run(rawLinks.tableId, now, guestId);
            if (linkUpd.changes === 1) {
              restoredLinksCount += 1;
            }
          }
        }
      } else if (rawLinks.type === 'guest_companions' && rawLinks.primaryGuestId) {
        for (const item of rawLinks.items) {
          const compId = typeof item.id === 'string' ? item.id : '';
          if (!compId) continue;
          const currentComp = await tx
            .prepare(`SELECT id, primary_guest_id, is_companion, deleted_at FROM guests WHERE id = ?`)
            .get<{
              id: string;
              primary_guest_id: string | null;
              is_companion: number;
              deleted_at: string | null;
            }>(compId);
          if (!currentComp || currentComp.deleted_at) {
            conflicts.push({
              recordId: compId,
              reason: 'companion_deleted_or_missing',
              currentTargetId: null,
            });
            continue;
          }
          if (currentComp.primary_guest_id && currentComp.primary_guest_id !== rawLinks.primaryGuestId) {
            conflicts.push({
              recordId: compId,
              reason: 'companion_reassigned_to_another_primary',
              currentTargetId: currentComp.primary_guest_id,
            });
            continue;
          }
          if (!currentComp.primary_guest_id) {
            const linkUpd = await tx
              .prepare(
                `UPDATE guests
                 SET primary_guest_id = ?, is_companion = 1, companion_relation = ?, companion_relation_other = ?,
                     row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND primary_guest_id IS NULL AND deleted_at IS NULL`
              )
              .run(
                rawLinks.primaryGuestId,
                String(item.companion_relation || ''),
                String(item.companion_relation_other || ''),
                now,
                compId
              );
            if (linkUpd.changes === 1) {
              restoredLinksCount += 1;
            }
          }
        }
      }
    }

    await tx
      .prepare(
        `UPDATE deleted_records_trash
         SET restored_at = ?, restored_by_id = ?, restored_by_name = ?
         WHERE id = ?`
      )
      .run(now, actorId, (actorName || '').slice(0, 120), trashId);

    const historyAfter = {
      ...snapshot,
      restoredLinksCount,
      restorationConflicts: conflicts,
    };
    await recordChangeHistory(
      {
        tableName,
        recordId: entry.record_id,
        eventId: entry.event_id,
        action: 'restore',
        actorId,
        actorName,
        before: null,
        after: historyAfter,
      },
      tx
    );

    return {
      tableName,
      recordId: entry.record_id,
      alreadyRestored: false,
      restoredLinksCount,
      conflicts,
    };
  });
}

export async function listChangeHistory(options?: {
  tableName?: string;
  recordId?: string;
  eventId?: string;
  limit?: number;
}) {
  const limit = Math.min(200, Math.max(1, options?.limit || 80));
  const clauses: string[] = [];
  const params: DbParamValue[] = [];
  if (options?.tableName) {
    clauses.push('table_name = ?');
    params.push(options.tableName);
  }
  if (options?.recordId) {
    clauses.push('record_id = ?');
    params.push(options.recordId);
  }
  if (options?.eventId) {
    clauses.push('event_id = ?');
    params.push(options.eventId);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return appDb
    .prepare(
      `SELECT id, table_name, record_id, event_id, action, actor_id, actor_name,
              changed_fields_json, row_version, created_at
       FROM change_history
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params, limit);
}

export interface DatabaseBackupPayload {
  version: number;
  exportedAt: string;
  checksum: string;
  manifest?: BackupManifest;
  tables: Record<string, Record<string, unknown>[]>;
}

function computeTablesChecksum(tables: Record<string, Record<string, unknown>[]>): string {
  return crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
}

export function verifyBackupPayloadIntegrity(payload: DatabaseBackupPayload): boolean {
  const report = validateBackupPayloadStructure(payload);
  if (!report.ok) return false;
  const backupUsers = Array.isArray(payload.tables.users) ? payload.tables.users : [];
  return backupUsers.length > 0;
}

function writeHistoryBackupSnapshot(payload: DatabaseBackupPayload, prefix = 'auto'): void {
  if (isPostgresBackend()) return;
  try {
    const historyDir = path.join(getBackupsDirPath(), 'history');
    if (!fs.existsSync(historyDir)) fs.mkdirSync(historyDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(historyDir, `arpilar-${prefix}-${stamp}.json`);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, filePath);

    if (prefix === 'auto') {
      const autoFiles = fs
        .readdirSync(historyDir)
        .filter((f) => f.startsWith('arpilar-auto-') && f.endsWith('.json'))
        .sort();
      while (autoFiles.length > MAX_BACKUP_HISTORY_FILES) {
        const oldest = autoFiles.shift();
        if (oldest) fs.unlinkSync(path.join(historyDir, oldest));
      }
    }
  } catch (err) {
    console.warn('[Backup] No se pudo guardar copia histórica local:', err);
  }
}

export async function exportDatabaseBackupPayload(): Promise<DatabaseBackupPayload> {
  return appDb.withSnapshotTransaction(async (tx) => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    const manifestTables: Record<string, BackupTableManifestEntry> = {};

    // Inspección de columnas y tipos en la misma instantánea
    const columnsByTable = new Map<string, { name: string; type: string }[]>();
    const pgSelectPriv = new Map<string, boolean>();
    let schemaVersion = '0001_initial_schema';

    if (tx.backend === 'postgres') {
      const colRows = await tx
        .prepare(
          `SELECT table_name, column_name, data_type
           FROM information_schema.columns
           WHERE table_schema = 'public'
           ORDER BY table_name, ordinal_position ASC`
        )
        .all<{ table_name: string; column_name: string; data_type: string }>();
      for (const c of colRows) {
        if (!columnsByTable.has(c.table_name)) columnsByTable.set(c.table_name, []);
        columnsByTable.get(c.table_name)!.push({ name: c.column_name, type: c.data_type });
      }

      const privRows = await tx
        .prepare(
          `SELECT table_name, has_table_privilege(current_user, format('public.%I', table_name), 'SELECT') AS can_select
           FROM information_schema.tables
           WHERE table_schema = 'public'`
        )
        .all<{ table_name: string; can_select: boolean }>();
      for (const p of privRows) {
        pgSelectPriv.set(p.table_name, Boolean(p.can_select));
      }

      const latestMig = await tx
        .prepare(`SELECT version FROM schema_migrations ORDER BY applied_at DESC, version DESC LIMIT 1`)
        .get<{ version: string }>();
      if (latestMig?.version) {
        schemaVersion = latestMig.version;
      }
    } else {
      for (const tableName of BACKUP_TABLE_ORDER) {
        const infoRows = await tx
          .prepare(`PRAGMA table_info(${tableName})`)
          .all<{ name: string; type: string }>();
        columnsByTable.set(
          tableName,
          infoRows.map((c) => ({ name: c.name, type: c.type || 'TEXT' }))
        );
      }
    }

    let populatedTablesCount = 0;
    let emptyTablesCount = 0;
    let totalRows = 0;

    for (const tableName of BACKUP_TABLE_ORDER) {
      const tableCols = columnsByTable.get(tableName) || [];
      if (tableCols.length === 0) {
        throw new Error(
          `[Backup Abortado] La tabla esperada "${tableName}" no existe en el esquema de la base.`
        );
      }
      if (tx.backend === 'postgres' && pgSelectPriv.get(tableName) === false) {
        throw new Error(
          `[Backup Abortado] El rol actual no tiene permiso SELECT sobre la tabla "${tableName}".`
        );
      }

      // Nunca ocultar errores de lectura: si falla una tabla, se aborta toda la exportación.
      const rows = await tx.prepare(`SELECT * FROM ${tableName}`).all<Record<string, unknown>>();
      tables[tableName] = rows;
      totalRows += rows.length;
      const status = rows.length === 0 ? 'empty' : 'populated';
      if (status === 'populated') populatedTablesCount += 1;
      else emptyTablesCount += 1;

      manifestTables[tableName] = {
        tableName,
        readable: true,
        status,
        rowCount: rows.length,
        columns: tableCols,
        ...(tx.backend === 'postgres' ? { privileges: { select: true } } : {}),
      };
    }

    // Verificaciones referenciales sobre la misma instantánea consistente
    const orphanCount = async (sql: string): Promise<number> => {
      const r = await tx.prepare(sql).get<{ c: number | string }>();
      return Number(r?.c || 0);
    };
    const [
      orphanGuestsEventCount,
      orphanCompanionsCount,
      orphanFilesEventCount,
      orphanCateringFilesEventCount,
      orphanTablesEventCount,
      orphanTasksEventCount,
      orphanAssignmentsEventCount,
    ] = await Promise.all([
      orphanCount(`SELECT COUNT(*) AS c FROM guests g WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = g.event_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM guests g WHERE g.primary_guest_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM guests p WHERE p.id = g.primary_guest_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM uploaded_files f WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = f.event_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM catering_subfolder_files f WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = f.event_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM tables_seating t WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = t.event_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM tasks t WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = t.event_id)`),
      orphanCount(`SELECT COUNT(*) AS c FROM event_assignments a WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = a.event_id)`),
    ]);

    const integrityChecks: BackupIntegrityChecks = {
      singleSnapshot: true,
      connectionEngine: tx.backend,
      schemaMigrationsTrackedSeparately: true,
      referentialChecks: {
        orphanGuestsEventCount,
        orphanCompanionsCount,
        orphanFilesEventCount,
        orphanCateringFilesEventCount,
        orphanTablesEventCount,
        orphanTasksEventCount,
        orphanAssignmentsEventCount,
        ok:
          orphanGuestsEventCount === 0 &&
          orphanCompanionsCount === 0 &&
          orphanFilesEventCount === 0 &&
          orphanCateringFilesEventCount === 0 &&
          orphanTablesEventCount === 0 &&
          orphanTasksEventCount === 0 &&
          orphanAssignmentsEventCount === 0,
      },
    };

    const manifest: BackupManifest = {
      schemaVersion,
      expectedTablesCount: BACKUP_TABLE_ORDER.length,
      legacyTablesCount: LEGACY_31_TABLES.length,
      exportedTablesCount: Object.keys(tables).length,
      populatedTablesCount,
      emptyTablesCount,
      totalRows,
      tables: manifestTables,
      integrityChecks,
    };

    const payload: DatabaseBackupPayload = {
      version: 2,
      exportedAt: nowIso(),
      checksum: computeTablesChecksum(tables),
      manifest,
      tables,
    };

    assertValidBackupPayload(payload);
    return payload;
  });
}

let lastHistorySnapshotAtMs = 0;

export async function saveDatabaseBackupSync(options?: {
  forceHistory?: boolean;
  historyPrefix?: string;
}): Promise<boolean> {
  if (isPostgresBackend()) {
    // En Cloud SQL PostgreSQL los respaldos automáticos y PITR son gestionados por la base externa.
    return false;
  }
  try {
    const userRow = await appDb.prepare(`SELECT COUNT(*) as c FROM users`).get<{ c: number | string }>();
    if (Number(userRow?.c || 0) === 0) return false;
    const payload = await exportDatabaseBackupPayload();
    if (!verifyBackupPayloadIntegrity(payload)) {
      console.warn('[Backup] Respaldo abortado: falló la verificación de integridad. Se conserva el último respaldo válido.');
      return false;
    }
    const backupsDir = getBackupsDirPath();
    if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
    const latestPath = path.join(backupsDir, 'arpilar-backup-latest.json');
    const tmpJson = `${latestPath}.tmp`;
    fs.writeFileSync(tmpJson, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpJson, latestPath);

    const nowMs = Date.now();
    if (options?.forceHistory || nowMs - lastHistorySnapshotAtMs > 10 * 60 * 1000) {
      writeHistoryBackupSnapshot(payload, options?.historyPrefix || 'auto');
      lastHistorySnapshotAtMs = nowMs;
    }

    const dbFile = getSqliteFilePath();
    if (fs.existsSync(dbFile)) {
      const snapPath = path.join(backupsDir, 'arpilar-snapshot.db');
      const tmpDb = `${snapPath}.tmp`;
      fs.copyFileSync(dbFile, tmpDb);
      fs.renameSync(tmpDb, snapPath);
    }
    return true;
  } catch (err) {
    console.warn('[Backup] No se pudo guardar respaldo automático; último respaldo válido preservado:', err);
    return false;
  }
}

let backupDebounceTimer: ReturnType<typeof setTimeout> | null = null;
export function scheduleDatabaseBackup(): void {
  if (isPostgresBackend()) return;
  if (backupDebounceTimer) {
    clearTimeout(backupDebounceTimer);
  }
  backupDebounceTimer = setTimeout(() => {
    backupDebounceTimer = null;
    void saveDatabaseBackupSync();
  }, 800);
  if (typeof backupDebounceTimer.unref === 'function') {
    backupDebounceTimer.unref();
  }
}

let localRestoreInProgress = false;

export async function restoreDatabaseBackupFromPayload(
  payload: DatabaseBackupPayload,
  options: { onlyIfEmpty?: boolean } = {}
): Promise<{ restoredUsers: number; restoredEvents: number }> {
  assertValidBackupPayload(payload);
  const backupUsers = Array.isArray(payload.tables.users) ? payload.tables.users : [];
  if (backupUsers.length === 0) {
    throw new Error('El respaldo no contiene usuarios.');
  }

  if (isPostgresBackend()) {
    const adapter = getActivePostgresAdapter();
    if (!adapter) {
      throw new Error('No hay conexión activa a PostgreSQL para importar el respaldo.');
    }
    const result = await importBackupToPostgres(adapter.pool, payload, {
      expectedEnvironment: resolveAppEnvironment(),
    });
    return {
      restoredUsers: result.verifiedRowCounts.users || 0,
      restoredEvents: result.verifiedRowCounts.events || 0,
    };
  }

  if (localRestoreInProgress) {
    throw new Error('Ya hay una restauración en curso. No se permiten restauraciones en paralelo.');
  }
  localRestoreInProgress = true;
  try {
    if (options.onlyIfEmpty) {
      const currentRow = await appDb.prepare(`SELECT COUNT(*) as c FROM users`).get<{ c: number | string }>();
      if (Number(currentRow?.c || 0) > 0) {
        return { restoredUsers: 0, restoredEvents: 0 };
      }
    } else {
      await saveDatabaseBackupSync({ forceHistory: true, historyPrefix: 'pre-restore' });
    }

    await appDb.setForeignKeysEnabled(false);
    try {
      await appDb.withTransaction(async (tx) => {
        const validColsByTable = new Map<string, Set<string>>();
        for (const tableName of BACKUP_TABLE_ORDER) {
          validColsByTable.set(tableName, new Set(await tx.getTableColumns(tableName)));
        }
        assertValidBackupPayload(payload, { destinationColsByTable: validColsByTable });

        for (const tableName of [...BACKUP_TABLE_ORDER].reverse()) {
          await tx.exec(`DELETE FROM ${tableName};`);
        }

        for (const tableName of BACKUP_TABLE_ORDER) {
          const rows = payload.tables[tableName];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          const validCols = validColsByTable.get(tableName);
          if (!validCols || validCols.size === 0) {
            throw new Error(`La tabla "${tableName}" no existe en la base destino. Restauración abortada.`);
          }

          const orderedRows =
            tableName === 'guests'
              ? [
                  ...rows.filter((r) => !(r as Record<string, unknown>)?.primary_guest_id),
                  ...rows.filter((r) => Boolean((r as Record<string, unknown>)?.primary_guest_id)),
                ]
              : rows;

          for (const row of orderedRows) {
            if (!row || typeof row !== 'object') {
              throw new Error(`Registro inválido en tabla "${tableName}". Restauración abortada.`);
            }
            const presentCols = Object.keys(row).filter((c) => validCols.has(c));
            if (presentCols.length === 0) {
              throw new Error(`Fila sin columnas válidas en tabla "${tableName}". Restauración abortada.`);
            }
            const placeholders = presentCols.map(() => '?').join(', ');
            const colSql = presentCols.map((c) => `"${c}"`).join(', ');
            const values = presentCols.map((c) => {
              const val = (row as Record<string, unknown>)[c];
              return val === undefined ? null : (val as DbParamValue);
            });
            await tx
              .prepare(`INSERT OR REPLACE INTO ${tableName} (${colSql}) VALUES (${placeholders})`)
              .run(...values);
          }

          const countRow = await tx
            .prepare(`SELECT COUNT(*) as c FROM ${tableName}`)
            .get<{ c: number | string }>();
          if (Number(countRow?.c || 0) !== orderedRows.length) {
            throw new Error(
              `Paridad fallida al restaurar "${tableName}": esperado=${orderedRows.length}, restaurado=${Number(countRow?.c || 0)}. Transacción revertida.`
            );
          }
        }

        const fkViolations = await tx.prepare(`PRAGMA foreign_key_check`).all<Record<string, unknown>>();
        if (fkViolations.length > 0) {
          throw new Error(
            `El respaldo contiene relaciones rotas o referencias huérfanas (${fkViolations.length} inconsistencias FK). Restauración abortada para proteger la base.`
          );
        }
      });
    } finally {
      await appDb.setForeignKeysEnabled(true);
    }

    const usersRow = await appDb.prepare(`SELECT COUNT(*) as c FROM users`).get<{ c: number | string }>();
    const eventsRow = await appDb.prepare(`SELECT COUNT(*) as c FROM events`).get<{ c: number | string }>();
    await saveDatabaseBackupSync({ forceHistory: true, historyPrefix: 'post-restore' });
    return {
      restoredUsers: Number(usersRow?.c || 0),
      restoredEvents: Number(eventsRow?.c || 0),
    };
  } finally {
    localRestoreInProgress = false;
  }
}

export async function restoreDatabaseBackupIfEmpty(): Promise<void> {
  if (isPostgresBackend()) return;
  try {
    const userRow = await appDb.prepare(`SELECT COUNT(*) as c FROM users`).get<{ c: number | string }>();
    if (Number(userRow?.c || 0) > 0) {
      await saveDatabaseBackupSync();
      return;
    }

    const backupsDir = getBackupsDirPath();
    const latestPath = path.join(backupsDir, 'arpilar-backup-latest.json');
    const historyDir = path.join(backupsDir, 'history');
    const candidates: string[] = [];
    if (fs.existsSync(latestPath)) candidates.push(latestPath);
    if (fs.existsSync(historyDir)) {
      const hist = fs
        .readdirSync(historyDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .reverse()
        .map((f) => path.join(historyDir, f));
      candidates.push(...hist);
    }

    for (const candidatePath of candidates) {
      try {
        const raw = fs.readFileSync(candidatePath, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseBackupPayload;
        if (!verifyBackupPayloadIntegrity(parsed)) continue;
        const res = await restoreDatabaseBackupFromPayload(parsed, { onlyIfEmpty: true });
        if (res.restoredUsers > 0) {
          console.log(
            `[Backup] Base restaurada automáticamente desde respaldo local (${res.restoredUsers} usuarios, ${res.restoredEvents} eventos).`
          );
          return;
        }
      } catch (innerErr) {
        console.warn(`[Backup] No se pudo leer ${path.basename(candidatePath)}:`, innerErr);
      }
    }
  } catch (err) {
    console.warn('[Backup] Error al verificar o restaurar respaldo automático:', err);
  }
}

export interface MaintenanceState {
  enabled: boolean;
  message: string;
  updatedBy: string;
  updatedAt: string;
}

export async function getMaintenanceState(): Promise<MaintenanceState> {
  const modeRow = await appDb
    .prepare(`SELECT value, updated_by, updated_at FROM app_settings WHERE key = ?`)
    .get<{ value: string; updated_by: string; updated_at: string }>('maintenance_mode');
  const msgRow = await appDb
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get<{ value: string }>('maintenance_message');
  return {
    enabled: modeRow?.value === '1',
    message: (msgRow?.value || '').trim(),
    updatedBy: modeRow?.updated_by || '',
    updatedAt: modeRow?.updated_at || '',
  };
}

export async function setMaintenanceState(
  enabled: boolean,
  updatedBy: string,
  message?: string
): Promise<MaintenanceState> {
  const now = nowIso();
  const cleanBy = (updatedBy || 'Administración').trim().slice(0, 120);
  await appDb
    .prepare(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
    .run('maintenance_mode', enabled ? '1' : '0', cleanBy, now);

  if (typeof message === 'string') {
    const cleanMsg = message.trim().slice(0, 300);
    await appDb
      .prepare(
        `INSERT INTO app_settings (key, value, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      )
      .run('maintenance_message', cleanMsg, cleanBy, now);
  }

  return getMaintenanceState();
}

export const DEMO_PLANNER_ID = 'usr_demo_planner';
export const DEMO_COUPLE_ID = 'usr_demo_couple';
export const DEMO_EVENT_ID = 'evt_demo_01';

export interface DemoPlannerStatusResult {
  exists: boolean;
  planner: {
    id: string;
    username: string;
    displayName: string;
    phone: string;
    email: string;
    plannerColor: string;
    active: boolean;
  } | null;
  event: {
    id: string;
    code: string;
    name: string;
    startAt: string;
    venueName: string;
    venueArea: string;
  } | null;
}

export async function getDemoPlannerStatus(): Promise<DemoPlannerStatusResult> {
  const planner = await appDb
    .prepare(
      `SELECT id, username, display_name, phone, email, planner_color, active
       FROM users WHERE id = ? AND role = 'planner' AND deleted_at IS NULL`
    )
    .get<{
      id: string;
      username: string;
      display_name: string;
      phone: string;
      email: string;
      planner_color: string;
      active: number;
    }>(DEMO_PLANNER_ID);

  const event = await appDb
    .prepare(
      `SELECT id, code, name, start_at, venue_name, venue_area
       FROM events WHERE id = ? AND deleted_at IS NULL`
    )
    .get<{
      id: string;
      code: string;
      name: string;
      start_at: string;
      venue_name: string;
      venue_area: string;
    }>(DEMO_EVENT_ID);

  return {
    exists: Boolean(planner),
    planner: planner
      ? {
          id: planner.id,
          username: planner.username,
          displayName: planner.display_name,
          phone: planner.phone,
          email: planner.email,
          plannerColor: planner.planner_color,
          active: planner.active === 1,
        }
      : null,
    event: event
      ? {
          id: event.id,
          code: event.code,
          name: event.name,
          startAt: event.start_at,
          venueName: event.venue_name,
          venueArea: event.venue_area,
        }
      : null,
  };
}

export async function createOrRefreshDemoPlannerProfile(
  adminId: string,
  adminDisplayName: string
): Promise<DemoPlannerStatusResult & { credentials: { username: string; password: string } }> {
  if (isPostgresBackend() && resolveAppEnvironment() === 'production') {
    throw new Error('La creación de datos de demostración está prohibida en producción.');
  }
  await seedInitialCatalogs();

  const password = `Arpilar-${crypto.randomBytes(3).toString('hex')}`;
  const passwordHash = await hashPasswordAsync(password);
  const now = nowIso();

  const existingEvent = await appDb
    .prepare(`SELECT code FROM events WHERE id = ?`)
    .get<{ code: string }>(DEMO_EVENT_ID);
  const eventCode = existingEvent?.code || (await reserveNextWeddingCode());

  const futureDate = (daysFromNow: number): string => {
    const d = new Date(Date.now() + daysFromNow * 86400 * 1000);
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(d);
  };
  const weddingDay = futureDate(45);
  const weddingNextDay = futureDate(46);
  const visitDay = futureDate(7);
  const tastingDay = futureDate(14);
  const task1Due = futureDate(10);
  const task2Due = futureDate(18);
  const task3Due = futureDate(-3);

  const venue =
    (await appDb
      .prepare(`SELECT id, name, location_text FROM venues WHERE id = 'venue_finca_madero' AND deleted_at IS NULL`)
      .get<{ id: string; name: string; location_text: string }>()) ||
    (await appDb
      .prepare(`SELECT id, name, location_text FROM venues WHERE deleted_at IS NULL LIMIT 1`)
      .get<{ id: string; name: string; location_text: string }>());

  let plannerUsername = 'camila.prueba';
  const usernameTaken = await appDb
    .prepare(`SELECT id FROM users WHERE username = ? AND id != ?`)
    .get(plannerUsername, DEMO_PLANNER_ID);
  if (usernameTaken) {
    plannerUsername = `camila.prueba.${crypto.randomBytes(2).toString('hex')}`;
  }

  let coupleUsername = `${eventCode}sm`;
  const coupleTaken = await appDb
    .prepare(`SELECT id FROM users WHERE username = ? AND id != ?`)
    .get(coupleUsername, DEMO_COUPLE_ID);
  if (coupleTaken) {
    coupleUsername = `${eventCode}sm.${crypto.randomBytes(2).toString('hex')}`;
  }

  await appDb.withTransaction(async (tx) => {
    await tx
      .prepare(`UPDATE user_sessions SET view_as_user_id = NULL WHERE view_as_user_id = ?`)
      .run(DEMO_PLANNER_ID);
    await tx.removeRecord({
      table: 'personal_calendar_tasks',
      whereSql: 'user_id = ?',
      whereParams: [DEMO_PLANNER_ID],
      actorId: adminId,
      actorName: adminDisplayName,
    });
    if (tx.backend === 'sqlite') {
      await tx
        .prepare(`DELETE FROM notifications WHERE recipient_user_id IN (?, ?)`)
        .run(DEMO_PLANNER_ID, DEMO_COUPLE_ID);
      await tx.prepare(`DELETE FROM events WHERE id = ?`).run(DEMO_EVENT_ID);
      await tx.prepare(`DELETE FROM users WHERE id IN (?, ?)`).run(DEMO_PLANNER_ID, DEMO_COUPLE_ID);
    }

    await tx
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version, created_at, updated_at)
         VALUES (?, ?, ?, 'planner', ?, ?, ?, '#6F7E60', 0, 1, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash, active = 1, deleted_at = NULL, updated_at = excluded.updated_at`
      )
      .run(
        DEMO_PLANNER_ID,
        plannerUsername,
        passwordHash,
        'Camila Vega (Prueba)',
        '+54 9 11 5555-0192',
        'camila.prueba@ejemplo-arpilar.com',
        now,
        now
      );

    await tx
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
         VALUES (?, ?, NULL, 'couple', 'Sofía & Martín (Prueba)', '', '', '#6B7B65', 0, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET username = excluded.username, deleted_at = NULL, updated_at = excluded.updated_at`
      )
      .run(DEMO_COUPLE_ID, coupleUsername, now, now);

    const venueArea = venue?.id === 'venue_finca_madero' ? 'Ombú' : '';
    const locationText = venue?.location_text
      ? venueArea
        ? `${venue.location_text} · ${venueArea}`
        : venue.location_text
      : '';

    await tx
      .prepare(
        `INSERT INTO events (
          id, code, name, partner1_name, partner2_name, event_type, custom_event_type,
          start_at, end_at, venue_id, venue_name, venue_area, location_text, expected_guests,
          planner_id, assigned_by_id, assigned_by_name, sales_executive, status, manual_status_override,
          revision, invitation_file_id, invitation_time_a_comer, invitation_time_despues,
          invitation_message, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, 'Sofía', 'Martín', 'casamiento', '', ?, ?, ?, ?, ?, ?, 160, ?, ?, ?, 'Sofi M', 'en_proceso', 0, 1, NULL, '19:00', '23:30', ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at`
      )
      .run(
        DEMO_EVENT_ID,
        eventCode,
        'Casamiento Sofía & Martín (Prueba)',
        `${weddingDay}T19:00`,
        `${weddingNextDay}T04:00`,
        venue?.id || null,
        venue?.name || 'Finca Madero',
        venueArea,
        locationText,
        DEMO_PLANNER_ID,
        adminId,
        adminDisplayName || 'Administración Arpilar',
        'Hola!! te invitamos a nuestro casamiento, confirma asistencia mediante este link',
        adminId,
        now,
        now
      );

    await tx
      .prepare(
        `INSERT INTO event_assignments (id, event_id, previous_planner_id, previous_planner_name, new_planner_id, new_planner_name, changed_by_id, changed_by_name, created_at)
         VALUES (?, ?, NULL, 'Sin asignar', ?, 'Camila Vega (Prueba)', ?, ?, ?)`
      )
      .run(`asg_demo_${crypto.randomUUID()}`, DEMO_EVENT_ID, DEMO_PLANNER_ID, adminId, adminDisplayName || 'Administración Arpilar', now);

    await tx
      .prepare(`INSERT OR IGNORE INTO event_user_access (event_id, user_id, created_at) VALUES (?, ?, ?)`)
      .run(DEMO_EVENT_ID, DEMO_COUPLE_ID, now);

    const t1 = 'tbl_demo_1';
    const t2 = 'tbl_demo_2';
    const t3 = 'tbl_demo_3';
    for (const [tid, tname, tsize, tcap] of [
      [t1, 'Mesa Principal', 'medium', 10],
      [t2, 'Mesa 2 · Familia', 'medium', 10],
      [t3, 'Mesa 3 · Amigos', 'large', 12],
    ] as const) {
      await tx
        .prepare(
          `INSERT OR IGNORE INTO tables_seating (id, event_id, name, size_type, capacity, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(tid, DEMO_EVENT_ID, tname, tsize, tcap, now);
    }

    const demoGuests: DbParamValue[][] = [
      ['g_demo_1', DEMO_EVENT_ID, 'Méndez', 'Sofía', normalizePersonName('Méndez', 'Sofía'), 'Novios', 1, 0, null, '', '', 'confirmed', 'none', '', '', 'sofia.mendez@ejemplo.com', '', t1, 'a_comer', 'adulto', 1, '+5491155551101', generateInviteToken(), now, now],
      ['g_demo_2', DEMO_EVENT_ID, 'Álvarez', 'Martín', normalizePersonName('Álvarez', 'Martín'), 'Novios', 1, 1, 'g_demo_1', 'Pareja', '', 'confirmed', 'none', '', '', 'martin.alvarez@ejemplo.com', '', t1, 'a_comer', 'adulto', 0, '+5491155551102', generateInviteToken(), now, now],
      ['g_demo_3', DEMO_EVENT_ID, 'Acosta', 'Luciana', normalizePersonName('Acosta', 'Luciana'), 'Familia Novia', 1, 0, null, '', '', 'confirmed', 'celiac', 'sealed', '', 'luciana.a@ejemplo.com', 'Menú celíaco sellado por favor.', t2, 'a_comer', 'adulto', 1, '+5491155551103', generateInviteToken(), now, now],
      ['g_demo_4', DEMO_EVENT_ID, 'Acosta', 'Tomás', normalizePersonName('Acosta', 'Tomás'), 'Familia Novia', 0, 1, 'g_demo_3', 'Familiar', '', 'confirmed', 'none', '', '', '', '', t2, 'a_comer', 'menor', 0, '', generateInviteToken(), now, now],
      ['g_demo_5', DEMO_EVENT_ID, 'Benítez', 'Joaquín', normalizePersonName('Benítez', 'Joaquín'), 'Amigos Facultad', 1, 0, null, '', '', 'confirmed', 'vegetarian', '', '', 'joaquin.b@ejemplo.com', '', t3, 'a_comer', 'adulto', 1, '+5491155551105', generateInviteToken(), now, now],
      ['g_demo_6', DEMO_EVENT_ID, 'Quiroga', 'Valeria', normalizePersonName('Quiroga', 'Valeria'), 'Amigos Facultad', 1, 0, null, '', '', 'pending', 'none', '', '', 'valeria.q@ejemplo.com', '', null, 'a_comer', 'adulto', 1, '+5491155551106', generateInviteToken(), null, now],
      ['g_demo_7', DEMO_EVENT_ID, 'Peralta', 'Diego', normalizePersonName('Peralta', 'Diego'), 'Trabajo', 1, 0, null, '', '', 'declined', 'none', '', '', 'diego.p@ejemplo.com', '¡Muchas felicidades!', null, 'a_comer', 'adulto', 0, '+5491155551107', generateInviteToken(), now, now],
      ['g_demo_8', DEMO_EVENT_ID, 'Suárez', 'Julieta', normalizePersonName('Suárez', 'Julieta'), 'Después de comer', 1, 0, null, '', '', 'confirmed', 'vegan', '', '', 'julieta.s@ejemplo.com', '', null, 'despues_de_comer', 'adulto', 1, '+5491155551108', generateInviteToken(), now, now],
    ];
    for (const g of demoGuests) {
      await tx
        .prepare(
          `INSERT OR IGNORE INTO guests (
            id, event_id, last_name, first_name, normalized_name, family_group,
            is_original_list, is_companion, primary_guest_id, companion_relation, companion_relation_other,
            rsvp_status, diet, celiac_mode, diet_other, email, comment, table_id, possible_duplicate,
            guest_segment, age_group, allowed_companions, whatsapp, invite_token, invitation_sent_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...g);
    }

    for (const evv of [
      ['evv_demo_1', DEMO_EVENT_ID, 'vendor_amb_estudiorea', 'Estudio Rea', 'Ambientadoras', 'contratado', 'Ceremonia exterior y 16 centros de mesa.', now],
      ['evv_demo_2', DEMO_EVENT_ID, 'vendor_dj_sarapura', 'Sarapura', 'DJs', 'confirmado', 'Sonido e iluminación pista principal.', now],
      ['evv_demo_3', DEMO_EVENT_ID, 'vendor_bar_barcode', 'Barcode', 'Barra', 'seleccionado', 'Barra libre 6 horas + tragos de recepción.', now],
    ] as const) {
      await tx
        .prepare(
          `INSERT OR IGNORE INTO event_vendors (id, event_id, vendor_id, name, category, status, notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...evv);
    }

    for (const sc of [
      ['sched_demo_1', DEMO_EVENT_ID, '19:00', '19:45', 'Recepción en galería', 'Camila Vega · Barcode', 'Tragos de bienvenida.', 'Camila Vega (Prueba)', now],
      ['sched_demo_2', DEMO_EVENT_ID, '20:00', '20:45', 'Ceremonia civil', 'Camila Vega · Estudio Rea', 'Arco floral en jardín.', 'Camila Vega (Prueba)', now],
      ['sched_demo_3', DEMO_EVENT_ID, '21:15', '23:00', 'Cena principal', 'Catering · Planner', 'Validar vianda celíaca sellada en Mesa 2.', 'Camila Vega (Prueba)', now],
      ['sched_demo_4', DEMO_EVENT_ID, '23:30', '04:00', 'Ingreso Después de comer y fiesta', 'DJ Sarapura · Barcode', 'Apertura de pista y barra.', 'Camila Vega (Prueba)', now],
    ] as const) {
      await tx
        .prepare(
          `INSERT OR IGNORE INTO event_schedule_items (id, event_id, start_time, end_time, title, responsible, notes, created_by_name, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...sc);
    }

    await tx
      .prepare(
        `INSERT OR IGNORE INTO notes (id, event_id, section, content, author_id, author_name, author_role, revision, created_at, updated_at)
         VALUES (?, ?, 'couple', ?, ?, 'Sofía & Martín (Prueba)', 'couple', 1, ?, ?)`
      )
      .run('note_demo_1', DEMO_EVENT_ID, 'Queremos ambientación cálida con velas y confirmar playlist de ingreso.', DEMO_COUPLE_ID, now, now);
    await tx
      .prepare(
        `INSERT OR IGNORE INTO notes (id, event_id, section, content, author_id, author_name, author_role, revision, created_at, updated_at)
         VALUES (?, ?, 'planner', ?, ?, 'Camila Vega (Prueba)', 'planner', 1, ?, ?)`
      )
      .run('note_demo_2', DEMO_EVENT_ID, 'Coordinado ingreso de ambientación 14:00 hs con el salón.', DEMO_PLANNER_ID, now, now);

    await tx
      .prepare(
        `INSERT OR IGNORE INTO calendar_entries (id, event_id, entry_type, title, start_at, end_at, all_day, description, meeting_url, location_text, maps_url, participants, created_by_id, updated_at)
         VALUES (?, ?, 'visita', 'Visita técnica al salón', ?, ?, 0, 'Recorrido previo con ambientadora.', '', ?, '', 'both', ?, ?)`
      )
      .run('cal_demo_1', DEMO_EVENT_ID, `${visitDay}T16:00`, `${visitDay}T17:30`, venue?.name || 'Finca Madero', DEMO_PLANNER_ID, now);
    await tx
      .prepare(
        `INSERT OR IGNORE INTO calendar_entries (id, event_id, entry_type, title, start_at, end_at, all_day, description, meeting_url, location_text, maps_url, participants, created_by_id, updated_at)
         VALUES (?, ?, 'degustacion', 'Degustación de menú', ?, ?, 0, 'Definición de platos principales y opciones especiales.', 'https://meet.google.com/arpilar-prueba', 'Oficina Arpilar', '', 'both', ?, ?)`
      )
      .run('cal_demo_2', DEMO_EVENT_ID, `${tastingDay}T19:00`, `${tastingDay}T20:30`, DEMO_PLANNER_ID, now);

    await tx
      .prepare(
        `INSERT OR IGNORE INTO personal_calendar_tasks (id, user_id, due_date, due_time, title, category, client_name, notes, completed, updated_at)
         VALUES (?, ?, ?, '11:00', 'Confirmar horario de armado con ambientadora', 'seguimiento', 'Sofía & Martín (Prueba)', 'Chequear acceso de proveedores.', 0, ?)`
      )
      .run('ptask_demo_1', DEMO_PLANNER_ID, visitDay, now);
    await tx
      .prepare(
        `INSERT OR IGNORE INTO personal_calendar_tasks (id, user_id, due_date, due_time, title, category, client_name, notes, completed, updated_at)
         VALUES (?, ?, ?, '15:00', 'Revisar planilla final de dietas especiales', 'reunion', 'Sofía & Martín (Prueba)', 'Validar viandas celíacas.', 0, ?)`
      )
      .run('ptask_demo_2', DEMO_PLANNER_ID, tastingDay, now);

    await tx
      .prepare(
        `INSERT OR IGNORE INTO event_production_sheets (event_id, general_comments, salon_head_table_type, drinks_bar_options, updated_by_name, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        DEMO_EVENT_ID,
        'Evento de prueba armado para verificar el panel de planner.',
        'Mesa principal imperial para 10 personas',
        'Barra clásica + tragos de autor en recepción',
        'Camila Vega (Prueba)',
        now
      );

    await seedDefaultEventTasks(DEMO_EVENT_ID, DEMO_PLANNER_ID, 'Camila Vega (Prueba)', tx);

    for (const tk of [
      ['task_demo_1', DEMO_EVENT_ID, 'Cerrar lista definitiva de invitados', 'Confirmar pendientes antes del cierre de catering.', 'planner', 0, task1Due, '12:00', null, 4, 'Sofía & Martín', DEMO_PLANNER_ID, 'Camila Vega (Prueba)', now, now],
      ['task_demo_2', DEMO_EVENT_ID, 'Enviar playlist final al DJ', 'Confirmar tema de ingreso y vals.', 'couple', 0, task2Due, '18:00', 'note_demo_1', 6, 'Sarapura', DEMO_COUPLE_ID, 'Sofía & Martín (Prueba)', now, now],
      ['task_demo_3', DEMO_EVENT_ID, 'Aprobar diseño de invitación', 'Validación inicial de textos y horario.', 'couple', 1, task3Due, '', null, 1, '', DEMO_COUPLE_ID, 'Sofía & Martín (Prueba)', now, now],
    ] as DbParamValue[][]) {
      await tx
        .prepare(
          `INSERT OR IGNORE INTO tasks (id, event_id, title, description, assignee, completed, due_date, due_time, link_url, source_note_id, phase, invited_people, created_by_id, created_by_name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...tk);
    }

    await tx
      .prepare(
        `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, link_id, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'invitados', '', NULL, ?)`
      )
      .run(
        `notif_demo_${crypto.randomUUID()}`,
        DEMO_PLANNER_ID,
        DEMO_EVENT_ID,
        'Nueva confirmación en Casamiento Sofía & Martín (Prueba)',
        'Luciana Acosta confirmó asistencia con dieta celíaca sellada.',
        now
      );
  });

  const status = await getDemoPlannerStatus();
  return {
    ...status,
    credentials: {
      username: plannerUsername,
      password,
    },
  };
}

export async function deleteDemoPlannerProfile(): Promise<{ removed: boolean }> {
  if (isPostgresBackend() && resolveAppEnvironment() === 'production') {
    throw new Error('No se permite eliminar perfiles en lote en producción.');
  }
  const existing = await appDb.prepare(`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL`).get(DEMO_PLANNER_ID);
  const existingEvent = await appDb.prepare(`SELECT id FROM events WHERE id = ? AND deleted_at IS NULL`).get(DEMO_EVENT_ID);
  if (!existing && !existingEvent) {
    return { removed: false };
  }
  await appDb.withTransaction(async (tx) => {
    await tx
      .prepare(`UPDATE user_sessions SET view_as_user_id = NULL WHERE view_as_user_id = ?`)
      .run(DEMO_PLANNER_ID);
    if (tx.backend === 'postgres') {
      await tx.removeRecord({ table: 'personal_calendar_tasks', whereSql: 'user_id = ?', whereParams: [DEMO_PLANNER_ID] });
      await tx.removeRecord({ table: 'events', whereSql: 'id = ?', whereParams: [DEMO_EVENT_ID] });
      await tx.removeRecord({ table: 'users', whereSql: 'id IN (?, ?)', whereParams: [DEMO_PLANNER_ID, DEMO_COUPLE_ID] });
    } else {
      await tx.prepare(`DELETE FROM personal_calendar_tasks WHERE user_id = ?`).run(DEMO_PLANNER_ID);
      await tx.prepare(`DELETE FROM notifications WHERE recipient_user_id IN (?, ?)`).run(DEMO_PLANNER_ID, DEMO_COUPLE_ID);
      await tx.prepare(`DELETE FROM events WHERE id = ?`).run(DEMO_EVENT_ID);
      await tx.prepare(`DELETE FROM users WHERE id IN (?, ?)`).run(DEMO_PLANNER_ID, DEMO_COUPLE_ID);
    }
  });
  return { removed: true };
}
