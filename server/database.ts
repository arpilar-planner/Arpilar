/**
 * Capa unificada de acceso asíncrono a base de datos (Arpilar Planner).
 *
 * - Con `DATABASE_BACKEND=postgres` (obligatorio en Google Cloud Run):
 *   Usa exclusivamente `PostgresAdapter` (`pg.Pool`). Nunca importa ni abre `node:sqlite`,
 *   y nunca cae silenciosamente a disco local.
 * - Con `DATABASE_BACKEND=sqlite` (únicamente desarrollo local / vista previa `ais-dev-*`):
 *   Importa `node:sqlite` dinámicamente y expone exactamente la misma interfaz asíncrona.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  assertPersistenceBackendReady,
  assertSqliteAllowedForRuntime,
  type DatabaseBackend,
  resolveDatabaseBackend,
} from './postgres/config.ts';
import {
  assertSafeIdentifier,
  PostgresAdapter,
  type PgQueryExecutor,
} from './postgres/adapter.ts';

export type DbParamValue = string | number | bigint | Uint8Array | null | undefined;

export interface AppDbStatement {
  get<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T[]>;
  run(...params: DbParamValue[]): Promise<{ changes: number }>;
}

export interface AppDbExecutor {
  readonly backend: DatabaseBackend;
  prepare(sql: string): AppDbStatement;
  get<T = Record<string, unknown>>(sql: string, params?: DbParamValue[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: DbParamValue[]): Promise<T[]>;
  run(sql: string, params?: DbParamValue[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  /**
   * Elimina de forma segura un registro en una tabla de dominio:
   * - En PostgreSQL (rol restringido `arpilar_app` sin permiso DELETE): marca eliminación lógica (`deleted_at = NOW()`).
   * - En SQLite local: ejecuta `DELETE FROM <table> WHERE ...`.
   */
  removeRecord(params: {
    table: string;
    whereSql: string;
    whereParams: DbParamValue[];
    actorId?: string | null;
    actorName?: string;
  }): Promise<{ changes: number }>;
  /**
   * Devuelve columnas existentes de una tabla usando INFORMATION_SCHEMA (PostgreSQL) o PRAGMA (SQLite).
   */
  getTableColumns(tableName: string): Promise<string[]>;
}

export interface AppDatabase extends AppDbExecutor {
  readonly isExternal: boolean;
  withTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T>;
  withSnapshotTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T>;
  healthCheck(): Promise<{
    ok: true;
    backend: DatabaseBackend;
    database: string;
    currentUser: string;
    serverVersion: string;
  }>;
  /**
   * Utilidad interna para `restoreDatabaseBackupFromPayload` en SQLite local (pragma foreign_keys).
   * En PostgreSQL es un no-op controlado porque la restauración se hace con `importBackupToPostgres`.
   */
  setForeignKeysEnabled(enabled: boolean): Promise<void>;
  close(): Promise<void>;
}

