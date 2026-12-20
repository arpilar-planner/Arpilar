export type AppEnvironment = 'development' | 'staging' | 'production';
export type DatabaseBackend = 'sqlite' | 'postgres';
export type StorageBackend = 'local' | 'gcs';

export class DatabaseUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'DATABASE_UNAVAILABLE';

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseUnavailableError';
  }
}

export class PersistenceConfigError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'PERSISTENCE_CONFIG_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'PersistenceConfigError';
  }
}

export interface PostgresRuntimeConfig {
  env: AppEnvironment;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  isUnixSocket: boolean;
  maxPoolSize: number;
  idleTimeoutMs: number;
  connectionTimeoutMs: number;
}

/**
 * Detecta si la aplicación se está ejecutando en un servicio real de Google Cloud Run
 * (por ejemplo `arpilar-planner`), aunque desaparezcan variables de configuración en un Republish.
 * Solo excluye el contenedor efímero de vista previa `ais-dev-*` cuando corre en NODE_ENV=development
 * sin APP_ENV=production ni FORCE_CLOUD_RUN_GUARDS=true.
 */
export function isCloudRunEnvironment(): boolean {
  if (process.env.FORCE_CLOUD_RUN_GUARDS === 'true') return true;
  const kService = (process.env.K_SERVICE || '').trim();
  const kRevision = (process.env.K_REVISION || '').trim();
  if (!kService && !kRevision) return false;

  const explicitEnv = (process.env.APP_ENV || '').trim().toLowerCase();
  const nodeEnv = (process.env.NODE_ENV || '').trim().toLowerCase();
  const isAiStudioDevPreview =
    /^ais-dev-/i.test(kService || kRevision) &&
    nodeEnv === 'development' &&
    explicitEnv !== 'production' &&
    explicitEnv !== 'prod' &&
    explicitEnv !== 'staging';

  return !isAiStudioDevPreview;
}

/**
 * Guardia dura que prohíbe abrir SQLite en Cloud Run, incluso si desaparecen
 * las variables de entorno DATABASE_BACKEND/APP_ENV durante un Republish.
 */
export function assertSqliteAllowedForRuntime(): void {
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError(
      'SQLite está estrictamente prohibido en Google Cloud Run. Configurá DATABASE_BACKEND=postgres y las credenciales de Cloud SQL. Arranque bloqueado para proteger los datos.'
    );
  }
}

export function resolveAppEnvironment(): AppEnvironment {
  if (isCloudRunEnvironment() && !(process.env.APP_ENV || '').trim()) {
    return 'production';
  }
  const raw = (process.env.APP_ENV || process.env.NODE_ENV || 'development').trim().toLowerCase();
  if (raw === 'production' || raw === 'prod') return 'production';
  if (raw === 'staging' || raw === 'test' || raw === 'qa') return 'staging';
  return 'development';
}

export function resolveDatabaseBackend(): DatabaseBackend {
  const raw = (process.env.DATABASE_BACKEND || '').trim().toLowerCase();
  if (raw === 'postgres' || raw === 'postgresql') return 'postgres';
  if (raw === 'sqlite') {
    if (isCloudRunEnvironment()) {
      throw new PersistenceConfigError(
        'DATABASE_BACKEND=sqlite está prohibido en Google Cloud Run. Arranque bloqueado para evitar crear o leer una base efímera.'
      );
    }
    return 'sqlite';
  }
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError(
      'Falta DATABASE_BACKEND en Google Cloud Run. El respaldo a SQLite local está prohibido; definí DATABASE_BACKEND=postgres y las variables de Cloud SQL.'
    );
  }
  return 'sqlite';
}

export function resolveStorageBackend(): StorageBackend {
  const raw = (process.env.STORAGE_BACKEND || '').trim().toLowerCase();
  if (raw === 'gcs' || raw === 'cloud_storage') return 'gcs';
  if (raw === 'local') {
    if (isCloudRunEnvironment()) {
      throw new PersistenceConfigError(
        'STORAGE_BACKEND=local está prohibido en Google Cloud Run. Arranque bloqueado para no perder archivos en disco efímero.'
      );
    }
    return 'local';
  }
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError(
      'Falta STORAGE_BACKEND en Google Cloud Run. El almacenamiento en disco local está prohibido; definí STORAGE_BACKEND=gcs y GCS_BUCKET_NAME.'
    );
  }
  return 'local';
}

const PROD_ENV_MARKER_RE = /(^|[_.-])(prod|production)([_.-]|$)/i;
const STAGING_ENV_MARKER_RE = /(^|[_.-])(staging|stage|stg|qa|uat)([_.-]|$)/i;
const DEV_ENV_MARKER_RE = /(^|[_.-])(dev|development|local|test|sandbox|ci)([_.-]|$)/i;

