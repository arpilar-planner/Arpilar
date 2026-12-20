import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertStorageBucketMatchesEnvironment,
  isCloudRunEnvironment,
  PersistenceConfigError,
  resolveAppEnvironment,
  resolveStorageBackend,
  type StorageBackend,
} from '../postgres/config.ts';

export class StorageIntegrityError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'STORAGE_INTEGRITY_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'StorageIntegrityError';
  }
}

export interface StoredObjectResult {
  backend: StorageBackend;
  bucket: string;
  storagePath: string;
  objectGeneration: string;
  sha256Checksum: string;
  sizeBytes: number;
}

export interface StorageGetOptions {
  expectedBackend?: StorageBackend;
  expectedGeneration?: string;
  expectedSha256?: string;
  expectedBucket?: string;
  expectedSizeBytes?: number;
}

export interface StorageProvider {
  readonly backend: StorageBackend;
  readonly bucket: string;
  putObject(params: { storagePath: string; buffer: Buffer; mimeType: string }): Promise<StoredObjectResult>;
  getObject(storagePath: string, opts?: StorageGetOptions): Promise<Buffer | null>;
  deleteObject(storagePath: string): Promise<void>;
  exists(storagePath: string): Promise<boolean>;
  checkReadiness(): Promise<{ ok: boolean; detail: string }>;
}

function sanitizeRelativeObjectPath(storagePath: string): string {
  const cleaned = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0') || cleaned.split('/').some((seg) => seg === '..' || seg === '.')) {
    throw new Error('Ruta de archivo inválida.');
  }
  return cleaned;
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function assertReadIntegrity(
  buffer: Buffer,
  opts?: StorageGetOptions,
  actualBucket = '',
  actualBackend?: StorageBackend
): void {
  if (opts?.expectedBackend && actualBackend && opts.expectedBackend !== actualBackend) {
    throw new StorageIntegrityError(
      `El archivo pertenece a un backend distinto (${opts.expectedBackend}) al activo (${actualBackend}).`
    );
  }
  const expectedBucket = (opts?.expectedBucket || '').trim();
  if (expectedBucket && expectedBucket !== actualBucket) {
    throw new StorageIntegrityError(
      `El archivo pertenece a un bucket distinto (${expectedBucket}) al configurado actualmente (${actualBucket || 'local'}).`
    );
  }
  if (typeof opts?.expectedSizeBytes === 'number' && opts.expectedSizeBytes > 0 && buffer.length !== opts.expectedSizeBytes) {
    throw new StorageIntegrityError(
      `El tamaño del archivo descargado (${buffer.length} bytes) no coincide con el registrado (${opts.expectedSizeBytes} bytes).`
    );
  }
  const expectedSha = (opts?.expectedSha256 || '').trim().toLowerCase();
  if (expectedSha) {
    const actualSha = sha256Hex(buffer).toLowerCase();
    if (actualSha !== expectedSha) {
      throw new StorageIntegrityError(
        'Los bytes del archivo almacenado no coinciden con el checksum SHA-256 registrado.'
      );
    }
  }
}

/**
 * Proveedor local para desarrollo (confinado estrictamente dentro de baseDir).
 */
