import crypto from 'node:crypto';
import pg from 'pg';
import {
  DatabaseUnavailableError,
  loadPostgresRuntimeConfig,
  PersistenceConfigError,
  resolveAppEnvironment,
  type PostgresRuntimeConfig,
} from './config.ts';
import { assertMigrationSafeOrThrow } from './migrations.ts';
import {
  assertValidBackupPayload,
  type BackupFormatKind,
  type BackupPayloadShape,
  CURRENT_34_TABLES,
} from './migrateFromBackup.ts';

const { Pool } = pg;

export class ConcurrencyConflictError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'CONCURRENCY_CONFLICT';
  public readonly currentRowVersion: number | null;

  constructor(message: string, currentRowVersion: number | null = null) {
    super(message);
    this.name = 'ConcurrencyConflictError';
    this.currentRowVersion = currentRowVersion;
  }
}

export interface PgQueryResult<T extends pg.QueryResultRow = pg.QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export interface PgQueryExecutor {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<PgQueryResult<T>>;
  get<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<T | null>;
  all<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
}

/**
 * Mapa completo de claves primarias para traducir INSERT OR REPLACE de forma segura.
 */
export const TABLE_PRIMARY_KEYS: Readonly<Record<string, readonly string[]>> = {
  schema_migrations: ['version'],
  app_settings: ['key'],
  counters: ['key'],
  users: ['id'],
  access_tokens: ['id'],
  user_sessions: ['id'],
  venues: ['id'],
  vendors: ['id'],
  events: ['id'],
  event_assignments: ['id'],
  event_user_access: ['event_id', 'user_id'],
  tables_seating: ['id'],
  guests: ['id'],
  rsvp_submissions: ['id'],
  uploaded_files: ['id'],
  event_vendors: ['id'],
  event_schedule_items: ['id'],
  event_layout_notes: ['id'],
  event_production_sheets: ['event_id'],
  catering_subfolders: ['id'],
  catering_subfolder_files: ['id'],
  notes: ['id'],
  event_phases: ['id'],
  tasks: ['id'],
  calendar_entries: ['id'],
  reminders: ['id'],
  notifications: ['id'],
  venue_visits: ['id'],
  personal_calendar_tasks: ['id'],
  executive_deals: ['id'],
  executive_deal_notes: ['id'],
  improvement_suggestions: ['id'],
  deleted_records_trash: ['id'],
  change_history: ['id'],
  audit_logs: ['id'],
};

/**
 * Orden respetando dependencias de claves foráneas (ON DELETE RESTRICT) para importación.
 */
export const BACKUP_IMPORT_ORDER: readonly string[] = [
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
];

const SOFT_DELETABLE_TABLES = new Set([
  'users',
  'venues',
  'vendors',
  'events',
  'tables_seating',
  'guests',
  'uploaded_files',
  'event_vendors',
  'event_schedule_items',
  'event_layout_notes',
  'catering_subfolder_files',
  'notes',
  'event_phases',
  'tasks',
  'calendar_entries',
  'venue_visits',
  'personal_calendar_tasks',
  'executive_deals',
  'executive_deal_notes',
]);

const ROW_VERSION_TABLES = new Set([
  'users',
  'venues',
  'vendors',
  'events',
  'tables_seating',
  'guests',
  'event_vendors',
  'event_schedule_items',
  'event_layout_notes',
  'event_production_sheets',
  'catering_subfolders',
  'notes',
  'event_phases',
  'tasks',
  'calendar_entries',
  'venue_visits',
  'personal_calendar_tasks',
  'executive_deals',
]);

const JSONB_COLUMNS = new Set([
  'snapshot_json',
  'changed_fields_json',
  'before_json',
  'after_json',
]);

const NULLABLE_TIMESTAMPTZ_COLUMNS = new Set([
  'used_at',
  'revoked_at',
  'deleted_at',
  'restored_at',
]);

const SAFE_IDENTIFIER_RE = /^[a-z_][a-z0-9_]*$/;

export function assertSafeIdentifier(identifier: string, label = 'identificador'): string {
  if (!SAFE_IDENTIFIER_RE.test(identifier)) {
    throw new Error(`Nombre de ${label} inválido: ${identifier}`);
  }
  return identifier;
}

export function redactSensitiveFields(row: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...row };
  if ('password_hash' in copy) {
    copy.password_hash = copy.password_hash ? '[REDACTED]' : null;
  }
  if ('token_hash' in copy) {
    copy.token_hash = copy.token_hash ? '[REDACTED]' : null;
  }
  return copy;
}

/**
 * Convierte placeholders `?` a `$1, $2, ...` ignorando literales entre comillas y comentarios SQL.
 */