export function assertResourceNameMatchesEnvironment(
  env: AppEnvironment,
  resourceLabel: string,
  resourceValue: string
): void {
  const value = resourceValue.trim();
  if (!value) return;

  if (env === 'production') {
    if (STAGING_ENV_MARKER_RE.test(value) || DEV_ENV_MARKER_RE.test(value)) {
      throw new PersistenceConfigError(
        `Entorno de producción apuntando a un recurso de pruebas/staging (${resourceLabel}: ${value}). Arranque bloqueado.`
      );
    }
    return;
  }

  if (env === 'staging') {
    if (PROD_ENV_MARKER_RE.test(value)) {
      throw new PersistenceConfigError(
        `Entorno staging intentando usar un recurso de producción (${resourceLabel}: ${value}). Arranque bloqueado.`
      );
    }
    if (DEV_ENV_MARKER_RE.test(value)) {
      throw new PersistenceConfigError(
        `Entorno staging intentando usar un recurso de desarrollo (${resourceLabel}: ${value}). Arranque bloqueado.`
      );
    }
    return;
  }

  // development
  if (PROD_ENV_MARKER_RE.test(value)) {
    throw new PersistenceConfigError(
      `Entorno development intentó conectarse a un recurso de producción (${resourceLabel}: ${value}). Arranque bloqueado.`
    );
  }
  if (STAGING_ENV_MARKER_RE.test(value)) {
    throw new PersistenceConfigError(
      `Entorno development intentó conectarse a un recurso de staging (${resourceLabel}: ${value}). Arranque bloqueado.`
    );
  }
}

export function assertStorageBucketMatchesEnvironment(env: AppEnvironment, bucket: string): void {
  const cleanBucket = bucket.trim();
  if (!cleanBucket) {
    throw new PersistenceConfigError(
      'STORAGE_BACKEND=gcs requiere definir GCS_BUCKET_NAME. Arranque bloqueado para no guardar archivos en disco temporal.'
    );
  }
  assertResourceNameMatchesEnvironment(env, 'GCS_BUCKET_NAME', cleanBucket);

  const serviceAccount = (
    process.env.GCS_SERVICE_ACCOUNT ||
    process.env.GOOGLE_SERVICE_ACCOUNT ||
    ''
  ).trim();
  if (serviceAccount) {
    assertResourceNameMatchesEnvironment(env, 'GCS_SERVICE_ACCOUNT', serviceAccount);
  }

  const conflictingEnvBuckets = [
    env !== 'production' ? (process.env.GCS_BUCKET_PROD || '').trim() : '',
    env !== 'staging' ? (process.env.GCS_BUCKET_STAGING || '').trim() : '',
    env !== 'development' ? (process.env.GCS_BUCKET_DEV || '').trim() : '',
  ].filter(Boolean);
  if (conflictingEnvBuckets.includes(cleanBucket)) {
    throw new PersistenceConfigError(
      `El bucket configurado (${cleanBucket}) pertenece a otro entorno. Arranque bloqueado.`
    );
  }
  if (env === 'development' && !DEV_ENV_MARKER_RE.test(cleanBucket)) {
    throw new PersistenceConfigError(
      `En entorno development, GCS_BUCKET_NAME (${cleanBucket}) debe identificar explícitamente el entorno de pruebas/desarrollo (-dev, -test, -local, -sandbox, -ci) para impedir el acceso al almacenamiento de producción.`
    );
  }
}

/**
 * Carga y valida la configuración de conexión de PostgreSQL en modo fail-closed.
 * Si falta cualquier parámetro obligatorio cuando DATABASE_BACKEND=postgres, lanza un error
 * explícito para bloquear la operación en lugar de crear una base SQLite vacía alternativa.
 */