const SOFT_DELETE_TABLES = new Set([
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

/**
 * Normaliza los tipos devueltos por `pg` para paridad exacta con los contratos JSON/string de la app:
 * - `Date` (TIMESTAMPTZ) -> ISO string.
 * - `Object` (JSONB) -> se serializa como string JSON cuando corresponde.
 */
function normalizePgRow<T>(row: Record<string, unknown> | null | undefined): T | undefined {
  if (!row) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(row)) {
    if (val instanceof Date) {
      out[key] = val.toISOString();
    } else if (
      val !== null &&
      typeof val === 'object' &&
      !(val instanceof Uint8Array) &&
      !Buffer.isBuffer(val)
    ) {
      out[key] = JSON.stringify(val);
    } else {
      out[key] = val;
    }
  }
  return out as T;
}

function createPgExecutor(exec: PgQueryExecutor): AppDbExecutor {
  const self: AppDbExecutor = {
    backend: 'postgres',
    prepare(sql: string): AppDbStatement {
      return {
        async get<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T | undefined> {
          const row = await exec.get<Record<string, unknown>>(sql, params);
          return normalizePgRow<T>(row);
        },
        async all<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T[]> {
          const rows = await exec.all<Record<string, unknown>>(sql, params);
          return rows.map((r) => normalizePgRow<T>(r) as T);
        },
        async run(...params: DbParamValue[]): Promise<{ changes: number }> {
          const res = await exec.run(sql, params);
          return { changes: res.rowCount };
        },
      };
    },
    async get<T = Record<string, unknown>>(sql: string, params: DbParamValue[] = []) {
      const row = await exec.get<Record<string, unknown>>(sql, params);
      return normalizePgRow<T>(row);
    },
    async all<T = Record<string, unknown>>(sql: string, params: DbParamValue[] = []) {
      const rows = await exec.all<Record<string, unknown>>(sql, params);
      return rows.map((r) => normalizePgRow<T>(r) as T);
    },
    async run(sql: string, params: DbParamValue[] = []) {
      const res = await exec.run(sql, params);
      return { changes: res.rowCount };
    },
    async exec(sql: string) {
      if (/^\s*BEGIN\b|^\s*COMMIT\b|^\s*ROLLBACK\b/i.test(sql)) {
        throw new Error(
          '[Database] En PostgreSQL las transacciones deben ejecutarse mediante appDb.withTransaction(...).'
        );
      }
      await exec.query(sql);
    },
    async removeRecord({ table, whereSql, whereParams, actorId = null, actorName = '' }) {
      const safeTable = assertSafeIdentifier(table, 'tabla');
      if (SOFT_DELETE_TABLES.has(safeTable)) {
        const versionExpr = ROW_VERSION_TABLES.has(safeTable) ? ', row_version = row_version + 1' : '';
        const res = await exec.run(
          `UPDATE ${safeTable}
           SET deleted_at = NOW(), deleted_by_id = ?, deleted_by_name = ?${versionExpr}
           WHERE (${whereSql}) AND deleted_at IS NULL`,
          [actorId, (actorName || '').slice(0, 120), ...whereParams]
        );
        return { changes: res.rowCount };
      }
      const res = await exec.run(`DELETE FROM ${safeTable} WHERE ${whereSql}`, whereParams);
      return { changes: res.rowCount };
    },
    async getTableColumns(tableName: string): Promise<string[]> {
      const safeTable = assertSafeIdentifier(tableName, 'tabla');
      const rows = await exec.all<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = ?
         ORDER BY ordinal_position ASC`,
        [safeTable]
      );
      return rows.map((r) => r.column_name);
    },
  };
  return self;
}

function createPgAppDatabase(adapter: PostgresAdapter): AppDatabase {
  const baseExec = createPgExecutor(adapter);
  return {
    ...baseExec,
    isExternal: true,
    async withTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
      return adapter.withTransaction(async (pgTx) => fn(createPgExecutor(pgTx)));
    },
    async withSnapshotTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
      return adapter.withSnapshotTransaction(async (pgTx) => fn(createPgExecutor(pgTx)));
    },
    async healthCheck() {
      const info = await adapter.healthCheck();
      return {
        ok: true as const,
        backend: 'postgres' as const,
        database: info.database,
        currentUser: info.currentUser,
        serverVersion: info.serverVersion,
      };
    },
    async setForeignKeysEnabled() {
      // En PostgreSQL las FK RESTRICT siempre permanecen activas por seguridad.
    },
    async close() {
      await adapter.close();
    },
  };
}

interface SqliteDbLike {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes?: number | bigint };
  };
  exec(sql: string): void;
  close(): void;
}

function createSqliteExecutor(rawDb: SqliteDbLike): AppDbExecutor {
  const sanitizeParam = (v: DbParamValue): string | number | bigint | Uint8Array | null =>
    v === undefined ? null : v;

  const self: AppDbExecutor = {
    backend: 'sqlite',
    prepare(sql: string): AppDbStatement {
      const stmt = rawDb.prepare(sql);
      return {
        async get<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T | undefined> {
          return stmt.get(...params.map(sanitizeParam)) as T | undefined;
        },
        async all<T = Record<string, unknown>>(...params: DbParamValue[]): Promise<T[]> {
          return stmt.all(...params.map(sanitizeParam)) as T[];
        },
        async run(...params: DbParamValue[]): Promise<{ changes: number }> {
          const res = stmt.run(...params.map(sanitizeParam));
          return { changes: Number(res.changes || 0) };
        },
      };
    },
    async get<T = Record<string, unknown>>(sql: string, params: DbParamValue[] = []) {
      return rawDb.prepare(sql).get(...params.map(sanitizeParam)) as T | undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, params: DbParamValue[] = []) {
      return rawDb.prepare(sql).all(...params.map(sanitizeParam)) as T[];
    },
    async run(sql: string, params: DbParamValue[] = []) {
      const res = rawDb.prepare(sql).run(...params.map(sanitizeParam));
      return { changes: Number(res.changes || 0) };
    },
    async exec(sql: string) {
      rawDb.exec(sql);
    },
    async removeRecord({ table, whereSql, whereParams }) {
      const safeTable = assertSafeIdentifier(table, 'tabla');
      const res = rawDb.prepare(`DELETE FROM ${safeTable} WHERE ${whereSql}`).run(
        ...whereParams.map(sanitizeParam)
      );
      return { changes: Number(res.changes || 0) };
    },
    async getTableColumns(tableName: string): Promise<string[]> {
      const safeTable = assertSafeIdentifier(tableName, 'tabla');
      const rows = rawDb.prepare(`PRAGMA table_info(${safeTable})`).all() as { name: string }[];
      return rows.map((r) => r.name);
    },
  };
  return self;
}

function createSqliteAppDatabase(rawDb: SqliteDbLike, dbFilePath: string): AppDatabase {
  const baseExec = createSqliteExecutor(rawDb);
  let txChain: Promise<unknown> = Promise.resolve();

  return {
    ...baseExec,
    isExternal: false,
    async withTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
      const runExclusive = async (): Promise<T> => {
        rawDb.exec('BEGIN IMMEDIATE;');
        try {
          const result = await fn(baseExec);
          rawDb.exec('COMMIT;');
          return result;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK;');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      };

      const next = txChain.then(runExclusive, runExclusive);
      txChain = next.catch(() => {});
      return next;
    },
    async withSnapshotTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
      const runExclusive = async (): Promise<T> => {
        rawDb.exec('BEGIN TRANSACTION;');
        try {
          const result = await fn(baseExec);
          rawDb.exec('COMMIT;');
          return result;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK;');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      };

      const next = txChain.then(runExclusive, runExclusive);
      txChain = next.catch(() => {});
      return next;
    },
    async healthCheck() {
      const row = rawDb.prepare(`PRAGMA integrity_check`).get() as { integrity_check?: string } | undefined;
      return {
        ok: true as const,
        backend: 'sqlite' as const,
        database: path.basename(dbFilePath),
        currentUser: 'local-sqlite',
        serverVersion: `sqlite (${row?.integrity_check || 'ok'})`,
      };
    },
    async setForeignKeysEnabled(enabled: boolean) {
      rawDb.exec(`PRAGMA foreign_keys = ${enabled ? 'ON' : 'OFF'};`);
    },
    async close() {
      rawDb.close();
    },
  };
}

let activeDatabase: AppDatabase | null = null;
let initPromise: Promise<AppDatabase> | null = null;
let activeSqlitePath: string | null = null;
let activePgAdapter: PostgresAdapter | null = null;

export function getDataDirPath(): string {
  return process.env.ARPILAR_DATA_DIR
    ? path.resolve(process.env.ARPILAR_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

export function getUploadsDirPath(): string {
  return path.join(getDataDirPath(), 'uploads');
}

export function getBackupsDirPath(): string {
  return path.join(getDataDirPath(), 'backups');
}

export function getSqliteFilePath(): string {
  return activeSqlitePath || path.join(getDataDirPath(), 'arpilar.db');
}

export function isPostgresBackend(): boolean {
  return resolveDatabaseBackend() === 'postgres';
}

export function getActivePostgresAdapter(): PostgresAdapter | null {
  return activePgAdapter;
}

/**
 * Permite inyectar un `PostgresAdapter` explícito en pruebas de integración
 * (por ejemplo, contra un contenedor PostgreSQL 16 real) sin depender de variables globales.
 */
export function setActiveDatabaseForTests(customDb: AppDatabase | null, pgAdapter: PostgresAdapter | null = null): void {
  activeDatabase = customDb;
  activePgAdapter = pgAdapter;
  initPromise = null;
}

export async function initAppDatabase(): Promise<AppDatabase> {
  if (activeDatabase) return activeDatabase;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const readiness = assertPersistenceBackendReady();

    if (readiness.databaseBackend === 'postgres') {
      const adapter = PostgresAdapter.fromEnv();
      activePgAdapter = adapter;
      const appDatabase = createPgAppDatabase(adapter);
      // Fail-closed connectivity check: si no responde PostgreSQL, bloquea el arranque.
      await appDatabase.healthCheck();
      activeDatabase = appDatabase;
      return appDatabase;
    }

    // Guardia dura: nunca permite abrir SQLite en Cloud Run real.
    assertSqliteAllowedForRuntime();

    const dataDir = getDataDirPath();
    const uploadsDir = getUploadsDirPath();
    const backupsDir = getBackupsDirPath();
    const backupHistoryDir = path.join(backupsDir, 'history');
    for (const dir of [dataDir, uploadsDir, backupsDir, backupHistoryDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    const dbFilePath = path.join(dataDir, 'arpilar.db');
    activeSqlitePath = dbFilePath;

    const { DatabaseSync } = await import('node:sqlite');
    const rawDb = new DatabaseSync(dbFilePath);
    try {
      rawDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore
    }
    rawDb.exec('PRAGMA journal_mode = DELETE;');
    rawDb.exec('PRAGMA synchronous = FULL;');
    rawDb.exec('PRAGMA busy_timeout = 5000;');
    rawDb.exec('PRAGMA foreign_keys = ON;');

    const appDatabase = createSqliteAppDatabase(rawDb, dbFilePath);
    activeDatabase = appDatabase;
    return appDatabase;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function getAppDb(): AppDatabase {
  if (!activeDatabase) {
    throw new Error(
      '[Database] La base de datos aún no fue inicializada. Ejecutá await initAppDatabase() antes de consultar.'
    );
  }
  return activeDatabase;
}

export function createPgDatabaseFromAdapter(adapter: PostgresAdapter): AppDatabase {
  return createPgAppDatabase(adapter);
}

/**
 * Facade conveniente que delega al motor activo (PostgreSQL en Cloud Run / producción o SQLite en dev local).
 */
export const appDb: AppDatabase = {
  get backend(): DatabaseBackend {
    return activeDatabase ? activeDatabase.backend : resolveDatabaseBackend();
  },
  get isExternal(): boolean {
    return activeDatabase ? activeDatabase.isExternal : resolveDatabaseBackend() === 'postgres';
  },
  prepare(sql: string): AppDbStatement {
    return getAppDb().prepare(sql);
  },
  get<T = Record<string, unknown>>(sql: string, params?: DbParamValue[]) {
    return getAppDb().get<T>(sql, params);
  },
  all<T = Record<string, unknown>>(sql: string, params?: DbParamValue[]) {
    return getAppDb().all<T>(sql, params);
  },
  run(sql: string, params?: DbParamValue[]) {
    return getAppDb().run(sql, params);
  },
  exec(sql: string) {
    return getAppDb().exec(sql);
  },
  removeRecord(params) {
    return getAppDb().removeRecord(params);
  },
  getTableColumns(tableName: string) {
    return getAppDb().getTableColumns(tableName);
  },
  withTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>) {
    return getAppDb().withTransaction(fn);
  },
  withSnapshotTransaction<T>(fn: (tx: AppDbExecutor) => Promise<T>) {
    return getAppDb().withSnapshotTransaction(fn);
  },
  healthCheck() {
    return getAppDb().healthCheck();
  },
  setForeignKeysEnabled(enabled: boolean) {
    return getAppDb().setForeignKeysEnabled(enabled);
  },
  async close() {
    if (activeDatabase) {
      await activeDatabase.close();
      activeDatabase = null;
      activePgAdapter = null;
      initPromise = null;
    }
  },
};

export async function closeAppDb(): Promise<void> {
  await appDb.close();
}

/**
 * Fragmento SQL reutilizable para filtrar registros no eliminados en PostgreSQL y SQLite.
 * Requiere que las tablas soft-deletable tengan columna `deleted_at` (nativa en schema.sql PG
 * y agregada de forma aditiva en SQLite).
 */
export function activeRowClause(alias?: string): string {
  return alias ? `${alias}.deleted_at IS NULL` : 'deleted_at IS NULL';
}