export function convertQuestionPlaceholders(sql: string): string {
  let out = '';
  let paramIndex = 1;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Comentario de línea --
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }

    // Comentario de bloque /* ... */
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // Literal de string '...'
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Identificador "..."
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '?') {
      out += `$${paramIndex}`;
      paramIndex += 1;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Traduce sentencias SQLite habituales al dialecto PostgreSQL 16.
 * No ejecuta nada por sí sola; se usa desde el adaptador parametrizado.
 */
export function translateSqliteSqlToPostgres(sql: string): string {
  let translated = sql.trim();

  // Transacciones SQLite -> PostgreSQL
  translated = translated.replace(/^\s*BEGIN\s+IMMEDIATE\b/i, 'BEGIN');
  translated = translated.replace(/datetime\s*\(\s*'now'\s*\)/gi, 'NOW()');

  // INSERT OR IGNORE INTO ... -> INSERT INTO ... ON CONFLICT DO NOTHING
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(translated)) {
    const hasTrailingSemicolon = translated.endsWith(';');
    const body = hasTrailingSemicolon ? translated.slice(0, -1).trim() : translated;
    const replaced = body.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    translated = /\bON\s+CONFLICT\b/i.test(replaced)
      ? `${replaced}${hasTrailingSemicolon ? ';' : ''}`
      : `${replaced} ON CONFLICT DO NOTHING${hasTrailingSemicolon ? ';' : ''}`;
  }

  // INSERT OR REPLACE INTO table (col1, col2, ...) VALUES (...) -> ON CONFLICT (pk) DO UPDATE SET ...
  const replaceMatch = translated.match(
    /^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]+)\)\s*VALUES\s*([\s\S]+?)(;?)\s*$/i
  );
  if (replaceMatch) {
    const [, tableNameRaw, colsRaw, valuesExpr, semi] = replaceMatch;
    const tableName = tableNameRaw.toLowerCase();
    const pkCols = TABLE_PRIMARY_KEYS[tableName];
    if (!pkCols) {
      throw new Error(`No hay clave primaria registrada para traducir INSERT OR REPLACE en tabla ${tableName}`);
    }
    const cols = colsRaw.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const pkSet = new Set(pkCols);
    const updateCols = cols.filter((c) => !pkSet.has(c));
    const conflictClause =
      updateCols.length > 0
        ? `ON CONFLICT (${pkCols.join(', ')}) DO UPDATE SET ${updateCols
            .map((c) => `${c} = EXCLUDED.${c}`)
            .join(', ')}`
        : `ON CONFLICT (${pkCols.join(', ')}) DO NOTHING`;
    translated = `INSERT INTO ${tableName} (${cols.join(', ')}) VALUES ${valuesExpr} ${conflictClause}${semi}`;
  }

  return convertQuestionPlaceholders(translated);
}

/**
 * Construye una configuración estructurada de `pg.Pool` sin concatenar URLs.
 */
export function buildPgPoolConfig(config: PostgresRuntimeConfig): pg.PoolConfig {
  return {
    host: config.host,
    port: config.isUnixSocket ? undefined : config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    ssl: config.ssl ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== 'false' } : false,
    max: config.maxPoolSize,
    idleTimeoutMillis: config.idleTimeoutMs,
    connectionTimeoutMillis: config.connectionTimeoutMs,
    allowExitOnIdle: true,
    application_name: `arpilar-planner-${config.env}`,
  };
}

function wrapClient(client: pg.PoolClient | pg.Pool): PgQueryExecutor {
  const exec = async <T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params: unknown[] = []
  ): Promise<PgQueryResult<T>> => {
    const pgSql = translateSqliteSqlToPostgres(sql);
    try {
      const result = await client.query<T>(pgSql, params);
      return {
        rows: result.rows,
        rowCount: result.rowCount ?? result.rows.length,
      };
    } catch (err) {
      const pgErr = err as { code?: string; message?: string };
      // Errores de conectividad / caída de base -> fail-closed 503
      if (
        pgErr.code === 'ECONNREFUSED' ||
        pgErr.code === 'ETIMEDOUT' ||
        pgErr.code === '57P01' ||
        pgErr.code === '57P03' ||
        pgErr.code === '08006' ||
        pgErr.code === '08001'
      ) {
        throw new DatabaseUnavailableError(
          'La base de datos PostgreSQL no está disponible en este momento. Operación bloqueada de forma segura.',
          { cause: err }
        );
      }
      throw err;
    }
  };

  return {
    query: exec,
    async get<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
      const res = await exec<T>(sql, params);
      return res.rows[0] ?? null;
    },
    async all<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
      const res = await exec<T>(sql, params);
      return res.rows;
    },
    async run(sql: string, params: unknown[] = []) {
      const res = await exec(sql, params);
      return { rowCount: res.rowCount };
    },
  };
}

export interface ArchiveAndDeleteParams {
  tableName: string;
  recordId: string;
  eventId?: string | null;
  label?: string;
  actorId: string | null;
  actorName: string;
  /**
   * Para pruebas de integración o escenarios explícitos de rollback (ej. simular error al archivar).
   */
  beforeSoftDeleteHook?: (tx: PgQueryExecutor) => Promise<void>;
}

export interface ArchiveAndDeleteResult {
  archived: boolean;
  trashId: string | null;
  historyId: string | null;
  previousRow: Record<string, unknown> | null;
}

export interface RestoreFromTrashParams {
  trashId: string;
  actorId: string | null;
  actorName: string;
}