export function createLocalStorageProvider(baseDir: string): StorageProvider {
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError(
      'El almacenamiento en disco local está prohibido en Google Cloud Run. Configurá STORAGE_BACKEND=gcs y GCS_BUCKET_NAME.'
    );
  }
  const resolvedBase = path.resolve(baseDir);
  if (!fs.existsSync(resolvedBase)) {
    fs.mkdirSync(resolvedBase, { recursive: true });
  }

  const resolveConfined = (storagePath: string): string => {
    const clean = sanitizeRelativeObjectPath(storagePath);
    const full = path.resolve(resolvedBase, clean);
    if (!full.startsWith(resolvedBase + path.sep)) {
      throw new Error('Acceso fuera del directorio de archivos bloqueado.');
    }
    return full;
  };

  return {
    backend: 'local',
    bucket: '',
    async putObject({ storagePath, buffer }) {
      const clean = sanitizeRelativeObjectPath(storagePath);
      const full = resolveConfined(clean);
      const dir = path.dirname(full);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${full}.tmp`;
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, full);
      return {
        backend: 'local',
        bucket: '',
        storagePath: clean,
        objectGeneration: '',
        sha256Checksum: sha256Hex(buffer),
        sizeBytes: buffer.length,
      };
    },
    async getObject(storagePath, opts) {
      const full = resolveConfined(storagePath);
      if (!fs.existsSync(full)) return null;
      const buf = fs.readFileSync(full);
      assertReadIntegrity(buf, opts, '', 'local');
      return buf;
    },
    async deleteObject(storagePath) {
      const full = resolveConfined(storagePath);
      if (fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    },
    async exists(storagePath) {
      const full = resolveConfined(storagePath);
      return fs.existsSync(full);
    },
    async checkReadiness() {
      try {
        fs.accessSync(resolvedBase, fs.constants.R_OK | fs.constants.W_OK);
        return { ok: true, detail: `local:${resolvedBase}` };
      } catch (err) {
        return {
          ok: false,
          detail: err instanceof Error ? err.message : 'Directorio local no accesible',
        };
      }
    },
  };
}

/**
 * Obtiene un access token de la cuenta de servicio de Cloud Run / GCE Metadata Server
 * o de la variable de entorno temporal GCS_ACCESS_TOKEN (solo pruebas locales).
 * Nunca se guardan llaves privadas en el código.
 */
async function getGcsAccessToken(): Promise<string> {
  const envToken = (process.env.GCS_ACCESS_TOKEN || '').trim();
  if (envToken) return envToken;

  const metadataUrl =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
  const res = await fetch(metadataUrl, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`No se pudo obtener token de Google Cloud (${res.status}).`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Respuesta de credenciales de Google Cloud incompleta.');
  }
  return data.access_token;
}

/**
 * Proveedor Google Cloud Storage (modo fail-closed: nunca cae a disco local si falla GCS).
 * Compatible con buckets privados con Uniform Bucket-Level Access, Object Versioning y Soft Delete.
 */
export function createGcsStorageProvider(bucketName: string): StorageProvider {
  const cleanBucket = bucketName.trim();
  if (!cleanBucket) {
    throw new Error('STORAGE_BACKEND=gcs requiere GCS_BUCKET_NAME.');
  }

  return {
    backend: 'gcs',
    bucket: cleanBucket,
    async putObject({ storagePath, buffer, mimeType }) {
      const clean = sanitizeRelativeObjectPath(storagePath);
      const token = await getGcsAccessToken();
      const checksum = sha256Hex(buffer);
      const uploadUrl = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
        cleanBucket
      )}/o?uploadType=media&name=${encodeURIComponent(clean)}`;

      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': mimeType || 'application/octet-stream',
          'x-goog-meta-sha256': checksum,
        },
        body: new Uint8Array(buffer),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Error al subir archivo a Google Cloud Storage (${res.status}): ${body.slice(0, 200)}`);
      }
      const meta = (await res.json()) as { generation?: string; size?: string };
      return {
        backend: 'gcs',
        bucket: cleanBucket,
        storagePath: clean,
        objectGeneration: String(meta.generation || ''),
        sha256Checksum: checksum,
        sizeBytes: Number(meta.size || buffer.length),
      };
    },
    async getObject(storagePath, opts) {
      if (opts?.expectedBackend && opts.expectedBackend !== 'gcs') {
        throw new StorageIntegrityError(
          `El archivo pertenece a un backend distinto (${opts.expectedBackend}) al activo (gcs).`
        );
      }
      const expectedBucket = (opts?.expectedBucket || '').trim();
      if (expectedBucket && expectedBucket !== cleanBucket) {
        throw new StorageIntegrityError(
          `El archivo pertenece a un bucket distinto (${expectedBucket}) al configurado (${cleanBucket}).`
        );
      }
      const clean = sanitizeRelativeObjectPath(storagePath);
      const token = await getGcsAccessToken();
      const expectedGen = opts?.expectedGeneration?.trim() || '';
      const genQuery = expectedGen
        ? `&generation=${encodeURIComponent(expectedGen)}`
        : '';
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        cleanBucket
      )}/o/${encodeURIComponent(clean)}?alt=media${genQuery}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new Error(`Error al leer archivo desde Google Cloud Storage (${res.status}).`);
      }
      const headerGen = (res.headers.get('x-goog-generation') || '').trim();
      if (expectedGen && headerGen && headerGen !== expectedGen) {
        throw new StorageIntegrityError(
          `La generación del objeto devuelto por GCS (${headerGen}) no coincide con la registrada (${expectedGen}).`
        );
      }
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      assertReadIntegrity(buf, opts, cleanBucket, 'gcs');
      return buf;
    },
    async deleteObject(storagePath) {
      const clean = sanitizeRelativeObjectPath(storagePath);
      const token = await getGcsAccessToken();
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        cleanBucket
      )}/o/${encodeURIComponent(clean)}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) return;
      if (!res.ok) {
        throw new Error(`Error al revertir objeto en Google Cloud Storage (${res.status}).`);
      }
    },
    async exists(storagePath) {
      const clean = sanitizeRelativeObjectPath(storagePath);
      const token = await getGcsAccessToken();
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        cleanBucket
      )}/o/${encodeURIComponent(clean)}?fields=name`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404) return false;
      if (!res.ok) {
        throw new Error(`Error al verificar archivo en Google Cloud Storage (${res.status}).`);
      }
      return true;
    },
    async checkReadiness() {
      try {
        const token = await getGcsAccessToken();
        const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(cleanBucket)}?fields=name`;
        const res = await fetch(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) {
          return { ok: false, detail: `GCS bucket ${cleanBucket} devolvió HTTP ${res.status}` };
        }
        return { ok: true, detail: `gcs:${cleanBucket}` };
      } catch (err) {
        return {
          ok: false,
          detail: err instanceof Error ? err.message : 'GCS no accesible',
        };
      }
    },
  };
}

let testStorageProviderOverride: StorageProvider | null = null;

export function setStorageProviderForTests(provider: StorageProvider | null): void {
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError('No se puede inyectar StorageProvider de pruebas en Cloud Run.');
  }
  testStorageProviderOverride = provider;
}

export function getActiveTestStorageProvider(): StorageProvider | null {
  return testStorageProviderOverride;
}

export function createConfiguredStorageProvider(localFallbackDir: string): StorageProvider {
  const env = resolveAppEnvironment();
  const backend = resolveStorageBackend();
  if (backend === 'gcs') {
    const bucket = (process.env.GCS_BUCKET_NAME || '').trim();
    assertStorageBucketMatchesEnvironment(env, bucket);
    return createGcsStorageProvider(bucket);
  }
  if (isCloudRunEnvironment()) {
    throw new PersistenceConfigError(
      'Cloud Run exige STORAGE_BACKEND=gcs. No se permite usar disco local como alternativa.'
    );
  }
  return createLocalStorageProvider(localFallbackDir);
}