export function loadPostgresRuntimeConfig(): PostgresRuntimeConfig {
  const env = resolveAppEnvironment();
  const host = (process.env.SQL_HOST || process.env.PG_HOST || '').trim();
  const user = (process.env.SQL_USER || process.env.PG_USER || '').trim();
  const password = process.env.SQL_PASSWORD || process.env.PG_PASSWORD || '';
  const database = (process.env.SQL_DB_NAME || process.env.PG_DATABASE || '').trim();
  const portRaw = Number(process.env.SQL_PORT || process.env.PG_PORT || '5432');
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 5432;

  const missing: string[] = [];
  if (!host) missing.push('SQL_HOST');
  if (!user) missing.push('SQL_USER');
  if (!password) missing.push('SQL_PASSWORD');
  if (!database) missing.push('SQL_DB_NAME');

  if (missing.length > 0) {
    throw new PersistenceConfigError(
      `Configuración de PostgreSQL incompleta (faltan: ${missing.join(', ')}). Operación bloqueada para evitar crear o sobrescribir una base vacía.`
    );
  }

  // Defensa adicional: impedir que la aplicación en ejecución use credenciales de migración o superusuario
  const normalizedUser = user.toLowerCase();
  const isPrivilegedRole =
    normalizedUser === 'postgres' ||
    normalizedUser.includes('migrator') ||
    normalizedUser.includes('admin') ||
    normalizedUser.includes('superuser');
  if ((env === 'production' || isCloudRunEnvironment()) && isPrivilegedRole) {
    throw new PersistenceConfigError(
      'En producción / Cloud Run la aplicación no puede conectarse con un usuario administrador o migrador. Usá el rol restringido arpilar_app.'
    );
  }

  // Defensa adicional: separación estricta de bases, usuarios SQL y cuentas de servicio por entorno
  assertResourceNameMatchesEnvironment(env, 'SQL_DB_NAME', database);
  assertResourceNameMatchesEnvironment(env, 'SQL_USER', user);

  const serviceAccount = (
    process.env.SQL_SERVICE_ACCOUNT ||
    process.env.GOOGLE_SERVICE_ACCOUNT ||
    ''
  ).trim();
  if (serviceAccount) {
    assertResourceNameMatchesEnvironment(env, 'SQL_SERVICE_ACCOUNT', serviceAccount);
  }

  const isUnixSocket = host.startsWith('/');
  const ssl = !isUnixSocket && process.env.SQL_SSL !== 'false';

  return {
    env,
    host,
    port,
    user,
    password,
    database,
    ssl,
    isUnixSocket,
    maxPoolSize: Math.min(20, Math.max(2, Number(process.env.SQL_POOL_MAX || '8') || 8)),
    idleTimeoutMs: 30_000,
    connectionTimeoutMs: 10_000,
  };
}

/**
 * Guardia obligatoria al iniciar el servidor.
 * En Cloud Run prohíbe SQLite y disco local incluso si desaparecen las variables en un Republish.
 */
export function assertPersistenceBackendReady(): {
  env: AppEnvironment;
  databaseBackend: DatabaseBackend;
  storageBackend: StorageBackend;
  isCloudRun: boolean;
  allowLocalFallback: false;
} {
  const isCloudRun = isCloudRunEnvironment();
  const env = resolveAppEnvironment();
  const databaseBackend = resolveDatabaseBackend();
  const storageBackend = resolveStorageBackend();

  if (isCloudRun) {
    if (databaseBackend !== 'postgres') {
      throw new PersistenceConfigError(
        'Cloud Run requiere DATABASE_BACKEND=postgres. SQLite local está prohibido.'
      );
    }
    if (storageBackend !== 'gcs') {
      throw new PersistenceConfigError(
        'Cloud Run requiere STORAGE_BACKEND=gcs. El disco local está prohibido.'
      );
    }
    const secrets = getSecretsReadinessReport();
    if (!secrets.sessionSecretConfigured || !secrets.inviteSecretConfigured || !secrets.secretsAreDistinct) {
      throw new PersistenceConfigError(
        'Cloud Run requiere SESSION_SECRET e INVITE_SIGNING_SECRET distintos y de al menos 32 caracteres. Arranque bloqueado para conservar sesiones e invitaciones entre publicaciones.'
      );
    }
  } else if (env === 'production' && databaseBackend === 'sqlite') {
    console.warn(
      '[Persistence] ADVERTENCIA: El servidor está ejecutando SQLite local en entorno de producción. Para persistencia permanente entre Republish, configurá DATABASE_BACKEND=postgres y STORAGE_BACKEND=gcs.'
    );
  }

  if (databaseBackend === 'postgres') {
    // Valida credenciales, separación de entorno y rol restringido (lanza error si falta algo)
    loadPostgresRuntimeConfig();
  }

  if (storageBackend === 'gcs') {
    const bucket = (process.env.GCS_BUCKET_NAME || '').trim();
    assertStorageBucketMatchesEnvironment(env, bucket);
  }

  return {
    env,
    databaseBackend,
    storageBackend,
    isCloudRun,
    allowLocalFallback: false,
  };
}

/**
 * Valida la estabilidad de los secretos criptográficos de sesión e invitaciones.
 */
export function getSecretsReadinessReport(): {
  sessionSecretConfigured: boolean;
  inviteSecretConfigured: boolean;
  secretsAreDistinct: boolean;
  requireExplicitSecrets: boolean;
  bootstrapSecretConfigured: boolean;
} {
  const sessionSecret = (process.env.SESSION_SECRET || '').trim();
  const inviteSecret = (process.env.INVITE_SIGNING_SECRET || '').trim();
  return {
    sessionSecretConfigured: sessionSecret.length >= 32,
    inviteSecretConfigured: inviteSecret.length >= 32,
    secretsAreDistinct:
      sessionSecret.length >= 32 && inviteSecret.length >= 32 && sessionSecret !== inviteSecret,
    requireExplicitSecrets: process.env.REQUIRE_EXPLICIT_SECRETS === 'true',
    bootstrapSecretConfigured: Boolean((process.env.ADMIN_BOOTSTRAP_SECRET || '').trim()),
  };
}