export interface UpdateWithConcurrencyParams {
  tableName: string;
  recordId: string;
  expectedRowVersion: number;
  updates: Record<string, unknown>;
  actorId: string | null;
  actorName: string;
  eventId?: string | null;
}

export class PostgresAdapter implements PgQueryExecutor {
  public readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  static fromEnv(): PostgresAdapter {
    const config = loadPostgresRuntimeConfig();
    return new PostgresAdapter(new Pool(buildPgPoolConfig(config)));
  }

  static fromPoolConfig(poolConfig: pg.PoolConfig): PostgresAdapter {
    return new PostgresAdapter(new Pool(poolConfig));
  }

  async query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params: unknown[] = []
  ): Promise<PgQueryResult<T>> {
    return wrapClient(this.pool).query<T>(sql, params);
  }

  async get<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | null> {
    return wrapClient(this.pool).get<T>(sql, params);
  }

  async all<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    return wrapClient(this.pool).all<T>(sql, params);
  }

  async run(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
    return wrapClient(this.pool).run(sql, params);
  }

  async withTransaction<T>(fn: (tx: PgQueryExecutor) => Promise<T>): Promise<T> {
    let client: pg.PoolClient;
    try {
      client = await this.pool.connect();
    } catch (err) {
      throw new DatabaseUnavailableError(
        'No se pudo establecer conexión con PostgreSQL. Operación bloqueada de forma segura.',
        { cause: err }
      );
    }

    const tx = wrapClient(client);
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback failure if socket died
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Ejecuta una lectura completa dentro de una única instantánea consistente (REPEATABLE READ READ ONLY)
   * sobre la misma conexión PostgreSQL. Nunca oculta errores de lectura.
   */
  async withSnapshotTransaction<T>(fn: (tx: PgQueryExecutor) => Promise<T>): Promise<T> {
    let client: pg.PoolClient;
    try {
      client = await this.pool.connect();
    } catch (err) {
      throw new DatabaseUnavailableError(
        'No se pudo establecer conexión con PostgreSQL para tomar una instantánea consistente.',
        { cause: err }
      );
    }

    const tx = wrapClient(client);
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Archiva el registro en `deleted_records_trash`, registra el evento en `change_history`
   * y marca eliminación lógica (`deleted_at`) TODO dentro de la misma transacción atómica.
   * Compatible con el rol restringido `arpilar_app` (no requiere permiso DELETE).
   */
  async archiveAndDeleteInTransaction(
    params: ArchiveAndDeleteParams
  ): Promise<ArchiveAndDeleteResult> {
    const tableName = assertSafeIdentifier(params.tableName, 'tabla');
    if (!SOFT_DELETABLE_TABLES.has(tableName)) {
      throw new Error(`La tabla "${tableName}" no admite archivado/eliminación lógica desde la aplicación.`);
    }

    return this.withTransaction(async (tx) => {
      const existing = await tx.get<Record<string, unknown>>(
        `SELECT * FROM ${tableName} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [params.recordId]
      );
      if (!existing) {
        return { archived: false, trashId: null, historyId: null, previousRow: null };
      }

      const trashId = `trash_${crypto.randomUUID()}`;
      const historyId = `hist_${crypto.randomUUID()}`;
      const redactedSnapshot = redactSensitiveFields(existing);
      const resolvedEventId =
        params.eventId ?? (typeof existing.event_id === 'string' ? existing.event_id : null);
      const nextVersion =
        ROW_VERSION_TABLES.has(tableName) && typeof existing.row_version === 'number'
          ? existing.row_version + 1
          : null;

      await tx.run(
        `INSERT INTO deleted_records_trash
          (id, table_name, record_id, event_id, label, snapshot_json, deleted_by_id, deleted_by_name, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, NOW())`,
        [
          trashId,
          tableName,
          params.recordId,
          resolvedEventId,
          params.label || String(existing.name || existing.title || existing.last_name || params.recordId),
          JSON.stringify(redactedSnapshot),
          params.actorId,
          params.actorName,
        ]
      );

      await tx.run(
        `INSERT INTO change_history
          (id, table_name, record_id, event_id, action, actor_id, actor_name, changed_fields_json, before_json, after_json, row_version, created_at)
         VALUES ($1, $2, $3, $4, 'archive', $5, $6, $7::jsonb, $8::jsonb, NULL, $9, NOW())`,
        [
          historyId,
          tableName,
          params.recordId,
          resolvedEventId,
          params.actorId,
          params.actorName,
          JSON.stringify(['deleted_at']),
          JSON.stringify(redactedSnapshot),
          nextVersion,
        ]
      );

      if (params.beforeSoftDeleteHook) {
        await params.beforeSoftDeleteHook(tx);
      }

      const updateSql = ROW_VERSION_TABLES.has(tableName)
        ? `UPDATE ${tableName}
           SET deleted_at = NOW(), deleted_by_id = $2, deleted_by_name = $3, row_version = row_version + 1
           WHERE id = $1 AND deleted_at IS NULL`
        : `UPDATE ${tableName}
           SET deleted_at = NOW(), deleted_by_id = $2, deleted_by_name = $3
           WHERE id = $1 AND deleted_at IS NULL`;

      const res = await tx.run(updateSql, [params.recordId, params.actorId, params.actorName]);
      if (res.rowCount !== 1) {
        throw new Error(`No se pudo archivar lógicamente ${tableName}:${params.recordId}. Transacción revertida.`);
      }

      return {
        archived: true,
        trashId,
        historyId,
        previousRow: redactedSnapshot,
      };
    });
  }

  /**
   * Restaura un registro previamente archivado y sus vínculos (mesa <-> invitados, titular <-> acompañantes)
   * dentro de una única transacción atómica, detectando reasignaciones posteriores.
   */
  async restoreFromTrashInTransaction(params: RestoreFromTrashParams): Promise<{
    restored: boolean;
    tableName: string;
    recordId: string;
    restoredLinksCount: number;
    conflicts: Array<{ recordId: string; reason: string; currentTargetId?: string | null }>;
  }> {
    return this.withTransaction(async (tx) => {
      const trashRow = await tx.get<{
        id: string;
        table_name: string;
        record_id: string;
        event_id: string | null;
        snapshot_json: Record<string, unknown> | string;
        restored_at: string | null;
      }>(`SELECT * FROM deleted_records_trash WHERE id = $1 FOR UPDATE`, [params.trashId]);

      if (!trashRow || trashRow.restored_at) {
        return {
          restored: false,
          tableName: trashRow?.table_name || '',
          recordId: trashRow?.record_id || '',
          restoredLinksCount: 0,
          conflicts: [],
        };
      }

      const tableName = assertSafeIdentifier(trashRow.table_name, 'tabla');
      if (!SOFT_DELETABLE_TABLES.has(tableName)) {
        throw new Error(`Tabla no restaurable: ${tableName}`);
      }

      const updateSql = ROW_VERSION_TABLES.has(tableName)
        ? `UPDATE ${tableName}
           SET deleted_at = NULL, deleted_by_id = NULL, deleted_by_name = NULL, row_version = row_version + 1
           WHERE id = $1 AND deleted_at IS NOT NULL`
        : `UPDATE ${tableName}
           SET deleted_at = NULL, deleted_by_id = NULL, deleted_by_name = NULL
           WHERE id = $1 AND deleted_at IS NOT NULL`;

      const restoreRes = await tx.run(updateSql, [trashRow.record_id]);
      if (restoreRes.rowCount !== 1) {
        throw new Error(`Registro ${tableName}:${trashRow.record_id} no encontrado o ya activo para restaurar.`);
      }

      const snapshotObj: Record<string, unknown> =
        typeof trashRow.snapshot_json === 'string'
          ? (JSON.parse(trashRow.snapshot_json) as Record<string, unknown>)
          : ((trashRow.snapshot_json || {}) as Record<string, unknown>);

      let restoredLinksCount = 0;
      const conflicts: Array<{ recordId: string; reason: string; currentTargetId?: string | null }> = [];
      const rawLinks = snapshotObj.__restorationLinks as
        | { type?: string; tableId?: string; primaryGuestId?: string; items?: Array<Record<string, unknown>> }
        | undefined;

      if (rawLinks && Array.isArray(rawLinks.items)) {
        if (rawLinks.type === 'table_guests' && rawLinks.tableId) {
          for (const item of rawLinks.items) {
            const guestId = typeof item.id === 'string' ? item.id : '';
            if (!guestId) continue;
            const currentGuest = await tx.get<{ id: string; table_id: string | null; deleted_at: string | null }>(
              `SELECT id, table_id, deleted_at FROM guests WHERE id = $1 FOR UPDATE`,
              [guestId]
            );
            if (!currentGuest || currentGuest.deleted_at) {
              conflicts.push({ recordId: guestId, reason: 'guest_deleted_or_missing', currentTargetId: null });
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
              const linkUpd = await tx.run(
                `UPDATE guests SET table_id = $1, row_version = row_version + 1, updated_at = NOW() WHERE id = $2 AND table_id IS NULL AND deleted_at IS NULL`,
                [rawLinks.tableId, guestId]
              );
              if (linkUpd.rowCount === 1) restoredLinksCount += 1;
            }
          }
        } else if (rawLinks.type === 'guest_companions' && rawLinks.primaryGuestId) {
          for (const item of rawLinks.items) {
            const compId = typeof item.id === 'string' ? item.id : '';
            if (!compId) continue;
            const currentComp = await tx.get<{
              id: string;
              primary_guest_id: string | null;
              is_companion: number;
              deleted_at: string | null;
            }>(`SELECT id, primary_guest_id, is_companion, deleted_at FROM guests WHERE id = $1 FOR UPDATE`, [compId]);
            if (!currentComp || currentComp.deleted_at) {
              conflicts.push({ recordId: compId, reason: 'companion_deleted_or_missing', currentTargetId: null });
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
              const linkUpd = await tx.run(
                `UPDATE guests
                 SET primary_guest_id = $1, is_companion = 1, companion_relation = $2, companion_relation_other = $3,
                     row_version = row_version + 1, updated_at = NOW()
                 WHERE id = $4 AND primary_guest_id IS NULL AND deleted_at IS NULL`,
                [
                  rawLinks.primaryGuestId,
                  String(item.companion_relation || ''),
                  String(item.companion_relation_other || ''),
                  compId,
                ]
              );
              if (linkUpd.rowCount === 1) restoredLinksCount += 1;
            }
          }
        }
      }

      await tx.run(
        `UPDATE deleted_records_trash
         SET restored_at = NOW(), restored_by_id = $2, restored_by_name = $3
         WHERE id = $1`,
        [params.trashId, params.actorId, params.actorName]
      );

      await tx.run(
        `INSERT INTO change_history
          (id, table_name, record_id, event_id, action, actor_id, actor_name, changed_fields_json, before_json, after_json, created_at)
         VALUES ($1, $2, $3, $4, 'restore', $5, $6, $7::jsonb, NULL, $8::jsonb, NOW())`,
        [
          `hist_${crypto.randomUUID()}`,
          tableName,
          trashRow.record_id,
          trashRow.event_id,
          params.actorId,
          params.actorName,
          JSON.stringify(restoredLinksCount > 0 ? ['deleted_at', 'restored_links'] : ['deleted_at']),
          JSON.stringify(snapshotObj),
        ]
      );

      return {
        restored: true,
        tableName,
        recordId: trashRow.record_id,
        restoredLinksCount,
        conflicts,
      };
    });
  }

  /**
   * Actualización segura con control de concurrencia optimista (`row_version`).
   * Impide que una edición vieja o simultánea sobrescriba datos más recientes.
   */
  async updateWithConcurrencyGuard<T extends pg.QueryResultRow = pg.QueryResultRow>(
    params: UpdateWithConcurrencyParams
  ): Promise<T> {
    const tableName = assertSafeIdentifier(params.tableName, 'tabla');
    if (!ROW_VERSION_TABLES.has(tableName)) {
      throw new Error(`La tabla "${tableName}" no tiene control row_version habilitado.`);
    }

    const keys = Object.keys(params.updates).filter(
      (k) => k !== 'id' && k !== 'row_version' && k !== 'deleted_at' && k !== 'deleted_by_id' && k !== 'deleted_by_name'
    );
    if (keys.length === 0) {
      throw new Error('No se indicaron campos para actualizar.');
    }
    for (const key of keys) {
      assertSafeIdentifier(key, 'columna');
    }

    return this.withTransaction(async (tx) => {
      const before = await tx.get<Record<string, unknown>>(
        `SELECT * FROM ${tableName} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [params.recordId]
      );
      if (!before) {
        throw new Error(`Registro ${tableName}:${params.recordId} no encontrado o archivado.`);
      }

      const currentVersion = Number(before.row_version ?? 1);
      if (currentVersion !== params.expectedRowVersion) {
        throw new ConcurrencyConflictError(
          'Otro usuario guardó cambios más recientes en este registro. Recargá los datos antes de volver a guardar.',
          currentVersion
        );
      }

      const setClauses = keys.map((k, idx) => `${k} = $${idx + 3}`);
      setClauses.push('row_version = row_version + 1');
      if ('updated_at' in before && !keys.includes('updated_at')) {
        setClauses.push('updated_at = NOW()');
      }

      const values: unknown[] = [
        params.recordId,
        params.expectedRowVersion,
        ...keys.map((k) => params.updates[k]),
      ];

      const updated = await tx.get<T>(
        `UPDATE ${tableName}
         SET ${setClauses.join(', ')}
         WHERE id = $1 AND row_version = $2 AND deleted_at IS NULL
         RETURNING *`,
        values
      );

      if (!updated) {
        throw new ConcurrencyConflictError(
          'Conflicto de edición simultánea detectado. No se sobrescribieron los cambios recientes.'
        );
      }

      const changedFields = keys.filter((k) => before[k] !== params.updates[k]);
      await tx.run(
        `INSERT INTO change_history
          (id, table_name, record_id, event_id, action, actor_id, actor_name, changed_fields_json, before_json, after_json, row_version, created_at)
         VALUES ($1, $2, $3, $4, 'update', $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, NOW())`,
        [
          `hist_${crypto.randomUUID()}`,
          tableName,
          params.recordId,
          params.eventId ?? (typeof before.event_id === 'string' ? before.event_id : null),
          params.actorId,
          params.actorName,
          JSON.stringify(changedFields),
          JSON.stringify(redactSensitiveFields(before)),
          JSON.stringify(redactSensitiveFields(updated)),
          currentVersion + 1,
        ]
      );

      return updated;
    });
  }

  async healthCheck(): Promise<{ ok: true; database: string; currentUser: string; serverVersion: string }> {
    const row = await this.get<{ db: string; usr: string; ver: string }>(
      `SELECT current_database() AS db, current_user AS usr, version() AS ver`
    );
    if (!row) {
      throw new DatabaseUnavailableError('PostgreSQL no devolvió respuesta de estado.');
    }
    return {
      ok: true,
      database: row.db,
      currentUser: row.usr,
      serverVersion: row.ver,
    };
  }

  /**
   * Verificación estricta fail-closed al arrancar y en /api/admin/persistence-readiness:
   * - Existencia real de las 34 tablas + schema_migrations
   * - Al menos una migración registrada en schema_migrations
   * - Permisos efectivos del rol (SELECT/INSERT/UPDATE y ausencia de DELETE destructivo)
   * - Identidad de instalación, entorno esperado y bloqueo si una base ya inicializada (o sin permiso de bootstrap) está vacía.
   */
  async verifyRuntimeReadiness(options?: {
    allowBootstrap?: boolean;
  }): Promise<{
    ok: true;
    database: string;
    currentUser: string;
    schemaComplete: boolean;
    migrationsCount: number;
    latestMigration: string;
    missingTables: string[];
    privilegesOk: boolean;
    hasDestructiveDeletePrivilege: boolean;
    usersCount: number;
    installationEnv: string;
    installationId: string;
    installationInitialized: boolean;
  }> {
    const health = await this.healthCheck();
    const tablesRows = await this.all<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const existingSet = new Set(tablesRows.map((r) => r.table_name));
    const requiredTables = ['schema_migrations', ...CURRENT_34_TABLES];
    const missingTables = requiredTables.filter((t) => !existingSet.has(t));

    if (missingTables.length > 0) {
      throw new PersistenceConfigError(
        `La base PostgreSQL "${health.database}" tiene un esquema incompleto o vacío (faltan ${missingTables.length} tablas: ${missingTables.slice(0, 8).join(', ')}). Arranque bloqueado.`
      );
    }

    const migrations = await this.all<{ version: string }>(
      `SELECT version FROM schema_migrations ORDER BY applied_at DESC, version DESC`
    );
    if (migrations.length === 0) {
      throw new PersistenceConfigError(
        `La base PostgreSQL "${health.database}" no tiene migraciones aplicadas en schema_migrations. Arranque bloqueado.`
      );
    }

    const privRow = await this.get<{
      can_read_users: boolean;
      can_write_events: boolean;
      can_update_guests: boolean;
      can_delete_events: boolean;
      can_delete_guests: boolean;
      can_delete_audit: boolean;
      can_delete_history: boolean;
    }>(
      `SELECT
         has_table_privilege(current_user, 'public.users', 'SELECT') AS can_read_users,
         has_table_privilege(current_user, 'public.events', 'INSERT') AS can_write_events,
         has_table_privilege(current_user, 'public.guests', 'UPDATE') AS can_update_guests,
         has_table_privilege(current_user, 'public.events', 'DELETE') AS can_delete_events,
         has_table_privilege(current_user, 'public.guests', 'DELETE') AS can_delete_guests,
         has_table_privilege(current_user, 'public.audit_logs', 'DELETE') AS can_delete_audit,
         has_table_privilege(current_user, 'public.change_history', 'DELETE') AS can_delete_history`
    );

    const privilegesOk = Boolean(privRow?.can_read_users && privRow?.can_write_events && privRow?.can_update_guests);
    if (!privilegesOk) {
      throw new PersistenceConfigError(
        `El rol "${health.currentUser}" no tiene los permisos mínimos (SELECT/INSERT/UPDATE) en "${health.database}". Arranque bloqueado.`
      );
    }

    const hasDestructiveDeletePrivilege = Boolean(
      privRow?.can_delete_events ||
        privRow?.can_delete_guests ||
        privRow?.can_delete_audit ||
        privRow?.can_delete_history
    );

    if (hasDestructiveDeletePrivilege) {
      throw new PersistenceConfigError('El rol de aplicación tiene permisos DELETE sobre registros protegidos. Arranque bloqueado.');
    }

    const settingsRows = await this.all<{ key: string; value: string }>(
      `SELECT key, value FROM app_settings WHERE key IN ('installation_env', 'installation_id', 'installation_initialized')`
    );
    const settingsMap = new Map(settingsRows.map((s) => [s.key, (s.value || '').trim()]));
    const installationEnv = settingsMap.get('installation_env') || '';
    const installationId = settingsMap.get('installation_id') || '';
    const installationInitialized = settingsMap.get('installation_initialized') === '1';

    const runtimeEnv = resolveAppEnvironment();
    if (installationEnv && installationEnv !== runtimeEnv) {
      throw new PersistenceConfigError(
        `Identidad de entorno inconsistente: el servidor corre en "${runtimeEnv}" pero la base "${health.database}" pertenece a "${installationEnv}". Arranque bloqueado.`
      );
    }

    const expectedInstallId = (process.env.APP_INSTALLATION_ID || '').trim();
    if (expectedInstallId && installationId && expectedInstallId !== installationId) {
      throw new PersistenceConfigError(
        `Identidad de instalación incompatible (esperada: "${expectedInstallId}", base: "${installationId}"). Arranque bloqueado.`
      );
    }

    const usersCountRow = await this.get<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM users`
    );
    const usersCount = Number(usersCountRow?.count || 0);

    const allowBootstrap =
      options?.allowBootstrap === true || process.env.ALLOW_FIRST_RUN_BOOTSTRAP === 'true';

    if (usersCount === 0) {
      const existingDataRow = await this.get<{ events_count: string; audit_count: string }>(
        `SELECT
           (SELECT COUNT(*)::text FROM events) AS events_count,
           (SELECT COUNT(*)::text FROM audit_logs) AS audit_count`
      );
      const hasExistingRecords =
        Number(existingDataRow?.events_count || 0) > 0 ||
        Number(existingDataRow?.audit_count || 0) > 0;
      if (hasExistingRecords) {
        throw new PersistenceConfigError(
          `La base "${health.database}" contiene registros previos pero 0 usuarios. Arranque bloqueado para impedir sobrescritura o uso de una base dañada.`
        );
      }
      if (installationInitialized || process.env.APP_INSTALLATION_INITIALIZED === 'true') {
        throw new PersistenceConfigError(
          `La instalación ya estaba inicializada pero la base "${health.database}" no tiene usuarios. Arranque bloqueado para proteger los datos.`
        );
      }
      if (!allowBootstrap) {
        throw new PersistenceConfigError(
          `La base PostgreSQL "${health.database}" tiene tablas vacías (0 usuarios) y falta autorización explícita de inicialización inicial (ALLOW_FIRST_RUN_BOOTSTRAP=true). Arranque bloqueado.`
        );
      }
    }

    return {
      ok: true,
      database: health.database,
      currentUser: health.currentUser,
      schemaComplete: true,
      migrationsCount: migrations.length,
      latestMigration: migrations[0].version,
      missingTables: [],
      privilegesOk,
      hasDestructiveDeletePrivilege,
      usersCount,
      installationEnv: installationEnv || runtimeEnv,
      installationId,
      installationInitialized,
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Aplica una migración SQL versionada y validada (prohíbe DROP/TRUNCATE/DELETE masivo)
 * registrando su checksum SHA-256 en `schema_migrations`.
 * Debe ejecutarse únicamente con el rol `arpilar_migrator`.
 */
export async function applySchemaAndVerify(
  pool: pg.Pool,
  params: { version: string; description: string; sql: string; appliedBy: string }
): Promise<{ applied: boolean; checksumSha256: string }> {
  const checksumSha256 = assertMigrationSafeOrThrow(params.version, params.sql);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Asegurar tabla de control si es el arranque inicial
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        checksum_sha256 TEXT NOT NULL,
        applied_by TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existing = await client.query<{ checksum_sha256: string }>(
      `SELECT checksum_sha256 FROM schema_migrations WHERE version = $1`,
      [params.version]
    );
    if (existing.rows.length > 0) {
      const prev = existing.rows[0].checksum_sha256;
      if (prev !== checksumSha256) {
        throw new Error(
          `[Migration Guard] El checksum de la migración "${params.version}" cambió (registrado: ${prev}, actual: ${checksumSha256}). Ejecución abortada.`
        );
      }
      await client.query('COMMIT');
      return { applied: false, checksumSha256 };
    }

    await client.query(params.sql);
    await client.query(
      `INSERT INTO schema_migrations (version, description, checksum_sha256, applied_by, applied_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [params.version, params.description, checksumSha256, params.appliedBy]
    );
    await client.query('COMMIT');
    return { applied: true, checksumSha256 };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}

export interface ImportBackupResult {
  format: BackupFormatKind;
  importedTables: Record<string, number>;
  verifiedRowCounts: Record<string, number>;
  totalRowsImported: number;
  checksumVerified: boolean;
}

function normalizeColumnValue(col: string, raw: unknown): unknown {
  if (raw === undefined) return null;
  if (NULLABLE_TIMESTAMPTZ_COLUMNS.has(col) && (raw === '' || raw === null)) {
    return null;
  }
  if (JSONB_COLUMNS.has(col)) {
    if (raw === null) return null;
    if (typeof raw === 'string') {
      try {
        JSON.parse(raw);
        return raw;
      } catch {
        return JSON.stringify(raw);
      }
    }
    return JSON.stringify(raw);
  }
  return raw;
}

let backupImportInProgress = false;

/**
 * Importa un respaldo JSON verificado hacia PostgreSQL dentro de UNA sola transacción atómica.
 * - Exige versión reconocida (1|2), formato válido (31 o 34 tablas) y SHA-256 obligatorio.
 * - Rechaza tablas o columnas adicionales sin importar parcialmente.
 * - Impide importaciones paralelas mediante mutex en proceso y advisory lock de PostgreSQL.
 * - Rechaza ejecutarse si la base destino ya contiene usuarios, eventos o invitados.
 */
export async function importBackupToPostgres(
  pool: pg.Pool,
  payload: BackupPayloadShape,
  options?: { allowOverwriteExisting?: false; expectedEnvironment?: string }
): Promise<ImportBackupResult> {
  if (options?.allowOverwriteExisting) {
    throw new Error('La sobrescritura de una base con datos existentes está prohibida.');
  }

  const preValidation = assertValidBackupPayload(payload);
  if (!Array.isArray(payload.tables.users) || payload.tables.users.length === 0) {
    throw new Error('El respaldo no contiene usuarios. Importación a PostgreSQL abortada.');
  }

  if (options?.expectedEnvironment && Array.isArray(payload.tables.app_settings)) {
    const envSetting = payload.tables.app_settings.find((r) => r?.key === 'installation_env');
    if (
      envSetting &&
      typeof envSetting.value === 'string' &&
      envSetting.value.trim() &&
      envSetting.value.trim() !== options.expectedEnvironment
    ) {
      throw new Error(
        `Identidad del respaldo incompatible: pertenece al entorno "${envSetting.value.trim()}" y el destino espera "${options.expectedEnvironment}". Importación abortada.`
      );
    }
  }

  if (backupImportInProgress) {
    throw new Error('Ya hay una importación de respaldo en ejecución. Las importaciones paralelas están bloqueadas.');
  }
  backupImportInProgress = true;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Bloqueo transaccional exclusivo para impedir importaciones paralelas entre procesos/réplicas
    const lockRes = await client.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_xact_lock(72481903) AS acquired`
    );
    if (!lockRes.rows[0]?.acquired) {
      throw new Error(
        'Otra sesión de importación está ejecutándose sobre la base PostgreSQL destino. Importación paralela bloqueada.'
      );
    }

    // Verificar existencia completa de las 34 tablas destino
    const schemaTablesRes = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const existingTables = new Set(schemaTablesRes.rows.map((r) => r.table_name));
    const missingDestTables = ['schema_migrations', ...CURRENT_34_TABLES].filter(
      (t) => !existingTables.has(t)
    );
    if (missingDestTables.length > 0) {
      throw new Error(
        `Esquema destino incompleto en PostgreSQL (faltan tablas: ${missingDestTables.join(', ')}). Importación abortada.`
      );
    }

    // Defensa absoluta contra sobrescritura accidental
    const userCountRes = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
    const eventCountRes = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM events');
    const guestCountRes = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM guests');
    if (
      Number(userCountRes.rows[0]?.count || 0) > 0 ||
      Number(eventCountRes.rows[0]?.count || 0) > 0 ||
      Number(guestCountRes.rows[0]?.count || 0) > 0
    ) {
      throw new Error(
        'La base PostgreSQL destino ya contiene usuarios o eventos. Importación bloqueada para evitar sobrescribir datos existentes.'
      );
    }

    // Validar columnas del respaldo contra las columnas reales de PostgreSQL ANTES de escribir
    const schemaColsRes = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'`
    );
    const validColsByTable = new Map<string, Set<string>>();
    for (const r of schemaColsRes.rows) {
      if (!validColsByTable.has(r.table_name)) {
        validColsByTable.set(r.table_name, new Set());
      }
      validColsByTable.get(r.table_name)!.add(r.column_name);
    }

    assertValidBackupPayload(payload, { destinationColsByTable: validColsByTable });

    const importedTables: Record<string, number> = {};
    const verifiedRowCounts: Record<string, number> = {};
    let totalRowsImported = 0;

    for (const tableName of BACKUP_IMPORT_ORDER) {
      const rows = payload.tables[tableName];
      if (!Array.isArray(rows) || rows.length === 0) {
        importedTables[tableName] = 0;
        verifiedRowCounts[tableName] = 0;
        continue;
      }

      const validCols = validColsByTable.get(tableName);
      if (!validCols || validCols.size === 0) {
        throw new Error(`La tabla "${tableName}" no existe en la base PostgreSQL destino.`);
      }

      // Para guests auto-referenciada (primary_guest_id), insertar titulares primero y acompañantes después
      const orderedRows =
        tableName === 'guests'
          ? [
              ...rows.filter((r) => !r.primary_guest_id),
              ...rows.filter((r) => Boolean(r.primary_guest_id)),
            ]
          : rows;

      for (const row of orderedRows) {
        const cols = Object.keys(row).filter((col) => {
          assertSafeIdentifier(col, 'columna');
          if (!validCols.has(col)) {
            throw new Error(`Columna desconocida detectada durante la importación: ${tableName}.${col}`);
          }
          return true;
        });
        if (cols.length === 0) {
          throw new Error(`Fila vacía sin columnas en tabla "${tableName}". Importación abortada.`);
        }

        const placeholders = cols.map((col, idx) =>
          JSONB_COLUMNS.has(col) ? `$${idx + 1}::jsonb` : `$${idx + 1}`
        );
        const values = cols.map((col) => normalizeColumnValue(col, row[col]));

        await client.query(
          `INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`,
          values
        );
      }

      importedTables[tableName] = orderedRows.length;
      totalRowsImported += orderedRows.length;

      const verifyRes = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM ${tableName}`
      );
      const countInPg = Number(verifyRes.rows[0]?.count || 0);
      verifiedRowCounts[tableName] = countInPg;
      if (countInPg !== orderedRows.length) {
        throw new Error(
          `Paridad fallida en tabla "${tableName}": respaldo=${orderedRows.length}, PostgreSQL=${countInPg}. Transacción revertida.`
        );
      }
    }

    await client.query('COMMIT');
    return {
      format: preValidation.validation.format,
      importedTables,
      verifiedRowCounts,
      totalRowsImported,
      checksumVerified: preValidation.validation.validChecksum,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    backupImportInProgress = false;
    client.release();
  }
}
