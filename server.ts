import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import {
  checkEventAccess,
  checkLoginRateLimit,
  clearSessionCookie,
  createActivationToken,
  createSessionCookie,
  extractTokenFromRequest,
  getSessionInfoFromCookieHeader,
  getSessionInfoFromRequest,
  getSessionInfoFromToken,
  getUserFromRequest,
  hashActivationToken,
  INVITE_SIGNING_SECRET,
  isAllowedOrigin,
  isSessionActive,
  requireAdmin,
  requireAuth,
  requireEventEditAccess,
  requireManagement,
  requireStaff,
  resetLoginRateLimit,
  revokeAllUserSessions,
  revokeSessionToken,
  setSessionViewAsPlanner,
  type AuthUser,
  type AuthedRequest,
} from './server/auth.ts';
import {
  archiveRecordBeforeDelete,
  createOrRefreshDemoPlannerProfile,
  appDb as db,
  getActivePostgresAdapter,
  initAppDatabase,
  isPostgresBackend,
  deleteDemoPlannerProfile,
  exportDatabaseBackupPayload,
  generateInviteToken,
  getDemoPlannerStatus,
  getMaintenanceState,
  hashPasswordAsync,
  initSchema,
  isValidUsername,
  listArchivedRecords,
  listChangeHistory,
  logAudit,
  normalizePersonName,
  normalizeText,
  normalizeUsername,
  nowIso,
  recordChangeHistory,
  reserveNextWeddingCode,
  restoreArchivedRecord,
  restoreDatabaseBackupFromPayload,
  saveDatabaseBackupSync,
  scheduleDatabaseBackup,
  seedDefaultEventTasks,
  seedInitialCatalogs,
  setMaintenanceState,
  syncPastEventsStatus,
  UPLOADS_DIR,
  verifyPasswordAsync,
  type DatabaseBackupPayload,
} from './server/db.ts';
import {
  assertPersistenceBackendReady,
  getSecretsReadinessReport,
  isCloudRunEnvironment,
  resolveAppEnvironment,
  resolveDatabaseBackend,
  resolveStorageBackend,
} from './server/postgres/config.ts';
import {
  createConfiguredStorageProvider,
  getActiveTestStorageProvider,
  StorageIntegrityError,
  type StorageProvider,
} from './server/storage/storageProvider.ts';
import type { DbParamValue } from './server/database.ts';
import { DatabaseUnavailableError, PersistenceConfigError } from './server/postgres/config.ts';
import { ConcurrencyConflictError } from './server/postgres/adapter.ts';
import { parseGuestListPdfBuffer, parseSeatingPdfBuffer } from './server/pdfParser.ts';
import {
  cancelTargetReminders,
  computeReminderInstant,
  resolveEventRecipientUserIds,
  startScheduler,
  type ReminderRuleType,
} from './server/scheduler.ts';
import { buildXlsxBuffer, parseSpreadsheetBuffer } from './server/spreadsheets.ts';
import {
  askArpilarAssistant,
  AssistantError,
  isAssistantConfigured,
} from './server/assistant.ts';

// Initialization runs asynchronously inside startServer() so Cloud Run health checks bind port 3000 while DB/storage fail closed without SQLite/local fallback.

let activeStorageProvider: StorageProvider | null = null;
let startupPersistenceError: { message: string; code: string; statusCode: number } | null = null;

function createFailClosedStorageStub(
  reason: string,
  code = 'PERSISTENCE_CONFIG_ERROR'
): StorageProvider {
  const fail = async (): Promise<never> => {
    throw new PersistenceConfigError(reason);
  };
  return {
    backend: isCloudRunEnvironment() ? 'gcs' : 'local',
    bucket: '',
    putObject: fail,
    getObject: fail,
    deleteObject: fail,
    exists: fail,
    async checkReadiness() {
      return { ok: false, detail: `${code}: ${reason}` };
    },
  };
}

const getStorageProvider = (): StorageProvider => {
  const testOverride = getActiveTestStorageProvider();
  if (testOverride) return testOverride;
  if (activeStorageProvider) return activeStorageProvider;
  const msg =
    startupPersistenceError?.message ||
    'El almacenamiento externo no está inicializado. Operación bloqueada de forma segura.';
  return createFailClosedStorageStub(msg, startupPersistenceError?.code);
};

const app = express();

// Wrap Express 4 handlers so rejected Promises (including DatabaseUnavailableError 503) always reach the error middleware.
const wrapExpressHandler = (fn: unknown) => {
  if (typeof fn !== 'function' || fn.length >= 4) return fn;
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      const result = (fn as (...args: unknown[]) => unknown)(req, res, next);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
};
for (const method of ['get', 'post', 'put', 'patch', 'delete', 'use'] as const) {
  const original = app[method].bind(app);
  (app as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
    const wrapped = args.map((arg) => (Array.isArray(arg) ? arg.map(wrapExpressHandler) : wrapExpressHandler(arg)));
    return (original as (...a: unknown[]) => unknown)(...wrapped);
  };
}
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

// Global server-side Maintenance Mode gate: when active, blocks EVERY /api/* route
// (including public invitations, RSVP, files, activation tokens, and non-admin data)
// except minimal auth endpoints needed for admins to sign in or check status.
app.use('/api', async (req, res, next) => {
  if (startupPersistenceError) {
    res.status(startupPersistenceError.statusCode).json({
      error: startupPersistenceError.message,
      code: startupPersistenceError.code,
      persistenceBlocked: true,
      maintenanceMode: true,
    });
    return;
  }
  const maintenance = await getMaintenanceState();
  if (!maintenance.enabled) {
    next();
    return;
  }
  const pathKey = `${req.method.toUpperCase()} ${req.path}`;
  if (
    pathKey === 'GET /auth/me' ||
    pathKey === 'POST /auth/login' ||
    pathKey === 'POST /auth/logout' ||
    pathKey === 'POST /auth/bootstrap-admin'
  ) {
    next();
    return;
  }
  const sessionInfo = await getSessionInfoFromRequest(req);
  if (sessionInfo && sessionInfo.realUser.role === 'admin') {
    next();
    return;
  }
  res.status(503).json({
    error:
      maintenance.message ||
      'La plataforma se encuentra temporalmente en mantenimiento. Volvé a intentarlo más tarde.',
    maintenanceMode: true,
  });
});

// CSRF protection for cookie-authenticated mutating API requests
app.use('/api', (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (req.path.startsWith('/public/rsvp/')) {
    next();
    return;
  }
  const { source } = extractTokenFromRequest(req);
  if (source === 'cookie') {
    const hasOriginHeader = typeof req.headers.origin === 'string' && req.headers.origin.trim().length > 0;
    const hasCustomHeader = Boolean(req.headers['x-requested-with']);
    if ((hasOriginHeader && !isAllowedOrigin(req)) || (!hasOriginHeader && !hasCustomHeader)) {
      res.status(403).json({ error: 'Solicitud bloqueada por verificación de origen.' });
      return;
    }
  }
  next();
});

// Automatic local persistence backup on successful mutating API calls
app.use('/api', (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  res.on('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 400) {
      const p = req.path || '';
      if (
        p.startsWith('/auth/bootstrap-admin') ||
        p.startsWith('/auth/activate-token') ||
        p.startsWith('/team/planners') ||
        p.startsWith('/admin/demo-planner') ||
        p === '/events'
      ) {
        void saveDatabaseBackupSync();
      } else {
        scheduleDatabaseBackup();
      }
    }
  });
  next();
});

const MAX_SINGLE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_MULTI_UPLOAD_FILES = 10;
const MAX_MULTI_UPLOAD_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MiB aggregate cap

const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SINGLE_UPLOAD_BYTES,
    files: 1,
    fields: 20,
    parts: 25,
  },
});

const uploadMulti = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SINGLE_UPLOAD_BYTES,
    files: MAX_MULTI_UPLOAD_FILES,
    fields: 20,
    parts: 35,
  },
});

function resolveSafeUploadPath(storagePath: string): string | null {
  if (!storagePath || storagePath.includes('\0')) return null;
  const baseDir = path.resolve(UPLOADS_DIR);
  const resolved = path.resolve(baseDir, storagePath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

// =======================
// REAL-TIME WEBSOCKET HUB (STAFF)
// =======================
interface WsClientEntry {
  ws: WebSocket;
  user: AuthUser;
  realUserId: string;
  sessionId: string;
  expiresAtMs: number;
}

const staffWsClients = new Map<string, Set<WsClientEntry>>();

function disconnectUserWebSockets(
  userId: string,
  options?: { sessionId?: string; exceptSessionId?: string; code?: number; reason?: string }
): void {
  const entries = staffWsClients.get(userId);
  if (!entries || entries.size === 0) return;
  for (const entry of Array.from(entries)) {
    if (options?.sessionId && entry.sessionId !== options.sessionId) continue;
    if (options?.exceptSessionId && entry.sessionId === options.exceptSessionId) continue;
    try {
      entry.ws.close(options?.code ?? 4001, options?.reason ?? 'Session revoked');
    } catch {
      // ignore closing errors
    }
    entries.delete(entry);
  }
  if (entries.size === 0) {
    staffWsClients.delete(userId);
  }
}

async function verifyActiveWsEntry(entry: WsClientEntry): Promise<boolean> {
  if (entry.expiresAtMs < Date.now()) {
    try {
      entry.ws.close(4001, 'Session expired');
    } catch {
      // ignore
    }
    return false;
  }
  const freshSession = await isSessionActive(entry.sessionId, entry.realUserId);
  if (!freshSession || !['admin', 'planner', 'executive'].includes(freshSession.user.role)) {
    try {
      entry.ws.close(4001, 'Session revoked');
    } catch {
      // ignore
    }
    return false;
  }
  if ((await getMaintenanceState()).enabled && freshSession.realUser.role !== 'admin') {
    try {
      entry.ws.close(4003, 'Maintenance mode');
    } catch {
      // ignore
    }
    return false;
  }
  entry.user = freshSession.user;
  return true;
}

async function sendWsToUser(userId: string, payload: unknown): Promise<void> {
  const entries = staffWsClients.get(userId);
  if (!entries || entries.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const entry of Array.from(entries)) {
    if (!await verifyActiveWsEntry(entry)) {
      entries.delete(entry);
      continue;
    }
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(serialized);
    }
  }
  if (entries.size === 0) staffWsClients.delete(userId);
}

async function broadcastWsToStaff(
  payload: unknown,
  options?: { excludeUserId?: string; roles?: ('admin' | 'planner' | 'executive')[] }
): Promise<void> {
  const serialized = JSON.stringify(payload);
  for (const [uid, entries] of Array.from(staffWsClients.entries())) {
    if (options?.excludeUserId && uid === options.excludeUserId) continue;
    for (const entry of Array.from(entries)) {
      if (!await verifyActiveWsEntry(entry)) {
        entries.delete(entry);
        continue;
      }
      if (options?.roles && !options.roles.includes(entry.user.role as 'admin' | 'planner' | 'executive')) {
        continue;
      }
      if (entry.ws.readyState === WebSocket.OPEN) {
        entry.ws.send(serialized);
      }
    }
    if (entries.size === 0) staffWsClients.delete(uid);
  }
}

async function createAndPushNotification(params: {
  recipientUserId: string;
  eventId?: string | null;
  eventName?: string;
  title: string;
  body: string;
  targetSection: string;
  linkId?: string;
}): Promise<void> {
  const id = `ntf_${crypto.randomUUID()}`;
  const createdAt = nowIso();
  const cleanEventId = params.eventId || null;
  const cleanLinkId = params.linkId || '';
  await db.prepare(
    `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, link_id, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    id,
    params.recipientUserId,
    cleanEventId,
    params.title.slice(0, 220),
    params.body.slice(0, 500),
    params.targetSection,
    cleanLinkId,
    createdAt
  );
  sendWsToUser(params.recipientUserId, {
    type: 'notification',
    notification: {
      id,
      eventId: cleanEventId,
      eventName: params.eventName || '',
      title: params.title.slice(0, 220),
      body: params.body.slice(0, 500),
      targetSection: params.targetSection,
      linkId: cleanLinkId,
      readAt: null,
      createdAt,
    },
  });
}

async function notifyVisitNotesUpdated(params: {
  actor: AuthUser;
  visitId: string;
  visitDate: string;
  venueName: string;
  clientNames: string;
  visitNotes: string;
}): Promise<void> {
  const recipients = await db
    .prepare(
      `SELECT id FROM users
       WHERE active = 1 AND role IN ('executive', 'admin') AND id != ? AND deleted_at IS NULL `
    )
    .all(params.actor.id) as { id: string }[];
  const excerpt = params.visitNotes.trim().slice(0, 150);
  const title = `Notas de la visita · ${params.clientNames}`;
  const body = `${params.actor.displayName} anotó en ${params.venueName || 'Salón'} (${params.visitDate}): "${excerpt}"`;
  for (const r of recipients) {
    await createAndPushNotification({
      recipientUserId: r.id,
      eventId: null,
      title,
      body,
      targetSection: 'calendario',
      linkId: params.visitId,
    });
  }
}

function detectRealFileType(
  buf: Buffer
): { ok: true; mime: string; ext: string } | { ok: false; error: string } {
  if (buf.length < 12) {
    return { ok: false, error: 'El archivo está vacío o dañado.' };
  }
  // PDF: %PDF-
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return { ok: true, mime: 'application/pdf', ext: 'pdf' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ok: true, mime: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ok: true, mime: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF .... WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ok: true, mime: 'image/webp', ext: 'webp' };
  }
  return {
    ok: false,
    error: 'Formato no permitido. Solo se aceptan archivos reales JPG, PNG, WebP o PDF de hasta 10 MB.',
  };
}

function isValidHttpUrl(str: string): boolean {
  if (!str) return true;
  try {
    const u = new URL(str);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

// INVITE_SIGNING_SECRET is loaded as an independent high-entropy secret in ./server/auth.ts

interface SignedGuestInvitePayload {
  ec: string;
  ln: string;
  fn: string;
  em?: string;
  ag?: 'adulto' | 'adolescente' | 'menor';
  gs?: 'a_comer' | 'despues_de_comer';
}

function signGuestInvitePayload(payload: SignedGuestInvitePayload): string {
  const clean: SignedGuestInvitePayload = {
    ec: payload.ec.trim(),
    ln: payload.ln.trim().slice(0, 150),
    fn: payload.fn.trim().slice(0, 150),
    ...(payload.em?.trim() ? { em: payload.em.trim().slice(0, 200) } : {}),
    ...(payload.ag && payload.ag !== 'adulto' ? { ag: payload.ag } : {}),
    ...(payload.gs === 'despues_de_comer' ? { gs: 'despues_de_comer' } : {}),
  };
  const body = Buffer.from(JSON.stringify(clean), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', INVITE_SIGNING_SECRET)
    .update(body)
    .digest('base64url')
    .slice(0, 16);
  return `${body}.${sig}`;
}

function verifyGuestInvitePayload(
  token: string,
  expectedEventCode: string
): {
  lastName: string;
  firstName: string;
  email: string;
  ageGroup: 'adulto' | 'adolescente' | 'menor';
  guestSegment: 'a_comer' | 'despues_de_comer';
} | null {
  try {
    const trimmed = token.trim();
    const dotIdx = trimmed.lastIndexOf('.');
    if (dotIdx <= 0) return null;
    const body = trimmed.slice(0, dotIdx);
    const sig = trimmed.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', INVITE_SIGNING_SECRET)
      .update(body)
      .digest('base64url')
      .slice(0, 16);
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedGuestInvitePayload;
    if (
      !parsed ||
      typeof parsed.ec !== 'string' ||
      parsed.ec.trim().toLowerCase() !== expectedEventCode.trim().toLowerCase() ||
      typeof parsed.ln !== 'string' ||
      !parsed.ln.trim() ||
      typeof parsed.fn !== 'string' ||
      !parsed.fn.trim()
    ) {
      return null;
    }
    return {
      lastName: parsed.ln.trim().slice(0, 150),
      firstName: parsed.fn.trim().slice(0, 150),
      email: typeof parsed.em === 'string' ? parsed.em.trim().slice(0, 200) : '',
      ageGroup: parsed.ag && ['adulto', 'adolescente', 'menor'].includes(parsed.ag) ? parsed.ag : 'adulto',
      guestSegment: parsed.gs === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer',
    };
  } catch {
    return null;
  }
}

function parseExpectedRowVersion(raw: unknown, fallback?: unknown): number | undefined {
  for (const candidate of [raw, fallback]) {
    if (candidate !== undefined && candidate !== null && candidate !== '') {
      const n = Number(candidate);
      if (Number.isFinite(n) && n >= 0) {
        return Math.floor(n);
      }
    }
  }
  return undefined;
}

async function mapEventRow(ev: Record<string, unknown>, user: { id: string; role: string; isPlannerManager?: boolean }) {
  const venue = ev.venue_id
    ? (await db.prepare(`SELECT color, maps_url FROM venues WHERE id = ?`).get(ev.venue_id as string) as
        | { color: string; maps_url: string }
        | undefined)
    : ev.venue_name
    ? (await db
        .prepare(`SELECT color, maps_url FROM venues WHERE lower(name) = lower(?)`)
        .get(ev.venue_name as string) as { color: string; maps_url: string } | undefined)
    : undefined;
  const planner = ev.planner_id
    ? (await db
        .prepare(`SELECT display_name, planner_color FROM users WHERE id = ? AND deleted_at IS NULL `)
        .get(ev.planner_id as string) as { display_name: string; planner_color: string } | undefined)
    : undefined;
  const stats = await db
    .prepare(
      `SELECT COUNT(*) as registered, SUM(CASE WHEN rsvp_status = 'confirmed' THEN 1 ELSE 0 END) as confirmed
       FROM guests WHERE event_id = ? AND deleted_at IS NULL `
    )
    .get(ev.id as string) as { registered: number; confirmed: number | null };

  const isCoupleLinked =
    user.role === 'couple'
      ? Boolean(
          await db
            .prepare(`SELECT 1 FROM event_user_access WHERE event_id = ? AND user_id = ?`)
            .get(ev.id as string, user.id)
        )
      : false;

  const isManagement = user.role === 'admin' || user.role === 'executive';
  const canAccessDetail =
    isManagement ||
    user.role === 'planner' ||
    isCoupleLinked;
  const canEdit =
    isManagement ||
    (user.role === 'planner' && (Boolean(user.isPlannerManager) || ev.planner_id === user.id)) ||
    isCoupleLinked;

  let invFile: { original_name: string; mime_type: string } | undefined;
  let invAfterFile: { original_name: string; mime_type: string } | undefined;
  let coupleAccounts: { id: string; username: string; displayName: string; active: boolean }[] = [];

  if (canAccessDetail) {
    if (ev.invitation_file_id) {
      invFile = await db
        .prepare(`SELECT original_name, mime_type FROM uploaded_files WHERE id = ? AND deleted_at IS NULL `)
        .get(ev.invitation_file_id as string) as
        | { original_name: string; mime_type: string }
        | undefined;
    }
    if (ev.invitation_after_file_id) {
      invAfterFile = await db
        .prepare(`SELECT original_name, mime_type FROM uploaded_files WHERE id = ? AND deleted_at IS NULL `)
        .get(ev.invitation_after_file_id as string) as
        | { original_name: string; mime_type: string }
        | undefined;
    }
    coupleAccounts = (
      await db
        .prepare(
          `SELECT u.id, u.username, u.display_name, u.active
           FROM users u
           JOIN event_user_access eua ON eua.user_id = u.id
           WHERE eua.event_id = ? AND u.deleted_at IS NULL `
        )
        .all(ev.id as string) as { id: string; username: string; display_name: string; active: number }[]
    ).map((c) => ({
      id: c.id,
      username: c.username,
      displayName: c.display_name,
      active: c.active === 1,
    }));
  }

  const isStaffUser = user.role !== 'couple';
  const rawGroomName = (ev.groom_name as string) || '';
  const rawBrideName = (ev.bride_name as string) || '';

  return {
    id: ev.id as string,
    code: ev.code as string,
    name: ev.name as string,
    partner1Name: (ev.partner1_name as string) || '',
    partner2Name: (ev.partner2_name as string) || '',
    eventType: ev.event_type as string,
    customEventType: (ev.custom_event_type as string) || '',
    startAt: ev.start_at as string,
    endAt: (ev.end_at as string) || '',
    venueId: (ev.venue_id as string) || '',
    venueName: (ev.venue_name as string) || '',
    venueArea: (ev.venue_area as string) || '',
    locationText: canAccessDetail ? ((ev.location_text as string) || '') : '',
    venueMapsUrl: canAccessDetail ? (venue?.maps_url || '') : '',
    venueColor: venue?.color || '#6B7B65',
    expectedGuests: Number(ev.expected_guests) || 0,
    registeredCount: stats?.registered || 0,
    confirmedCount: stats?.confirmed || 0,
    plannerId: (ev.planner_id as string) || null,
    plannerName: planner?.display_name || 'Sin asignar',
    plannerColor: planner?.planner_color || '#9E9589',
    assignedByName: (ev.assigned_by_name as string) || '',
    salesExecutive: (ev.sales_executive as string) || '',
    status: ev.status as string,
    revision: Number(ev.revision) || 1,
    rowVersion: Number(ev.row_version ?? ev.revision ?? 1) || 1,
    canAccessDetail,
    canEdit,
    invitationFileId: canAccessDetail ? ((ev.invitation_file_id as string) || null) : null,
    invitationFileName: canAccessDetail ? (invFile?.original_name || null) : null,
    invitationFileMime: canAccessDetail ? (invFile?.mime_type || null) : null,
    invitationAfterFileId: canAccessDetail ? ((ev.invitation_after_file_id as string) || null) : null,
    invitationAfterFileName: canAccessDetail ? (invAfterFile?.original_name || null) : null,
    invitationAfterFileMime: canAccessDetail ? (invAfterFile?.mime_type || null) : null,
    invitationTimeAComer: canAccessDetail ? ((ev.invitation_time_a_comer as string) || '') : '',
    invitationTimeDespues: canAccessDetail ? ((ev.invitation_time_despues as string) || '') : '',
    invitationFormTextAComer: canAccessDetail ? ((ev.invitation_form_text_a_comer as string) || '') : '',
    invitationFormTextDespues: canAccessDetail ? ((ev.invitation_form_text_despues as string) || '') : '',
    invitationMessage: canAccessDetail ? ((ev.invitation_message as string) || '') : '',
    closingDate: (ev.closing_date as string) || '',
    eventFormat: ((ev.event_format as string) || '') as '' | 'formal' | 'coctel',
    executiveComments: isStaffUser && canAccessDetail ? ((ev.executive_comments as string) || '') : '',
    confirmedTime: canAccessDetail ? ((ev.confirmed_time as string) || '') : '',
    confirmedGuests:
      canAccessDetail && ev.confirmed_guests !== null && ev.confirmed_guests !== undefined
        ? Number(ev.confirmed_guests)
        : null,
    groomName: canAccessDetail ? rawGroomName || ((ev.partner1_name as string) || '') : '',
    groomPhone: canAccessDetail ? ((ev.groom_phone as string) || '') : '',
    groomEmail: canAccessDetail ? ((ev.groom_email as string) || '') : '',
    brideName: canAccessDetail ? rawBrideName || ((ev.partner2_name as string) || '') : '',
    bridePhone: canAccessDetail ? ((ev.bride_phone as string) || '') : '',
    brideEmail: canAccessDetail ? ((ev.bride_email as string) || '') : '',
    ceremonyInVenue: canAccessDetail ? (((ev.ceremony_in_venue as string) || '') as '' | 'si' | 'no') : '',
    ceremonyType: canAccessDetail ? ((ev.ceremony_type as string) || '') : '',
    ceremonyHasMass: canAccessDetail ? (((ev.ceremony_has_mass as string) || '') as '' | 'con_misa' | 'sin_misa') : '',
    ceremonyOfficiant: canAccessDetail ? ((ev.ceremony_officiant as string) || '') : '',
    ceremonyDuration: canAccessDetail ? ((ev.ceremony_duration as string) || '') : '',
    ceremonyComments: canAccessDetail ? ((ev.ceremony_comments as string) || '') : '',
    ceremonyLocation: canAccessDetail ? ((ev.ceremony_location as string) || '') : '',
    ceremonyBrideEntryTime: canAccessDetail ? ((ev.ceremony_bride_entry_time as string) || '') : '',
    salonRoundTablesManual:
      canAccessDetail && ev.salon_round_tables_manual !== null && ev.salon_round_tables_manual !== undefined
        ? Number(ev.salon_round_tables_manual)
        : null,
    salonTablesCustomNote: canAccessDetail ? ((ev.salon_tables_custom_note as string) || '') : '',
    headTableType: canAccessDetail
      ? (((ev.head_table_type as string) || '') as '' | 'rectangular' | 'redonda' | 'sin_mesa')
      : '',
    headTableCapacity:
      canAccessDetail && ev.head_table_capacity !== null && ev.head_table_capacity !== undefined
        ? Number(ev.head_table_capacity)
        : null,
    menuSubfolderEnabled: canAccessDetail
      ? isStaffUser
        ? Number(ev.menu_subfolder_enabled) === 1
        : await hasConfirmedCateringVendor(ev.id as string)
      : false,
    vendorsNotes: canAccessDetail ? ((ev.vendors_notes as string) || '') : '',
    vendorsPlannerNotes: isStaffUser && canAccessDetail ? ((ev.vendors_planner_notes as string) || '') : '',
    coupleAccounts,
  };
}

// =======================
// AUTH ROUTES
// =======================
function serializeAuthUser(u: AuthUser) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    displayName: u.displayName,
    phone: u.phone,
    email: u.email,
    plannerColor: u.plannerColor,
    isPlannerManager: u.isPlannerManager,
    active: u.active,
    impersonatingFromAdmin: u.impersonatingFromAdmin ?? null,
  };
}

app.get('/api/auth/me', async (req, res) => {
  const maintenance = await getMaintenanceState();
  const sessionInfo = await getSessionInfoFromRequest(req);
  const totalUsers = (await db.prepare(`SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL`).get() as { c: number }).c;
  const visibleUser =
    sessionInfo && (!maintenance.enabled || sessionInfo.realUser.role === 'admin')
      ? sessionInfo.user
      : null;
  res.json({
    user: visibleUser ? serializeAuthUser(visibleUser) : null,
    hasAnyUsers: totalUsers > 0,
    requiresBootstrapSecret: Boolean((process.env.ADMIN_BOOTSTRAP_SECRET || '').trim()),
    maintenanceMode: maintenance.enabled,
    maintenanceMessage: maintenance.message,
  });
});

app.get('/api/admin/maintenance', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
  res.json(await getMaintenanceState());
});

app.put('/api/admin/maintenance', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { enabled, message } = req.body as { enabled?: unknown; message?: unknown };
  if (typeof enabled !== 'boolean') {
    res.status(400).json({ error: 'Indicá un estado válido para el modo mantenimiento.' });
    return;
  }
  const updated = await setMaintenanceState(
    enabled,
    req.user!.displayName || req.user!.username,
    typeof message === 'string' ? message : undefined
  );
  await logAudit(
    req.user!.id,
    req.user!.displayName,
    enabled ? 'maintenance_enabled' : 'maintenance_disabled',
    'app_settings',
    'maintenance_mode',
    { enabled, message: updated.message }
  );

  // Immediately disconnect all non-admin staff WebSockets when maintenance is enabled
  if (enabled) {
    for (const [, entries] of staffWsClients.entries()) {
      for (const entry of entries) {
        if (entry.user.role !== 'admin') {
          try {
            if (entry.ws.readyState === WebSocket.OPEN) {
              entry.ws.send(JSON.stringify({ type: 'maintenance_enabled' }));
            }
            entry.ws.close(4003, 'Maintenance mode');
          } catch {
            // ignore closing errors
          }
        }
      }
    }
  }

  res.json(updated);
});

app.post('/api/auth/bootstrap-admin', async (req, res) => {
  const { username, password, displayName, phone, email, bootstrapSecret } = req.body as {
    username?: string;
    password?: string;
    displayName?: string;
    phone?: string;
    email?: string;
    bootstrapSecret?: string;
  };

  const configuredBootstrapSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
  if (configuredBootstrapSecret) {
    const provided = typeof bootstrapSecret === 'string' ? bootstrapSecret.trim() : '';
    const expectedBuf = Buffer.from(configuredBootstrapSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      res.status(403).json({ error: 'Código de instalación inválido para crear la cuenta de administración.' });
      return;
    }
  }

  if (!username || !isValidUsername(username)) {
    res.status(400).json({ error: 'El usuario debe tener entre 3 y 50 caracteres (letras sin tilde, números, ., -, _).' });
    return;
  }
  if (!password || password.length < 6) {
    res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
    return;
  }
  if (!displayName || !displayName.trim()) {
    res.status(400).json({ error: 'Ingresá un nombre visible.' });
    return;
  }

  const passwordHash = await hashPasswordAsync(password);
  const id = `usr_${crypto.randomUUID()}`;
  const now = nowIso();
  const cleanUser = normalizeUsername(username);

  const alreadyConfigured = await db.withTransaction(async (tx) => {
    const totalUsers = Number(((await tx.prepare(`SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL`).get()) as { c: number | string }).c || 0);
    if (totalUsers > 0) {
      return true;
    }
    await tx.prepare(
      `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', ?, ?, ?, '#3F4C3B', 1, 1, ?, ?)`
    ).run(id, cleanUser, passwordHash, displayName.trim(), (phone || '').trim(), (email || '').trim(), now, now);
    return false;
  });
  if (alreadyConfigured) {
    res.status(403).json({ error: 'Ya existe una cuenta de administración configurada.' });
    return;
  }

  const sessionToken = await createSessionCookie(res, { id, session_version: 1 }, req);
  res.json({
    sessionToken,
    user: {
      id,
      username: cleanUser,
      role: 'admin',
      displayName: displayName.trim(),
      phone: (phone || '').trim(),
      email: (email || '').trim(),
      plannerColor: '#3F4C3B',
      active: true,
    },
  });
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Completá usuario y contraseña.' });
    return;
  }
  const normUser = normalizeUsername(username);
  const ip = req.ip || 'local';
  const rateKey = `${ip}:${normUser}`;
  if (!checkLoginRateLimit(rateKey)) {
    res.status(429).json({ error: 'Demasiados intentos de ingreso. Esperá unos minutos e intentá nuevamente.' });
    return;
  }

  const row = await db
    .prepare(`SELECT * FROM users WHERE username = ? AND deleted_at IS NULL `)
    .get(normUser) as
    | {
        id: string;
        username: string;
        password_hash: string | null;
        role: 'admin' | 'planner' | 'executive' | 'couple';
        display_name: string;
        phone: string;
        email: string;
        planner_color: string;
        is_planner_manager: number;
        active: number;
        session_version: number;
      }
    | undefined;

  const passwordOk =
    Boolean(row && row.password_hash) && (await verifyPasswordAsync(password, row!.password_hash));
  if (!row || !passwordOk) {
    res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    return;
  }
  if (row.active !== 1) {
    res.status(403).json({ error: 'Tu acceso está pendiente de activación o deshabilitado. Pedí un enlace a Arpilar.' });
    return;
  }
  const maintenance = await getMaintenanceState();
  if (maintenance.enabled && row.role !== 'admin') {
    res.status(503).json({
      error:
        'La plataforma se encuentra en mantenimiento. Solo administración puede ingresar en este momento.',
      maintenanceMode: true,
    });
    return;
  }

  resetLoginRateLimit(rateKey);
  const sessionToken = await createSessionCookie(res, { id: row.id, session_version: row.session_version }, req);
  res.json({
    sessionToken,
    user: {
      id: row.id,
      username: row.username,
      role: row.role,
      displayName: row.display_name,
      phone: row.phone,
      email: row.email,
      plannerColor: row.planner_color,
      isPlannerManager: row.role === 'planner' && row.is_planner_manager === 1,
      active: true,
    },
  });
});

app.post('/api/auth/logout', async (req, res) => {
  const { token } = extractTokenFromRequest(req);
  if (token) {
    const revoked = await revokeSessionToken(token);
    if (revoked) {
      disconnectUserWebSockets(revoked.userId, {
        sessionId: revoked.sessionId,
        code: 4001,
        reason: 'Logged out',
      });
    }
  }
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  if (!currentPassword || !newPassword || newPassword.length < 6) {
    res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
    return;
  }
  const row = await db.prepare(`SELECT password_hash, session_version FROM users WHERE id = ? AND deleted_at IS NULL `).get(user.id) as
    | { password_hash: string | null; session_version: number }
    | undefined;
  const currentOk = Boolean(row) && (await verifyPasswordAsync(currentPassword, row!.password_hash));
  if (!row || !currentOk) {
    res.status(400).json({ error: 'La contraseña actual no coincide.' });
    return;
  }
  const nextHash = await hashPasswordAsync(newPassword);
  const nextVersion = row.session_version + 1;
  await db.prepare(`UPDATE users SET password_hash = ?, session_version = ?, updated_at = ? WHERE id = ?`).run(
    nextHash,
    nextVersion,
    nowIso(),
    user.id
  );
  await revokeAllUserSessions(user.id);
  disconnectUserWebSockets(user.id, { code: 4001, reason: 'Password changed' });
  const sessionToken = await createSessionCookie(res, { id: user.id, session_version: nextVersion }, req);
  await logAudit(user.id, user.displayName, 'change_password', 'user', user.id);
  res.json({ ok: true, sessionToken });
});

app.patch('/api/auth/profile', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const body = req.body as {
    displayName?: string;
    email?: string;
    phone?: string;
  };
  const nextDisplayName =
    body.displayName !== undefined ? String(body.displayName).trim().slice(0, 120) : user.displayName;
  const nextEmail =
    body.email !== undefined ? String(body.email).trim().slice(0, 160) : user.email || '';
  const nextPhone =
    body.phone !== undefined ? String(body.phone).trim().slice(0, 60) : user.phone || '';

  if (nextDisplayName.length < 2) {
    res.status(400).json({ error: 'El nombre debe tener al menos 2 caracteres.' });
    return;
  }
  if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    res.status(400).json({ error: 'Ingresá un correo electrónico válido.' });
    return;
  }

  await db.prepare(`UPDATE users SET display_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?`).run(
    nextDisplayName,
    nextEmail,
    nextPhone,
    nowIso(),
    user.id
  );
  await logAudit(user.id, nextDisplayName, 'update_profile', 'user', user.id);
  res.json({
    user: serializeAuthUser({
      ...user,
      displayName: nextDisplayName,
      email: nextEmail,
      phone: nextPhone,
    }),
  });
});

app.get('/api/auth/token-info', async (req, res) => {
  const rawToken = String(req.query.token || '');
  if (!rawToken) {
    res.status(400).json({ valid: false, error: 'Falta el token de acceso.' });
    return;
  }
  const tokenRow = await db
    .prepare(
      `SELECT t.expires_at, t.used_at, u.username, u.display_name, u.role
       FROM access_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(hashActivationToken(rawToken)) as
    | { expires_at: string; used_at: string | null; username: string; display_name: string; role: string }
    | undefined;

  if (!tokenRow) {
    res.json({ valid: false, error: 'Este enlace no existe o es inválido. Solicitá uno nuevo al equipo de Arpilar.' });
    return;
  }
  if (tokenRow.used_at) {
    res.json({ valid: false, used: true, error: 'Este enlace ya fue utilizado. Solicitá uno nuevo al equipo de Arpilar.' });
    return;
  }
  if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
    res.json({ valid: false, expired: true, error: 'Este enlace venció (vigencia de 7 días). Solicitá uno nuevo al equipo de Arpilar.' });
    return;
  }
  res.json({
    valid: true,
    username: tokenRow.username,
    displayName: tokenRow.display_name,
    role: tokenRow.role,
  });
});

app.post('/api/auth/activate-token', async (req, res) => {
  const { token, password, username } = req.body as {
    token?: string;
    password?: string;
    username?: string;
  };
  if (!token || !password || password.length < 6) {
    res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
    return;
  }
  const tokenHash = hashActivationToken(token);
  const tokenRow = await db
    .prepare(`SELECT id, user_id, expires_at, used_at FROM access_tokens WHERE token_hash = ?`)
    .get(tokenHash) as
    | { id: string; user_id: string; expires_at: string; used_at: string | null }
    | undefined;

  if (!tokenRow || tokenRow.used_at || new Date(tokenRow.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'El enlace venció o ya fue utilizado. Pedí uno nuevo a Arpilar.' });
    return;
  }

  const userRow = await db.prepare(`SELECT * FROM users WHERE id = ? AND deleted_at IS NULL `).get(tokenRow.user_id) as
    | {
        id: string;
        username: string;
        role: 'admin' | 'planner' | 'executive' | 'couple';
        display_name: string;
        phone: string;
        email: string;
        planner_color: string;
        is_planner_manager: number;
        session_version: number;
      }
    | undefined;
  if (!userRow) {
    res.status(404).json({ error: 'Cuenta no encontrada.' });
    return;
  }

  let finalUsername = userRow.username;
  if (username && normalizeUsername(username) !== userRow.username) {
    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'Usuario inválido (3 a 50 caracteres, sin tildes ni espacios).' });
      return;
    }
    const norm = normalizeUsername(username);
    const conflict = await db.prepare(`SELECT id FROM users WHERE username = ? AND id != ? AND deleted_at IS NULL `).get(norm, userRow.id);
    if (conflict) {
      res.status(409).json({ error: 'Ese nombre de usuario ya está en uso.' });
      return;
    }
    finalUsername = norm;
  }

  const passwordHash = await hashPasswordAsync(password);
  const now = nowIso();
  const nextVersion = userRow.session_version + 1;
  await db.withTransaction(async (tx) => {
    await tx.prepare(
      `UPDATE users SET username = ?, password_hash = ?, active = 1, session_version = ?, updated_at = ? WHERE id = ?`
    ).run(finalUsername, passwordHash, nextVersion, now, userRow.id);
    await tx.prepare(`UPDATE access_tokens SET used_at = ? WHERE id = ?`).run(now, tokenRow.id);
  });

  await revokeAllUserSessions(userRow.id);
  disconnectUserWebSockets(userRow.id, { code: 4001, reason: 'Account activated' });
  const sessionToken = await createSessionCookie(res, { id: userRow.id, session_version: nextVersion }, req);
  res.json({
    sessionToken,
    user: {
      id: userRow.id,
      username: finalUsername,
      role: userRow.role,
      displayName: userRow.display_name,
      phone: userRow.phone,
      email: userRow.email,
      plannerColor: userRow.planner_color,
      isPlannerManager: userRow.role === 'planner' && userRow.is_planner_manager === 1,
      active: true,
    },
  });
});

// =======================
// TEAM / PLANNERS (ADMIN)
// =======================
app.get('/api/team/planners', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const isManagement = req.user!.role === 'admin' || req.user!.role === 'executive';
  const includeAll = req.user!.role === 'admin' && req.query.includeAll === '1';
  const rows = await db
    .prepare(
      includeAll
        ? `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, created_at
           FROM users WHERE role IN ('planner', 'executive') AND deleted_at IS NULL ORDER BY role ASC, display_name ASC`
        : `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, created_at
           FROM users WHERE role = 'planner' AND deleted_at IS NULL ORDER BY display_name ASC`
    )
    .all() as {
    id: string;
    username: string;
    role: 'planner' | 'executive';
    display_name: string;
    phone: string;
    email: string;
    planner_color: string;
    is_planner_manager: number;
    active: number;
    created_at: string;
  }[];

  res.json(
    rows.map((r) => ({
      id: r.id,
      username: r.username,
      role: r.role,
      displayName: r.display_name,
      phone: isManagement ? r.phone : '',
      email: isManagement ? r.email : '',
      plannerColor: r.planner_color,
      isPlannerManager: r.role === 'planner' && r.is_planner_manager === 1,
      active: r.active === 1,
      createdAt: r.created_at,
    }))
  );
});

app.get('/api/team/executives', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const isManagement = req.user!.role === 'admin' || req.user!.role === 'executive';
  const rows = await db
    .prepare(
      `SELECT id, username, role, display_name, phone, email, planner_color, active, created_at
       FROM users WHERE role IN ('executive', 'admin') AND deleted_at IS NULL ORDER BY display_name ASC`
    )
    .all() as {
    id: string;
    username: string;
    role: 'executive' | 'admin';
    display_name: string;
    phone: string;
    email: string;
    planner_color: string;
    active: number;
    created_at: string;
  }[];

  res.json(
    rows.map((r) => ({
      id: r.id,
      username: r.username,
      role: r.role,
      displayName: r.display_name,
      phone: isManagement ? r.phone : '',
      email: isManagement ? r.email : '',
      plannerColor: r.planner_color,
      active: r.active === 1,
      createdAt: r.created_at,
    }))
  );
});

app.post('/api/team/planners', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { displayName, username, phone, email, plannerColor, role, isPlannerManager } = req.body as {
    displayName?: string;
    username?: string;
    phone?: string;
    email?: string;
    plannerColor?: string;
    role?: 'planner' | 'executive';
    isPlannerManager?: boolean;
  };
  const targetRole: 'planner' | 'executive' = role === 'executive' ? 'executive' : 'planner';
  const managerFlag = targetRole === 'planner' && Boolean(isPlannerManager) ? 1 : 0;
  if (!displayName || !displayName.trim()) {
    res.status(400).json({ error: 'Ingresá nombre y apellido de la integrante.' });
    return;
  }
  if (!username || !isValidUsername(username)) {
    res.status(400).json({ error: 'Usuario inválido (3 a 50 caracteres, letras sin tilde, números, ., -, _).' });
    return;
  }
  const normUser = normalizeUsername(username);
  const exists = await db.prepare(`SELECT id FROM users WHERE username = ? AND deleted_at IS NULL `).get(normUser);
  if (exists) {
    res.status(409).json({ error: 'Ese usuario ya existe.' });
    return;
  }

  const id = `usr_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
  ).run(id, normUser, targetRole, displayName.trim(), (phone || '').trim(), (email || '').trim(), plannerColor || '#6B7B65', managerFlag, now, now);

  const rawToken = await createActivationToken(id, req.user!.id);
  await logAudit(req.user!.id, req.user!.displayName, targetRole === 'executive' ? 'create_executive' : 'create_planner', 'user', id, { username: normUser, managerFlag });
  res.status(201).json({
    planner: {
      id,
      username: normUser,
      role: targetRole,
      displayName: displayName.trim(),
      phone: (phone || '').trim(),
      email: (email || '').trim(),
      plannerColor: plannerColor || '#6B7B65',
      isPlannerManager: managerFlag === 1,
      active: false,
      createdAt: now,
    },
    activationToken: rawToken,
  });
});

app.patch('/api/team/planners/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const { displayName, phone, email, plannerColor, active, role, isPlannerManager } = req.body as {
    displayName?: string;
    phone?: string;
    email?: string;
    plannerColor?: string;
    active?: boolean;
    role?: 'planner' | 'executive';
    isPlannerManager?: boolean;
  };
  const existing = await db.prepare(`SELECT * FROM users WHERE id = ? AND role IN ('planner', 'executive') AND deleted_at IS NULL `).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Integrante no encontrada.' });
    return;
  }
  const nextRole = role === 'executive' || role === 'planner' ? role : (existing.role as string);
  const nextManagerFlag =
    nextRole === 'planner'
      ? isPlannerManager !== undefined
        ? isPlannerManager
          ? 1
          : 0
        : Number(existing.is_planner_manager) === 1
          ? 1
          : 0
      : 0;
  const nextActive = active !== undefined ? (active ? 1 : 0) : (existing.active as number);
  const roleOrAccessChanged =
    nextRole !== (existing.role as string) ||
    nextManagerFlag !== Number(existing.is_planner_manager) ||
    nextActive !== Number(existing.active);
  const nextSessionVersion = roleOrAccessChanged
    ? Number(existing.session_version || 1) + 1
    : Number(existing.session_version || 1);

  await db.prepare(
    `UPDATE users SET role = ?, display_name = ?, phone = ?, email = ?, planner_color = ?, is_planner_manager = ?, active = ?, session_version = ?, updated_at = ? WHERE id = ?`
  ).run(
    nextRole,
    displayName !== undefined ? displayName.trim() : (existing.display_name as string),
    phone !== undefined ? phone.trim() : (existing.phone as string),
    email !== undefined ? email.trim() : (existing.email as string),
    plannerColor !== undefined ? plannerColor : (existing.planner_color as string),
    nextManagerFlag,
    nextActive,
    nextSessionVersion,
    nowIso(),
    id
  );
  if (roleOrAccessChanged) {
    await revokeAllUserSessions(id);
    disconnectUserWebSockets(id, { code: 4001, reason: 'Permissions changed' });
  }
  await logAudit(req.user!.id, req.user!.displayName, 'update_planner', 'user', id);
  res.json({ ok: true });
});

app.post('/api/team/planners/:id/reset-link', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const existing = await db
    .prepare(`SELECT id, session_version FROM users WHERE id = ? AND role IN ('planner', 'executive') AND deleted_at IS NULL `)
    .get(id) as { id: string; session_version: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Integrante no encontrada.' });
    return;
  }
  await db.prepare(`UPDATE users SET session_version = ?, updated_at = ? WHERE id = ?`).run(
    existing.session_version + 1,
    nowIso(),
    id
  );
  await revokeAllUserSessions(id);
  disconnectUserWebSockets(id, { code: 4001, reason: 'Access reset' });
  const rawToken = await createActivationToken(id, req.user!.id);
  await logAudit(req.user!.id, req.user!.displayName, 'reset_link_planner', 'user', id);
  res.json({ activationToken: rawToken });
});

// Admin-only fictitious demo planner & view-as-planner preview
app.get('/api/admin/demo-planner', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
  res.json(await getDemoPlannerStatus());
});

app.post('/api/admin/demo-planner', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const result = await createOrRefreshDemoPlannerProfile(req.user!.id, req.user!.displayName);
  await logAudit(req.user!.id, req.user!.displayName, 'create_demo_planner', 'user', result.planner?.id || '');
  res.json(result);
});

app.delete('/api/admin/demo-planner', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const result = await deleteDemoPlannerProfile();
  await logAudit(req.user!.id, req.user!.displayName, 'delete_demo_planner', 'user', 'usr_demo_planner');
  res.json(result);
});

app.post('/api/admin/view-as-planner', requireAuth, async (req: AuthedRequest, res) => {
  const realUser = req.realUser;
  if (!realUser || realUser.role !== 'admin' || !realUser.sessionId) {
    res.status(403).json({ error: 'Solo administración general puede usar la vista de planner.' });
    return;
  }
  const { plannerId } = req.body as { plannerId?: string };
  if (!plannerId || typeof plannerId !== 'string') {
    res.status(400).json({ error: 'Indicá la planner que querés visualizar.' });
    return;
  }
  const target = await db
    .prepare(
      `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version
       FROM users WHERE id = ? AND role = 'planner' AND active = 1 AND deleted_at IS NULL `
    )
    .get(plannerId) as
    | {
        id: string;
        username: string;
        role: 'planner';
        display_name: string;
        phone: string;
        email: string;
        planner_color: string;
        is_planner_manager: number;
        active: number;
        session_version: number;
      }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'No encontramos una planner activa con ese identificador.' });
    return;
  }
  if (!await setSessionViewAsPlanner(realUser.sessionId, realUser.id, target.id)) {
    res.status(401).json({ error: 'Sesión expirada. Volvé a iniciar sesión.' });
    return;
  }
  await logAudit(realUser.id, realUser.displayName, 'admin_view_as_planner', 'user', target.id);
  const effective: AuthUser = {
    id: target.id,
    username: target.username,
    role: 'planner',
    displayName: target.display_name,
    phone: target.phone,
    email: target.email,
    plannerColor: target.planner_color,
    isPlannerManager: target.is_planner_manager === 1,
    active: true,
    sessionVersion: target.session_version,
    sessionId: realUser.sessionId,
    impersonatingFromAdmin: {
      id: realUser.id,
      username: realUser.username,
      displayName: realUser.displayName,
    },
  };
  res.json({ user: serializeAuthUser(effective) });
});

app.post('/api/admin/stop-view-as', requireAuth, async (req: AuthedRequest, res) => {
  const realUser = req.realUser;
  if (!realUser || realUser.role !== 'admin' || !realUser.sessionId) {
    res.status(403).json({ error: 'Solo administración general puede salir de la vista previa.' });
    return;
  }
  await setSessionViewAsPlanner(realUser.sessionId, realUser.id, null);
  await logAudit(realUser.id, realUser.displayName, 'admin_stop_view_as_planner', 'user', realUser.id);
  res.json({ user: serializeAuthUser({ ...realUser, impersonatingFromAdmin: null }) });
});

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipArchive(entries: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const sum = crc32(uncompressed);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5421, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(uncompressed.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5421, 14);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(uncompressed.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectProjectFilesForZip(rootDir: string): { name: string; data: Buffer }[] {
  const excludedDirs = new Set(['node_modules', 'dist', '.git', 'data', '.aistudio']);
  const excludedFiles = new Set(['.env', 'bun.lock']);
  const results: { name: string; data: Buffer }[] = [];

  const walk = (dir: string, relPrefix: string) => {
    const dirents = fs.readdirSync(dir, { withFileTypes: true });
    for (const d of dirents) {
      const rel = relPrefix ? `${relPrefix}/${d.name}` : d.name;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (excludedDirs.has(d.name)) continue;
        walk(full, rel);
      } else if (d.isFile()) {
        if (excludedFiles.has(d.name)) continue;
        if (
          d.name.endsWith('.log') ||
          d.name.endsWith('.db') ||
          d.name.endsWith('.db-wal') ||
          d.name.endsWith('.db-shm') ||
          d.name.endsWith('.sqlite') ||
          d.name.endsWith('.sqlite-wal') ||
          d.name.endsWith('.sqlite-shm')
        ) {
          continue;
        }
        if (rel.startsWith('public/assets/aistudio/')) continue;
        results.push({ name: rel, data: fs.readFileSync(full) });
      }
    }
  };

  walk(rootDir, '');
  return results;
}

app.get('/api/admin/export-project-zip', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const entries = collectProjectFilesForZip(process.cwd());
    const zipBuffer = buildZipArchive(entries);
    await logAudit(req.user!.id, req.user!.displayName, 'export_project_zip', 'system', 'project', {
      fileCount: entries.length,
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="arpilar-planner-proyecto.zip"');
    res.send(zipBuffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'No se pudo generar el archivo ZIP.',
    });
  }
});

app.get('/api/admin/backup', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const payload = await exportDatabaseBackupPayload();
    await logAudit(req.user!.id, req.user!.displayName, 'export_db_backup', 'system', 'database', {
      users: payload.tables.users?.length || 0,
      events: payload.tables.events?.length || 0,
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="arpilar-respaldo-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'No se pudo exportar el respaldo.',
    });
  }
});

app.post('/api/admin/restore-backup', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const payload = req.body as DatabaseBackupPayload;
    const result = await restoreDatabaseBackupFromPayload(payload, { onlyIfEmpty: false });
    await logAudit(req.user!.id, req.user!.displayName, 'restore_db_backup', 'system', 'database', result);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'No se pudo restaurar el respaldo.',
    });
  }
});

// Papelera de recuperación y auditoría detallada (solo administración)
app.get('/api/admin/trash', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const tableName = typeof req.query.table === 'string' ? req.query.table.trim() : undefined;
  const includeRestored = req.query.includeRestored === '1';
  const rows = await listArchivedRecords({ tableName, includeRestored, limit: 120 });
  res.json({ items: rows });
});

app.post('/api/admin/trash/:trashId/restore', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await restoreArchivedRecord(req.params.trashId, req.user!.id, req.user!.displayName);
    await logAudit(req.user!.id, req.user!.displayName, 'restore_archived_record', result.tableName, result.recordId, {
      trashId: req.params.trashId,
      alreadyRestored: result.alreadyRestored,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'No se pudo recuperar el registro archivado.',
    });
  }
});

app.get('/api/admin/change-history', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const tableName = typeof req.query.table === 'string' ? req.query.table.trim() : undefined;
  const recordId = typeof req.query.recordId === 'string' ? req.query.recordId.trim() : undefined;
  const eventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : undefined;
  const rows = await listChangeHistory({ tableName, recordId, eventId, limit: 120 });
  res.json({ items: rows });
});

app.get('/api/admin/persistence-readiness', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
  const env = resolveAppEnvironment();
  const databaseBackend = resolveDatabaseBackend();
  const storageBackend = resolveStorageBackend();
  const secrets = getSecretsReadinessReport();
  const activeStorage = getStorageProvider();

  let databaseCheck: Record<string, unknown>;
  let databaseReady = false;
  try {
    if (databaseBackend === 'postgres') {
      const adapter = getActivePostgresAdapter();
      if (!adapter) {
        databaseCheck = { ok: false, detail: 'Adaptador PostgreSQL no inicializado.' };
      } else {
        const pgReady = await adapter.verifyRuntimeReadiness();
        databaseReady = true;
        databaseCheck = {
          ok: true,
          database: pgReady.database,
          currentUser: pgReady.currentUser,
          schemaComplete: pgReady.schemaComplete,
          migrationsCount: pgReady.migrationsCount,
          latestMigration: pgReady.latestMigration,
          privilegesOk: pgReady.privilegesOk,
          hasDestructiveDeletePrivilege: pgReady.hasDestructiveDeletePrivilege,
          usersCount: pgReady.usersCount,
          installationEnv: pgReady.installationEnv,
        };
      }
    } else {
      await db.healthCheck();
      const usersRow = await db.prepare(`SELECT COUNT(*) AS c FROM users`).get<{ c: number | string }>();
      const usersCount = Number(usersRow?.c || 0);
      databaseReady = usersCount > 0;
      databaseCheck = {
        ok: databaseReady,
        engine: 'sqlite',
        usersCount,
      };
    }
  } catch (err) {
    databaseReady = false;
    databaseCheck = {
      ok: false,
      error: err instanceof Error ? err.message : 'Error verificando base de datos.',
    };
  }

  let storageCheck: { ok: boolean; detail: string };
  try {
    storageCheck = await activeStorage.checkReadiness();
  } catch (err) {
    storageCheck = {
      ok: false,
      detail: err instanceof Error ? err.message : 'Error verificando almacenamiento.',
    };
  }

  res.json({
    ok: databaseReady && storageCheck.ok,
    env,
    databaseBackend,
    storageBackend: activeStorage.backend,
    storageBucket: activeStorage.bucket,
    externalDatabaseActive: databaseBackend === 'postgres',
    externalStorageActive: activeStorage.backend === 'gcs',
    secrets,
    databaseCheck,
    storageCheck,
    postgresPreparationReady: databaseBackend === 'postgres' ? databaseReady : true,
    gcsPreparationReady: activeStorage.backend === 'gcs' ? storageCheck.ok : true,
  });
});

// =======================
// VENUES & VENDORS CATALOGS
// =======================
app.get('/api/venues', requireAuth, async (_req, res) => {
  const rows = await db
    .prepare(`SELECT * FROM venues WHERE active = 1 ORDER BY name ASC`)
    .all() as {
    id: string;
    name: string;
    areas_json: string;
    location_text: string;
    maps_url: string;
    color: string;
    active: number;
  }[];
  res.json(
    rows.map((v) => ({
      id: v.id,
      name: v.name,
      areas: JSON.parse(v.areas_json || '[]') as string[],
      locationText: v.location_text,
      mapsUrl: v.maps_url || '',
      color: v.color,
      active: v.active === 1,
    }))
  );
});

app.patch('/api/venues/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const { locationText, mapsUrl, color, areas } = req.body as {
    locationText?: string;
    mapsUrl?: string;
    color?: string;
    areas?: string[];
  };
  const existing = await db.prepare(`SELECT * FROM venues WHERE id = ?`).get(id) as
    | { location_text: string; maps_url: string; color: string; areas_json: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Salón no encontrado.' });
    return;
  }
  const cleanMapsUrl = mapsUrl !== undefined ? mapsUrl.trim().slice(0, 600) : existing.maps_url || '';
  if (cleanMapsUrl && !isValidHttpUrl(cleanMapsUrl)) {
    res.status(400).json({ error: 'El link de Google Maps debe comenzar con http:// o https://.' });
    return;
  }
  await db.prepare(
    `UPDATE venues SET location_text = ?, maps_url = ?, color = ?, areas_json = ?, updated_at = ? WHERE id = ?`
  ).run(
    locationText !== undefined ? locationText.trim() : existing.location_text,
    cleanMapsUrl,
    color !== undefined ? color : existing.color,
    areas !== undefined ? JSON.stringify(areas) : existing.areas_json,
    nowIso(),
    id
  );
  await logAudit(req.user!.id, req.user!.displayName, 'update_venue', 'venue', id);
  res.json({ ok: true });
});

app.get('/api/vendors', requireAuth, async (_req, res) => {
  const rows = await db
    .prepare(`SELECT * FROM vendors WHERE active = 1 ORDER BY category ASC, subcategory ASC, name ASC`)
    .all() as {
    id: string;
    name: string;
    category: 'catering' | 'barra' | 'djs' | 'foto_video' | 'ambientadoras' | 'extras';
    subcategory: string;
    description: string;
    website_url: string;
    instagram_handle: string;
    phone: string;
    email: string;
    image_url: string;
    active: number;
  }[];
  res.json(
    rows.map((v) => ({
      id: v.id,
      name: v.name,
      category: v.category,
      subcategory: v.subcategory,
      description: v.description,
      websiteUrl: v.website_url,
      instagramHandle: v.instagram_handle,
      phone: v.phone,
      email: v.email || '',
      imageUrl: v.image_url,
      active: v.active === 1,
    }))
  );
});

const VALID_VENDOR_CATEGORIES = ['catering', 'barra', 'djs', 'foto_video', 'ambientadoras', 'extras'];

app.post('/api/vendors', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const { name, category, subcategory, description, websiteUrl, instagramHandle, phone, email, imageUrl } = req.body as {
    name?: string;
    category?: string;
    subcategory?: string;
    description?: string;
    websiteUrl?: string;
    instagramHandle?: string;
    phone?: string;
    email?: string;
    imageUrl?: string;
  };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Ingresá el nombre del proveedor.' });
    return;
  }
  if (!category || !VALID_VENDOR_CATEGORIES.includes(category)) {
    res.status(400).json({ error: 'Categoría inválida.' });
    return;
  }
  if (websiteUrl && !isValidHttpUrl(websiteUrl)) {
    res.status(400).json({ error: 'El sitio web debe comenzar con http:// o https://' });
    return;
  }
  if (email && email.trim() && !isValidEmail(email)) {
    res.status(400).json({ error: 'Ingresá un email válido.' });
    return;
  }
  const id = `vendor_${crypto.randomUUID()}`;
  const defaultImg =
    category === 'ambientadoras'
      ? '/vendors/ambientacion-1.svg'
      : category === 'djs'
      ? '/vendors/dj-1.svg'
      : category === 'barra'
      ? '/vendors/barra-1.svg'
      : '/vendors/extra-juegos.svg';

  await db.prepare(
    `INSERT INTO vendors (id, name, category, subcategory, description, website_url, instagram_handle, phone, email, image_url, active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    name.trim(),
    category,
    (subcategory || '').trim(),
    (description || '').trim(),
    (websiteUrl || '').trim(),
    (instagramHandle || '').trim(),
    (phone || '').trim(),
    (email || '').trim(),
    (imageUrl || '').trim() || defaultImg,
    nowIso()
  );
  await logAudit(req.user!.id, req.user!.displayName, 'create_vendor', 'vendor', id);
  res.status(201).json({ id });
});

app.patch('/api/vendors/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const existing = await db.prepare(`SELECT * FROM vendors WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Proveedor no encontrado.' });
    return;
  }
  const { name, category, subcategory, description, websiteUrl, instagramHandle, phone, email, imageUrl } = req.body as {
    name?: string;
    category?: string;
    subcategory?: string;
    description?: string;
    websiteUrl?: string;
    instagramHandle?: string;
    phone?: string;
    email?: string;
    imageUrl?: string;
  };
  if (websiteUrl && !isValidHttpUrl(websiteUrl)) {
    res.status(400).json({ error: 'El sitio web debe comenzar con http:// o https://' });
    return;
  }
  if (email && email.trim() && !isValidEmail(email)) {
    res.status(400).json({ error: 'Ingresá un email válido.' });
    return;
  }
  await db.prepare(
    `UPDATE vendors SET name = ?, category = ?, subcategory = ?, description = ?, website_url = ?, instagram_handle = ?, phone = ?, email = ?, image_url = ?, updated_at = ? WHERE id = ?`
  ).run(
    name !== undefined ? name.trim() : (existing.name as string),
    category !== undefined && VALID_VENDOR_CATEGORIES.includes(category)
      ? category
      : (existing.category as string),
    subcategory !== undefined ? subcategory.trim() : (existing.subcategory as string),
    description !== undefined ? description.trim() : (existing.description as string),
    websiteUrl !== undefined ? websiteUrl.trim() : (existing.website_url as string),
    instagramHandle !== undefined ? instagramHandle.trim() : (existing.instagram_handle as string),
    phone !== undefined ? phone.trim() : (existing.phone as string),
    email !== undefined ? email.trim() : ((existing.email as string) || ''),
    imageUrl !== undefined && imageUrl.trim() ? imageUrl.trim() : (existing.image_url as string),
    nowIso(),
    id
  );
  res.json({ ok: true });
});

app.delete('/api/vendors/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  await db.prepare(`UPDATE vendors SET active = 0, updated_at = ? WHERE id = ?`).run(nowIso(), req.params.id);
  await logAudit(req.user!.id, req.user!.displayName, 'delete_vendor', 'vendor', req.params.id);
  res.json({ ok: true });
});

// =======================
// APP SETTINGS JSON HELPERS (ZERO-DDL PERSISTENCE)
// =======================
async function readJsonAppSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get<{ value: string }>(key);
  if (!row || !row.value) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonAppSetting(key: string, value: unknown, updatedBy: string): Promise<void> {
  const now = nowIso();
  const serialized = JSON.stringify(value);
  const cleanBy = (updatedBy || 'Sistema').trim().slice(0, 120);
  await db
    .prepare(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
    .run(key, serialized, cleanBy, now);
}

const VALID_EVENTS_TABLE_COLUMNS = new Set([
  'name',
  'clients',
  'date',
  'eventType',
  'venue',
  'guests',
  'catering',
  'menuType',
  'ambientacion',
  'dj',
  'fotoVideo',
  'otros',
  'status',
  'observations',
]);

app.get('/api/user/preferences', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const cols = await readJsonAppSetting<string[] | null>(`user_pref:events_table_cols:${userId}`, null);
  const visibleCols = Array.isArray(cols)
    ? cols.filter((c): c is string => typeof c === 'string' && VALID_EVENTS_TABLE_COLUMNS.has(c))
    : undefined;
  res.json({ eventsTableColumns: visibleCols });
});

app.put('/api/user/preferences', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const body = (req.body || {}) as { eventsTableColumns?: unknown };
  if (body.eventsTableColumns !== undefined) {
    if (!Array.isArray(body.eventsTableColumns)) {
      res.status(400).json({ error: 'Preferencias de columnas inválidas.' });
      return;
    }
    const cleaned = Array.from(
      new Set(
        body.eventsTableColumns.filter(
          (c): c is string => typeof c === 'string' && VALID_EVENTS_TABLE_COLUMNS.has(c)
        )
      )
    );
    await writeJsonAppSetting(`user_pref:events_table_cols:${user.id}`, cleaned, user.displayName);
    res.json({ ok: true, eventsTableColumns: cleaned });
    return;
  }
  res.json({ ok: true });
});

// =======================
// ASISTENTE ARPILAR (READ-ONLY HELP WITH SERVER-SIDE GEMINI)
// =======================
app.get('/api/assistant/status', requireAuth, (_req: AuthedRequest, res) => {
  res.json({ configured: isAssistantConfigured() });
});

app.post('/api/assistant/ask', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const body = (req.body || {}) as {
    question?: unknown;
    screenId?: unknown;
    screenLabel?: unknown;
  };
  const question = typeof body.question === 'string' ? body.question : '';
  const screenId = typeof body.screenId === 'string' ? body.screenId.slice(0, 80) : 'inicio';
  const screenLabel = typeof body.screenLabel === 'string' ? body.screenLabel.slice(0, 120) : 'Inicio';

  try {
    const answer = await askArpilarAssistant({
      userId: user.id,
      question,
      role: user.role,
      isPlannerManager: Boolean(user.isPlannerManager),
      screenId,
      screenLabel,
    });
    res.json({ answer });
  } catch (err) {
    if (err instanceof AssistantError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({
      error: 'El asistente no está disponible en este momento. Intentá nuevamente en unos minutos.',
      code: 'ASSISTANT_UPSTREAM_ERROR',
    });
  }
});

// =======================
// EVENTS & PANEO GENERAL
// =======================
async function enrichEventsForTable(
  events: Record<string, unknown>[],
  user: { id: string; role: string; isPlannerManager?: boolean }
) {
  if (events.length === 0) return events;
  const accessibleIds = events
    .filter((e) => Boolean(e.canAccessDetail))
    .map((e) => String(e.id));
  if (accessibleIds.length === 0) return events;

  const placeholders = accessibleIds.map(() => '?').join(', ');
  const vendorRows = await db
    .prepare(
      `SELECT ev.event_id, ev.name, ev.category, ev.catering_format, ev.planner_confirmed,
              v.category AS catalog_category
       FROM event_vendors ev
       LEFT JOIN vendors v ON v.id = ev.vendor_id
       WHERE ev.event_id IN (${placeholders}) AND ev.deleted_at IS NULL
       ORDER BY ev.planner_confirmed DESC, ev.name ASC`
    )
    .all(...accessibleIds) as {
      event_id: string;
      name: string;
      category: string;
      catering_format: string;
      planner_confirmed: number;
      catalog_category: string | null;
    }[];

  const prodRows = await db
    .prepare(
      `SELECT event_id, general_comments
       FROM event_production_sheets
       WHERE event_id IN (${placeholders})`
    )
    .all(...accessibleIds) as {
      event_id: string;
      general_comments: string | null;
    }[];

  const vendorsByEvent = new Map<string, typeof vendorRows>();
  for (const row of vendorRows) {
    const list = vendorsByEvent.get(row.event_id) || [];
    list.push(row);
    vendorsByEvent.set(row.event_id, list);
  }
  const prodByEvent = new Map<string, (typeof prodRows)[number]>();
  for (const row of prodRows) {
    prodByEvent.set(row.event_id, row);
  }

  const isStaff = user.role !== 'couple';
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  return events.map((ev) => {
    if (!ev.canAccessDetail) return ev;
    const evId = String(ev.id);
    const vList = vendorsByEvent.get(evId) || [];
    const contracted = vList.filter((v) => Number(v.planner_confirmed) === 1);
    const effectiveVendors = contracted;

    const cateringNames: string[] = [];
    const cateringFormats = new Set<string>();
    const ambientacion: string[] = [];
    const dj: string[] = [];
    const fotoVideo: string[] = [];
    const otros: string[] = [];

    for (const v of effectiveVendors) {
      const cat = norm(String(v.category || v.catalog_category || ''));
      const vName = String(v.name || '').trim();
      if (!vName) continue;
      if (cat.includes('catering') || cat.includes('gastronomia')) {
        cateringNames.push(vName);
        if (v.catering_format === 'formal') cateringFormats.add('Formal');
        else if (v.catering_format === 'coctel') cateringFormats.add('Cocktail');
      } else if (cat.includes('ambient') || cat.includes('decor') || cat.includes('flor')) {
        ambientacion.push(vName);
      } else if (cat.includes('dj') || cat.includes('music') || cat.includes('sonido') || cat.includes('banda') || cat.includes('tecnic')) {
        dj.push(vName);
      } else if (cat.includes('foto') || cat.includes('video') || cat.includes('film')) {
        fotoVideo.push(vName);
      } else {
        otros.push(vName);
      }
    }

    const evFormatRaw = typeof ev.eventFormat === 'string' ? ev.eventFormat : '';
    const fallbackFormat = evFormatRaw
      ? /cocktail|c[oó]ctel/i.test(evFormatRaw)
        ? 'Cocktail'
        : /formal/i.test(evFormatRaw)
        ? 'Formal'
        : evFormatRaw.trim()
      : '';

    const menuType =
      cateringFormats.size > 0
        ? Array.from(cateringFormats).join(' / ')
        : fallbackFormat;

    const prod = prodByEvent.get(evId);
    const execComments = typeof ev.executiveComments === 'string' ? ev.executiveComments.trim() : '';
    const vendorsPlannerNotes = typeof ev.vendorsPlannerNotes === 'string' ? ev.vendorsPlannerNotes.trim() : '';
    const prodGeneralComments = prod?.general_comments?.trim() || '';

    const obsParts: string[] = [];
    if (isStaff && execComments) {
      obsParts.push(execComments);
    }
    if (isStaff && vendorsPlannerNotes) {
      obsParts.push(vendorsPlannerNotes);
    }
    if (isStaff && prodGeneralComments) {
      obsParts.push(prodGeneralComments);
    }

    return {
      ...ev,
      cateringSummary: {
        names: cateringNames.join(', '),
        menuType,
      },
      providersSummary: {
        ambientacion: ambientacion.join(', '),
        dj: dj.join(', '),
        fotoVideo: fotoVideo.join(', '),
        otros: otros.join(', '),
      },
      observationsSummary: isStaff ? obsParts.join(' · ') : '',
    };
  });
}

app.get('/api/events', requireAuth, async (req: AuthedRequest, res) => {
  await syncPastEventsStatus();
  const user = req.user!;
  let rows: Record<string, unknown>[];
  if (user.role === 'couple') {
    rows = await db
      .prepare(
        `SELECT e.* FROM events e
         JOIN event_user_access eua ON eua.event_id = e.id
         WHERE eua.user_id = ? AND e.deleted_at IS NULL ORDER BY e.start_at ASC`
      )
      .all(user.id) as Record<string, unknown>[];
  } else {
    rows = await db.prepare(`SELECT * FROM events WHERE deleted_at IS NULL ORDER BY start_at ASC`).all() as Record<string, unknown>[];
  }
  const mapped = await Promise.all(rows.map((ev) => mapEventRow(ev, user)));
  res.json(await enrichEventsForTable(mapped as Record<string, unknown>[], user));
});

app.post('/api/events', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const {
    name,
    partner1Name,
    partner2Name,
    eventType,
    customEventType,
    startAt,
    endAt,
    venueId,
    venueArea,
    expectedGuests,
    plannerId,
    salesExecutive,
    createCoupleAccount,
    coupleUsername,
    coupleInitials,
    closingDate,
    eventFormat,
    executiveComments,
  } = req.body as {
    name?: string;
    partner1Name?: string;
    partner2Name?: string;
    eventType?: 'casamiento' | 'corporativo' | 'xv' | 'cumpleanos' | 'personalizado';
    customEventType?: string;
    startAt?: string;
    endAt?: string;
    venueId?: string;
    venueArea?: string;
    expectedGuests?: number;
    plannerId?: string | null;
    salesExecutive?: string;
    createCoupleAccount?: boolean;
    coupleUsername?: string;
    coupleInitials?: string;
    closingDate?: string;
    eventFormat?: string;
    executiveComments?: string;
  };

  if (!eventType || !['casamiento', 'corporativo', 'xv', 'cumpleanos', 'personalizado'].includes(eventType)) {
    res.status(400).json({ error: 'Tipo de evento inválido.' });
    return;
  }
  if (!startAt) {
    res.status(400).json({ error: 'Seleccioná la fecha del evento.' });
    return;
  }

  let normalizedEndAt = (endAt || '').trim();
  if (normalizedEndAt) {
    const startDatePart = startAt.slice(0, 10);
    const endDatePart = normalizedEndAt.slice(0, 10);
    if (endDatePart < startDatePart) {
      res.status(400).json({ error: 'La fecha de finalización no puede ser anterior a la de inicio.' });
      return;
    }
    if (endDatePart === startDatePart && normalizedEndAt < startAt && normalizedEndAt.includes('T') && startAt.includes('T')) {
      const [y, m, d] = startDatePart.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1));
      const nextIso = next.toISOString().slice(0, 10);
      normalizedEndAt = `${nextIso}${normalizedEndAt.slice(10)}`;
    }
  }

  let eventName = (name || '').trim();
  let p1 = (partner1Name || '').trim();
  let p2 = (partner2Name || '').trim();
  if (eventType === 'casamiento') {
    if ((!p1 || !p2) && eventName) {
      const cleaned = eventName.replace(/^casamiento\s+/i, '').trim();
      const parts = cleaned.split(/\s+(?:y|&|e)\s+|\s*[&/]\s*/i).map((s) => s.trim()).filter(Boolean);
      if (!p1 && parts[0]) p1 = parts[0];
      if (!p2 && parts[1]) p2 = parts[1];
    }
    if (!eventName && p1 && p2) {
      eventName = `Casamiento ${p1} & ${p2}`;
    }
    if (!eventName) {
      res.status(400).json({ error: 'Ingresá el nombre del evento o de los novios.' });
      return;
    }
  } else if (!eventName) {
    res.status(400).json({ error: 'Ingresá el nombre del evento.' });
    return;
  }

  if (eventType === 'personalizado' && !(customEventType || '').trim()) {
    res.status(400).json({ error: 'Especificá el tipo de evento personalizado.' });
    return;
  }

  let venueName = '';
  let locationText = '';
  if (venueId) {
    const v = await db.prepare(`SELECT name, location_text FROM venues WHERE id = ?`).get(venueId) as
      | { name: string; location_text: string }
      | undefined;
    if (v) {
      venueName = v.name;
      locationText = v.location_text
        ? venueArea
          ? `${v.location_text} · ${venueArea}`
          : v.location_text
        : '';
    }
  }

  let code: string;
  try {
    code = await reserveNextWeddingCode();
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo generar el ID del evento.' });
    return;
  }

  const eventId = `evt_${crypto.randomUUID()}`;
  const now = nowIso();
  const canAssignOthers =
    user.role === 'admin' || user.role === 'executive' || Boolean(user.isPlannerManager);
  const cleanPlannerId = !canAssignOthers
    ? user.id
    : plannerId && plannerId !== 'unassigned'
      ? plannerId
      : user.role === 'planner'
        ? user.id
        : null;

  const cleanClosingDate = typeof closingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(closingDate.trim()) ? closingDate.trim() : '';
  const cleanEventFormat = eventFormat === 'formal' || eventFormat === 'coctel' ? eventFormat : '';
  const cleanExecComments = typeof executiveComments === 'string' ? executiveComments.trim().slice(0, 5000) : '';

  await db.prepare(
    `INSERT INTO events (
      id, code, name, partner1_name, partner2_name, event_type, custom_event_type,
      start_at, end_at, venue_id, venue_name, venue_area, location_text, expected_guests,
      planner_id, assigned_by_id, assigned_by_name, sales_executive, status, manual_status_override,
      revision, invitation_file_id, invitation_message,
      closing_date, event_format, executive_comments, groom_name, bride_name,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en_proceso', 0, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    code,
    eventName,
    p1,
    p2,
    eventType,
    (customEventType || '').trim(),
    startAt,
    normalizedEndAt,
    venueId || null,
    venueName,
    (venueArea || '').trim(),
    locationText,
    Math.max(0, Number(expectedGuests) || 0),
    cleanPlannerId,
    cleanPlannerId ? user.id : null,
    cleanPlannerId ? user.displayName : '',
    (salesExecutive || '').trim(),
    'Hola!! te invitamos a nuestro casamiento, confirma asistencia mediante este link',
    cleanClosingDate,
    cleanEventFormat,
    cleanExecComments,
    p1,
    p2,
    user.id,
    now,
    now
  );

  if (cleanPlannerId) {
    const pRow = await db.prepare(`SELECT display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(cleanPlannerId) as
      | { display_name: string }
      | undefined;
    await db.prepare(
      `INSERT INTO event_assignments (id, event_id, previous_planner_id, previous_planner_name, new_planner_id, new_planner_name, changed_by_id, changed_by_name, created_at)
       VALUES (?, ?, NULL, 'Sin asignar', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), eventId, cleanPlannerId, pRow?.display_name || '', user.id, user.displayName, now);
  }

  let coupleActivationToken: string | null = null;
  let generatedCoupleUsername: string | null = null;

  if (createCoupleAccount !== false) {
    const initials =
      (coupleInitials || `${normalizeText(p1).slice(0, 1)}${normalizeText(p2).slice(0, 1)}`)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'ev';
    const candidateUsername = normalizeUsername(
      coupleUsername || (eventType === 'casamiento' ? `${code}${initials}` : `${code.toLowerCase()}`)
    );
    if (isValidUsername(candidateUsername)) {
      const conflict = await db.prepare(`SELECT id FROM users WHERE username = ? AND deleted_at IS NULL `).get(candidateUsername);
      const finalUsername = conflict
        ? `${candidateUsername}${crypto.randomBytes(1).toString('hex')}`
        : candidateUsername;
      const coupleId = `usr_${crypto.randomUUID()}`;
      const coupleDisplay = eventType === 'casamiento' ? `${p1} & ${p2}` : eventName;
      await db.prepare(
        `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
         VALUES (?, ?, NULL, 'couple', ?, '', '', '#6B7B65', 0, 1, ?, ?)`
      ).run(coupleId, finalUsername, coupleDisplay, now, now);
      await db.prepare(`INSERT INTO event_user_access (event_id, user_id, created_at) VALUES (?, ?, ?)`).run(
        eventId,
        coupleId,
        now
      );
      coupleActivationToken = await createActivationToken(coupleId, user.id);
      generatedCoupleUsername = finalUsername;
    }
  }

  await seedDefaultEventTasks(eventId, user.id, user.displayName);
  await syncPastEventsStatus();
  await logAudit(user.id, user.displayName, 'create_event', 'event', eventId, { code, eventName });
  const created = await db.prepare(`SELECT * FROM events WHERE id = ? AND deleted_at IS NULL `).get(eventId) as Record<string, unknown>;
  res.status(201).json({
    event: await mapEventRow(created, user),
    coupleUsername: generatedCoupleUsername,
    coupleActivationToken,
  });
});

app.get('/api/events/:id', requireAuth, async (req: AuthedRequest, res) => {
  await syncPastEventsStatus();
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.eventRow) {
    res.status(404).json({ error: 'Evento no encontrado.' });
    return;
  }
  if (!access.allowed) {
    res.status(403).json({ error: 'No tenés permisos para abrir el detalle de este evento.' });
    return;
  }
  const assignments = await db
    .prepare(
      `SELECT id, previous_planner_name, new_planner_name, changed_by_name, created_at
       FROM event_assignments WHERE event_id = ? ORDER BY created_at DESC`
    )
    .all(req.params.id) as {
    id: string;
    previous_planner_name: string;
    new_planner_name: string;
    changed_by_name: string;
    created_at: string;
  }[];

  res.json({
    event: await mapEventRow(access.eventRow, user),
    assignments: assignments.map((a) => ({
      id: a.id,
      previousPlannerName: a.previous_planner_name,
      newPlannerName: a.new_planner_name,
      changedByName: a.changed_by_name,
      createdAt: a.created_at,
    })),
  });
});

app.patch('/api/events/:id', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.eventRow) {
    res.status(404).json({ error: 'Evento no encontrado.' });
    return;
  }
  if (!access.allowed || !access.canEdit || user.role === 'couple') {
    res.status(403).json({ error: 'No tenés permisos para editar los datos generales del evento.' });
    return;
  }

  const ev = access.eventRow;
  const {
    name,
    partner1Name,
    partner2Name,
    eventType,
    customEventType,
    startAt,
    endAt,
    venueId,
    venueArea,
    expectedGuests,
    plannerId,
    salesExecutive,
    status,
    closingDate,
    eventFormat,
    executiveComments,
    revision,
    rowVersion,
  } = req.body as {
    name?: string;
    partner1Name?: string;
    partner2Name?: string;
    eventType?: string;
    customEventType?: string;
    startAt?: string;
    endAt?: string;
    venueId?: string;
    venueArea?: string;
    expectedGuests?: number;
    plannerId?: string | null;
    salesExecutive?: string;
    status?: 'en_proceso' | 'finalizado';
    closingDate?: string;
    eventFormat?: string;
    executiveComments?: string;
    revision?: number;
    rowVersion?: number;
  };

  const expectedVersion = parseExpectedRowVersion(rowVersion, revision);
  const currentVersion = Number(ev.row_version ?? ev.revision ?? 1);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const isManagement =
    user.role === 'admin' || user.role === 'executive' || Boolean(user.isPlannerManager);
  // Only Admin / Ejecutivas / Manager de planificación can reassign planner or change manual status
  if (!isManagement) {
    if (plannerId !== undefined && (plannerId || null) !== (ev.planner_id || null)) {
      res.status(403).json({ error: 'Solo administración o ejecutivas pueden reasignar la planner responsable.' });
      return;
    }
    if (status !== undefined && status !== ev.status) {
      res.status(403).json({ error: 'Solo administración o ejecutivas pueden modificar el estado de finalización.' });
      return;
    }
  }

  const nextVenueId = venueId !== undefined ? venueId : (ev.venue_id as string | null);
  const nextVenueArea = venueArea !== undefined ? venueArea.trim() : (ev.venue_area as string);
  let nextVenueName = (ev.venue_name as string) || '';
  let nextLocationText = (ev.location_text as string) || '';
  if (nextVenueId) {
    const v = await db.prepare(`SELECT name, location_text FROM venues WHERE id = ?`).get(nextVenueId) as
      | { name: string; location_text: string }
      | undefined;
    if (v) {
      nextVenueName = v.name;
      nextLocationText = v.location_text
        ? nextVenueArea
          ? `${v.location_text} · ${nextVenueArea}`
          : v.location_text
        : '';
    }
  }

  const nextStart = startAt !== undefined ? startAt : (ev.start_at as string);
  const nextEnd = endAt !== undefined ? endAt : (ev.end_at as string);
  if (nextEnd && nextEnd < nextStart) {
    res.status(400).json({ error: 'El horario de finalización no puede ser anterior al de inicio.' });
    return;
  }

  const now = nowIso();
  const nextPlannerId =
    isManagement && plannerId !== undefined
      ? plannerId && plannerId !== 'unassigned'
        ? plannerId
        : null
      : (ev.planner_id as string | null);

  let nextAssignedById = ev.assigned_by_id as string | null;
  let nextAssignedByName = (ev.assigned_by_name as string) || '';

  if (isManagement && plannerId !== undefined && nextPlannerId !== (ev.planner_id || null)) {
    const prevPlanner = ev.planner_id
      ? (await db.prepare(`SELECT display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(ev.planner_id as string) as
          | { display_name: string }
          | undefined)
      : undefined;
    const newPlanner = nextPlannerId
      ? (await db.prepare(`SELECT display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(nextPlannerId) as
          | { display_name: string }
          | undefined)
      : undefined;
    await db.prepare(
      `INSERT INTO event_assignments (id, event_id, previous_planner_id, previous_planner_name, new_planner_id, new_planner_name, changed_by_id, changed_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      req.params.id,
      (ev.planner_id as string | null) || null,
      prevPlanner?.display_name || 'Sin asignar',
      nextPlannerId,
      newPlanner?.display_name || 'Sin asignar',
      user.id,
      user.displayName,
      now
    );
    nextAssignedById = user.id;
    nextAssignedByName = user.displayName;
  }

  const nextStatus = isManagement && status ? status : (ev.status as string);
  const manualOverride =
    isManagement && status !== undefined ? 1 : (ev.manual_status_override as number);

  const nextClosingDate =
    closingDate !== undefined
      ? /^\d{4}-\d{2}-\d{2}$/.test(closingDate.trim())
        ? closingDate.trim()
        : ''
      : (ev.closing_date as string) || '';
  const nextEventFormat =
    eventFormat !== undefined
      ? eventFormat === 'formal' || eventFormat === 'coctel'
        ? eventFormat
        : ''
      : (ev.event_format as string) || '';
  const canEditExecComments = user.role === 'admin' || user.role === 'executive';
  const nextExecutiveComments =
    executiveComments !== undefined && canEditExecComments
      ? executiveComments.trim().slice(0, 5000)
      : (ev.executive_comments as string) || '';

  const updateRes = await db.prepare(
    `UPDATE events SET
      name = ?, partner1_name = ?, partner2_name = ?, event_type = ?, custom_event_type = ?,
      start_at = ?, end_at = ?, venue_id = ?, venue_name = ?, venue_area = ?, location_text = ?,
      expected_guests = ?, planner_id = ?, assigned_by_id = ?, assigned_by_name = ?, sales_executive = ?,
      closing_date = ?, event_format = ?, executive_comments = ?,
      status = ?, manual_status_override = ?, revision = revision + 1, row_version = COALESCE(row_version, revision, 1) + 1, updated_at = ?
     WHERE id = ?${expectedVersion !== undefined ? ' AND COALESCE(row_version, revision, 1) = ?' : ''}`
  ).run(
    ...(
      [
        name !== undefined ? name.trim() : (ev.name as string),
        partner1Name !== undefined ? partner1Name.trim() : (ev.partner1_name as string),
        partner2Name !== undefined ? partner2Name.trim() : (ev.partner2_name as string),
        eventType !== undefined ? eventType : (ev.event_type as string),
        customEventType !== undefined ? customEventType.trim() : (ev.custom_event_type as string),
        nextStart,
        nextEnd,
        nextVenueId,
        nextVenueName,
        nextVenueArea,
        nextLocationText,
        expectedGuests !== undefined ? Math.max(0, Number(expectedGuests) || 0) : (ev.expected_guests as number),
        nextPlannerId,
        nextAssignedById,
        nextAssignedByName,
        salesExecutive !== undefined ? salesExecutive.trim() : (ev.sales_executive as string),
        nextClosingDate,
        nextEventFormat,
        nextExecutiveComments,
        nextStatus,
        manualOverride,
        now,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && updateRes.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version, revision FROM events WHERE id = ? AND deleted_at IS NULL`)
      .get(req.params.id) as { row_version?: number; revision?: number } | undefined;
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? latest.revision ?? 1) : undefined,
    });
    return;
  }

  await logAudit(user.id, user.displayName, 'update_event', 'event', req.params.id);
  const updated = await db.prepare(`SELECT * FROM events WHERE id = ? AND deleted_at IS NULL `).get(req.params.id) as Record<string, unknown>;
  await recordChangeHistory({
    tableName: 'events',
    recordId: req.params.id,
    eventId: req.params.id,
    action: 'update',
    actorId: user.id,
    actorName: user.displayName,
    before: ev,
    after: updated,
    rowVersion: Number(updated.revision || 1),
  });
  res.json({ event: await mapEventRow(updated, user) });
});

app.patch('/api/events/:id/organization', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.eventRow) {
    res.status(404).json({ error: 'Evento no encontrado.' });
    return;
  }
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'No tenés permisos para modificar la carpeta de organización.' });
    return;
  }

  const ev = access.eventRow;
  const body = (req.body || {}) as Record<string, unknown>;
  const expectedOrgVersion = parseExpectedRowVersion(body.rowVersion, body.revision);
  const currentOrgVersion = Number(ev.row_version ?? ev.revision ?? 1);
  if (expectedOrgVersion !== undefined && expectedOrgVersion !== currentOrgVersion) {
    res.status(409).json({
      error: 'La carpeta de organización fue actualizada por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentOrgVersion,
    });
    return;
  }
  const isCoupleUser = user.role === 'couple';
  const canEditExecComments = user.role === 'admin' || user.role === 'executive';

  // Enforce strict role permissions for staff-only fields
  if (isCoupleUser) {
    if (
      body.menuSubfolderEnabled !== undefined ||
      body.vendorsPlannerNotes !== undefined ||
      body.executiveComments !== undefined
    ) {
      res.status(403).json({ error: 'No tenés permisos para modificar campos internos del equipo.' });
      return;
    }
  }
  if (!canEditExecComments && body.executiveComments !== undefined) {
    res.status(403).json({ error: 'Solo la ejecutiva de ventas o administración puede editar los comentarios de la ejecutiva.' });
    return;
  }

  const cleanStr = (val: unknown, fallback: string, max = 500) =>
    typeof val === 'string' ? val.trim().slice(0, max) : fallback;

  const nextEventFormat =
    body.eventFormat !== undefined
      ? body.eventFormat === 'formal' || body.eventFormat === 'coctel'
        ? body.eventFormat
        : ''
      : ((ev.event_format as string) || '');

  const nextExecComments =
    body.executiveComments !== undefined && canEditExecComments
      ? cleanStr(body.executiveComments, (ev.executive_comments as string) || '', 5000)
      : ((ev.executive_comments as string) || '');

  const nextConfirmedTime = cleanStr(body.confirmedTime, (ev.confirmed_time as string) || '', 120);
  let nextConfirmedGuests: number | null =
    ev.confirmed_guests !== null && ev.confirmed_guests !== undefined ? Number(ev.confirmed_guests) : null;
  if (body.confirmedGuests !== undefined) {
    if (body.confirmedGuests === null || body.confirmedGuests === '') {
      nextConfirmedGuests = null;
    } else {
      const parsed = Math.floor(Number(body.confirmedGuests));
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000) {
        res.status(400).json({ error: 'La cantidad de invitados debe ser un número válido.' });
        return;
      }
      nextConfirmedGuests = parsed;
    }
  }

  const nextGroomName = cleanStr(body.groomName, (ev.groom_name as string) || '', 150);
  const nextGroomPhone = cleanStr(body.groomPhone, (ev.groom_phone as string) || '', 80);
  const nextGroomEmail = cleanStr(body.groomEmail, (ev.groom_email as string) || '', 150);
  const nextBrideName = cleanStr(body.brideName, (ev.bride_name as string) || '', 150);
  const nextBridePhone = cleanStr(body.bridePhone, (ev.bride_phone as string) || '', 80);
  const nextBrideEmail = cleanStr(body.brideEmail, (ev.bride_email as string) || '', 150);

  const nextCeremonyInVenue =
    body.ceremonyInVenue !== undefined
      ? body.ceremonyInVenue === 'si' || body.ceremonyInVenue === 'no'
        ? body.ceremonyInVenue
        : ''
      : ((ev.ceremony_in_venue as string) || '');
  const nextCeremonyType = cleanStr(body.ceremonyType, (ev.ceremony_type as string) || '', 100);
  const nextCeremonyHasMass =
    body.ceremonyHasMass !== undefined
      ? body.ceremonyHasMass === 'con_misa' || body.ceremonyHasMass === 'sin_misa'
        ? body.ceremonyHasMass
        : ''
      : ((ev.ceremony_has_mass as string) || '');
  const nextCeremonyOfficiant = cleanStr(body.ceremonyOfficiant, (ev.ceremony_officiant as string) || '', 150);
  const nextCeremonyDuration = cleanStr(body.ceremonyDuration, (ev.ceremony_duration as string) || '', 100);
  const nextCeremonyComments = cleanStr(body.ceremonyComments, (ev.ceremony_comments as string) || '', 4000);
  const nextCeremonyLocation = cleanStr(body.ceremonyLocation, (ev.ceremony_location as string) || '', 250);
  const nextCeremonyBrideEntryTime = cleanStr(
    body.ceremonyBrideEntryTime,
    (ev.ceremony_bride_entry_time as string) || '',
    80
  );

  let nextSalonRoundTablesManual: number | null =
    ev.salon_round_tables_manual !== null && ev.salon_round_tables_manual !== undefined
      ? Number(ev.salon_round_tables_manual)
      : null;
  if (body.salonRoundTablesManual !== undefined) {
    if (body.salonRoundTablesManual === null || body.salonRoundTablesManual === '') {
      nextSalonRoundTablesManual = null;
    } else {
      const parsed = Math.floor(Number(body.salonRoundTablesManual));
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
        res.status(400).json({ error: 'Cantidad de mesas redondas inválida.' });
        return;
      }
      nextSalonRoundTablesManual = parsed;
    }
  }

  const nextSalonTablesCustomNote = cleanStr(
    body.salonTablesCustomNote,
    (ev.salon_tables_custom_note as string) || '',
    4000
  );

  const nextHeadTableType =
    body.headTableType !== undefined
      ? body.headTableType === 'rectangular' || body.headTableType === 'redonda' || body.headTableType === 'sin_mesa'
        ? body.headTableType
        : ''
      : ((ev.head_table_type as string) || '');

  let nextHeadTableCapacity: number | null =
    ev.head_table_capacity !== null && ev.head_table_capacity !== undefined
      ? Number(ev.head_table_capacity)
      : null;
  if (nextHeadTableType === 'sin_mesa' || nextHeadTableType === '') {
    nextHeadTableCapacity = null;
  } else if (body.headTableCapacity !== undefined) {
    if (body.headTableCapacity === null || body.headTableCapacity === '') {
      nextHeadTableCapacity = nextHeadTableType === 'rectangular' ? 2 : 2;
    } else {
      const parsedCap = Math.floor(Number(body.headTableCapacity));
      const maxCap = nextHeadTableType === 'rectangular' ? 24 : 12;
      if (!Number.isFinite(parsedCap) || parsedCap < 2 || parsedCap > maxCap) {
        res.status(400).json({
          error: `La capacidad de mesa principal ${nextHeadTableType} debe estar entre 2 y ${maxCap} personas.`,
        });
        return;
      }
      nextHeadTableCapacity = parsedCap;
    }
  } else if (nextHeadTableCapacity !== null) {
    const maxCap = nextHeadTableType === 'rectangular' ? 24 : 12;
    if (nextHeadTableCapacity < 2) nextHeadTableCapacity = 2;
    if (nextHeadTableCapacity > maxCap) nextHeadTableCapacity = maxCap;
  }

  const nextMenuSubfolderEnabled =
    !isCoupleUser && body.menuSubfolderEnabled !== undefined
      ? body.menuSubfolderEnabled
        ? 1
        : 0
      : Number(ev.menu_subfolder_enabled) === 1
      ? 1
      : 0;

  const nextVendorsNotes = cleanStr(body.vendorsNotes, (ev.vendors_notes as string) || '', 5000);
  const nextVendorsPlannerNotes =
    !isCoupleUser && body.vendorsPlannerNotes !== undefined
      ? cleanStr(body.vendorsPlannerNotes, (ev.vendors_planner_notes as string) || '', 5000)
      : ((ev.vendors_planner_notes as string) || '');

  const now = nowIso();
  const orgUpdateRes = await db.prepare(
    `UPDATE events SET
      event_format = ?, executive_comments = ?, confirmed_time = ?, confirmed_guests = ?,
      groom_name = ?, groom_phone = ?, groom_email = ?,
      bride_name = ?, bride_phone = ?, bride_email = ?,
      ceremony_in_venue = ?, ceremony_type = ?, ceremony_has_mass = ?, ceremony_officiant = ?,
      ceremony_duration = ?, ceremony_comments = ?, ceremony_location = ?, ceremony_bride_entry_time = ?,
      salon_round_tables_manual = ?, salon_tables_custom_note = ?, head_table_type = ?, head_table_capacity = ?,
      menu_subfolder_enabled = ?, vendors_notes = ?, vendors_planner_notes = ?,
      revision = revision + 1, row_version = COALESCE(row_version, revision, 1) + 1,
      updated_at = ?
     WHERE id = ?${expectedOrgVersion !== undefined ? ' AND COALESCE(row_version, revision, 1) = ?' : ''}`
  ).run(
    ...(
      [
        nextEventFormat,
        nextExecComments,
        nextConfirmedTime,
        nextConfirmedGuests,
        nextGroomName,
        nextGroomPhone,
        nextGroomEmail,
        nextBrideName,
        nextBridePhone,
        nextBrideEmail,
        nextCeremonyInVenue,
        nextCeremonyType,
        nextCeremonyHasMass,
        nextCeremonyOfficiant,
        nextCeremonyDuration,
        nextCeremonyComments,
        nextCeremonyLocation,
        nextCeremonyBrideEntryTime,
        nextSalonRoundTablesManual,
        nextSalonTablesCustomNote,
        nextHeadTableType,
        nextHeadTableCapacity,
        nextMenuSubfolderEnabled,
        nextVendorsNotes,
        nextVendorsPlannerNotes,
        now,
        req.params.id,
        ...(expectedOrgVersion !== undefined ? [expectedOrgVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedOrgVersion !== undefined && orgUpdateRes.changes === 0) {
    res.status(409).json({
      error: 'La carpeta de organización fue actualizada por otro usuario. Actualizá antes de guardar.',
    });
    return;
  }

  // Sync Mesa Principal to production sheet for PDF reports when updated
  if (body.headTableType !== undefined || body.headTableCapacity !== undefined) {
    const headLabel =
      nextHeadTableType === 'rectangular'
        ? `Mesa principal rectangular (${nextHeadTableCapacity || 2} personas)`
        : nextHeadTableType === 'redonda'
        ? `Mesa principal redonda (${nextHeadTableCapacity || 2} personas)`
        : nextHeadTableType === 'sin_mesa'
        ? 'Sin mesa principal'
        : '';
    if (headLabel) {
      await db.prepare(
        `INSERT INTO event_production_sheets (event_id, salon_head_table_type, updated_by_name, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(event_id) DO UPDATE SET
           salon_head_table_type = excluded.salon_head_table_type,
           updated_by_name = excluded.updated_by_name,
           updated_at = excluded.updated_at`
      ).run(req.params.id, headLabel, user.displayName, now);
    }
  }

  const updated = await db.prepare(`SELECT * FROM events WHERE id = ? AND deleted_at IS NULL `).get(req.params.id) as Record<string, unknown>;
  await recordChangeHistory({
    tableName: 'events',
    recordId: req.params.id,
    eventId: req.params.id,
    action: 'update',
    actorId: user.id,
    actorName: user.displayName,
    before: ev,
    after: updated,
    rowVersion: Number(updated.row_version ?? updated.revision ?? 1),
  });
  res.json({ event: await mapEventRow(updated, user) });
});

app.post('/api/events/:id/couple-access', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit || !access.eventRow) {
    res.status(403).json({ error: 'No tenés permisos sobre este evento.' });
    return;
  }
  const { userId, createNew, username, password, newPassword, displayName } = req.body as {
    userId?: string;
    createNew?: boolean;
    username?: string;
    password?: string;
    newPassword?: string;
    displayName?: string;
  };
  if (userId) {
    const linked = await db
      .prepare(`SELECT 1 FROM event_user_access WHERE event_id = ? AND user_id = ?`)
      .get(req.params.id, userId);
    if (!linked) {
      res.status(404).json({ error: 'Usuario de cliente no vinculado a este evento.' });
      return;
    }
    if (newPassword !== undefined) {
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        return;
      }
      const nextHash = await hashPasswordAsync(newPassword);
      await db.prepare(
        `UPDATE users SET password_hash = ?, active = 1, session_version = session_version + 1, updated_at = ? WHERE id = ?`
      ).run(nextHash, nowIso(), userId);
      await revokeAllUserSessions(userId);
      res.json({ ok: true });
      return;
    }
    const token = await createActivationToken(userId, user.id);
    res.json({ activationToken: token });
    return;
  }

  if (createNew) {
    if (!username || !isValidUsername(username)) {
      res.status(400).json({ error: 'Usuario inválido (3 a 50 caracteres, letras sin tilde, números, ., -, _).' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Ingresá una contraseña de al menos 6 caracteres.' });
      return;
    }
    const norm = normalizeUsername(username);
    const conflict = await db.prepare(`SELECT id FROM users WHERE username = ? AND deleted_at IS NULL `).get(norm);
    if (conflict) {
      res.status(409).json({ error: 'Ese usuario ya existe. Elegí otro nombre de usuario.' });
      return;
    }
    const passwordHash = await hashPasswordAsync(password);
    const newUid = `usr_${crypto.randomUUID()}`;
    const now = nowIso();
    await db.prepare(
      `INSERT INTO users (id, username, password_hash, role, display_name, phone, email, planner_color, active, session_version, created_at, updated_at)
       VALUES (?, ?, ?, 'couple', ?, '', '', '#6B7B65', 1, 1, ?, ?)`
    ).run(newUid, norm, passwordHash, (displayName || (access.eventRow.name as string)).trim(), now, now);
    await db.prepare(`INSERT INTO event_user_access (event_id, user_id, created_at) VALUES (?, ?, ?)`).run(
      req.params.id,
      newUid,
      now
    );
    res.status(201).json({ userId: newUid, username: norm, active: true });
    return;
  }

  res.status(400).json({ error: 'Indicá un usuario o creá uno nuevo.' });
});

// =======================
// GUESTS & EXCEL IMPORT / EXPORT
// =======================
function mapGuestRow(
  g: Record<string, unknown>,
  tableNameMap: Map<string, string>,
  primaryNameMap: Map<string, string>,
  eventCode = ''
) {
  const guestSegment = ((g.guest_segment as string) === 'despues_de_comer'
    ? 'despues_de_comer'
    : 'a_comer') as 'a_comer' | 'despues_de_comer';
  const ageGroup = (['adulto', 'adolescente', 'menor'].includes(String(g.age_group || ''))
    ? String(g.age_group)
    : 'adulto') as 'adulto' | 'adolescente' | 'menor';
  const lastName = g.last_name as string;
  const firstName = g.first_name as string;
  const email = (g.email as string) || '';

  return {
    id: g.id as string,
    eventId: g.event_id as string,
    lastName,
    firstName,
    familyGroup: (g.family_group as string) || '',
    isOriginalList: g.is_original_list === 1,
    isCompanion: g.is_companion === 1,
    primaryGuestId: (g.primary_guest_id as string) || null,
    primaryGuestName: g.primary_guest_id ? primaryNameMap.get(g.primary_guest_id as string) || '' : '',
    companionRelation: (g.companion_relation as string) || '',
    companionRelationOther: (g.companion_relation_other as string) || '',
    rsvpStatus: g.rsvp_status as 'pending' | 'confirmed' | 'declined',
    diet: g.diet as 'none' | 'celiac' | 'vegetarian' | 'vegan' | 'other',
    celiacMode: (g.celiac_mode as '' | 'sealed' | 'adapted') || '',
    dietOther: (g.diet_other as string) || '',
    email,
    comment: (g.comment as string) || '',
    tableId: (g.table_id as string) || null,
    tableName: g.table_id ? tableNameMap.get(g.table_id as string) || '' : '',
    possibleDuplicate: g.possible_duplicate === 1,
    guestSegment,
    ageGroup,
    allowedCompanions: Math.max(0, Number(g.allowed_companions) || 0),
    whatsapp: (g.whatsapp as string) || '',
    inviteToken: (g.invite_token as string) || '',
    invitePayloadToken: eventCode
      ? signGuestInvitePayload({
          ec: eventCode,
          ln: lastName,
          fn: firstName,
          em: email,
          ag: ageGroup,
          gs: guestSegment,
        })
      : '',
    invitationSentAt: (g.invitation_sent_at as string) || null,
    rowVersion: Number(g.row_version ?? 1) || 1,
    updatedAt: g.updated_at as string,
  };
}

async function listMappedGuests(eventId: string) {
  const ev = await db.prepare(`SELECT code FROM events WHERE id = ? AND deleted_at IS NULL `).get(eventId) as { code: string } | undefined;
  const eventCode = ev?.code || '';
  const rows = await db.prepare(`SELECT * FROM guests WHERE event_id = ? AND deleted_at IS NULL `).all(eventId) as Record<string, unknown>[];
  const tables = await db.prepare(`SELECT id, name FROM tables_seating WHERE event_id = ? AND deleted_at IS NULL `).all(eventId) as {
    id: string;
    name: string;
  }[];
  const tMap = new Map(tables.map((t) => [t.id, t.name]));
  const pMap = new Map(rows.map((r) => [r.id as string, `${r.first_name} ${r.last_name}`.trim()]));
  return rows.map((r) => mapGuestRow(r, tMap, pMap, eventCode));
}

app.get('/api/events/:id/guests', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  res.json(await listMappedGuests(req.params.id));
});

app.post('/api/events/:id/guests', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'No tenés permisos para cargar o editar invitados en este evento.' });
    return;
  }
  const {
    lastName,
    firstName,
    familyGroup,
    rsvpStatus,
    diet,
    celiacMode,
    dietOther,
    email,
    comment,
    guestSegment,
    ageGroup,
    allowedCompanions,
    whatsapp,
  } = req.body as {
    lastName?: string;
    firstName?: string;
    familyGroup?: string;
    rsvpStatus?: string;
    diet?: string;
    celiacMode?: string;
    dietOther?: string;
    email?: string;
    comment?: string;
    guestSegment?: string;
    ageGroup?: string;
    allowedCompanions?: number;
    whatsapp?: string;
  };
  if (!lastName?.trim() || !firstName?.trim()) {
    res.status(400).json({ error: 'Apellido y nombre son obligatorios.' });
    return;
  }
  const id = `gst_${crypto.randomUUID()}`;
  const inviteToken = generateInviteToken();
  const now = nowIso();
  const cleanSegment = guestSegment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';
  const cleanAge = ['adulto', 'adolescente', 'menor'].includes(String(ageGroup || ''))
    ? String(ageGroup)
    : 'adulto';
  const cleanAllowedComp = Math.min(20, Math.max(0, Number(allowedCompanions) || 0));

  await db.prepare(
    `INSERT INTO guests (
      id, event_id, last_name, first_name, normalized_name, family_group,
      is_original_list, is_companion, primary_guest_id, companion_relation, companion_relation_other,
      rsvp_status, diet, celiac_mode, diet_other, email, comment, table_id, possible_duplicate,
      guest_segment, age_group, allowed_companions, whatsapp, invite_token, invitation_sent_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, NULL, '', '', ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    id,
    req.params.id,
    lastName.trim().slice(0, 150),
    firstName.trim().slice(0, 150),
    normalizePersonName(lastName, firstName),
    (familyGroup || '').trim().slice(0, 120),
    rsvpStatus && ['pending', 'confirmed', 'declined'].includes(rsvpStatus) ? rsvpStatus : 'pending',
    diet && ['none', 'celiac', 'vegetarian', 'vegan', 'other'].includes(diet) ? diet : 'none',
    diet === 'celiac' && ['sealed', 'adapted'].includes(celiacMode || '') ? (celiacMode || '') : '',
    diet === 'other' ? (dietOther || '').trim().slice(0, 250) : '',
    (email || '').trim().slice(0, 200),
    (comment || '').trim().slice(0, 2000),
    cleanSegment,
    cleanAge,
    cleanAllowedComp,
    (whatsapp || '').trim().slice(0, 60),
    inviteToken,
    now
  );
  res.status(201).json({ id, inviteToken });
});

app.patch('/api/events/:id/guests/:guestId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'No tenés permisos para editar este evento (solo lectura).' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.guestId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Invitado no encontrado.' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const {
    lastName,
    firstName,
    familyGroup,
    rsvpStatus,
    diet,
    celiacMode,
    dietOther,
    email,
    comment,
    primaryGuestId,
    companionRelation,
    companionRelationOther,
    possibleDuplicate,
    guestSegment,
    ageGroup,
    allowedCompanions,
    whatsapp,
  } = body;

  const expectedVersion = parseExpectedRowVersion(body.rowVersion);
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Este invitado fue actualizado por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const nextLast = lastName !== undefined ? String(lastName).trim() : (existing.last_name as string);
  const nextFirst = firstName !== undefined ? String(firstName).trim() : (existing.first_name as string);
  if (!nextLast || !nextFirst) {
    res.status(400).json({ error: 'Apellido y nombre son obligatorios.' });
    return;
  }
  const nextStatus = rsvpStatus !== undefined ? String(rsvpStatus) : (existing.rsvp_status as string);
  const nextDiet = diet !== undefined ? String(diet) : (existing.diet as string);
  const nextSegment =
    guestSegment !== undefined
      ? guestSegment === 'despues_de_comer'
        ? 'despues_de_comer'
        : 'a_comer'
      : ((existing.guest_segment as string) || 'a_comer');
  const nextTableId =
    nextStatus !== 'confirmed' || nextSegment === 'despues_de_comer'
      ? null
      : (existing.table_id as string | null);
  const nextAge =
    ageGroup !== undefined && ['adulto', 'adolescente', 'menor'].includes(String(ageGroup))
      ? String(ageGroup)
      : ((existing.age_group as string) || 'adulto');
  const nextAllowedComp =
    allowedCompanions !== undefined
      ? Math.min(20, Math.max(0, Number(allowedCompanions) || 0))
      : Number(existing.allowed_companions) || 0;
  const nextWhatsapp =
    whatsapp !== undefined ? String(whatsapp).trim().slice(0, 60) : ((existing.whatsapp as string) || '');

  const updateRes = await db.prepare(
    `UPDATE guests SET
      last_name = ?, first_name = ?, normalized_name = ?, family_group = ?,
      rsvp_status = ?, diet = ?, celiac_mode = ?, diet_other = ?, email = ?, comment = ?,
      primary_guest_id = ?, is_companion = ?, companion_relation = ?, companion_relation_other = ?,
      table_id = ?, possible_duplicate = ?, guest_segment = ?, age_group = ?,
      allowed_companions = ?, whatsapp = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        nextLast.slice(0, 150),
        nextFirst.slice(0, 150),
        normalizePersonName(nextLast, nextFirst),
        familyGroup !== undefined ? String(familyGroup).trim().slice(0, 120) : (existing.family_group as string),
        nextStatus,
        nextDiet,
        nextDiet === 'celiac'
          ? celiacMode !== undefined
            ? String(celiacMode)
            : (existing.celiac_mode as string)
          : '',
        nextDiet === 'other'
          ? dietOther !== undefined
            ? String(dietOther).trim().slice(0, 250)
            : (existing.diet_other as string)
          : '',
        email !== undefined ? String(email).trim().slice(0, 200) : (existing.email as string),
        comment !== undefined ? String(comment).trim().slice(0, 2000) : (existing.comment as string),
        primaryGuestId !== undefined ? (primaryGuestId ? String(primaryGuestId) : null) : (existing.primary_guest_id as string | null),
        primaryGuestId !== undefined ? (primaryGuestId ? 1 : 0) : (existing.is_companion as number),
        companionRelation !== undefined ? String(companionRelation) : (existing.companion_relation as string),
        companionRelationOther !== undefined ? String(companionRelationOther) : (existing.companion_relation_other as string),
        nextTableId,
        possibleDuplicate !== undefined ? (possibleDuplicate ? 1 : 0) : (existing.possible_duplicate as number),
        nextSegment,
        nextAge,
        nextAllowedComp,
        nextWhatsapp,
        nowIso(),
        req.params.guestId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && updateRes.changes === 0) {
    res.status(409).json({
      error: 'Este invitado fue actualizado por otro usuario. Actualizá antes de guardar.',
    });
    return;
  }
  const updatedGuest = await db
    .prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.guestId, req.params.id) as Record<string, unknown> | undefined;
  if (updatedGuest) {
    await recordChangeHistory({
      tableName: 'guests',
      recordId: req.params.guestId,
      eventId: req.params.id,
      action: 'update',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existing,
      after: updatedGuest,
      rowVersion: Number(updatedGuest.row_version ?? currentVersion + 1),
    });
  }
  res.json({ ok: true, rowVersion: Number(updatedGuest?.row_version ?? currentVersion + 1) });
});

app.post('/api/events/:id/guests/mark-sent', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { guestIds, guestId, versions } = req.body as {
    guestIds?: string[];
    guestId?: string;
    versions?: Record<string, number>;
  };
  const ids = Array.isArray(guestIds) ? guestIds : guestId ? [guestId] : [];
  if (ids.length === 0) {
    res.status(400).json({ error: 'Indicá al menos un invitado.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    for (const gid of ids) {
      const expected = versions ? parseExpectedRowVersion(versions[gid]) : undefined;
      const updRes = await tx.prepare(
        `UPDATE guests SET invitation_sent_at = COALESCE(invitation_sent_at, ?), row_version = COALESCE(row_version, 1) + 1, updated_at = ?
         WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expected !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
      ).run(...([now, now, gid, req.params.id, ...(expected !== undefined ? [expected] : [])] as DbParamValue[]));
      if (expected !== undefined && updRes.changes === 0) {
        throw new ConcurrencyConflictError('Algún invitado fue modificado en otra sesión. Actualizá la lista antes de continuar.');
      }
    }
  });
  res.json({ ok: true, updatedCount: ids.length, sentAt: now });
});

app.delete('/api/events/:id/guests/:guestId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    const guestRow = await tx
      .prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.guestId, req.params.id) as Record<string, unknown> | undefined;
    if (guestRow) {
      const companions = (await tx
        .prepare(
          `SELECT id, companion_relation, companion_relation_other, row_version
           FROM guests WHERE event_id = ? AND primary_guest_id = ? AND deleted_at IS NULL`
        )
        .all(req.params.id, req.params.guestId)) as Record<string, unknown>[];
      const rowSnapshot: Record<string, unknown> =
        companions.length > 0
          ? {
              ...guestRow,
              __restorationLinks: {
                type: 'guest_companions',
                primaryGuestId: req.params.guestId,
                items: companions,
              },
            }
          : guestRow;
      await archiveRecordBeforeDelete(
        {
          tableName: 'guests',
          recordId: req.params.guestId,
          eventId: req.params.id,
          label: `${String(guestRow.last_name || '')} ${String(guestRow.first_name || '')}`.trim(),
          row: rowSnapshot,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await tx.prepare(
      `UPDATE guests SET primary_guest_id = NULL, is_companion = 0, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
       WHERE event_id = ? AND primary_guest_id = ? AND deleted_at IS NULL`
    ).run(now, req.params.id, req.params.guestId);
    await tx.removeRecord({
      table: 'guests',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.guestId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.post('/api/events/:id/guests/bulk-delete', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { guestIds } = req.body as { guestIds?: string[] };
  if (!Array.isArray(guestIds) || guestIds.length === 0) {
    res.status(400).json({ error: 'Seleccioná al menos un invitado.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    const selectGuest = tx.prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL`);
    const selectComps = tx.prepare(
      `SELECT id, companion_relation, companion_relation_other, row_version
       FROM guests WHERE event_id = ? AND primary_guest_id = ? AND deleted_at IS NULL`
    );
    const clearComp = tx.prepare(
      `UPDATE guests SET primary_guest_id = NULL, is_companion = 0, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
       WHERE event_id = ? AND primary_guest_id = ? AND deleted_at IS NULL`
    );
    for (const gid of guestIds) {
      const guestRow = await selectGuest.get(gid, req.params.id) as Record<string, unknown> | undefined;
      if (guestRow) {
        const companions = (await selectComps.all(req.params.id, gid)) as Record<string, unknown>[];
        const rowSnapshot: Record<string, unknown> =
          companions.length > 0
            ? {
                ...guestRow,
                __restorationLinks: {
                  type: 'guest_companions',
                  primaryGuestId: gid,
                  items: companions,
                },
              }
            : guestRow;
        await archiveRecordBeforeDelete(
          {
            tableName: 'guests',
            recordId: gid,
            eventId: req.params.id,
            label: `${String(guestRow.last_name || '')} ${String(guestRow.first_name || '')}`.trim(),
            row: rowSnapshot,
            actorId: req.user!.id,
            actorName: req.user!.displayName,
          },
          tx
        );
      }
      await clearComp.run(now, req.params.id, gid);
      await tx.removeRecord({
        table: 'guests',
        whereSql: 'id = ? AND event_id = ?',
        whereParams: [gid, req.params.id],
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      });
    }
  });
  await logAudit(req.user!.id, req.user!.displayName, 'bulk_delete_guests', 'event', req.params.id, {
    count: guestIds.length,
  });
  res.json({ deletedCount: guestIds.length });
});

app.post('/api/events/:id/guests/merge', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { keepId, removeId, keepRowVersion, removeRowVersion } = req.body as {
    keepId?: string;
    removeId?: string;
    keepRowVersion?: number;
    removeRowVersion?: number;
  };
  if (!keepId || !removeId || keepId === removeId) {
    res.status(400).json({ error: 'Seleccioná dos registros distintos para combinar.' });
    return;
  }
  const keep = await db.prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL `).get(keepId, req.params.id) as
    | Record<string, unknown>
    | undefined;
  const rem = await db.prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL `).get(removeId, req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!keep || !rem) {
    res.status(404).json({ error: 'Registro no encontrado.' });
    return;
  }
  const expectedKeep = parseExpectedRowVersion(keepRowVersion);
  const currentKeep = Number(keep.row_version ?? 1) || 1;
  if (expectedKeep !== undefined && expectedKeep !== currentKeep) {
    res.status(409).json({
      error: 'El invitado principal fue actualizado en otra sesión. Actualizá antes de combinar.',
      currentRowVersion: currentKeep,
    });
    return;
  }
  const expectedRem = parseExpectedRowVersion(removeRowVersion);
  const currentRem = Number(rem.row_version ?? 1) || 1;
  if (expectedRem !== undefined && expectedRem !== currentRem) {
    res.status(409).json({
      error: 'El registro duplicado fue actualizado en otra sesión. Actualizá antes de combinar.',
      currentRowVersion: currentRem,
    });
    return;
  }

  const now = nowIso();
  await db.withTransaction(async (tx) => {
    await tx.prepare(
      `UPDATE guests SET primary_guest_id = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ? WHERE event_id = ? AND primary_guest_id = ? AND id != ? AND deleted_at IS NULL`
    ).run(keepId, now, req.params.id, removeId, keepId);

    const mergedStatus =
      rem.rsvp_status !== 'pending' && keep.rsvp_status === 'pending' ? rem.rsvp_status : keep.rsvp_status;
    const mergedDiet = rem.diet !== 'none' && keep.diet === 'none' ? rem.diet : keep.diet;
    const mergedCeliac = keep.celiac_mode || rem.celiac_mode;
    const mergedDietOther = keep.diet_other || rem.diet_other;
    const mergedEmail = keep.email || rem.email;
    const mergedWhatsapp = keep.whatsapp || rem.whatsapp || '';
    const mergedComment = keep.comment || rem.comment;
    const mergedOriginal = keep.is_original_list === 1 || rem.is_original_list === 1 ? 1 : 0;

    const mergeUpd = await tx.prepare(
      `UPDATE guests SET is_original_list = ?, rsvp_status = ?, diet = ?, celiac_mode = ?, diet_other = ?, email = ?, whatsapp = ?, comment = ?, possible_duplicate = 0, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
       WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedKeep !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
    ).run(
      ...(
        [
          mergedOriginal,
          mergedStatus as DbParamValue,
          mergedDiet as DbParamValue,
          mergedCeliac as DbParamValue,
          mergedDietOther as DbParamValue,
          mergedEmail as DbParamValue,
          mergedWhatsapp as DbParamValue,
          mergedComment as DbParamValue,
          now,
          keepId,
          req.params.id,
          ...(expectedKeep !== undefined ? [expectedKeep] : []),
        ] as DbParamValue[]
      )
    );
    if (expectedKeep !== undefined && mergeUpd.changes === 0) {
      throw new ConcurrencyConflictError('El invitado principal fue actualizado en otra sesión. Actualizá antes de combinar.');
    }
    await archiveRecordBeforeDelete(
      {
        tableName: 'guests',
        recordId: removeId,
        eventId: req.params.id,
        label: `Merge -> ${String(keep.last_name || '')} ${String(keep.first_name || '')}`.trim(),
        row: rem,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'guests',
      whereSql: 'id = ?',
      whereParams: [removeId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  const mergedAfter = await db
    .prepare(`SELECT * FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(keepId, req.params.id) as Record<string, unknown> | undefined;
  if (mergedAfter) {
    await recordChangeHistory({
      tableName: 'guests',
      recordId: keepId,
      eventId: req.params.id,
      action: 'update',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: keep,
      after: mergedAfter,
      rowVersion: Number(mergedAfter.row_version ?? currentKeep + 1),
    });
  }
  res.json({ ok: true });
});

app.get('/api/events/:id/guests/template', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    const buf = await buildXlsxBuffer('Invitados', [
      ['Apellido', 'Nombre', 'Acompanantes', 'Menor', 'Adolescente', 'WhatsApp', 'Email', 'Lista'],
      ['Pérez', 'Sofía', '1', 'NO', 'NO', '+5491155551100', 'sofia@ejemplo.com', 'A comer'],
      ['Gómez', 'Lucas', '0', 'SI', 'NO', '', 'padres@ejemplo.com', 'A comer'],
      ['Rojas', 'Valentina', '1', 'NO', 'NO', '+5491155552200', '', 'Después de comer'],
    ]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="plantilla_invitados_arpilar.xlsx"');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

app.get('/api/events/:id/guest-pdfs', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(
      `SELECT id, category, original_name, size_bytes, uploaded_by_name, created_at
       FROM uploaded_files
       WHERE event_id = ? AND category IN ('guest_list_a_comer', 'guest_list_despues') AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(req.params.id) as {
    id: string;
    category: 'guest_list_a_comer' | 'guest_list_despues';
    original_name: string;
    size_bytes: number;
    uploaded_by_name: string;
    created_at: string;
  }[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      segment: r.category === 'guest_list_despues' ? 'despues_de_comer' : 'a_comer',
      originalName: r.original_name,
      sizeBytes: r.size_bytes,
      uploadedByName: r.uploaded_by_name,
      createdAt: r.created_at,
    }))
  );
});

app.post(
  '/api/events/:id/guest-pdfs',
  requireAuth,
  requireEventEditAccess,
  uploadSingle.single('file'),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Adjuntá un archivo PDF válido.' });
      return;
    }
    const detected = detectRealFileType(req.file.buffer);
    if (!detected.ok || detected.mime !== 'application/pdf') {
      res.status(400).json({ error: 'El archivo debe ser un PDF real válido de hasta 10 MB.' });
      return;
    }
    const segment = req.body.segment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';
    const category = segment === 'despues_de_comer' ? 'guest_list_despues' : 'guest_list_a_comer';

    const fileId = `fil_${crypto.randomUUID()}`;
    const filename = `${fileId}.pdf`;
    const sp = getStorageProvider();
    let stored;
    try {
      stored = await sp.putObject({
        storagePath: filename,
        buffer: req.file.buffer,
        mimeType: 'application/pdf',
      });
    } catch (storageErr) {
      console.error('[Storage] Error al guardar PDF de invitados:', storageErr);
      res.status(503).json({ error: 'No se pudo almacenar el archivo en este momento. Operación bloqueada de forma segura.' });
      return;
    }
    const now = nowIso();
    try {
      await db.prepare(
        `INSERT INTO uploaded_files (id, event_id, category, entity_id, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
         VALUES (?, ?, ?, '', ?, 'application/pdf', ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
      ).run(
        fileId,
        req.params.id,
        category,
        req.file.originalname.slice(0, 180),
        stored.sizeBytes,
        stored.backend,
        stored.bucket,
        stored.storagePath,
        stored.objectGeneration,
        stored.sha256Checksum,
        req.user!.id,
        req.user!.displayName,
        now
      );
    } catch (dbErr) {
      await sp.deleteObject(stored.storagePath).catch(() => {});
      throw dbErr;
    }

    res.status(201).json({
      id: fileId,
      segment,
      originalName: req.file.originalname,
      sizeBytes: stored.sizeBytes,
      storageBackend: stored.backend,
      storageBucket: stored.bucket,
      objectGeneration: stored.objectGeneration,
      sha256Checksum: stored.sha256Checksum,
      uploadedByName: req.user!.displayName,
      createdAt: now,
    });
  }
);

app.delete('/api/events/:id/guest-pdfs/:fileId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const f = await db
    .prepare(
      `SELECT * FROM uploaded_files WHERE id = ? AND event_id = ? AND category IN ('guest_list_a_comer', 'guest_list_despues') AND deleted_at IS NULL `
    )
    .get(req.params.fileId, req.params.id) as Record<string, unknown> | undefined;
  if (!f) {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'uploaded_files',
        recordId: req.params.fileId,
        eventId: req.params.id,
        label: String(f.original_name || req.params.fileId),
        row: f,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'uploaded_files',
      whereSql: 'id = ?',
      whereParams: [req.params.fileId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  // Conservamos el objeto físico/GCS para que la restauración desde papelera siga abriendo el archivo.
  res.json({ ok: true });
});

app.post(
  '/api/events/:id/guests/import-preview',
  requireAuth,
  requireEventEditAccess,
  uploadSingle.single('file'),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Adjuntá un archivo Excel (.xlsx), CSV (.csv) o PDF.' });
      return;
    }

    const defaultSegment: 'a_comer' | 'despues_de_comer' =
      req.body?.segment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';

    const existing = await db
      .prepare(`SELECT normalized_name FROM guests WHERE event_id = ? AND deleted_at IS NULL `)
      .all(req.params.id) as { normalized_name: string }[];
    const existingSet = new Set(existing.map((e) => e.normalized_name));

    // Check if PDF
    const detected = detectRealFileType(req.file.buffer);
    if (detected.ok && detected.mime === 'application/pdf') {
      try {
        const items = await parseGuestListPdfBuffer(req.file.buffer, existingSet, defaultSegment);
        res.json({
          totalRows: items.length,
          duplicatesCount: items.filter((i) => Boolean(i.duplicateWarning)).length,
          items,
        });
      } catch {
        res.status(400).json({
          error: 'No se pudo extraer texto del PDF. Verificá que no sea una imagen escaneada o usá la plantilla Excel.',
        });
      }
      return;
    }

    try {
      const rows = await parseSpreadsheetBuffer(req.file.buffer, req.file.originalname || '');
      const seenInFile = new Set<string>();

      const items: {
        lastName: string;
        firstName: string;
        familyGroup: string;
        allowedCompanions: number;
        ageGroup: 'adulto' | 'adolescente' | 'menor';
        whatsapp: string;
        email: string;
        guestSegment: 'a_comer' | 'despues_de_comer';
        duplicateWarning: string;
      }[] = [];

      const isTruthyFlag = (val: string): boolean => {
        const n = normalizeText(val);
        return n === 'si' || n === 'yes' || n === '1' || n === 'true' || n === 'x';
      };

      for (const row of rows) {
        const keys = Object.keys(row);
        const findVal = (patterns: string[]) => {
          const k = keys.find((key) => patterns.some((p) => normalizeText(key).includes(p)));
          return k ? String(row[k] ?? '').trim() : '';
        };
        let lastName = findVal(['apellido']);
        let firstName = findVal(['nombre']);
        const familyGroup = findVal(['grupo', 'familia']);
        const compRaw = findVal(['acompanante', 'cantidad', '+1', 'plus']);
        const menorRaw = findVal(['menor', 'nino', 'chico']);
        const adolRaw = findVal(['adol']);
        const whatsapp = findVal(['whatsapp', 'wpp', 'tel', 'cel']);
        const email = findVal(['mail', 'correo']);
        const listaRaw = findVal(['lista', 'momento', 'segmento']);

        if (!lastName && firstName.includes(',')) {
          const parts = firstName.split(',');
          lastName = parts[0].trim();
          firstName = parts.slice(1).join(' ').trim();
        }
        if (!lastName && !firstName) continue;
        if (!lastName) lastName = '-';
        if (!firstName) firstName = '-';

        const normComp = compRaw.replace(/[^\d]/g, '');
        let allowedCompanions = normComp ? Math.min(20, Math.max(0, parseInt(normComp, 10))) : 0;
        if (compRaw.toLowerCase().startsWith('x') && allowedCompanions > 0) {
          allowedCompanions = Math.max(0, allowedCompanions - 1);
        }

        let ageGroup: 'adulto' | 'adolescente' | 'menor' = 'adulto';
        if (isTruthyFlag(menorRaw)) ageGroup = 'menor';
        else if (isTruthyFlag(adolRaw)) ageGroup = 'adolescente';

        let guestSegment: 'a_comer' | 'despues_de_comer' = defaultSegment;
        if (listaRaw) {
          const normLista = normalizeText(listaRaw);
          if (normLista.includes('despues')) guestSegment = 'despues_de_comer';
          else if (normLista.includes('comer')) guestSegment = 'a_comer';
        }

        const norm = normalizePersonName(lastName, firstName);
        let duplicateWarning = '';
        if (existingSet.has(norm)) {
          duplicateWarning = 'Ya existe en el evento';
        } else if (seenInFile.has(norm)) {
          duplicateWarning = 'Repetido en el archivo';
        }
        seenInFile.add(norm);
        items.push({
          lastName,
          firstName,
          familyGroup,
          allowedCompanions,
          ageGroup,
          whatsapp,
          email,
          guestSegment,
          duplicateWarning,
        });
      }

      res.json({
        totalRows: items.length,
        duplicatesCount: items.filter((i) => Boolean(i.duplicateWarning)).length,
        items,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo. Verificá que sea Excel (.xlsx), CSV o PDF válido.',
      });
    }
  }
);

app.post('/api/events/:id/guests/import-confirm', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { items } = req.body as {
    items?: {
      lastName: string;
      firstName: string;
      familyGroup?: string;
      allowedCompanions?: number;
      ageGroup?: 'adulto' | 'adolescente' | 'menor';
      whatsapp?: string;
      email?: string;
      guestSegment?: 'a_comer' | 'despues_de_comer';
    }[];
  };
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'No hay invitados válidos para importar.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    const txStmt = tx.prepare(
      `INSERT INTO guests (
        id, event_id, last_name, first_name, normalized_name, family_group,
        is_original_list, is_companion, primary_guest_id, companion_relation, companion_relation_other,
        rsvp_status, diet, celiac_mode, diet_other, email, comment, table_id, possible_duplicate,
        guest_segment, age_group, allowed_companions, whatsapp, invite_token, invitation_sent_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, NULL, '', '', 'pending', 'none', '', '', ?, '', NULL, 0, ?, ?, ?, ?, ?, NULL, ?)`
    );
    for (const item of items) {
      if (!item.lastName?.trim() || !item.firstName?.trim()) continue;
      await txStmt.run(
        `gst_${crypto.randomUUID()}`,
        req.params.id,
        item.lastName.trim().slice(0, 150),
        item.firstName.trim().slice(0, 150),
        normalizePersonName(item.lastName, item.firstName),
        (item.familyGroup || '').trim().slice(0, 120),
        (item.email || '').trim().slice(0, 200),
        item.guestSegment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer',
        ['adulto', 'adolescente', 'menor'].includes(String(item.ageGroup || '')) ? String(item.ageGroup) : 'adulto',
        Math.min(20, Math.max(0, Number(item.allowedCompanions) || 0)),
        (item.whatsapp || '').trim().slice(0, 60),
        generateInviteToken(),
        now
      );
    }
  });
  res.status(201).json({ importedCount: items.length });
});

function formatGuestIdentification(g: {
  isOriginalList: boolean;
  isCompanion: boolean;
  primaryGuestName: string;
  companionRelation: string;
  companionRelationOther: string;
}): string {
  const parts: string[] = [];
  if (g.isOriginalList) parts.push('Lista original');
  if (g.isCompanion && g.primaryGuestName) {
    const rel =
      g.companionRelation === 'Otro' && g.companionRelationOther
        ? g.companionRelationOther
        : g.companionRelation;
    parts.push(`+1 de ${g.primaryGuestName}${rel ? ` · ${rel}` : ''}`);
  }
  return parts.join(' · ') || 'Registrado por invitación';
}

function formatGuestDiet(g: { diet: string; celiacMode: string; dietOther: string }): string {
  if (g.diet === 'celiac') {
    return g.celiacMode === 'sealed'
      ? 'Celíaco/a (Menú sellado 100% libre de gluten)'
      : g.celiacMode === 'adapted'
      ? 'Celíaco/a (Menú adaptado)'
      : 'Celíaco/a';
  }
  if (g.diet === 'vegetarian') return 'Vegetariano/a';
  if (g.diet === 'vegan') return 'Vegano/a';
  if (g.diet === 'other') return g.dietOther ? `Otro: ${g.dietOther}` : 'Otro';
  return 'Ninguna';
}

function formatExportTableNumber(rawName: string): string {
  const clean = (rawName || '').trim();
  if (!clean) return 'Sin mesa';
  const numMatch = clean.match(/\d+/);
  if (numMatch) return numMatch[0];
  if (/princi/i.test(clean)) return 'MP';
  const stripped = clean
    .replace(/^mesa\s+/i, '')
    .split(/\s*[·\-—\/]\s*/)[0]
    .trim();
  return stripped || clean;
}

app.get('/api/events/:id/export/:type', requireAuth, async (req: AuthedRequest, res, next) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.eventRow) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const type = req.params.type;
  const format = String(req.query.format || 'xlsx');
  const guests = await listMappedGuests(req.params.id);
  const confirmed = guests.filter((g) => g.rsvpStatus === 'confirmed');

  let headers: string[] = [];
  let rows: string[][] = [];
  let sheetTitle = 'Listado';

  if (type === 'general') {
    sheetTitle = 'Lista general';
    const isStaff = req.user!.role === 'admin' || req.user!.role === 'planner' || req.user!.role === 'executive';
    headers = isStaff
      ? ['Apellido, Nombre', 'Restricción alimentaria', 'Mesa', 'Email']
      : ['Apellido, Nombre', 'Restricción alimentaria', 'Mesa'];
    rows = guests
      .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es'))
      .map((g) => {
        const base = [
          `${g.lastName}, ${g.firstName}`,
          g.rsvpStatus === 'declined' ? '—' : formatGuestDiet(g),
          g.guestSegment === 'despues_de_comer' ? '—' : formatExportTableNumber(g.tableName),
        ];
        if (isStaff) base.push(g.email || '');
        return base;
      });
  } else if (type === 'mesas') {
    sheetTitle = 'Por mesa';
    headers = ['Mesa', 'Nombre'];
    rows = confirmed
      .filter((g) => g.tableId && g.guestSegment !== 'despues_de_comer')
      .sort(
        (a, b) =>
          formatExportTableNumber(a.tableName).localeCompare(formatExportTableNumber(b.tableName), 'es', {
            numeric: true,
          }) || a.lastName.localeCompare(b.lastName, 'es')
      )
      .map((g) => [formatExportTableNumber(g.tableName), `${g.lastName}, ${g.firstName}`]);
  } else if (type === 'recepcion') {
    sheetTitle = 'Recepción';
    headers = ['Nombre', 'Mesa'];
    rows = confirmed
      .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es'))
      .map((g) => [
        `${g.lastName}, ${g.firstName}`,
        g.guestSegment === 'despues_de_comer' ? 'Después' : formatExportTableNumber(g.tableName),
      ]);
  } else if (type === 'menus') {
    sheetTitle = 'Menús especiales';
    headers = ['Nombre', 'Mesa', 'Restricción alimentaria'];
    rows = confirmed
      .filter((g) => g.diet !== 'none')
      .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es'))
      .map((g) => [
        `${g.lastName}, ${g.firstName}`,
        g.guestSegment === 'despues_de_comer' ? '—' : formatExportTableNumber(g.tableName),
        formatGuestDiet(g),
      ]);
  } else {
    res.status(400).json({ error: 'Tipo de listado inválido.' });
    return;
  }

  if (rows.length === 0) {
    res.status(400).json({ error: `No hay registros disponibles para "${sheetTitle}".` });
    return;
  }

  if (format === 'json') {
    const ev = access.eventRow;
    res.json({
      eventName: ev.name,
      eventCode: ev.code,
      title: sheetTitle,
      generatedAt: new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }),
      eventMeta: {
        eventType: String(ev.event_type || ''),
        customEventType: String(ev.custom_event_type || ''),
        startAt: String(ev.start_at || ''),
        endAt: String(ev.end_at || ''),
        venueName: String(ev.venue_name || ''),
        venueArea: String(ev.venue_area || ''),
        partner1Name: String(ev.partner1_name || ''),
        partner2Name: String(ev.partner2_name || ''),
        salesExecutive: String(ev.sales_executive || ''),
      },
      headers,
      rows,
    });
    return;
  }

  try {
    const buf = await buildXlsxBuffer(sheetTitle, [headers, ...rows]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${access.eventRow.code}_${type}.xlsx"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

// =======================
// TABLES & PDF SEATING PARSER
// =======================
app.get('/api/events/:id/tables', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(`SELECT * FROM tables_seating WHERE event_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
    .all(req.params.id) as {
    id: string;
    event_id: string;
    name: string;
    size_type: 'medium' | 'large';
    capacity: number;
    row_version?: number;
    updated_at: string;
  }[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      name: r.name,
      sizeType: r.size_type,
      capacity: r.capacity,
      rowVersion: Number(r.row_version ?? 1) || 1,
      updatedAt: r.updated_at,
    }))
  );
});

async function isEventCoctelFormat(eventId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT event_format FROM events WHERE id = ? AND deleted_at IS NULL `)
    .get(eventId) as { event_format?: string } | undefined;
  return row?.event_format === 'coctel';
}

app.post('/api/events/:id/tables', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (await isEventCoctelFormat(req.params.id)) {
    res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
    return;
  }
  const { name, sizeType, capacity } = req.body as {
    name?: string;
    sizeType?: 'medium' | 'large';
    capacity?: number;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: 'Ingresá un nombre o número de mesa.' });
    return;
  }
  const sType = sizeType === 'large' ? 'large' : 'medium';
  const cap = Math.min(50, Math.max(1, Number(capacity) || (sType === 'large' ? 12 : 10)));
  const id = `tbl_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO tables_seating (id, event_id, name, size_type, capacity, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, req.params.id, name.trim().slice(0, 100), sType, cap, now);
  res.status(201).json({ id, eventId: req.params.id, name: name.trim(), sizeType: sType, capacity: cap, rowVersion: 1, updatedAt: now });
});

app.patch('/api/events/:id/tables/:tableId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (await isEventCoctelFormat(req.params.id)) {
    res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM tables_seating WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.tableId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Mesa no encontrada.' });
    return;
  }
  const { name, sizeType, capacity, rowVersion } = req.body as {
    name?: string;
    sizeType?: 'medium' | 'large';
    capacity?: number;
    rowVersion?: number;
  };
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta mesa fue modificada por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const updRes = await db.prepare(
    `UPDATE tables_seating SET name = ?, size_type = ?, capacity = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        name !== undefined ? name.trim().slice(0, 100) : (existing.name as string),
        sizeType === 'large' || sizeType === 'medium' ? sizeType : (existing.size_type as string),
        capacity !== undefined ? Math.min(50, Math.max(1, Number(capacity) || 10)) : Number(existing.capacity),
        nowIso(),
        req.params.tableId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && updRes.changes === 0) {
    res.status(409).json({ error: 'Esta mesa fue modificada por otro usuario. Actualizá antes de guardar.' });
    return;
  }
  const updatedTable = await db
    .prepare(`SELECT * FROM tables_seating WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.tableId, req.params.id) as Record<string, unknown> | undefined;
  if (updatedTable) {
    await recordChangeHistory({
      tableName: 'tables_seating',
      recordId: req.params.tableId,
      eventId: req.params.id,
      action: 'update',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existing,
      after: updatedTable,
      rowVersion: Number(updatedTable.row_version ?? currentVersion + 1),
    });
  }
  res.json({ ok: true, rowVersion: Number(updatedTable?.row_version ?? currentVersion + 1) });
});

app.delete('/api/events/:id/tables/:tableId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (await isEventCoctelFormat(req.params.id)) {
    res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    const tableRow = await tx
      .prepare(`SELECT * FROM tables_seating WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.tableId, req.params.id) as Record<string, unknown> | undefined;
    if (tableRow) {
      const assignedGuests = (await tx
        .prepare(`SELECT id, row_version FROM guests WHERE event_id = ? AND table_id = ? AND deleted_at IS NULL`)
        .all(req.params.id, req.params.tableId)) as Record<string, unknown>[];
      const rowSnapshot: Record<string, unknown> =
        assignedGuests.length > 0
          ? {
              ...tableRow,
              __restorationLinks: {
                type: 'table_guests',
                tableId: req.params.tableId,
                items: assignedGuests,
              },
            }
          : tableRow;
      await archiveRecordBeforeDelete(
        {
          tableName: 'tables_seating',
          recordId: req.params.tableId,
          eventId: req.params.id,
          label: String(tableRow.name || ''),
          row: rowSnapshot,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await tx.prepare(
      `UPDATE guests SET table_id = NULL, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
       WHERE event_id = ? AND table_id = ? AND deleted_at IS NULL`
    ).run(
      now,
      req.params.id,
      req.params.tableId
    );
    await tx.removeRecord({
      table: 'tables_seating',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.tableId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.post('/api/events/:id/tables/assign', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (await isEventCoctelFormat(req.params.id)) {
    res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
    return;
  }
  const { guestId, tableId, includeCompanions, rowVersion } = req.body as {
    guestId?: string;
    tableId?: string | null;
    includeCompanions?: boolean;
    rowVersion?: number;
  };
  if (!guestId) {
    res.status(400).json({ error: 'Falta el invitado.' });
    return;
  }
  const guest = await db
    .prepare(`SELECT id, rsvp_status, guest_segment, row_version FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(guestId, req.params.id) as { id: string; rsvp_status: string; guest_segment: string; row_version?: number } | undefined;
  if (!guest) {
    res.status(404).json({ error: 'Invitado no encontrado.' });
    return;
  }
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  const currentVersion = Number(guest.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'La ubicación de este invitado fue modificada por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  if (tableId && guest.rsvp_status !== 'confirmed') {
    res.status(400).json({ error: 'Solo se pueden ubicar en mesas a personas confirmadas.' });
    return;
  }
  if (tableId && guest.guest_segment === 'despues_de_comer') {
    res.status(400).json({ error: 'Solo los invitados a comer pueden ubicarse en mesas.' });
    return;
  }
  if (tableId) {
    const tbl = await db.prepare(`SELECT id FROM tables_seating WHERE id = ? AND event_id = ? AND deleted_at IS NULL `).get(tableId, req.params.id);
    if (!tbl) {
      res.status(404).json({ error: 'Mesa no encontrada.' });
      return;
    }
  }
  const now = nowIso();
  const assignRes = await db.prepare(
    `UPDATE guests SET table_id = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        tableId || null,
        now,
        guestId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && assignRes.changes === 0) {
    res.status(409).json({ error: 'La ubicación de este invitado fue modificada por otro usuario. Actualizá antes de guardar.' });
    return;
  }
  if (includeCompanions) {
    await db.prepare(
      `UPDATE guests SET table_id = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ? WHERE event_id = ? AND primary_guest_id = ? AND rsvp_status = 'confirmed' AND guest_segment != 'despues_de_comer' AND deleted_at IS NULL`
    ).run(tableId || null, now, req.params.id, guestId);
  }
  res.json({ ok: true });
});

app.post(
  '/api/events/:id/tables/parse-pdf',
  requireAuth,
  requireEventEditAccess,
  uploadSingle.single('file'),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    if (await isEventCoctelFormat(req.params.id)) {
      res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Adjuntá un archivo PDF de distribución de mesas.' });
      return;
    }
    const detected = detectRealFileType(req.file.buffer);
    if (!detected.ok || detected.mime !== 'application/pdf') {
      res.status(400).json({ error: 'El archivo debe ser un PDF real válido (máximo 10 MB).' });
      return;
    }
    try {
      const eventGuests = await db
        .prepare(
          `SELECT id, first_name, last_name, rsvp_status FROM guests WHERE event_id = ? AND guest_segment != 'despues_de_comer' AND deleted_at IS NULL `
        )
        .all(req.params.id) as {
        id: string;
        first_name: string;
        last_name: string;
        rsvp_status: 'pending' | 'confirmed' | 'declined';
      }[];
      const parsed = await parseSeatingPdfBuffer(req.file.buffer, eventGuests);
      res.json(parsed);
    } catch (err) {
      console.error('PDF table parse error:', err);
      res.status(400).json({
        error: 'No se pudo interpretar texto del PDF (puede ser una imagen escaneada). Creá las mesas manualmente.',
      });
    }
  }
);

app.post('/api/events/:id/tables/commit-pdf', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (await isEventCoctelFormat(req.params.id)) {
    res.status(409).json({ error: 'El armado de mesas no aplica para eventos en formato Cocktail.' });
    return;
  }
  const { tables } = req.body as {
    tables?: {
      tableName: string;
      sizeType: 'medium' | 'large';
      capacity: number;
      guestIds: string[];
    }[];
  };
  if (!Array.isArray(tables) || tables.length === 0) {
    res.status(400).json({ error: 'No hay mesas para confirmar.' });
    return;
  }
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    for (const t of tables) {
      if (!t.tableName?.trim()) continue;
      const existingTable = await tx
        .prepare(`SELECT id FROM tables_seating WHERE event_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL`)
        .get(req.params.id, t.tableName.trim()) as { id: string } | undefined;

      let tableId: string;
      if (existingTable) {
        tableId = existingTable.id;
        await tx.prepare(`UPDATE tables_seating SET size_type = ?, capacity = ?, updated_at = ? WHERE id = ?`).run(
          t.sizeType === 'large' ? 'large' : 'medium',
          Math.max(1, Number(t.capacity) || 10),
          now,
          tableId
        );
      } else {
        tableId = `tbl_${crypto.randomUUID()}`;
        await tx.prepare(
          `INSERT INTO tables_seating (id, event_id, name, size_type, capacity, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          tableId,
          req.params.id,
          t.tableName.trim().slice(0, 100),
          t.sizeType === 'large' ? 'large' : 'medium',
          Math.max(1, Number(t.capacity) || 10),
          now
        );
      }

      for (const gid of t.guestIds || []) {
        await tx.prepare(
          `UPDATE guests SET table_id = ?, updated_at = ? WHERE id = ? AND event_id = ? AND rsvp_status = 'confirmed' AND guest_segment != 'despues_de_comer' AND deleted_at IS NULL`
        ).run(tableId, now, gid, req.params.id);
      }
    }
  });
  res.json({ ok: true });
});

// =======================
// EVENT VENDORS (ORGANIZACIÓN DEL EVENTO)
// =======================
app.get('/api/events/:id/vendors', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(
      `SELECT ev.*, v.phone, v.email, v.instagram_handle, v.website_url
       FROM event_vendors ev
       LEFT JOIN vendors v ON v.id = ev.vendor_id
       WHERE ev.event_id = ? AND ev.deleted_at IS NULL ORDER BY ev.category ASC, ev.name ASC`
    )
    .all(req.params.id) as Record<string, unknown>[];

  const docRows = await db
    .prepare(
      `SELECT id, entity_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
       FROM uploaded_files
       WHERE event_id = ? AND category = 'vendor_doc' AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(req.params.id) as {
    id: string;
    entity_id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    uploaded_by_name: string;
    created_at: string;
  }[];

  const docsByVendor = new Map<string, typeof docRows>();
  for (const d of docRows) {
    const arr = docsByVendor.get(d.entity_id) || [];
    arr.push(d);
    docsByVendor.set(d.entity_id, arr);
  }

  const isStaffUser = req.user!.role !== 'couple';
  res.json(
    rows.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      vendorId: r.vendor_id || null,
      name: r.name,
      category: r.category,
      status: r.status,
      notes: r.notes || '',
      plannerPrivateNotes: isStaffUser ? (r.planner_private_notes || '') : '',
      coupleLiked: Number(r.couple_liked) === 1,
      plannerConfirmed: Number(r.planner_confirmed) === 1,
      cateringFormat: r.catering_format || '',
      phone: r.phone || '',
      email: r.email || '',
      instagramHandle: r.instagram_handle || '',
      websiteUrl: r.website_url || '',
      attachments: (docsByVendor.get(r.id as string) || []).map((d) => ({
        id: d.id,
        originalName: d.original_name,
        mimeType: d.mime_type,
        sizeBytes: d.size_bytes,
        uploadedByName: d.uploaded_by_name,
        createdAt: d.created_at,
      })),
      rowVersion: Number(r.row_version ?? 1) || 1,
      updatedAt: r.updated_at,
    }))
  );
});

app.post('/api/events/:id/vendors', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden vincular proveedores.' });
    return;
  }
  const { vendorId, name, category, status, notes, plannerPrivateNotes, cateringFormat, plannerConfirmed } = req.body as {
    vendorId?: string;
    name?: string;
    category?: string;
    status?: 'seleccionado' | 'contratado' | 'confirmado';
    notes?: string;
    plannerPrivateNotes?: string;
    cateringFormat?: string;
    plannerConfirmed?: boolean;
  };

  let finalName = (name || '').trim();
  let finalCat = (category || '').trim();
  if (vendorId) {
    const v = await db.prepare(`SELECT name, category, subcategory FROM vendors WHERE id = ?`).get(vendorId) as
      | { name: string; category: string; subcategory: string }
      | undefined;
    if (v) {
      if (!finalName) finalName = v.name;
      if (!finalCat) {
        finalCat =
          v.category === 'catering'
            ? 'Catering'
            : v.category === 'barra'
            ? 'Barras exclusivas'
            : v.category === 'djs'
            ? 'DJs'
            : v.category === 'foto_video'
            ? v.subcategory || 'Foto & Video'
            : v.category === 'ambientadoras'
            ? 'Ambientaciones'
            : v.subcategory || 'Extras';
      }
    }
  }
  if (!finalName || !finalCat) {
    res.status(400).json({ error: 'Nombre y rubro del proveedor son obligatorios.' });
    return;
  }
  const cleanCateringFormat = cateringFormat === 'formal' || cateringFormat === 'coctel' ? cateringFormat : '';
  const confirmedFlag = plannerConfirmed === false ? 0 : 1;
  const resolvedStatus =
    confirmedFlag === 1
      ? 'confirmado'
      : status && ['seleccionado', 'contratado', 'confirmado'].includes(status)
      ? status
      : 'seleccionado';
  const id = `evv_${crypto.randomUUID()}`;
  await db.prepare(
    `INSERT INTO event_vendors (id, event_id, vendor_id, name, category, status, notes, planner_private_notes, couple_liked, planner_confirmed, catering_format, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(
    id,
    req.params.id,
    vendorId || null,
    finalName.slice(0, 150),
    finalCat.slice(0, 80),
    resolvedStatus,
    (notes || '').trim().slice(0, 2000),
    (plannerPrivateNotes || '').trim().slice(0, 2000),
    confirmedFlag,
    cleanCateringFormat,
    nowIso()
  );
  res.status(201).json({ id });
});

app.patch('/api/events/:id/vendors/:evVendorId', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { status, notes, plannerPrivateNotes, coupleLiked, plannerConfirmed, cateringFormat, rowVersion } = req.body as {
    status?: string;
    notes?: string;
    plannerPrivateNotes?: string;
    coupleLiked?: boolean;
    plannerConfirmed?: boolean;
    cateringFormat?: string;
    rowVersion?: number;
  };
  const existing = await db
    .prepare(`SELECT * FROM event_vendors WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Registro no encontrado.' });
    return;
  }
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Este proveedor fue actualizado por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }

  if (user.role === 'couple') {
    if (
      status !== undefined ||
      notes !== undefined ||
      plannerPrivateNotes !== undefined ||
      plannerConfirmed !== undefined ||
      cateringFormat !== undefined
    ) {
      res.status(403).json({ error: 'Los novios solo pueden indicar sus preferencias con el corazón.' });
      return;
    }
    const nextLiked = coupleLiked !== undefined ? (coupleLiked ? 1 : 0) : Number(existing.couple_liked || 0);
    const coupleRes = await db.prepare(
      `UPDATE event_vendors SET couple_liked = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
       WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
    ).run(
      ...(
        [
          nextLiked,
          nowIso(),
          req.params.evVendorId,
          req.params.id,
          ...(expectedVersion !== undefined ? [expectedVersion] : []),
        ] as DbParamValue[]
      )
    );
    if (expectedVersion !== undefined && coupleRes.changes === 0) {
      res.status(409).json({ error: 'Este proveedor fue actualizado por otro usuario. Actualizá antes de guardar.' });
      return;
    }
    res.json({ ok: true, rowVersion: currentVersion + 1 });
    return;
  }

  const nextPlannerConfirmed =
    plannerConfirmed !== undefined ? (plannerConfirmed ? 1 : 0) : Number(existing.planner_confirmed || 0);
  const existingStatus = String(existing.status || 'seleccionado');
  const nextStatus =
    status && ['seleccionado', 'contratado', 'confirmado'].includes(status)
      ? status
      : plannerConfirmed !== undefined
      ? nextPlannerConfirmed === 1
        ? 'confirmado'
        : existingStatus === 'confirmado'
        ? 'seleccionado'
        : existingStatus
      : existingStatus;

  const nextCateringFormat =
    cateringFormat !== undefined
      ? cateringFormat === 'formal' || cateringFormat === 'coctel'
        ? cateringFormat
        : ''
      : String(existing.catering_format || '');

  const staffRes = await db.prepare(
    `UPDATE event_vendors
     SET status = ?, notes = ?, planner_private_notes = ?, couple_liked = ?, planner_confirmed = ?, catering_format = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        nextStatus,
        notes !== undefined ? notes.trim().slice(0, 2000) : String(existing.notes || ''),
        plannerPrivateNotes !== undefined ? plannerPrivateNotes.trim().slice(0, 2000) : String(existing.planner_private_notes || ''),
        coupleLiked !== undefined ? (coupleLiked ? 1 : 0) : Number(existing.couple_liked || 0),
        nextPlannerConfirmed,
        nextCateringFormat,
        nowIso(),
        req.params.evVendorId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && staffRes.changes === 0) {
    res.status(409).json({ error: 'Este proveedor fue actualizado por otro usuario. Actualizá antes de guardar.' });
    return;
  }

  if (nextPlannerConfirmed === 1) {
    const evVendorRow = await db
      .prepare(
        `SELECT ev.id, ev.vendor_id, ev.category, ev.name, v.category AS catalog_category
         FROM event_vendors ev
         LEFT JOIN vendors v ON v.id = ev.vendor_id
         WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
      )
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    if (evVendorRow && isCateringEventVendorRow(evVendorRow)) {
      const subRow = await db
        .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ? AND event_vendor_id = ?`)
        .get(req.params.id, req.params.evVendorId) as Record<string, unknown> | undefined;
      if (subRow) {
        await syncCateringSubfolderToProductionSheet(req.params.id, subRow, req.user!.displayName);
      }
    }
  }

  const updatedEvVendor = await db
    .prepare(`SELECT * FROM event_vendors WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
  if (updatedEvVendor) {
    await recordChangeHistory({
      tableName: 'event_vendors',
      recordId: req.params.evVendorId,
      eventId: req.params.id,
      action: 'update',
      actorId: user.id,
      actorName: user.displayName,
      before: existing,
      after: updatedEvVendor,
      rowVersion: Number(updatedEvVendor.row_version ?? currentVersion + 1),
    });
  }
  res.json({ ok: true, rowVersion: Number(updatedEvVendor?.row_version ?? currentVersion + 1) });
});

app.post(
  '/api/events/:id/vendors/:evVendorId/files',
  requireAuth,
  requireStaff,
  requireEventEditAccess,
  uploadMulti.array('files', MAX_MULTI_UPLOAD_FILES),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    const evVendor = await db
      .prepare(`SELECT id FROM event_vendors WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
      .get(req.params.evVendorId, req.params.id);
    if (!evVendor) {
      res.status(404).json({ error: 'Servicio no encontrado en este evento.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Adjuntá al menos un archivo (PDF, JPG, PNG o WebP de hasta 10 MB).' });
      return;
    }
    const totalBytes = files.reduce((sum, f) => sum + (f.size || f.buffer.length), 0);
    if (totalBytes > MAX_MULTI_UPLOAD_TOTAL_BYTES) {
      res.status(413).json({
        error: 'El lote completo supera el límite máximo permitido de 25 MB por envío.',
      });
      return;
    }

    // Validate EVERY file before writing anything to disk or DB
    const validated: { file: Express.Multer.File; mime: string; ext: string }[] = [];
    for (const file of files) {
      const detected = detectRealFileType(file.buffer);
      if (!detected.ok) {
        res.status(400).json({ error: `${file.originalname}: ${detected.error}` });
        return;
      }
      validated.push({ file, mime: detected.mime, ext: detected.ext });
    }

    const created: {
      id: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      uploadedByName: string;
      createdAt: string;
    }[] = [];
    const sp = getStorageProvider();
    const now = nowIso();
    for (const { file, mime, ext } of validated) {
      const fileId = `fil_${crypto.randomUUID()}`;
      const filename = `${fileId}.${ext}`;
      let stored;
      try {
        stored = await sp.putObject({
          storagePath: filename,
          buffer: file.buffer,
          mimeType: mime,
        });
      } catch (storageErr) {
        console.error('[Storage] Error al guardar documento de proveedor:', storageErr);
        res.status(503).json({ error: 'No se pudo almacenar el documento en este momento. Operación bloqueada de forma segura.' });
        return;
      }
      try {
        await db.prepare(
          `INSERT INTO uploaded_files (id, event_id, category, entity_id, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
           VALUES (?, ?, 'vendor_doc', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
        ).run(
          fileId,
          req.params.id,
          req.params.evVendorId,
          file.originalname.slice(0, 180),
          mime,
          stored.sizeBytes,
          stored.backend,
          stored.bucket,
          stored.storagePath,
          stored.objectGeneration,
          stored.sha256Checksum,
          req.user!.id,
          req.user!.displayName,
          now
        );
      } catch (dbErr) {
        await sp.deleteObject(stored.storagePath).catch(() => {});
        throw dbErr;
      }
      created.push({
        id: fileId,
        originalName: file.originalname.slice(0, 180),
        mimeType: mime,
        sizeBytes: stored.sizeBytes,
        uploadedByName: req.user!.displayName,
        createdAt: now,
      });
    }
    res.status(201).json({ attachments: created });
  }
);

app.delete('/api/events/:id/vendors/:evVendorId/files/:fileId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const f = await db
    .prepare(
      `SELECT * FROM uploaded_files WHERE id = ? AND event_id = ? AND category = 'vendor_doc' AND entity_id = ? AND deleted_at IS NULL `
    )
    .get(req.params.fileId, req.params.id, req.params.evVendorId) as Record<string, unknown> | undefined;
  if (!f) {
    res.status(404).json({ error: 'Documento no encontrado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'uploaded_files',
        recordId: req.params.fileId,
        eventId: req.params.id,
        label: String(f.original_name || req.params.fileId),
        row: f,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'uploaded_files',
      whereSql: 'id = ?',
      whereParams: [req.params.fileId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.delete('/api/events/:id/vendors/:evVendorId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    const evVendorRow = await tx
      .prepare(`SELECT * FROM event_vendors WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    const docs = await tx
      .prepare(
        `SELECT * FROM uploaded_files WHERE event_id = ? AND category = 'vendor_doc' AND entity_id = ? AND deleted_at IS NULL`
      )
      .all(req.params.id, req.params.evVendorId) as Record<string, unknown>[];
    for (const d of docs) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'uploaded_files',
          recordId: String(d.id),
          eventId: req.params.id,
          label: String(d.original_name || d.id),
          row: d,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
      await tx.removeRecord({
        table: 'uploaded_files',
        whereSql: 'id = ?',
        whereParams: [String(d.id)],
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      });
    }
    const subFiles = await tx
      .prepare(
        `SELECT * FROM catering_subfolder_files WHERE event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL`
      )
      .all(req.params.id, req.params.evVendorId) as Record<string, unknown>[];
    for (const sf of subFiles) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'catering_subfolder_files',
          recordId: String(sf.id),
          eventId: req.params.id,
          label: String(sf.original_name || sf.id),
          row: sf,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
      await tx.removeRecord({
        table: 'catering_subfolder_files',
        whereSql: 'id = ?',
        whereParams: [String(sf.id)],
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      });
    }
    if (evVendorRow) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'event_vendors',
          recordId: req.params.evVendorId,
          eventId: req.params.id,
          label: String(evVendorRow.name || req.params.evVendorId),
          row: evVendorRow,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await tx.removeRecord({
      table: 'event_vendors',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.evVendorId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  // Conservamos los objetos físicos/GCS para recuperación desde papelera.
  res.json({ ok: true });
});

// =======================
// EVENT SCHEDULE / CRONOGRAMA DEL EVENTO
// =======================
app.get('/api/events/:id/schedule', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(
      `SELECT id, event_id, start_time, end_time, title, responsible, notes, created_by_name, row_version, updated_at
       FROM event_schedule_items
       WHERE event_id = ? AND deleted_at IS NULL ORDER BY start_time ASC, id ASC`
    )
    .all(req.params.id) as {
    id: string;
    event_id: string;
    start_time: string;
    end_time: string;
    title: string;
    responsible: string;
    notes: string;
    created_by_name: string;
    row_version?: number;
    updated_at: string;
  }[];

  const savedOrder = await readJsonAppSetting<string[]>(
    `event_schedule_order:${req.params.id}`,
    []
  );
  const orderMap = new Map<string, number>();
  if (Array.isArray(savedOrder)) {
    savedOrder.forEach((id, idx) => {
      if (typeof id === 'string') orderMap.set(id, idx);
    });
  }
  const sortedRows = [...rows].sort((a, b) => {
    const ai = orderMap.has(a.id) ? orderMap.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const bi = orderMap.has(b.id) ? orderMap.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    const tCmp = String(a.start_time || '').localeCompare(String(b.start_time || ''));
    if (tCmp !== 0) return tCmp;
    return String(a.id).localeCompare(String(b.id));
  });

  res.json(
    sortedRows.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      startTime: r.start_time,
      endTime: r.end_time || '',
      title: r.title,
      responsible: r.responsible || '',
      notes: r.notes || '',
      createdByName: r.created_by_name || '',
      rowVersion: Number(r.row_version ?? 1) || 1,
      updatedAt: r.updated_at,
    }))
  );
});

app.put('/api/events/:id/schedule/order', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden reordenar el timing.' });
    return;
  }
  const body = (req.body || {}) as { orderedIds?: unknown };
  if (!Array.isArray(body.orderedIds)) {
    res.status(400).json({ error: 'Lista de orden inválida.' });
    return;
  }
  const validRows = await db
    .prepare(`SELECT id FROM event_schedule_items WHERE event_id = ? AND deleted_at IS NULL`)
    .all(req.params.id) as { id: string }[];
  const validSet = new Set(validRows.map((r) => r.id));
  const cleaned = Array.from(
    new Set(body.orderedIds.filter((id): id is string => typeof id === 'string' && validSet.has(id)))
  );
  await writeJsonAppSetting(`event_schedule_order:${req.params.id}`, cleaned, req.user!.displayName);
  res.json({ ok: true, orderedIds: cleaned });
});

app.post('/api/events/:id/schedule', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden editar el timing.' });
    return;
  }
  const { startTime, endTime, title, responsible, notes } = req.body as {
    startTime?: string;
    endTime?: string;
    title?: string;
    responsible?: string;
    notes?: string;
  };
  const cleanStart = (startTime || '').trim().slice(0, 20);
  const cleanTitle = (title || '').trim().slice(0, 180);
  if (!cleanStart || !cleanTitle) {
    res.status(400).json({ error: 'Horario de inicio y actividad son obligatorios.' });
    return;
  }
  const id = `sched_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO event_schedule_items (id, event_id, start_time, end_time, title, responsible, notes, created_by_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.params.id,
    cleanStart,
    (endTime || '').trim().slice(0, 20),
    cleanTitle,
    (responsible || '').trim().slice(0, 150),
    (notes || '').trim().slice(0, 500),
    req.user!.displayName,
    now
  );
  res.status(201).json({ id, rowVersion: 1 });
});

app.patch('/api/events/:id/schedule/:itemId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM event_schedule_items WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.itemId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Elemento del timing no encontrado.' });
    return;
  }
  const { startTime, endTime, title, responsible, notes, rowVersion } = req.body as {
    startTime?: string;
    endTime?: string;
    title?: string;
    responsible?: string;
    notes?: string;
    rowVersion?: number;
  };
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Este bloque del timing fue modificado por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const nextStart = startTime !== undefined ? startTime.trim().slice(0, 20) : String(existing.start_time || '');
  const nextTitle = title !== undefined ? title.trim().slice(0, 180) : String(existing.title || '');
  if (!nextStart || !nextTitle) {
    res.status(400).json({ error: 'Horario de inicio y actividad son obligatorios.' });
    return;
  }
  const schedRes = await db.prepare(
    `UPDATE event_schedule_items
     SET start_time = ?, end_time = ?, title = ?, responsible = ?, notes = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        nextStart,
        endTime !== undefined ? endTime.trim().slice(0, 20) : String(existing.end_time || ''),
        nextTitle,
        responsible !== undefined ? responsible.trim().slice(0, 150) : String(existing.responsible || ''),
        notes !== undefined ? notes.trim().slice(0, 500) : String(existing.notes || ''),
        nowIso(),
        req.params.itemId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && schedRes.changes === 0) {
    res.status(409).json({ error: 'Este bloque del timing fue modificado por otro usuario. Actualizá antes de guardar.' });
    return;
  }
  const updatedSched = await db
    .prepare(`SELECT * FROM event_schedule_items WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.itemId, req.params.id) as Record<string, unknown> | undefined;
  if (updatedSched) {
    await recordChangeHistory({
      tableName: 'event_schedule_items',
      recordId: req.params.itemId,
      eventId: req.params.id,
      action: 'update',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existing,
      after: updatedSched,
      rowVersion: Number(updatedSched.row_version ?? currentVersion + 1),
    });
  }
  res.json({ ok: true, rowVersion: Number(updatedSched?.row_version ?? currentVersion + 1) });
});

app.delete('/api/events/:id/schedule/:itemId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    const schedRow = await tx
      .prepare(`SELECT * FROM event_schedule_items WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.itemId, req.params.id) as Record<string, unknown> | undefined;
    if (schedRow) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'event_schedule_items',
          recordId: req.params.itemId,
          eventId: req.params.id,
          label: String(schedRow.title || ''),
          row: schedRow,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await tx.removeRecord({
      table: 'event_schedule_items',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.itemId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  const existingOrder = await readJsonAppSetting<string[]>(
    `event_schedule_order:${req.params.id}`,
    []
  );
  if (Array.isArray(existingOrder) && existingOrder.includes(req.params.itemId)) {
    await writeJsonAppSetting(
      `event_schedule_order:${req.params.id}`,
      existingOrder.filter((id) => id !== req.params.itemId),
      req.user!.displayName
    );
  }
  res.json({ ok: true });
});

// =======================
// EVENT 2D LAYOUT PLAN (MOBILIARIO Y CROQUIS)
// =======================
interface StoredLayoutPlan {
  templateId: string;
  templateName: string;
  canvasWidth: number;
  canvasHeight: number;
  items: {
    id: string;
    furnitureId: string;
    category: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
  }[];
  rowVersion: number;
  updatedByName: string;
  updatedAt: string;
}

const VALID_LAYOUT_CATEGORIES = new Set([
  'mesas',
  'sillas',
  'living',
  'barras',
  'pista',
  'ceremonia',
  'escenario',
  'otros',
]);

app.get('/api/events/:id/layout-plan', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const stored = await readJsonAppSetting<StoredLayoutPlan | null>(
    `event_layout_plan:${req.params.id}`,
    null
  );
  if (!stored) {
    res.json({
      eventId: req.params.id,
      templateId: '',
      templateName: '',
      canvasWidth: 1000,
      canvasHeight: 650,
      items: [],
      rowVersion: 0,
      updatedByName: '',
      updatedAt: '',
    });
    return;
  }
  res.json({
    eventId: req.params.id,
    templateId: typeof stored.templateId === 'string' ? stored.templateId : '',
    templateName: typeof stored.templateName === 'string' ? stored.templateName : '',
    canvasWidth: Math.min(3000, Math.max(400, Number(stored.canvasWidth) || 1000)),
    canvasHeight: Math.min(2000, Math.max(300, Number(stored.canvasHeight) || 650)),
    items: Array.isArray(stored.items) ? stored.items : [],
    rowVersion: Number(stored.rowVersion) || 0,
    updatedByName: typeof stored.updatedByName === 'string' ? stored.updatedByName : '',
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : '',
  });
});

app.put('/api/events/:id/layout-plan', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden editar el layout.' });
    return;
  }
  const body = (req.body || {}) as {
    templateId?: unknown;
    templateName?: unknown;
    canvasWidth?: unknown;
    canvasHeight?: unknown;
    items?: unknown;
    rowVersion?: unknown;
  };
  const key = `event_layout_plan:${req.params.id}`;
  const existing = await readJsonAppSetting<StoredLayoutPlan | null>(key, null);
  const currentVersion = Number(existing?.rowVersion ?? 0) || 0;
  const expectedVersion = parseExpectedRowVersion(body.rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'El layout fue modificado por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  if (!Array.isArray(body.items) || body.items.length > 200) {
    res.status(400).json({ error: 'La distribución admite hasta 200 piezas válidas.' });
    return;
  }

  const sanitizedItems: StoredLayoutPlan['items'] = [];
  for (const raw of body.items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const x = Number(item.x);
    const y = Number(item.y);
    const width = Number(item.width);
    const height = Number(item.height);
    const rotation = Number(item.rotation) || 0;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(rotation)) {
      res.status(400).json({ error: 'Coordenadas o dimensiones inválidas en una pieza del mobiliario.' });
      return;
    }
    const category = typeof item.category === 'string' && VALID_LAYOUT_CATEGORIES.has(item.category)
      ? item.category
      : 'otros';
    sanitizedItems.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : `lp_${crypto.randomUUID()}`,
      furnitureId: typeof item.furnitureId === 'string' ? item.furnitureId.trim().slice(0, 80) : 'custom',
      category,
      label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : 'Pieza',
      x: Math.min(3500, Math.max(-500, Math.round(x * 10) / 10)),
      y: Math.min(2500, Math.max(-500, Math.round(y * 10) / 10)),
      width: Math.min(800, Math.max(12, Math.round(width))),
      height: Math.min(800, Math.max(12, Math.round(height))),
      rotation: ((Math.round(rotation) % 360) + 360) % 360,
    });
  }

  const nextVersion = currentVersion + 1;
  const now = nowIso();
  const nextPlan: StoredLayoutPlan = {
    templateId: typeof body.templateId === 'string' ? body.templateId.trim().slice(0, 120) : existing?.templateId || '',
    templateName: typeof body.templateName === 'string' ? body.templateName.trim().slice(0, 160) : existing?.templateName || '',
    canvasWidth: Math.min(3000, Math.max(400, Number(body.canvasWidth) || existing?.canvasWidth || 1000)),
    canvasHeight: Math.min(2000, Math.max(300, Number(body.canvasHeight) || existing?.canvasHeight || 650)),
    items: sanitizedItems,
    rowVersion: nextVersion,
    updatedByName: req.user!.displayName,
    updatedAt: now,
  };
  await writeJsonAppSetting(key, nextPlan, req.user!.displayName);
  await recordChangeHistory({
    tableName: 'app_settings',
    recordId: key,
    eventId: req.params.id,
    action: existing ? 'update' : 'create',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing ? (existing as unknown as Record<string, unknown>) : null,
    after: nextPlan as unknown as Record<string, unknown>,
    rowVersion: nextVersion,
  });
  res.json({ eventId: req.params.id, ...nextPlan });
});

// =======================
// EVENT LAYOUT DEL EVENTO (PDFs + ANOTACIONES)
// =======================
app.get('/api/events/:id/layout', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }

  const fileRows = await db
    .prepare(
      `SELECT id, event_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
       FROM uploaded_files
       WHERE event_id = ? AND category = 'event_layout' AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(req.params.id) as {
    id: string;
    event_id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    uploaded_by_name: string;
    created_at: string;
  }[];

  const noteRows = await db
    .prepare(
      `SELECT id, event_id, title, content, author_name, row_version, updated_at
       FROM event_layout_notes
       WHERE event_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC`
    )
    .all(req.params.id) as {
    id: string;
    event_id: string;
    title: string;
    content: string;
    author_name: string;
    row_version?: number;
    updated_at: string;
  }[];

  res.json({
    files: fileRows.map((f) => ({
      id: f.id,
      eventId: f.event_id,
      originalName: f.original_name,
      mimeType: f.mime_type,
      sizeBytes: f.size_bytes,
      uploadedByName: f.uploaded_by_name,
      createdAt: f.created_at,
    })),
    notes: noteRows.map((n) => ({
      id: n.id,
      eventId: n.event_id,
      title: n.title || '',
      content: n.content,
      authorName: n.author_name,
      rowVersion: Number(n.row_version ?? 1) || 1,
      updatedAt: n.updated_at,
    })),
  });
});

app.post(
  '/api/events/:id/layout/files',
  requireAuth,
  requireStaff,
  requireEventEditAccess,
  uploadMulti.array('files', MAX_MULTI_UPLOAD_FILES),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden subir archivos de layout.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Seleccioná al menos un archivo PDF de hasta 10 MB.' });
      return;
    }
    const totalBytes = files.reduce((sum, f) => sum + (f.size || f.buffer.length), 0);
    if (totalBytes > MAX_MULTI_UPLOAD_TOTAL_BYTES) {
      res.status(413).json({
        error: 'El lote completo supera el límite máximo permitido de 25 MB por envío.',
      });
      return;
    }
    const validated: { file: Express.Multer.File; mime: string }[] = [];
    for (const file of files) {
      const detected = detectRealFileType(file.buffer);
      if (!detected.ok || detected.mime !== 'application/pdf') {
        res.status(400).json({
          error: `${file.originalname}: solo se aceptan archivos PDF reales de hasta 10 MB.`,
        });
        return;
      }
      validated.push({ file, mime: detected.mime });
    }

    const now = nowIso();
    const created: {
      id: string;
      eventId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      uploadedByName: string;
      createdAt: string;
    }[] = [];

    const sp = getStorageProvider();
    for (const { file, mime } of validated) {
      const fileId = `fil_${crypto.randomUUID()}`;
      const filename = `${fileId}.pdf`;
      let stored;
      try {
        stored = await sp.putObject({
          storagePath: filename,
          buffer: file.buffer,
          mimeType: mime,
        });
      } catch (storageErr) {
        console.error('[Storage] Error al guardar archivo de layout:', storageErr);
        res.status(503).json({ error: 'No se pudo almacenar el archivo en este momento. Operación bloqueada de forma segura.' });
        return;
      }
      try {
        await db.prepare(
          `INSERT INTO uploaded_files (id, event_id, category, entity_id, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
           VALUES (?, ?, 'event_layout', '', ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
        ).run(
          fileId,
          req.params.id,
          file.originalname.slice(0, 180),
          mime,
          stored.sizeBytes,
          stored.backend,
          stored.bucket,
          stored.storagePath,
          stored.objectGeneration,
          stored.sha256Checksum,
          req.user!.id,
          req.user!.displayName,
          now
        );
      } catch (dbErr) {
        await sp.deleteObject(stored.storagePath).catch(() => {});
        throw dbErr;
      }
      created.push({
        id: fileId,
        eventId: req.params.id,
        originalName: file.originalname.slice(0, 180),
        mimeType: mime,
        sizeBytes: stored.sizeBytes,
        uploadedByName: req.user!.displayName,
        createdAt: now,
      });
    }

    res.status(201).json({ files: created });
  }
);

app.delete('/api/events/:id/layout/files/:fileId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const f = await db
    .prepare(
      `SELECT * FROM uploaded_files WHERE id = ? AND event_id = ? AND category = 'event_layout' AND deleted_at IS NULL `
    )
    .get(req.params.fileId, req.params.id) as Record<string, unknown> | undefined;
  if (!f) {
    res.status(404).json({ error: 'Archivo de layout no encontrado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'uploaded_files',
        recordId: req.params.fileId,
        eventId: req.params.id,
        label: String(f.original_name || req.params.fileId),
        row: f,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'uploaded_files',
      whereSql: 'id = ?',
      whereParams: [req.params.fileId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.post('/api/events/:id/layout/notes', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden anotar en el layout.' });
    return;
  }
  const { title, content } = req.body as { title?: string; content?: string };
  const cleanContent = (content || '').trim().slice(0, 4000);
  if (!cleanContent) {
    res.status(400).json({ error: 'Escribí una anotación para guardarla.' });
    return;
  }
  const cleanTitle = (title || '').trim().slice(0, 160);
  const id = `lyn_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO event_layout_notes (id, event_id, title, content, author_id, author_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.params.id, cleanTitle, cleanContent, req.user!.id, req.user!.displayName, now);

  res.status(201).json({
    id,
    eventId: req.params.id,
    title: cleanTitle,
    content: cleanContent,
    authorName: req.user!.displayName,
    rowVersion: 1,
    updatedAt: now,
  });
});

app.patch('/api/events/:id/layout/notes/:noteId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM event_layout_notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Anotación de layout no encontrada.' });
    return;
  }
  const { title, content, rowVersion } = req.body as { title?: string; content?: string; rowVersion?: number };
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta anotación de layout fue modificada por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const nextContent = content !== undefined ? content.trim().slice(0, 4000) : String(existing.content || '');
  if (!nextContent) {
    res.status(400).json({ error: 'La anotación no puede quedar vacía.' });
    return;
  }
  const nextTitle = title !== undefined ? title.trim().slice(0, 160) : String(existing.title || '');
  const now = nowIso();
  const noteUpdRes = await db.prepare(
    `UPDATE event_layout_notes SET title = ?, content = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(
    ...(
      [
        nextTitle,
        nextContent,
        now,
        req.params.noteId,
        req.params.id,
        ...(expectedVersion !== undefined ? [expectedVersion] : []),
      ] as DbParamValue[]
    )
  );
  if (expectedVersion !== undefined && noteUpdRes.changes === 0) {
    res.status(409).json({ error: 'Esta anotación de layout fue modificada por otro usuario. Actualizá antes de guardar.' });
    return;
  }
  const updatedNote = await db
    .prepare(`SELECT * FROM event_layout_notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
  if (updatedNote) {
    await recordChangeHistory({
      tableName: 'event_layout_notes',
      recordId: req.params.noteId,
      eventId: req.params.id,
      action: 'update',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existing,
      after: updatedNote,
      rowVersion: Number(updatedNote.row_version ?? currentVersion + 1),
    });
  }
  res.json({ ok: true, rowVersion: Number(updatedNote?.row_version ?? currentVersion + 1) });
});

app.delete('/api/events/:id/layout/notes/:noteId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    const existingNote = await tx
      .prepare(`SELECT * FROM event_layout_notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
    if (existingNote) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'event_layout_notes',
          recordId: req.params.noteId,
          eventId: req.params.id,
          label: String(existingNote.title || existingNote.content || '').slice(0, 80),
          row: existingNote,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await tx.removeRecord({
      table: 'event_layout_notes',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.noteId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

function mapProductionSheet(eventId: string, row?: Record<string, unknown>) {
  return {
    eventId,
    tablesSummaryOverride: String(row?.tables_summary_override || ''),
    generalComments: String(row?.general_comments || ''),
    salonHeadTableType: String(row?.salon_head_table_type || ''),
    salonLinenType: String(row?.salon_linen_type || ''),
    salonDetails: String(row?.salon_details || ''),
    salonCenterpieces: String(row?.salon_centerpieces || ''),
    salonComments: String(row?.salon_comments || ''),
    decorLivingIndoor: String(row?.decor_living_indoor || ''),
    decorLivingGallery: String(row?.decor_living_gallery || ''),
    decorLivingOutdoor: String(row?.decor_living_outdoor || ''),
    decorDetail: String(row?.decor_detail || ''),
    decorHighTables: String(row?.decor_high_tables || ''),
    decorComments: String(row?.decor_comments || ''),
    menuReceptionStations: String(row?.menu_reception_stations || ''),
    menuReceptionPremium: String(row?.menu_reception_premium || ''),
    menuReceptionComments: String(row?.menu_reception_comments || ''),
    menuMainCourse: String(row?.menu_main_course || ''),
    menuDessert: String(row?.menu_dessert || ''),
    menuComments: String(row?.menu_comments || ''),
    menuCake: String(row?.menu_cake || ''),
    menuSweetTable: String(row?.menu_sweet_table || ''),
    menuPartyEnd: String(row?.menu_party_end || ''),
    drinksBarOptions: String(row?.drinks_bar_options || ''),
    drinksComments: String(row?.drinks_comments || ''),
    rowVersion: row ? Number(row.row_version ?? 1) || 1 : 0,
    updatedByName: String(row?.updated_by_name || ''),
    updatedAt: String(row?.updated_at || ''),
  };
}

function isCateringEventVendorRow(row: Record<string, unknown>): boolean {
  const cat = String(row.category || '');
  const catalogCat = String(row.catalog_category || '');
  const vendorId = String(row.vendor_id || '');
  return (
    catalogCat === 'catering' ||
    /catering/i.test(cat) ||
    vendorId === 'vendor_cat_madero'
  );
}

async function getEventCateringVendorRows(eventId: string): Promise<Record<string, unknown>[]> {
  const rows = await db
    .prepare(
      `SELECT ev.*, v.category AS catalog_category
       FROM event_vendors ev
       LEFT JOIN vendors v ON v.id = ev.vendor_id
       WHERE ev.event_id = ? AND ev.deleted_at IS NULL ORDER BY ev.planner_confirmed DESC, ev.name ASC`
    )
    .all(eventId) as Record<string, unknown>[];
  return rows.filter(isCateringEventVendorRow);
}

async function hasConfirmedCateringVendor(eventId: string): Promise<boolean> {
  return (await getEventCateringVendorRows(eventId)).some((r) => Number(r.planner_confirmed) === 1);
}

async function syncCateringSubfolderToProductionSheet(
  eventId: string,
  sub: Record<string, unknown>,
  updatedByName: string
): Promise<void> {
  const now = nowIso();
  await db.prepare(
    `INSERT INTO event_production_sheets (
      event_id,
      menu_reception_stations, menu_reception_premium, menu_reception_comments,
      menu_main_course, menu_dessert, menu_comments,
      menu_cake, menu_sweet_table, menu_party_end,
      row_version, updated_by_name, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET
      menu_reception_stations = excluded.menu_reception_stations,
      menu_reception_premium = excluded.menu_reception_premium,
      menu_reception_comments = excluded.menu_reception_comments,
      menu_main_course = excluded.menu_main_course,
      menu_dessert = excluded.menu_dessert,
      menu_comments = excluded.menu_comments,
      menu_cake = excluded.menu_cake,
      menu_sweet_table = excluded.menu_sweet_table,
      menu_party_end = excluded.menu_party_end,
      row_version = COALESCE(event_production_sheets.row_version, 1) + 1,
      updated_by_name = excluded.updated_by_name,
      updated_at = excluded.updated_at`
  ).run(
    eventId,
    String(sub.reception_stations || ''),
    String(sub.reception_premium || ''),
    String(sub.reception_comments || ''),
    String(sub.main_course || ''),
    String(sub.dessert || ''),
    String(sub.menu_comments || ''),
    String(sub.cake || ''),
    String(sub.sweet_table || ''),
    String(sub.party_end || ''),
    updatedByName,
    now
  );
}

interface CateringExtState {
  itemComments: Record<string, string>;
  itemQuantities: Record<string, number>;
  barNotes: string;
  barOptions: { id: string; label: string; quantity?: number; notes?: string }[];
  barUpdatedByName: string;
  barUpdatedAt: string;
  rowVersion: number;
}

const DEFAULT_CATERING_EXT: CateringExtState = {
  itemComments: {},
  itemQuantities: {},
  barNotes: '',
  barOptions: [],
  barUpdatedByName: '',
  barUpdatedAt: '',
  rowVersion: 0,
};

function normalizeCateringExt(raw: CateringExtState | null): CateringExtState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CATERING_EXT, itemComments: {}, itemQuantities: {}, barOptions: [] };
  const itemComments: Record<string, string> = {};
  if (raw.itemComments && typeof raw.itemComments === 'object') {
    for (const [k, v] of Object.entries(raw.itemComments)) {
      if (typeof v === 'string' && v.trim()) itemComments[k.slice(0, 120)] = v.trim().slice(0, 1000);
    }
  }
  const itemQuantities: Record<string, number> = {};
  if (raw.itemQuantities && typeof raw.itemQuantities === 'object') {
    for (const [k, v] of Object.entries(raw.itemQuantities)) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n <= 100000) itemQuantities[k.slice(0, 120)] = n;
    }
  }
  const barOptions: CateringExtState['barOptions'] = Array.isArray(raw.barOptions)
    ? raw.barOptions
        .filter((o): o is { id: string; label: string; quantity?: number; notes?: string } => Boolean(o && typeof o === 'object' && typeof o.label === 'string'))
        .slice(0, 100)
        .map((o) => ({
          id: typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 80) : `bar_${crypto.randomUUID()}`,
          label: o.label.trim().slice(0, 160),
          ...(typeof o.quantity === 'number' && Number.isInteger(o.quantity) && o.quantity >= 0 ? { quantity: o.quantity } : {}),
          ...(typeof o.notes === 'string' && o.notes.trim() ? { notes: o.notes.trim().slice(0, 500) } : {}),
        }))
    : [];
  return {
    itemComments,
    itemQuantities,
    barNotes: typeof raw.barNotes === 'string' ? raw.barNotes : '',
    barOptions,
    barUpdatedByName: typeof raw.barUpdatedByName === 'string' ? raw.barUpdatedByName : '',
    barUpdatedAt: typeof raw.barUpdatedAt === 'string' ? raw.barUpdatedAt : '',
    rowVersion: Number(raw.rowVersion) || 0,
  };
}

function mapCateringSubfolder(
  evRow: Record<string, unknown>,
  subRow: Record<string, unknown> | undefined,
  fileRows: Record<string, unknown>[],
  prodFallback?: Record<string, unknown> | undefined,
  extState?: CateringExtState | null
) {
  const useFallback = !subRow && Boolean(prodFallback);
  const ext = normalizeCateringExt(extState || null);
  return {
    eventVendorId: String(evRow.id),
    vendorId: evRow.vendor_id ? String(evRow.vendor_id) : null,
    vendorName: String(evRow.name || ''),
    vendorCategory: String(evRow.category || 'Catering'),
    plannerConfirmed: Number(evRow.planner_confirmed) === 1,
    cateringFormat: (evRow.catering_format === 'formal' || evRow.catering_format === 'coctel'
      ? evRow.catering_format
      : '') as '' | 'formal' | 'coctel',
    notes: String(subRow?.notes || ''),
    receptionStations: String(
      useFallback ? prodFallback?.menu_reception_stations || '' : subRow?.reception_stations || ''
    ),
    receptionPremium: String(
      useFallback ? prodFallback?.menu_reception_premium || '' : subRow?.reception_premium || ''
    ),
    receptionComments: String(
      useFallback ? prodFallback?.menu_reception_comments || '' : subRow?.reception_comments || ''
    ),
    mainCourse: String(
      useFallback ? prodFallback?.menu_main_course || '' : subRow?.main_course || ''
    ),
    dessert: String(useFallback ? prodFallback?.menu_dessert || '' : subRow?.dessert || ''),
    menuComments: String(
      useFallback ? prodFallback?.menu_comments || '' : subRow?.menu_comments || ''
    ),
    cake: String(useFallback ? prodFallback?.menu_cake || '' : subRow?.cake || ''),
    sweetTable: String(
      useFallback ? prodFallback?.menu_sweet_table || '' : subRow?.sweet_table || ''
    ),
    partyEnd: String(useFallback ? prodFallback?.menu_party_end || '' : subRow?.party_end || ''),
    selectedModality: (subRow?.selected_modality === 'formal' ||
    subRow?.selected_modality === 'cocktail'
      ? subRow.selected_modality
      : evRow.catering_format === 'coctel'
      ? 'cocktail'
      : evRow.catering_format === 'formal'
      ? 'formal'
      : '') as '' | 'formal' | 'cocktail',
    selectedItems: (() => {
      try {
        const parsed = JSON.parse(String(subRow?.selected_items_json || '[]'));
        return Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === 'string')
          : [];
      } catch {
        return [];
      }
    })(),
    itemComments: ext.itemComments,
    itemQuantities: ext.itemQuantities,
    barNotes: ext.barNotes,
    barOptions: ext.barOptions,
    barUpdatedByName: ext.barUpdatedByName,
    barUpdatedAt: ext.barUpdatedAt,
    extRowVersion: ext.rowVersion,
    files: fileRows.map((f) => ({
      id: String(f.id),
      eventId: String(f.event_id),
      eventVendorId: String(f.event_vendor_id),
      originalName: String(f.original_name),
      mimeType: String(f.mime_type),
      sizeBytes: Number(f.size_bytes),
      uploadedByName: String(f.uploaded_by_name),
      createdAt: String(f.created_at),
    })),
    rowVersion: subRow ? Number(subRow.row_version ?? 1) || 1 : 0,
    updatedByName: String(subRow?.updated_by_name || ''),
    updatedAt: String(subRow?.updated_at || ''),
  };
}

app.get('/api/events/:id/catering-subfolders', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const isCoupleUser = req.user!.role === 'couple';
  const cateringRows = (await getEventCateringVendorRows(req.params.id)).filter((r) =>
    isCoupleUser ? Number(r.planner_confirmed) === 1 : true
  );
  if (cateringRows.length === 0) {
    res.json([]);
    return;
  }

  const subRows = await db
    .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ?`)
    .all(req.params.id) as Record<string, unknown>[];
  const subByVendorId = new Map<string, Record<string, unknown>>();
  for (const s of subRows) {
    subByVendorId.set(String(s.event_vendor_id), s);
  }

  const fileRows = await db
    .prepare(
      `SELECT id, event_id, event_vendor_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
       FROM catering_subfolder_files
       WHERE event_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(req.params.id) as Record<string, unknown>[];
  const filesByVendorId = new Map<string, Record<string, unknown>[]>();
  for (const f of fileRows) {
    const key = String(f.event_vendor_id);
    const list = filesByVendorId.get(key) || [];
    list.push(f);
    filesByVendorId.set(key, list);
  }

  const prodRow = await db
    .prepare(`SELECT * FROM event_production_sheets WHERE event_id = ?`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  const allowLegacyFallback = cateringRows.length === 1;

  const result = await Promise.all(
    cateringRows.map(async (evRow) => {
      const evVendorId = String(evRow.id);
      const subRow = subByVendorId.get(evVendorId);
      const extState = await readJsonAppSetting<CateringExtState | null>(
        `catering_ext:${req.params.id}:${evVendorId}`,
        null
      );
      const useFallback =
        !subRow &&
        (allowLegacyFallback ||
          evRow.vendor_id === 'vendor_cat_madero' ||
          /madero/i.test(String(evRow.name || '')));
      return mapCateringSubfolder(
        evRow,
        subRow,
        filesByVendorId.get(evVendorId) || [],
        useFallback ? prodRow : undefined,
        extState
      );
    })
  );
  res.json(result);
});

app.get('/api/events/:id/catering-subfolders/:evVendorId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const evRow = await db
    .prepare(
      `SELECT ev.*, v.category AS catalog_category
       FROM event_vendors ev
       LEFT JOIN vendors v ON v.id = ev.vendor_id
       WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
    )
    .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
  if (!evRow || !isCateringEventVendorRow(evRow)) {
    res.status(404).json({ error: 'Subcarpeta de catering no encontrada.' });
    return;
  }
  if (req.user!.role === 'couple' && Number(evRow.planner_confirmed) !== 1) {
    res.status(403).json({ error: 'Esta subcarpeta estará disponible una vez confirmada la contratación del catering.' });
    return;
  }
  const subRow = await db
    .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ? AND event_vendor_id = ?`)
    .get(req.params.id, req.params.evVendorId) as Record<string, unknown> | undefined;
  const fileRows = await db
    .prepare(
      `SELECT id, event_id, event_vendor_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
       FROM catering_subfolder_files
       WHERE event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(req.params.id, req.params.evVendorId) as Record<string, unknown>[];
  const prodRow = !subRow
    ? (await db
        .prepare(`SELECT * FROM event_production_sheets WHERE event_id = ?`)
        .get(req.params.id) as Record<string, unknown> | undefined)
    : undefined;
  const extState = await readJsonAppSetting<CateringExtState | null>(
    `catering_ext:${req.params.id}:${req.params.evVendorId}`,
    null
  );
  const useFallback =
    !subRow &&
    ((await getEventCateringVendorRows(req.params.id)).length === 1 ||
      evRow.vendor_id === 'vendor_cat_madero' ||
      /madero/i.test(String(evRow.name || '')));
  res.json(mapCateringSubfolder(evRow, subRow, fileRows, useFallback ? prodRow : undefined, extState));
});

app.put(
  '/api/events/:id/catering-subfolders/:evVendorId/ext',
  requireAuth,
  requireStaff,
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({
        error: 'Solo administración, manager o la planner asignada pueden editar comentarios, cantidades y barra.',
      });
      return;
    }
    const evRow = await db
      .prepare(
        `SELECT ev.*, v.category AS catalog_category
         FROM event_vendors ev
         LEFT JOIN vendors v ON v.id = ev.vendor_id
         WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
      )
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    if (!evRow || !isCateringEventVendorRow(evRow)) {
      res.status(404).json({ error: 'Catering no encontrado en este evento.' });
      return;
    }
    const key = `catering_ext:${req.params.id}:${req.params.evVendorId}`;
    const existingRaw = await readJsonAppSetting<CateringExtState | null>(key, null);
    const existing = normalizeCateringExt(existingRaw);
    const body = (req.body || {}) as Record<string, unknown>;
    const expectedVersion = parseExpectedRowVersion(body.extRowVersion);
    if (expectedVersion !== undefined && expectedVersion !== existing.rowVersion) {
      res.status(409).json({
        error: 'Los comentarios o cantidades fueron modificados en otra sesión. Actualizá antes de guardar.',
        currentExtRowVersion: existing.rowVersion,
      });
      return;
    }

    const nextComments: Record<string, string> = { ...existing.itemComments };
    if (body.itemComments !== undefined && body.itemComments && typeof body.itemComments === 'object') {
      const entries = Object.entries(body.itemComments as Record<string, unknown>).slice(0, 80);
      for (const [k, v] of entries) {
        const cleanKey = k.trim().slice(0, 120);
        if (!cleanKey) continue;
        if (v === null || (typeof v === 'string' && !v.trim())) {
          delete nextComments[cleanKey];
        } else if (typeof v === 'string') {
          nextComments[cleanKey] = v.trim().slice(0, 1000);
        }
      }
    }

    const nextQuantities: Record<string, number> = { ...existing.itemQuantities };
    if (body.itemQuantities !== undefined && body.itemQuantities && typeof body.itemQuantities === 'object') {
      const entries = Object.entries(body.itemQuantities as Record<string, unknown>).slice(0, 120);
      for (const [k, v] of entries) {
        const cleanKey = k.trim().slice(0, 120);
        if (!cleanKey) continue;
        const num = Number(v);
        if (!Number.isInteger(num) || num < 0 || num > 100000) {
          res.status(400).json({ error: 'Las cantidades deben ser números enteros mayores o iguales a 0.' });
          return;
        }
        nextQuantities[cleanKey] = num;
      }
    }

    const now = nowIso();
    const touchesBar = body.barNotes !== undefined || body.barOptions !== undefined;
    const nextBarNotes =
      body.barNotes !== undefined
        ? typeof body.barNotes === 'string'
          ? body.barNotes.trim().slice(0, 5000)
          : existing.barNotes
        : existing.barNotes;

    const nextBarOptions =
      body.barOptions !== undefined && Array.isArray(body.barOptions)
        ? body.barOptions
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object' && typeof (o as Record<string, unknown>).label === 'string'))
            .slice(0, 100)
            .map((o) => {
              const qRaw = o.quantity;
              const qValid = typeof qRaw === 'number' && Number.isInteger(qRaw) && qRaw >= 0 && qRaw <= 100000;
              return {
                id: typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 80) : `bar_${crypto.randomUUID()}`,
                label: String(o.label).trim().slice(0, 160),
                ...(qValid ? { quantity: qRaw } : {}),
                ...(typeof o.notes === 'string' && o.notes.trim() ? { notes: o.notes.trim().slice(0, 500) } : {}),
              };
            })
            .filter((o) => o.label.length > 0)
        : existing.barOptions;

    const nextExt: CateringExtState = {
      itemComments: nextComments,
      itemQuantities: nextQuantities,
      barNotes: nextBarNotes,
      barOptions: nextBarOptions,
      barUpdatedByName: touchesBar ? req.user!.displayName : existing.barUpdatedByName,
      barUpdatedAt: touchesBar ? now : existing.barUpdatedAt,
      rowVersion: existing.rowVersion + 1,
    };

    await writeJsonAppSetting(key, nextExt, req.user!.displayName);
    await recordChangeHistory({
      tableName: 'app_settings',
      recordId: key,
      eventId: req.params.id,
      action: existingRaw ? 'update' : 'create',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existingRaw ? (existing as unknown as Record<string, unknown>) : null,
      after: nextExt as unknown as Record<string, unknown>,
      rowVersion: nextExt.rowVersion,
    });

    const subRow = await db
      .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ? AND event_vendor_id = ?`)
      .get(req.params.id, req.params.evVendorId) as Record<string, unknown> | undefined;
    const fileRows = await db
      .prepare(
        `SELECT id, event_id, event_vendor_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
         FROM catering_subfolder_files
         WHERE event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
      )
      .all(req.params.id, req.params.evVendorId) as Record<string, unknown>[];
    res.json(mapCateringSubfolder(evRow, subRow, fileRows, undefined, nextExt));
  }
);

app.put(
  '/api/events/:id/catering-subfolders/:evVendorId',
  requireAuth,
  requireStaff,
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({
        error: 'Solo administración, manager o la planner asignada pueden editar la subcarpeta de catering.',
      });
      return;
    }
    const evRow = await db
      .prepare(
        `SELECT ev.*, v.category AS catalog_category
         FROM event_vendors ev
         LEFT JOIN vendors v ON v.id = ev.vendor_id
         WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
      )
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    if (!evRow || !isCateringEventVendorRow(evRow)) {
      res.status(404).json({ error: 'Catering no encontrado en este evento.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const cleanStr = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const existingSub = await db
      .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ? AND event_vendor_id = ?`)
      .get(req.params.id, req.params.evVendorId) as Record<string, unknown> | undefined;

    const expectedVersion = parseExpectedRowVersion(body.rowVersion);
    if (existingSub) {
      const currentVersion = Number(existingSub.row_version ?? 1) || 1;
      if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
        res.status(409).json({
          error: 'La subcarpeta de catering fue modificada por otro usuario. Actualizá antes de guardar.',
          currentRowVersion: currentVersion,
        });
        return;
      }
    } else if (expectedVersion !== undefined && expectedVersion > 0) {
      res.status(409).json({
        error: 'La subcarpeta de catering fue modificada por otro usuario. Actualizá antes de guardar.',
        currentRowVersion: 0,
      });
      return;
    }

    const pickStr = (field: string, col: string, max = 4000) =>
      body[field] !== undefined ? cleanStr(body[field], max) : String(existingSub?.[col] || '');

    const nextModality =
      body.selectedModality !== undefined
        ? body.selectedModality === 'formal' || body.selectedModality === 'cocktail'
          ? body.selectedModality
          : ''
        : existingSub?.selected_modality === 'formal' || existingSub?.selected_modality === 'cocktail'
        ? String(existingSub.selected_modality)
        : '';

    const nextSelectedItemsJson = (() => {
      if (body.selectedItems !== undefined) {
        if (!Array.isArray(body.selectedItems)) return String(existingSub?.selected_items_json || '[]');
        const cleaned = Array.from(
          new Set(
            body.selectedItems
              .filter((x): x is string => typeof x === 'string')
              .map((x) => x.trim().slice(0, 120))
              .filter(Boolean)
          )
        ).slice(0, 500);
        return JSON.stringify(cleaned);
      }
      return String(existingSub?.selected_items_json || '[]');
    })();

    const now = nowIso();
    const id = `csf_${crypto.randomUUID()}`;
    const payload = {
      notes: pickStr('notes', 'notes', 5000),
      reception_stations: pickStr('receptionStations', 'reception_stations', 6000),
      reception_premium: pickStr('receptionPremium', 'reception_premium', 4000),
      reception_comments: pickStr('receptionComments', 'reception_comments', 4000),
      main_course: pickStr('mainCourse', 'main_course', 4000),
      dessert: pickStr('dessert', 'dessert', 4000),
      menu_comments: pickStr('menuComments', 'menu_comments', 4000),
      cake: pickStr('cake', 'cake', 500),
      sweet_table: pickStr('sweetTable', 'sweet_table', 4000),
      party_end: pickStr('partyEnd', 'party_end', 4000),
      selected_modality: nextModality,
      selected_items_json: nextSelectedItemsJson,
    };

    if (existingSub) {
      const subUpdRes = await db.prepare(
        `UPDATE catering_subfolders SET
          notes = ?, reception_stations = ?, reception_premium = ?, reception_comments = ?,
          main_course = ?, dessert = ?, menu_comments = ?, cake = ?, sweet_table = ?, party_end = ?,
          selected_modality = ?, selected_items_json = ?,
          row_version = COALESCE(row_version, 1) + 1, updated_by_name = ?, updated_at = ?
         WHERE event_id = ? AND event_vendor_id = ?${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
      ).run(
        ...(
          [
            payload.notes,
            payload.reception_stations,
            payload.reception_premium,
            payload.reception_comments,
            payload.main_course,
            payload.dessert,
            payload.menu_comments,
            payload.cake,
            payload.sweet_table,
            payload.party_end,
            payload.selected_modality,
            payload.selected_items_json,
            req.user!.displayName,
            now,
            req.params.id,
            req.params.evVendorId,
            ...(expectedVersion !== undefined ? [expectedVersion] : []),
          ] as DbParamValue[]
        )
      );
      if (expectedVersion !== undefined && subUpdRes.changes === 0) {
        res.status(409).json({
          error: 'La subcarpeta de catering fue modificada por otro usuario. Actualizá antes de guardar.',
        });
        return;
      }
    } else if (expectedVersion === 0) {
      const subInsRes = await db.prepare(
        `INSERT INTO catering_subfolders (
          id, event_id, event_vendor_id, notes,
          reception_stations, reception_premium, reception_comments,
          main_course, dessert, menu_comments,
          cake, sweet_table, party_end,
          selected_modality, selected_items_json,
          row_version, updated_by_name, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(event_id, event_vendor_id) DO NOTHING`
      ).run(
        id,
        req.params.id,
        req.params.evVendorId,
        payload.notes,
        payload.reception_stations,
        payload.reception_premium,
        payload.reception_comments,
        payload.main_course,
        payload.dessert,
        payload.menu_comments,
        payload.cake,
        payload.sweet_table,
        payload.party_end,
        payload.selected_modality,
        payload.selected_items_json,
        req.user!.displayName,
        now
      );
      if (subInsRes.changes === 0) {
        res.status(409).json({
          error: 'La subcarpeta de catering fue modificada por otro usuario. Actualizá antes de guardar.',
        });
        return;
      }
    } else {
      await db.prepare(
        `INSERT INTO catering_subfolders (
          id, event_id, event_vendor_id, notes,
          reception_stations, reception_premium, reception_comments,
          main_course, dessert, menu_comments,
          cake, sweet_table, party_end,
          selected_modality, selected_items_json,
          row_version, updated_by_name, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(event_id, event_vendor_id) DO UPDATE SET
          notes = excluded.notes,
          reception_stations = excluded.reception_stations,
          reception_premium = excluded.reception_premium,
          reception_comments = excluded.reception_comments,
          main_course = excluded.main_course,
          dessert = excluded.dessert,
          menu_comments = excluded.menu_comments,
          cake = excluded.cake,
          sweet_table = excluded.sweet_table,
          party_end = excluded.party_end,
          selected_modality = excluded.selected_modality,
          selected_items_json = excluded.selected_items_json,
          row_version = COALESCE(catering_subfolders.row_version, 1) + 1,
          updated_by_name = excluded.updated_by_name,
          updated_at = excluded.updated_at`
      ).run(
        id,
        req.params.id,
        req.params.evVendorId,
        payload.notes,
        payload.reception_stations,
        payload.reception_premium,
        payload.reception_comments,
        payload.main_course,
        payload.dessert,
        payload.menu_comments,
        payload.cake,
        payload.sweet_table,
        payload.party_end,
        payload.selected_modality,
        payload.selected_items_json,
        req.user!.displayName,
        now
      );
    }

    const saved = await db
      .prepare(`SELECT * FROM catering_subfolders WHERE event_id = ? AND event_vendor_id = ?`)
      .get(req.params.id, req.params.evVendorId) as Record<string, unknown>;
    await recordChangeHistory({
      tableName: 'catering_subfolders',
      recordId: String(saved.id || req.params.evVendorId),
      eventId: req.params.id,
      action: existingSub ? 'update' : 'create',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existingSub ?? null,
      after: saved,
      rowVersion: Number(saved.row_version ?? 1),
    });

    const allCatering = await getEventCateringVendorRows(req.params.id);
    const anyOtherConfirmed = allCatering.some(
      (r) => String(r.id) !== req.params.evVendorId && Number(r.planner_confirmed) === 1
    );
    const touchesTextFields = [
      'notes',
      'receptionStations',
      'receptionPremium',
      'receptionComments',
      'mainCourse',
      'dessert',
      'menuComments',
      'cake',
      'sweetTable',
      'partyEnd',
    ].some((k) => body[k] !== undefined);
    if (touchesTextFields && (Number(evRow.planner_confirmed) === 1 || !anyOtherConfirmed)) {
      await syncCateringSubfolderToProductionSheet(req.params.id, saved, req.user!.displayName);
    }

    const fileRows = await db
      .prepare(
        `SELECT id, event_id, event_vendor_id, original_name, mime_type, size_bytes, uploaded_by_name, created_at
         FROM catering_subfolder_files
         WHERE event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
      )
      .all(req.params.id, req.params.evVendorId) as Record<string, unknown>[];
    const extState = await readJsonAppSetting<CateringExtState | null>(
      `catering_ext:${req.params.id}:${req.params.evVendorId}`,
      null
    );
    res.json(mapCateringSubfolder(evRow, saved, fileRows, undefined, extState));
  }
);

app.post(
  '/api/events/:id/catering-subfolders/:evVendorId/files',
  requireAuth,
  requireStaff,
  requireEventEditAccess,
  uploadMulti.array('files', MAX_MULTI_UPLOAD_FILES),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    const evRow = await db
      .prepare(
        `SELECT ev.*, v.category AS catalog_category
         FROM event_vendors ev
         LEFT JOIN vendors v ON v.id = ev.vendor_id
         WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
      )
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    if (!evRow || !isCateringEventVendorRow(evRow)) {
      res.status(404).json({ error: 'Catering no encontrado en este evento.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Adjuntá al menos un archivo (PDF, JPG, PNG o WebP de hasta 10 MB).' });
      return;
    }
    const totalBytes = files.reduce((sum, f) => sum + (f.size || f.buffer.length), 0);
    if (totalBytes > MAX_MULTI_UPLOAD_TOTAL_BYTES) {
      res.status(413).json({
        error: 'El lote completo supera el límite máximo permitido de 25 MB por envío.',
      });
      return;
    }

    const validated: { file: Express.Multer.File; mime: string; ext: string }[] = [];
    for (const file of files) {
      const detected = detectRealFileType(file.buffer);
      if (!detected.ok) {
        res.status(400).json({ error: `${file.originalname}: ${detected.error}` });
        return;
      }
      validated.push({ file, mime: detected.mime, ext: detected.ext });
    }

    const created: {
      id: string;
      eventId: string;
      eventVendorId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      uploadedByName: string;
      createdAt: string;
    }[] = [];
    const sp = getStorageProvider();
    const now = nowIso();
    for (const { file, mime, ext } of validated) {
      const fileId = `csfil_${crypto.randomUUID()}`;
      const filename = `${fileId}.${ext}`;
      let stored;
      try {
        stored = await sp.putObject({
          storagePath: filename,
          buffer: file.buffer,
          mimeType: mime,
        });
      } catch (storageErr) {
        console.error('[Storage] Error al guardar archivo de catering:', storageErr);
        res.status(503).json({ error: 'No se pudo almacenar el archivo en este momento. Operación bloqueada de forma segura.' });
        return;
      }
      try {
        await db.prepare(
          `INSERT INTO catering_subfolder_files (
            id, event_id, event_vendor_id, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, uploaded_by_id, uploaded_by_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          fileId,
          req.params.id,
          req.params.evVendorId,
          file.originalname.slice(0, 180),
          mime,
          stored.sizeBytes,
          stored.backend,
          stored.bucket,
          stored.storagePath,
          stored.objectGeneration,
          stored.sha256Checksum,
          req.user!.id,
          req.user!.displayName,
          now
        );
      } catch (dbErr) {
        await sp.deleteObject(stored.storagePath).catch(() => {});
        throw dbErr;
      }
      created.push({
        id: fileId,
        eventId: req.params.id,
        eventVendorId: req.params.evVendorId,
        originalName: file.originalname.slice(0, 180),
        mimeType: mime,
        sizeBytes: stored.sizeBytes,
        uploadedByName: req.user!.displayName,
        createdAt: now,
      });
    }
    res.status(201).json({ files: created });
  }
);

app.get(
  '/api/events/:id/catering-subfolders/:evVendorId/files/:fileId',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tenés permisos para abrir este archivo.' });
      return;
    }
    const evRow = await db
      .prepare(
        `SELECT ev.*, v.category AS catalog_category
         FROM event_vendors ev
         LEFT JOIN vendors v ON v.id = ev.vendor_id
         WHERE ev.id = ? AND ev.event_id = ? AND ev.deleted_at IS NULL `
      )
      .get(req.params.evVendorId, req.params.id) as Record<string, unknown> | undefined;
    if (!evRow || !isCateringEventVendorRow(evRow)) {
      res.status(404).json({ error: 'Archivo no encontrado.' });
      return;
    }
    if (req.user!.role === 'couple' && Number(evRow.planner_confirmed) !== 1) {
      res.status(403).json({ error: 'Este archivo estará disponible una vez confirmada la contratación del catering.' });
      return;
    }
    const f = await db
      .prepare(
        `SELECT original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum
         FROM catering_subfolder_files
         WHERE id = ? AND event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL `
      )
      .get(req.params.fileId, req.params.id, req.params.evVendorId) as
      | {
          original_name: string;
          mime_type: string;
          size_bytes: number;
          storage_backend: string;
          storage_bucket: string;
          storage_path: string;
          object_generation: string;
          sha256_checksum: string;
        }
      | undefined;
    if (!f) {
      res.status(404).json({ error: 'Archivo no encontrado.' });
      return;
    }
    let buffer: Buffer | null = null;
    try {
      buffer = await getStorageProvider().getObject(f.storage_path, {
        expectedBackend:
          f.storage_backend === 'gcs' || f.storage_backend === 'local' ? f.storage_backend : undefined,
        expectedBucket: f.storage_bucket || undefined,
        expectedGeneration: f.object_generation || undefined,
        expectedSha256: f.sha256_checksum || undefined,
        expectedSizeBytes: Number(f.size_bytes || 0) || undefined,
      });
    } catch (storageErr) {
      if (storageErr instanceof StorageIntegrityError) {
        res.status(409).json({ error: storageErr.message, code: storageErr.code });
        return;
      }
      console.error('[Storage] Error al leer archivo de catering:', storageErr);
      res.status(503).json({ error: 'No se pudo leer el archivo desde el almacenamiento externo.' });
      return;
    }
    if (!buffer) {
      res.status(404).json({ error: 'Archivo físico no encontrado.' });
      return;
    }
    res.setHeader('Content-Type', f.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.original_name)}"`);
    res.send(buffer);
  }
);

app.delete(
  '/api/events/:id/catering-subfolders/:evVendorId/files/:fileId',
  requireAuth,
  requireStaff,
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    const f = await db
      .prepare(
        `SELECT *
         FROM catering_subfolder_files
         WHERE id = ? AND event_id = ? AND event_vendor_id = ? AND deleted_at IS NULL `
      )
      .get(req.params.fileId, req.params.id, req.params.evVendorId) as
      | Record<string, unknown>
      | undefined;
    if (!f) {
      res.status(404).json({ error: 'Archivo no encontrado.' });
      return;
    }
    await db.withTransaction(async (tx) => {
      await archiveRecordBeforeDelete(
        {
          tableName: 'catering_subfolder_files',
          recordId: req.params.fileId,
          eventId: req.params.id,
          label: String(f.original_name || req.params.fileId),
          row: f,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
      await tx.removeRecord({
        table: 'catering_subfolder_files',
        whereSql: 'id = ?',
        whereParams: [req.params.fileId],
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      });
    });
    res.json({ ok: true });
  }
);

app.get('/api/events/:id/production', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const row = await db
    .prepare(`SELECT * FROM event_production_sheets WHERE event_id = ?`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  const mapped = mapProductionSheet(req.params.id, row);
  if (req.user!.role === 'couple' && !await hasConfirmedCateringVendor(req.params.id)) {
    res.json({
      ...mapped,
      menuReceptionStations: '',
      menuReceptionPremium: '',
      menuReceptionComments: '',
      menuMainCourse: '',
      menuDessert: '',
      menuComments: '',
      menuCake: '',
      menuSweetTable: '',
      menuPartyEnd: '',
    });
    return;
  }
  res.json(mapped);
});

app.put('/api/events/:id/production', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({
      error: 'Solo administración, manager o la planner asignada pueden modificar la ficha operativa.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const existingProd = await db
    .prepare(`SELECT * FROM event_production_sheets WHERE event_id = ?`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  const expectedVersion = parseExpectedRowVersion(body.rowVersion);
  if (existingProd) {
    const currentVersion = Number(existingProd.row_version ?? 1) || 1;
    if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
      res.status(409).json({
        error: 'La ficha operativa fue modificada por otro usuario. Actualizá antes de guardar.',
        currentRowVersion: currentVersion,
      });
      return;
    }
  } else if (expectedVersion !== undefined && expectedVersion > 0) {
    res.status(409).json({
      error: 'La ficha operativa fue modificada por otro usuario. Actualizá antes de guardar.',
      currentRowVersion: 0,
    });
    return;
  }

  const cleanStr = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const now = nowIso();
  const payload = {
    tables_summary_override: cleanStr(body.tablesSummaryOverride, 80),
    general_comments: cleanStr(body.generalComments, 5000),
    salon_head_table_type: cleanStr(body.salonHeadTableType, 200),
    salon_linen_type: cleanStr(body.salonLinenType, 200),
    salon_details: cleanStr(body.salonDetails, 500),
    salon_centerpieces: cleanStr(body.salonCenterpieces, 500),
    salon_comments: cleanStr(body.salonComments, 4000),
    decor_living_indoor: cleanStr(body.decorLivingIndoor, 80),
    decor_living_gallery: cleanStr(body.decorLivingGallery, 80),
    decor_living_outdoor: cleanStr(body.decorLivingOutdoor, 80),
    decor_detail: cleanStr(body.decorDetail, 1000),
    decor_high_tables: cleanStr(body.decorHighTables, 80),
    decor_comments: cleanStr(body.decorComments, 4000),
    menu_reception_stations: cleanStr(body.menuReceptionStations, 6000),
    menu_reception_premium: cleanStr(body.menuReceptionPremium, 4000),
    menu_reception_comments: cleanStr(body.menuReceptionComments, 4000),
    menu_main_course: cleanStr(body.menuMainCourse, 4000),
    menu_dessert: cleanStr(body.menuDessert, 4000),
    menu_comments: cleanStr(body.menuComments, 4000),
    menu_cake: cleanStr(body.menuCake, 500),
    menu_sweet_table: cleanStr(body.menuSweetTable, 4000),
    menu_party_end: cleanStr(body.menuPartyEnd, 4000),
    drinks_bar_options: cleanStr(body.drinksBarOptions, 4000),
    drinks_comments: cleanStr(body.drinksComments, 4000),
  };

  if (existingProd) {
    const prodUpdRes = await db.prepare(
      `UPDATE event_production_sheets SET
        tables_summary_override = ?, general_comments = ?,
        salon_head_table_type = ?, salon_linen_type = ?, salon_details = ?, salon_centerpieces = ?, salon_comments = ?,
        decor_living_indoor = ?, decor_living_gallery = ?, decor_living_outdoor = ?, decor_detail = ?, decor_high_tables = ?, decor_comments = ?,
        menu_reception_stations = ?, menu_reception_premium = ?, menu_reception_comments = ?,
        menu_main_course = ?, menu_dessert = ?, menu_comments = ?,
        menu_cake = ?, menu_sweet_table = ?, menu_party_end = ?,
        drinks_bar_options = ?, drinks_comments = ?, row_version = COALESCE(row_version, 1) + 1, updated_by_name = ?, updated_at = ?
       WHERE event_id = ?${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
    ).run(
      ...(
        [
          payload.tables_summary_override,
          payload.general_comments,
          payload.salon_head_table_type,
          payload.salon_linen_type,
          payload.salon_details,
          payload.salon_centerpieces,
          payload.salon_comments,
          payload.decor_living_indoor,
          payload.decor_living_gallery,
          payload.decor_living_outdoor,
          payload.decor_detail,
          payload.decor_high_tables,
          payload.decor_comments,
          payload.menu_reception_stations,
          payload.menu_reception_premium,
          payload.menu_reception_comments,
          payload.menu_main_course,
          payload.menu_dessert,
          payload.menu_comments,
          payload.menu_cake,
          payload.menu_sweet_table,
          payload.menu_party_end,
          payload.drinks_bar_options,
          payload.drinks_comments,
          req.user!.displayName,
          now,
          req.params.id,
          ...(expectedVersion !== undefined ? [expectedVersion] : []),
        ] as DbParamValue[]
      )
    );
    if (expectedVersion !== undefined && prodUpdRes.changes === 0) {
      res.status(409).json({ error: 'La ficha operativa fue modificada por otro usuario. Actualizá antes de guardar.' });
      return;
    }
  } else if (expectedVersion === 0) {
    const prodInsRes = await db.prepare(
      `INSERT INTO event_production_sheets (
        event_id, tables_summary_override, general_comments,
        salon_head_table_type, salon_linen_type, salon_details, salon_centerpieces, salon_comments,
        decor_living_indoor, decor_living_gallery, decor_living_outdoor, decor_detail, decor_high_tables, decor_comments,
        menu_reception_stations, menu_reception_premium, menu_reception_comments,
        menu_main_course, menu_dessert, menu_comments,
        menu_cake, menu_sweet_table, menu_party_end,
        drinks_bar_options, drinks_comments, row_version, updated_by_name, updated_at
      ) VALUES (
        ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, 1, ?, ?
      )
      ON CONFLICT(event_id) DO NOTHING`
    ).run(
      req.params.id,
      payload.tables_summary_override,
      payload.general_comments,
      payload.salon_head_table_type,
      payload.salon_linen_type,
      payload.salon_details,
      payload.salon_centerpieces,
      payload.salon_comments,
      payload.decor_living_indoor,
      payload.decor_living_gallery,
      payload.decor_living_outdoor,
      payload.decor_detail,
      payload.decor_high_tables,
      payload.decor_comments,
      payload.menu_reception_stations,
      payload.menu_reception_premium,
      payload.menu_reception_comments,
      payload.menu_main_course,
      payload.menu_dessert,
      payload.menu_comments,
      payload.menu_cake,
      payload.menu_sweet_table,
      payload.menu_party_end,
      payload.drinks_bar_options,
      payload.drinks_comments,
      req.user!.displayName,
      now
    );
    if (prodInsRes.changes === 0) {
      res.status(409).json({ error: 'La ficha operativa fue modificada por otro usuario. Actualizá antes de guardar.' });
      return;
    }
  } else {
    await db.prepare(
      `INSERT INTO event_production_sheets (
        event_id, tables_summary_override, general_comments,
        salon_head_table_type, salon_linen_type, salon_details, salon_centerpieces, salon_comments,
        decor_living_indoor, decor_living_gallery, decor_living_outdoor, decor_detail, decor_high_tables, decor_comments,
        menu_reception_stations, menu_reception_premium, menu_reception_comments,
        menu_main_course, menu_dessert, menu_comments,
        menu_cake, menu_sweet_table, menu_party_end,
        drinks_bar_options, drinks_comments, row_version, updated_by_name, updated_at
      ) VALUES (
        ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, 1, ?, ?
      )
      ON CONFLICT(event_id) DO UPDATE SET
        tables_summary_override = excluded.tables_summary_override,
        general_comments = excluded.general_comments,
        salon_head_table_type = excluded.salon_head_table_type,
        salon_linen_type = excluded.salon_linen_type,
        salon_details = excluded.salon_details,
        salon_centerpieces = excluded.salon_centerpieces,
        salon_comments = excluded.salon_comments,
        decor_living_indoor = excluded.decor_living_indoor,
        decor_living_gallery = excluded.decor_living_gallery,
        decor_living_outdoor = excluded.decor_living_outdoor,
        decor_detail = excluded.decor_detail,
        decor_high_tables = excluded.decor_high_tables,
        decor_comments = excluded.decor_comments,
        menu_reception_stations = excluded.menu_reception_stations,
        menu_reception_premium = excluded.menu_reception_premium,
        menu_reception_comments = excluded.menu_reception_comments,
        menu_main_course = excluded.menu_main_course,
        menu_dessert = excluded.menu_dessert,
        menu_comments = excluded.menu_comments,
        menu_cake = excluded.menu_cake,
        menu_sweet_table = excluded.menu_sweet_table,
        menu_party_end = excluded.menu_party_end,
        drinks_bar_options = excluded.drinks_bar_options,
        drinks_comments = excluded.drinks_comments,
        row_version = COALESCE(event_production_sheets.row_version, 1) + 1,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at`
    ).run(
      req.params.id,
      payload.tables_summary_override,
      payload.general_comments,
      payload.salon_head_table_type,
      payload.salon_linen_type,
      payload.salon_details,
      payload.salon_centerpieces,
      payload.salon_comments,
      payload.decor_living_indoor,
      payload.decor_living_gallery,
      payload.decor_living_outdoor,
      payload.decor_detail,
      payload.decor_high_tables,
      payload.decor_comments,
      payload.menu_reception_stations,
      payload.menu_reception_premium,
      payload.menu_reception_comments,
      payload.menu_main_course,
      payload.menu_dessert,
      payload.menu_comments,
      payload.menu_cake,
      payload.menu_sweet_table,
      payload.menu_party_end,
      payload.drinks_bar_options,
      payload.drinks_comments,
      req.user!.displayName,
      now
    );
  }

  const saved = await db
    .prepare(`SELECT * FROM event_production_sheets WHERE event_id = ?`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  if (saved) {
    await recordChangeHistory({
      tableName: 'event_production_sheets',
      recordId: req.params.id,
      eventId: req.params.id,
      action: existingProd ? 'update' : 'create',
      actorId: req.user!.id,
      actorName: req.user!.displayName,
      before: existingProd ?? null,
      after: saved,
      rowVersion: Number(saved.row_version ?? 1),
    });
  }
  res.json(mapProductionSheet(req.params.id, saved));
});

// =======================
// INVITATION & PROPOSALS PDF & PRIVATE FILES
// =======================
app.post(
  '/api/events/:id/invitation',
  requireAuth,
  requireEventEditAccess,
  uploadSingle.single('file'),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit || !access.eventRow) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Seleccioná una imagen (JPG, PNG, WebP) o PDF de hasta 10 MB.' });
      return;
    }
    const detected = detectRealFileType(req.file.buffer);
    if (!detected.ok) {
      res.status(400).json({ error: detected.error });
      return;
    }

    const rawSeg = (req.body?.segment || req.query?.segment || 'a_comer') as string;
    const segment: 'a_comer' | 'despues_de_comer' =
      rawSeg === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';

    const fileId = `fil_${crypto.randomUUID()}`;
    const filename = `${fileId}.${detected.ext}`;
    const sp = getStorageProvider();
    let stored;
    try {
      stored = await sp.putObject({
        storagePath: filename,
        buffer: req.file.buffer,
        mimeType: detected.mime,
      });
    } catch (storageErr) {
      console.error('[Storage] Error al guardar invitación:', storageErr);
      res.status(503).json({ error: 'No se pudo almacenar la invitación en este momento. Operación bloqueada de forma segura.' });
      return;
    }

    const now = nowIso();
    try {
      await db.withTransaction(async (tx) => {
        if (segment === 'despues_de_comer') {
          await tx.prepare(
            `UPDATE uploaded_files SET is_current = 0 WHERE event_id = ? AND category = 'invitation' AND entity_id = 'despues_de_comer' AND deleted_at IS NULL`
          ).run(req.params.id);
        } else {
          await tx.prepare(
            `UPDATE uploaded_files SET is_current = 0 WHERE event_id = ? AND category = 'invitation' AND entity_id IN ('', 'a_comer') AND deleted_at IS NULL`
          ).run(req.params.id);
        }
        await tx.prepare(
          `INSERT INTO uploaded_files (id, event_id, category, entity_id, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
           VALUES (?, ?, 'invitation', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
        ).run(
          fileId,
          req.params.id,
          segment,
          req.file!.originalname.slice(0, 180),
          detected.mime,
          stored.sizeBytes,
          stored.backend,
          stored.bucket,
          stored.storagePath,
          stored.objectGeneration,
          stored.sha256Checksum,
          req.user!.id,
          req.user!.displayName,
          now
        );
        if (segment === 'despues_de_comer') {
          await tx.prepare(`UPDATE events SET invitation_after_file_id = ?, updated_at = ? WHERE id = ?`).run(
            fileId,
            now,
            req.params.id
          );
        } else {
          await tx.prepare(`UPDATE events SET invitation_file_id = ?, updated_at = ? WHERE id = ?`).run(
            fileId,
            now,
            req.params.id
          );
        }
      });
    } catch (dbErr) {
      await sp.deleteObject(stored.storagePath).catch(() => {});
      throw dbErr;
    }

    res.status(201).json({
      fileId,
      segment,
      originalName: req.file.originalname,
      mimeType: detected.mime,
      sizeBytes: stored.sizeBytes,
      storageBackend: stored.backend,
      storageBucket: stored.bucket,
      objectGeneration: stored.objectGeneration,
      sha256Checksum: stored.sha256Checksum,
    });
  }
);

app.patch('/api/events/:id/invitation/settings', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit || !access.eventRow) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const {
    invitationTimeAComer,
    invitationTimeDespues,
    invitationFormTextAComer,
    invitationFormTextDespues,
    rowVersion,
    revision,
  } = req.body as {
    invitationTimeAComer?: string;
    invitationTimeDespues?: string;
    invitationFormTextAComer?: string;
    invitationFormTextDespues?: string;
    rowVersion?: number;
    revision?: number;
  };

  const expectedVersion = parseExpectedRowVersion(rowVersion, revision);
  const currentVersion = Number(access.eventRow.row_version ?? access.eventRow.revision ?? 1);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      code: 'CONCURRENCY_CONFLICT',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const validTime = (val: unknown): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    if (!trimmed) return '';
    return /^\d{2}:\d{2}$/.test(trimmed) ? trimmed : undefined;
  };

  const nextTimeAComer = validTime(invitationTimeAComer);
  const nextTimeDespues = validTime(invitationTimeDespues);

  if (typeof invitationTimeAComer === 'string' && nextTimeAComer === undefined) {
    res.status(400).json({ error: 'Formato de horario inválido para "A comer" (HH:MM).' });
    return;
  }
  if (typeof invitationTimeDespues === 'string' && nextTimeDespues === undefined) {
    res.status(400).json({ error: 'Formato de horario inválido para "Después de comer" (HH:MM).' });
    return;
  }

  const timeAComerVal =
    nextTimeAComer !== undefined ? nextTimeAComer : ((access.eventRow.invitation_time_a_comer as string) || '');
  const timeDespuesVal =
    nextTimeDespues !== undefined ? nextTimeDespues : ((access.eventRow.invitation_time_despues as string) || '');
  const formTextAComerVal =
    typeof invitationFormTextAComer === 'string'
      ? invitationFormTextAComer.trim().slice(0, 500)
      : ((access.eventRow.invitation_form_text_a_comer as string) || '');
  const formTextDespuesVal =
    typeof invitationFormTextDespues === 'string'
      ? invitationFormTextDespues.trim().slice(0, 500)
      : ((access.eventRow.invitation_form_text_despues as string) || '');

  const upd = await db.prepare(
    `UPDATE events SET
      invitation_time_a_comer = ?,
      invitation_time_despues = ?,
      invitation_form_text_a_comer = ?,
      invitation_form_text_despues = ?,
      revision = revision + 1,
      row_version = row_version + 1,
      updated_at = ?
     WHERE id = ? AND row_version = ? AND deleted_at IS NULL`
  ).run(
    timeAComerVal,
    timeDespuesVal,
    formTextAComerVal,
    formTextDespuesVal,
    nowIso(),
    req.params.id,
    currentVersion
  );

  if (Number(upd.changes || 0) === 0) {
    const latest = await db.prepare(`SELECT row_version FROM events WHERE id = ?`).get(req.params.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      code: 'CONCURRENCY_CONFLICT',
      currentRowVersion: Number(latest?.row_version || currentVersion),
    });
    return;
  }

  const nextVersion = currentVersion + 1;
  await recordChangeHistory({
    tableName: 'events',
    recordId: req.params.id,
    eventId: req.params.id,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: {
      invitation_time_a_comer: access.eventRow.invitation_time_a_comer || '',
      invitation_time_despues: access.eventRow.invitation_time_despues || '',
      invitation_form_text_a_comer: access.eventRow.invitation_form_text_a_comer || '',
      invitation_form_text_despues: access.eventRow.invitation_form_text_despues || '',
    },
    after: {
      invitation_time_a_comer: timeAComerVal,
      invitation_time_despues: timeDespuesVal,
      invitation_form_text_a_comer: formTextAComerVal,
      invitation_form_text_despues: formTextDespuesVal,
    },
    rowVersion: nextVersion,
  });

  res.json({
    ok: true,
    rowVersion: nextVersion,
    invitationTimeAComer: timeAComerVal,
    invitationTimeDespues: timeDespuesVal,
    invitationFormTextAComer: formTextAComerVal,
    invitationFormTextDespues: formTextDespuesVal,
  });
});

app.patch('/api/events/:id/invitation/message', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit || !access.eventRow) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { message, rowVersion, revision } = req.body as {
    message?: string;
    rowVersion?: number;
    revision?: number;
  };
  if (typeof message !== 'string') {
    res.status(400).json({ error: 'Mensaje inválido.' });
    return;
  }
  const expectedVersion = parseExpectedRowVersion(rowVersion, revision);
  const currentVersion = Number(access.eventRow.row_version ?? access.eventRow.revision ?? 1);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      code: 'CONCURRENCY_CONFLICT',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const upd = await db
    .prepare(
      `UPDATE events SET invitation_message = ?, revision = revision + 1, row_version = row_version + 1, updated_at = ?
       WHERE id = ? AND row_version = ? AND deleted_at IS NULL`
    )
    .run(message.slice(0, 1000), nowIso(), req.params.id, currentVersion);

  if (Number(upd.changes || 0) === 0) {
    const latest = await db.prepare(`SELECT row_version FROM events WHERE id = ?`).get(req.params.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Otro miembro del equipo guardó cambios más recientes en este evento. Actualizá antes de guardar.',
      code: 'CONCURRENCY_CONFLICT',
      currentRowVersion: Number(latest?.row_version || currentVersion),
    });
    return;
  }

  const nextVersion = currentVersion + 1;
  const savedMessage = message.slice(0, 1000);
  await recordChangeHistory({
    tableName: 'events',
    recordId: req.params.id,
    eventId: req.params.id,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: {
      invitation_message: access.eventRow.invitation_message || '',
    },
    after: {
      invitation_message: savedMessage,
    },
    rowVersion: nextVersion,
  });

  res.json({ ok: true, rowVersion: nextVersion });
});

app.delete('/api/events/:id/invitation', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit || !access.eventRow) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const segment = req.query.segment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';
  const currentFileId =
    segment === 'despues_de_comer'
      ? (access.eventRow.invitation_after_file_id as string | null)
      : (access.eventRow.invitation_file_id as string | null);

  if (segment === 'despues_de_comer') {
    await db.prepare(`UPDATE events SET invitation_after_file_id = NULL, updated_at = ? WHERE id = ?`).run(
      nowIso(),
      req.params.id
    );
  } else {
    await db.prepare(`UPDATE events SET invitation_file_id = NULL, updated_at = ? WHERE id = ?`).run(
      nowIso(),
      req.params.id
    );
  }
  if (currentFileId) {
    await db.prepare(`UPDATE uploaded_files SET is_current = 0 WHERE id = ?`).run(currentFileId);
  }
  res.json({ ok: true });
});

app.get('/api/proposals', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const eventsRows =
    user.role === 'admin' || user.role === 'executive'
      ? (await db.prepare(`SELECT * FROM events WHERE deleted_at IS NULL ORDER BY start_at ASC`).all() as Record<string, unknown>[])
      : (await db.prepare(`SELECT * FROM events WHERE planner_id = ? AND deleted_at IS NULL ORDER BY start_at ASC`).all(user.id) as Record<
          string,
          unknown
        >[]);

  const result = await Promise.all(eventsRows.map(async (ev) => {
    const files = await db
      .prepare(
        `SELECT id, event_id, original_name, size_bytes, version, is_current, uploaded_by_name, created_at
         FROM uploaded_files
         WHERE event_id = ? AND category = 'proposal' AND deleted_at IS NULL ORDER BY created_at DESC`
      )
      .all(ev.id as string) as {
      id: string;
      event_id: string;
      original_name: string;
      size_bytes: number;
      version: number;
      is_current: number;
      uploaded_by_name: string;
      created_at: string;
    }[];

    return {
      event: await mapEventRow(ev, user),
      proposals: files.map((f) => ({
        id: f.id,
        eventId: f.event_id,
        originalName: f.original_name,
        sizeBytes: f.size_bytes,
        version: f.version,
        isCurrent: f.is_current === 1,
        uploadedByName: f.uploaded_by_name,
        createdAt: f.created_at,
      })),
    };
  }));

  res.json(result);
});

app.post(
  '/api/events/:id/proposals',
  requireAuth,
  requireStaff,
  requireEventEditAccess,
  uploadSingle.single('file'),
  async (req: AuthedRequest, res) => {
    const access = await checkEventAccess(req.user!, req.params.id);
    if (!access.allowed || !access.canEdit) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Seleccioná un archivo PDF (máximo 10 MB).' });
      return;
    }
    const detected = detectRealFileType(req.file.buffer);
    if (!detected.ok || detected.mime !== 'application/pdf') {
      res.status(400).json({ error: 'Solo se aceptan archivos PDF reales de hasta 10 MB.' });
      return;
    }

    const replaceFileId = req.body.replaceFileId ? String(req.body.replaceFileId) : null;
    let nextVersion = 1;
    let prevReplaceId: string | null = null;

    if (replaceFileId) {
      const prev = await db
        .prepare(`SELECT id, version FROM uploaded_files WHERE id = ? AND event_id = ? AND category = 'proposal' AND deleted_at IS NULL `)
        .get(replaceFileId, req.params.id) as { id: string; version: number } | undefined;
      if (prev) {
        nextVersion = prev.version + 1;
        prevReplaceId = prev.id;
      }
    }

    const fileId = `fil_${crypto.randomUUID()}`;
    const filename = `${fileId}.pdf`;
    const sp = getStorageProvider();
    let stored;
    try {
      stored = await sp.putObject({
        storagePath: filename,
        buffer: req.file.buffer,
        mimeType: 'application/pdf',
      });
    } catch (storageErr) {
      console.error('[Storage] Error al guardar propuesta:', storageErr);
      res.status(503).json({ error: 'No se pudo almacenar la propuesta en este momento. Operación bloqueada de forma segura.' });
      return;
    }
    const now = nowIso();
    try {
      await db.withTransaction(async (tx) => {
        if (prevReplaceId) {
          await tx.prepare(`UPDATE uploaded_files SET is_current = 0 WHERE id = ?`).run(prevReplaceId);
        }
        await tx.prepare(
          `INSERT INTO uploaded_files (id, event_id, category, original_name, mime_type, size_bytes, storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
           VALUES (?, ?, 'proposal', ?, 'application/pdf', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        ).run(
          fileId,
          req.params.id,
          req.file!.originalname.slice(0, 180),
          stored.sizeBytes,
          stored.backend,
          stored.bucket,
          stored.storagePath,
          stored.objectGeneration,
          stored.sha256Checksum,
          nextVersion,
          req.user!.id,
          req.user!.displayName,
          now
        );
      });
    } catch (dbErr) {
      await sp.deleteObject(stored.storagePath).catch(() => {});
      throw dbErr;
    }

    res.status(201).json({
      id: fileId,
      eventId: req.params.id,
      originalName: req.file.originalname,
      sizeBytes: stored.sizeBytes,
      storageBackend: stored.backend,
      storageBucket: stored.bucket,
      objectGeneration: stored.objectGeneration,
      sha256Checksum: stored.sha256Checksum,
      version: nextVersion,
      isCurrent: true,
      uploadedByName: req.user!.displayName,
      createdAt: now,
    });
  }
);

app.delete('/api/events/:id/proposals/:fileId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const f = await db
    .prepare(`SELECT * FROM uploaded_files WHERE id = ? AND event_id = ? AND category = 'proposal' AND deleted_at IS NULL `)
    .get(req.params.fileId, req.params.id) as Record<string, unknown> | undefined;
  if (!f) {
    res.status(404).json({ error: 'Propuesta no encontrada.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'uploaded_files',
        recordId: req.params.fileId,
        eventId: req.params.id,
        label: String(f.original_name || req.params.fileId),
        row: f,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'uploaded_files',
      whereSql: 'id = ?',
      whereParams: [req.params.fileId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.get('/api/files/:fileId', requireAuth, async (req: AuthedRequest, res) => {
  const f = await db.prepare(`SELECT * FROM uploaded_files WHERE id = ? AND deleted_at IS NULL `).get(req.params.fileId) as
    | {
        id: string;
        event_id: string;
        category: string;
        original_name: string;
        mime_type: string;
        size_bytes: number;
        storage_backend: string;
        storage_bucket: string;
        storage_path: string;
        object_generation: string;
        sha256_checksum: string;
      }
    | undefined;
  if (!f) {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }
  const access = await checkEventAccess(req.user!, f.event_id);
  if (!access.allowed) {
    res.status(403).json({ error: 'No tenés permisos para abrir este archivo.' });
    return;
  }
  if (f.category === 'proposal' && req.user!.role === 'couple') {
    res.status(403).json({ error: 'Las propuestas PDF son de uso interno del equipo de Arpilar.' });
    return;
  }
  let buffer: Buffer | null = null;
  try {
    buffer = await getStorageProvider().getObject(f.storage_path, {
      expectedBackend:
        f.storage_backend === 'gcs' || f.storage_backend === 'local' ? f.storage_backend : undefined,
      expectedBucket: f.storage_bucket || undefined,
      expectedGeneration: f.object_generation || undefined,
      expectedSha256: f.sha256_checksum || undefined,
      expectedSizeBytes: Number(f.size_bytes || 0) || undefined,
    });
  } catch (storageErr) {
    if (storageErr instanceof StorageIntegrityError) {
      res.status(409).json({ error: storageErr.message, code: storageErr.code });
      return;
    }
    console.error('[Storage] Error al leer archivo:', storageErr);
    res.status(503).json({ error: 'No se pudo leer el archivo desde el almacenamiento externo.' });
    return;
  }
  if (!buffer) {
    res.status(404).json({ error: 'Archivo físico no encontrado.' });
    return;
  }
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.original_name)}"`);
  res.send(buffer);
});

// =======================
// NOTES, TASKS, CALENDAR & NOTIFICATIONS
// =======================
app.get('/api/notes', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const isCoupleUser = user.role === 'couple';

  let eventRows: { id: string; name: string; start_at: string; venue_name: string }[];
  if (isCoupleUser) {
    eventRows = await db
      .prepare(
        `SELECT e.id, e.name, e.start_at, e.venue_name
         FROM events e
         JOIN event_user_access eua ON eua.event_id = e.id
         WHERE eua.user_id = ? AND e.deleted_at IS NULL
         ORDER BY e.start_at ASC`
      )
      .all(user.id) as { id: string; name: string; start_at: string; venue_name: string }[];
  } else {
    eventRows = await db
      .prepare(
        `SELECT id, name, start_at, venue_name
         FROM events
         WHERE deleted_at IS NULL
         ORDER BY start_at ASC`
      )
      .all() as { id: string; name: string; start_at: string; venue_name: string }[];
  }

  if (eventRows.length === 0) {
    res.json([]);
    return;
  }

  const eventIds = eventRows.map((e) => e.id);
  const placeholders = eventIds.map(() => '?').join(', ');
  const noteRows = (
    isCoupleUser
      ? await db
          .prepare(
            `SELECT * FROM notes
             WHERE event_id IN (${placeholders}) AND section = 'couple' AND deleted_at IS NULL
             ORDER BY updated_at DESC`
          )
          .all(...eventIds)
      : await db
          .prepare(
            `SELECT * FROM notes
             WHERE event_id IN (${placeholders}) AND deleted_at IS NULL
             ORDER BY updated_at DESC`
          )
          .all(...eventIds)
  ) as Record<string, unknown>[];

  const byEvent = new Map<string, Record<string, unknown>[]>();
  for (const r of noteRows) {
    if (q) {
      const ev = eventRows.find((e) => e.id === r.event_id);
      const hay = `${String(r.content || '')} ${String(r.author_name || '')} ${ev?.name || ''} ${ev?.venue_name || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const list = byEvent.get(String(r.event_id)) || [];
    list.push({
      id: r.id,
      eventId: r.event_id,
      section: r.section,
      content: r.content,
      authorId: r.author_id,
      authorName: r.author_name,
      authorRole: r.author_role,
      revision: r.revision,
      rowVersion: Number(r.row_version ?? r.revision ?? 1) || 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });
    byEvent.set(String(r.event_id), list);
  }

  const grouped = eventRows
    .map((ev) => ({
      eventId: ev.id,
      eventName: ev.name,
      startAt: ev.start_at,
      venueName: ev.venue_name || '',
      notes: byEvent.get(ev.id) || [],
    }))
    .filter((g) => (q ? g.notes.length > 0 || g.eventName.toLowerCase().includes(q) : true));

  res.json(grouped);
});

app.get('/api/events/:id/notes', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const isCoupleUser = req.user!.role === 'couple';
  const rows = (
    isCoupleUser
      ? await db.prepare(`SELECT * FROM notes WHERE event_id = ? AND section = 'couple' AND deleted_at IS NULL ORDER BY updated_at DESC`).all(req.params.id)
      : await db.prepare(`SELECT * FROM notes WHERE event_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`).all(req.params.id)
  ) as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      section: r.section,
      content: r.content,
      authorId: r.author_id,
      authorName: r.author_name,
      authorRole: r.author_role,
      revision: r.revision,
      rowVersion: Number(r.row_version ?? r.revision ?? 1) || 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }))
  );
});

app.post('/api/events/:id/notes', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit || !access.eventRow) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { section, content } = req.body as { section?: 'couple' | 'planner'; content?: string };
  if (!content?.trim()) {
    res.status(400).json({ error: 'Escribí el contenido de la nota.' });
    return;
  }
  if (user.role !== 'couple' && section === 'couple') {
    res.status(403).json({ error: 'Las notas de los novios son de solo lectura para la planner.' });
    return;
  }
  const targetSection = user.role === 'couple' ? 'couple' : 'planner';

  const id = `note_${crypto.randomUUID()}`;
  const now = nowIso();
  const cleanContent = content.trim().slice(0, 8000);
  await db.prepare(
    `INSERT INTO notes (id, event_id, section, content, author_id, author_name, author_role, revision, row_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
  ).run(id, req.params.id, targetSection, cleanContent, user.id, user.displayName, user.role, now, now);

  await recordChangeHistory({
    tableName: 'notes',
    recordId: id,
    eventId: req.params.id,
    action: 'create',
    actorId: user.id,
    actorName: user.displayName,
    after: { id, event_id: req.params.id, section: targetSection, content: cleanContent },
    rowVersion: 1,
  });

  // Notify couple ONLY when staff adds a note in 'couple' (Notas de los novios) — NEVER leak private planner notes!
  if (user.role !== 'couple' && targetSection === 'couple') {
    const coupleRows = await db
      .prepare(`SELECT user_id FROM event_user_access WHERE event_id = ?`)
      .all(req.params.id) as { user_id: string }[];
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    for (const c of coupleRows) {
      const recentNotif = await db
        .prepare(
          `SELECT id FROM notifications WHERE recipient_user_id = ? AND event_id = ? AND target_section = 'notas' AND created_at > ?`
        )
        .get(c.user_id, req.params.id, fiveMinAgo);
      if (!recentNotif) {
        await db.prepare(
          `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, read_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'notas', NULL, ?)`
        ).run(
          crypto.randomUUID(),
          c.user_id,
          req.params.id,
          'Nuevo mensaje en Notas de los novios',
          `${user.displayName} agregó una nota en ${access.eventRow.name as string}.`,
          now
        );
      }
    }
  } else if (user.role === 'couple' && access.eventRow.planner_id) {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const recentNotif = await db
      .prepare(
        `SELECT id FROM notifications WHERE recipient_user_id = ? AND event_id = ? AND target_section = 'notas' AND created_at > ?`
      )
      .get(access.eventRow.planner_id as string, req.params.id, fiveMinAgo);
    if (!recentNotif) {
      await db.prepare(
        `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'notas', NULL, ?)`
      ).run(
        crypto.randomUUID(),
        access.eventRow.planner_id as string,
        req.params.id,
        'Nueva nota de los novios',
        `${user.displayName} escribió en Notas de los novios en ${access.eventRow.name as string}.`,
        now
      );
    }
  }

  res.status(201).json({
    id,
    eventId: req.params.id,
    section: targetSection,
    content: content.trim(),
    authorId: user.id,
    authorName: user.displayName,
    authorRole: user.role,
    revision: 1,
    rowVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
});

app.patch('/api/events/:id/notes/:noteId', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Nota no encontrada.' });
    return;
  }
  if (user.role === 'couple' && existing.section !== 'couple') {
    res.status(403).json({ error: 'Solo podés editar las notas de los novios.' });
    return;
  }
  if (user.role !== 'couple' && existing.section !== 'planner') {
    res.status(403).json({ error: 'Las notas de los novios son de solo lectura para el equipo.' });
    return;
  }
  const { content, revision, rowVersion } = req.body as {
    content?: string;
    revision?: number;
    rowVersion?: number;
  };
  const currentVersion = Number(existing.row_version ?? existing.revision ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion(rowVersion, revision);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta nota fue modificada recientemente en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  if (!content?.trim()) {
    res.status(400).json({ error: 'La nota no puede quedar vacía.' });
    return;
  }
  const now = nowIso();
  const cleanContent = content.trim().slice(0, 8000);
  const updParams: DbParamValue[] = [cleanContent, now, req.params.noteId, req.params.id];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);
  const upd = await db.prepare(
    `UPDATE notes SET content = ?, revision = revision + 1, row_version = COALESCE(row_version, revision, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, revision, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version, revision FROM notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.noteId, req.params.id) as { row_version?: number; revision?: number } | undefined;
    res.status(409).json({
      error: 'Esta nota fue modificada recientemente en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? latest.revision ?? currentVersion) : currentVersion,
    });
    return;
  }

  const updatedNote = await db
    .prepare(`SELECT * FROM notes WHERE id = ? AND event_id = ?`)
    .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
  const nextRowVersion = Number(updatedNote?.row_version ?? updatedNote?.revision ?? currentVersion + 1);

  await recordChangeHistory({
    tableName: 'notes',
    recordId: req.params.noteId,
    eventId: req.params.id,
    action: 'update',
    actorId: user.id,
    actorName: user.displayName,
    before: existing,
    after: updatedNote || null,
    rowVersion: nextRowVersion,
  });

  if (user.role === 'admin' || user.role === 'executive') {
    await logAudit(user.id, user.displayName, 'admin_edit_note', 'note', req.params.noteId);
  }
  res.json({ ok: true, rowVersion: nextRowVersion });
});

app.delete('/api/events/:id/notes/:noteId', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM notes WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
    .get(req.params.noteId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Nota no encontrada.' });
    return;
  }
  if (user.role === 'couple' && existing.section !== 'couple') {
    res.status(403).json({ error: 'Solo podés eliminar las notas de los novios.' });
    return;
  }
  if (user.role !== 'couple' && existing.section !== 'planner') {
    res.status(403).json({ error: 'Las notas de los novios son de solo lectura para el equipo.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'notes',
        recordId: req.params.noteId,
        eventId: req.params.id,
        label: String(existing.content || '').slice(0, 80),
        row: existing,
        actorId: user.id,
        actorName: user.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'notes',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.noteId, req.params.id],
      actorId: user.id,
      actorName: user.displayName,
    });
  });
  res.json({ ok: true });
});

async function getRemindersForTarget(targetType: 'task' | 'calendar_entry', targetId: string) {
  const rows = await db
    .prepare(`SELECT id, rule_type, remind_at, sent_at FROM reminders WHERE target_type = ? AND target_id = ? AND cancelled_at IS NULL ORDER BY remind_at ASC`)
    .all(targetType, targetId) as { id: string; rule_type: string; remind_at: string; sent_at: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    ruleType: r.rule_type,
    remindAt: r.remind_at,
    sentAt: r.sent_at,
  }));
}

async function scheduleRemindersForTarget(
  eventId: string,
  targetType: 'task' | 'calendar_entry',
  targetId: string,
  startAt: string,
  allDay: boolean,
  recipientScope: 'couple' | 'planner' | 'both',
  remindersInput: { ruleType: ReminderRuleType; customAt?: string }[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Array.isArray(remindersInput) || remindersInput.length === 0) {
    await cancelTargetReminders(targetType, targetId);
    return { ok: true };
  }
  if (remindersInput.length > 2) {
    return { ok: false, error: 'Se permiten como máximo 2 alertas por elemento.' };
  }

  const computed: { ruleType: ReminderRuleType; remindAtIso: string }[] = [];
  const seenInstants = new Set<string>();
  for (const r of remindersInput) {
    const res = computeReminderInstant(startAt, allDay, r.ruleType, r.customAt);
    if (!res.ok) return res;
    if (seenInstants.has(res.remindAtIso)) {
      return { ok: false, error: 'No se pueden programar dos alertas para el mismo instante.' };
    }
    seenInstants.add(res.remindAtIso);
    computed.push({ ruleType: r.ruleType, remindAtIso: res.remindAtIso });
  }

  await cancelTargetReminders(targetType, targetId);
  const recipientIds = await resolveEventRecipientUserIds(eventId, recipientScope);
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT INTO reminders (id, event_id, target_type, target_id, rule_type, remind_at, recipients_json, sent_at, cancelled_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
  );
  for (const c of computed) {
    await stmt.run(
      crypto.randomUUID(),
      eventId,
      targetType,
      targetId,
      c.ruleType,
      c.remindAtIso,
      JSON.stringify(recipientIds),
      now
    );
  }
  return { ok: true };
}

app.get('/api/events/:id/phases', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(
      `SELECT id, event_id, phase_number, short_title, title, subtitle, sort_order, row_version
       FROM event_phases
       WHERE event_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, phase_number ASC`
    )
    .all(req.params.id) as Record<string, unknown>[];

  res.json(
    rows.map((r) => ({
      id: r.id as string,
      eventId: r.event_id as string,
      phaseNumber: Number(r.phase_number),
      shortTitle: (r.short_title as string) || '',
      title: (r.title as string) || '',
      subtitle: (r.subtitle as string) || '',
      sortOrder: Number(r.sort_order) || 0,
      rowVersion: Number(r.row_version ?? 1) || 1,
    }))
  );
});

app.post('/api/events/:id/phases', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (req.user!.role === 'couple') {
    res.status(403).json({ error: 'Solo tu planner o el equipo de Arpilar pueden configurar las fases.' });
    return;
  }
  const { shortTitle, title, subtitle } = req.body as {
    shortTitle?: string;
    title?: string;
    subtitle?: string;
  };
  const cleanShort = (shortTitle || title || '').trim().slice(0, 60);
  if (!cleanShort) {
    res.status(400).json({ error: 'El nombre de la fase es obligatorio.' });
    return;
  }
  const cleanTitle = (title || '').trim().slice(0, 120) || cleanShort;
  const cleanSubtitle = (subtitle || '').trim().slice(0, 200);

  const maxRow = await db
    .prepare(
      `SELECT COALESCE(MAX(phase_number), 0) as max_num, COALESCE(MAX(sort_order), 0) as max_ord
       FROM event_phases WHERE event_id = ? AND deleted_at IS NULL `
    )
    .get(req.params.id) as { max_num: number; max_ord: number };

  const nextNum = Math.max(1, (Number(maxRow?.max_num) || 0) + 1);
  const nextOrd = (Number(maxRow?.max_ord) || 0) + 1;
  const id = `phs_${crypto.randomUUID()}`;

  await db.prepare(
    `INSERT INTO event_phases (id, event_id, phase_number, short_title, title, subtitle, sort_order, row_version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.params.id, nextNum, cleanShort, cleanTitle, cleanSubtitle, nextOrd, nowIso());

  await db.prepare(`UPDATE events SET phases_initialized = 1 WHERE id = ?`).run(req.params.id);

  res.status(201).json({
    id,
    eventId: req.params.id,
    phaseNumber: nextNum,
    shortTitle: cleanShort,
    title: cleanTitle,
    subtitle: cleanSubtitle,
    sortOrder: nextOrd,
    rowVersion: 1,
  });
});

app.patch('/api/events/:id/phases/:phaseId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (req.user!.role === 'couple') {
    res.status(403).json({ error: 'Solo tu planner o el equipo de Arpilar pueden modificar las fases.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM event_phases WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.phaseId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Fase no encontrada.' });
    return;
  }
  const { shortTitle, title, subtitle, sortOrder, rowVersion } = req.body as {
    shortTitle?: string;
    title?: string;
    subtitle?: string;
    sortOrder?: number;
    rowVersion?: number;
  };
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta fase fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const nextShort =
    shortTitle !== undefined
      ? shortTitle.trim().slice(0, 60) || (existing.short_title as string)
      : (existing.short_title as string);
  const nextTitle =
    title !== undefined
      ? title.trim().slice(0, 120) || nextShort
      : (existing.title as string);
  const nextSubtitle =
    subtitle !== undefined ? subtitle.trim().slice(0, 200) : ((existing.subtitle as string) || '');
  const nextOrder =
    sortOrder !== undefined ? Math.max(0, Number(sortOrder) || 0) : Number(existing.sort_order) || 0;

  const updParams: DbParamValue[] = [nextShort, nextTitle, nextSubtitle, nextOrder, nowIso(), req.params.phaseId, req.params.id];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);
  const upd = await db.prepare(
    `UPDATE event_phases SET short_title = ?, title = ?, subtitle = ?, sort_order = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM event_phases WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.phaseId, req.params.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Esta fase fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  const updatedPhase = await db
    .prepare(`SELECT * FROM event_phases WHERE id = ? AND event_id = ?`)
    .get(req.params.phaseId, req.params.id) as Record<string, unknown> | undefined;
  const nextRowVersion = Number(updatedPhase?.row_version ?? currentVersion + 1);

  await recordChangeHistory({
    tableName: 'event_phases',
    recordId: req.params.phaseId,
    eventId: req.params.id,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing,
    after: updatedPhase || null,
    rowVersion: nextRowVersion,
  });

  res.json({ ok: true, rowVersion: nextRowVersion });
});

app.delete('/api/events/:id/phases/:phaseId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  if (req.user!.role === 'couple') {
    res.status(403).json({ error: 'Solo tu planner o el equipo de Arpilar pueden eliminar fases.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT phase_number FROM event_phases WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.phaseId, req.params.id) as { phase_number: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Fase no encontrada.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await tx.prepare(`UPDATE tasks SET phase = 0, updated_at = ? WHERE event_id = ? AND phase = ? AND deleted_at IS NULL`).run(
      nowIso(),
      req.params.id,
      existing.phase_number
    );
    await tx.removeRecord({
      table: 'event_phases',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.phaseId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
    await tx.prepare(`UPDATE events SET phases_initialized = 1 WHERE id = ?`).run(req.params.id);
  });
  res.json({ ok: true });
});

app.get('/api/events/:id/tasks', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(
      `SELECT t.*, COALESCE(u.role, 'planner') as created_by_role
       FROM tasks t
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE t.event_id = ? AND t.deleted_at IS NULL ORDER BY t.completed ASC, CASE WHEN t.phase = 0 THEN 99 ELSE t.phase END ASC, CASE WHEN t.due_date = '' THEN 1 ELSE 0 END ASC, t.due_date ASC, t.due_time ASC, t.updated_at DESC`
    )
    .all(req.params.id) as Record<string, unknown>[];

  res.json(
    await Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        eventId: r.event_id,
        title: r.title,
        description: r.description,
        assignee: r.assignee,
        completed: r.completed === 1,
        dueDate: r.due_date,
        dueTime: r.due_time,
        linkUrl: r.link_url,
        sourceNoteId: r.source_note_id || null,
        phase: Number(r.phase) || 0,
        invitedPeople: (r.invited_people as string) || '',
        createdByName: r.created_by_name,
        createdByRole: ((r.created_by_role as string) || 'planner') as 'admin' | 'planner' | 'executive' | 'couple',
        reminders: await getRemindersForTarget('task', r.id as string),
        rowVersion: Number(r.row_version ?? 1) || 1,
        updatedAt: r.updated_at,
      }))
    )
  );
});

app.post('/api/events/:id/tasks', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const access = await checkEventAccess(user, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const { title, description, assignee, dueDate, dueTime, linkUrl, sourceNoteId, phase, invitedPeople, reminders } =
    req.body as {
      title?: string;
      description?: string;
      assignee?: 'couple' | 'planner';
      dueDate?: string;
      dueTime?: string;
      linkUrl?: string;
      sourceNoteId?: string | null;
      phase?: number;
      invitedPeople?: string;
      reminders?: { ruleType: ReminderRuleType; customAt?: string }[];
    };
  if (!title?.trim()) {
    res.status(400).json({ error: 'El título de la tarea es obligatorio.' });
    return;
  }
  if (linkUrl && !isValidHttpUrl(linkUrl)) {
    res.status(400).json({ error: 'El enlace de la tarea debe ser una URL válida (http:// o https://).' });
    return;
  }

  const taskId = `tsk_${crypto.randomUUID()}`;
  const cleanDue = (dueDate || '').trim();
  const cleanTime = (dueTime || '').trim();
  const isCoupleUser = user.role === 'couple';
  const targetAssignee = isCoupleUser ? 'couple' : assignee === 'planner' ? 'planner' : 'couple';
  const cleanPhase = isCoupleUser ? 0 : Math.max(0, Math.floor(Number(phase) || 0));

  if (reminders && reminders.length > 0) {
    if (!cleanDue) {
      res.status(400).json({ error: 'Para programar alertas, asignale una fecha a la tarea.' });
      return;
    }
    const startRef = cleanTime ? `${cleanDue}T${cleanTime}` : cleanDue;
    const remRes = await scheduleRemindersForTarget(
      req.params.id,
      'task',
      taskId,
      startRef,
      !cleanTime,
      targetAssignee,
      reminders
    );
    if (!remRes.ok) {
      res.status(400).json({ error: remRes.error });
      return;
    }
  }

  const now = nowIso();
  await db.prepare(
    `INSERT INTO tasks (id, event_id, title, description, assignee, completed, due_date, due_time, link_url, source_note_id, phase, invited_people, created_by_id, created_by_name, row_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    taskId,
    req.params.id,
    title.trim().slice(0, 200),
    (description || '').trim().slice(0, 2000),
    targetAssignee,
    cleanDue,
    cleanTime,
    (linkUrl || '').trim().slice(0, 500),
    sourceNoteId || null,
    cleanPhase,
    (invitedPeople || '').trim().slice(0, 500),
    user.id,
    user.displayName,
    now,
    now
  );

  res.status(201).json({ id: taskId, rowVersion: 1 });
});

app.patch('/api/events/:id/tasks/:taskId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM tasks WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.taskId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tarea no encontrada.' });
    return;
  }

  const creatorRow = await db
    .prepare(`SELECT role FROM users WHERE id = ? AND deleted_at IS NULL `)
    .get(existing.created_by_id as string) as { role: string } | undefined;
  const isCoupleCreatedTask = creatorRow?.role === 'couple';
  if (req.user!.role === 'couple' && !isCoupleCreatedTask) {
    res.status(403).json({ error: 'Las tareas creadas por tu planner no pueden modificarse.' });
    return;
  }

  const {
    title,
    description,
    assignee,
    completed,
    dueDate,
    dueTime,
    linkUrl,
    phase,
    invitedPeople,
    reminders,
    rowVersion,
  } = req.body as {
    title?: string;
    description?: string;
    assignee?: 'couple' | 'planner';
    completed?: boolean;
    dueDate?: string;
    dueTime?: string;
    linkUrl?: string;
    phase?: number;
    invitedPeople?: string;
    reminders?: { ruleType: ReminderRuleType; customAt?: string }[];
    rowVersion?: number;
  };
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta tarea fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  if (linkUrl !== undefined && linkUrl && !isValidHttpUrl(linkUrl)) {
    res.status(400).json({ error: 'El enlace debe ser una URL válida.' });
    return;
  }

  const nextCompleted = completed !== undefined ? (completed ? 1 : 0) : (existing.completed as number);
  const nextDue = dueDate !== undefined ? dueDate.trim() : (existing.due_date as string);
  const nextTime = dueTime !== undefined ? dueTime.trim() : (existing.due_time as string);
  const nextAssignee =
    req.user!.role === 'couple'
      ? 'couple'
      : assignee === 'planner' || assignee === 'couple'
        ? assignee
        : (existing.assignee as 'couple' | 'planner');
  const nextPhase =
    req.user!.role === 'couple'
      ? Number(existing.phase) || 0
      : phase !== undefined
        ? Math.max(0, Math.floor(Number(phase) || 0))
        : Number(existing.phase) || 0;
  const nextInvited =
    invitedPeople !== undefined ? invitedPeople.trim().slice(0, 500) : ((existing.invited_people as string) || '');

  if (nextCompleted !== 1 && reminders !== undefined && reminders.length > 0 && !nextDue) {
    res.status(400).json({ error: 'Asigná una fecha límite para programar alertas.' });
    return;
  }

  const updParams: DbParamValue[] = [
    title !== undefined ? title.trim().slice(0, 200) : (existing.title as string),
    description !== undefined ? description.trim().slice(0, 2000) : (existing.description as string),
    nextAssignee,
    nextCompleted,
    nextDue,
    nextTime,
    linkUrl !== undefined ? linkUrl.trim().slice(0, 500) : (existing.link_url as string),
    nextPhase,
    nextInvited,
    nowIso(),
    req.params.taskId,
    req.params.id,
  ];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);

  const upd = await db.prepare(
    `UPDATE tasks SET title = ?, description = ?, assignee = ?, completed = ?, due_date = ?, due_time = ?, link_url = ?, phase = ?, invited_people = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM tasks WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.taskId, req.params.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Esta tarea fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  if (nextCompleted === 1) {
    await cancelTargetReminders('task', req.params.taskId);
  } else if (reminders !== undefined) {
    if (nextDue) {
      const startRef = nextTime ? `${nextDue}T${nextTime}` : nextDue;
      const remRes = await scheduleRemindersForTarget(
        req.params.id,
        'task',
        req.params.taskId,
        startRef,
        !nextTime,
        nextAssignee,
        reminders
      );
      if (!remRes.ok) {
        res.status(400).json({ error: remRes.error });
        return;
      }
    } else {
      await cancelTargetReminders('task', req.params.taskId);
    }
  }

  const updatedTask = await db
    .prepare(`SELECT * FROM tasks WHERE id = ? AND event_id = ?`)
    .get(req.params.taskId, req.params.id) as Record<string, unknown> | undefined;
  const nextRowVersion = Number(updatedTask?.row_version ?? currentVersion + 1);

  await recordChangeHistory({
    tableName: 'tasks',
    recordId: req.params.taskId,
    eventId: req.params.id,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing,
    after: updatedTask || null,
    rowVersion: nextRowVersion,
  });

  res.json({ ok: true, rowVersion: nextRowVersion });
});

app.delete('/api/events/:id/tasks/:taskId', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT id, created_by_id FROM tasks WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.taskId, req.params.id) as { id: string; created_by_id: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tarea no encontrada.' });
    return;
  }
  if (req.user!.role === 'couple') {
    const creatorRow = await db
      .prepare(`SELECT role FROM users WHERE id = ? AND deleted_at IS NULL `)
      .get(existing.created_by_id) as { role: string } | undefined;
    if (creatorRow?.role !== 'couple') {
      res.status(403).json({ error: 'Las tareas creadas por tu planner no pueden eliminarse.' });
      return;
    }
  }
  await db.withTransaction(async (tx) => {
    const taskFull = await tx
      .prepare(`SELECT * FROM tasks WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.taskId, req.params.id) as Record<string, unknown> | undefined;
    if (taskFull) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'tasks',
          recordId: req.params.taskId,
          eventId: req.params.id,
          label: String(taskFull.title || ''),
          row: taskFull,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await cancelTargetReminders('task', req.params.taskId, tx);
    await tx.removeRecord({
      table: 'tasks',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.taskId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

function mapVisitRow(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    visitDate: r.visit_date as string,
    visitTime: r.visit_time as string,
    slotNote: (r.slot_note as string) || '',
    venueId: (r.venue_id as string) || '',
    venueName: (r.venue_name as string) || '',
    venueArea: (r.venue_area as string) || '',
    venueColor: (r.venue_color as string) || '#6B7B65',
    venueMapsUrl: (r.venue_maps_url as string) || '',
    venueHostExecutive: (r.venue_host_executive as string) || '',
    executiveUserId: (r.executive_user_id as string) || null,
    executiveName: (r.executive_name as string) || '',
    clientNames: (r.client_names as string) || '',
    comments: (r.comments as string) || '',
    pax: (r.pax as string) || '',
    tentativeEventDate: (r.tentative_event_date as string) || '',
    phone: (r.phone as string) || '',
    meetingNotes: (r.meeting_notes as string) || '',
    visitNotes: (r.visit_notes as string) || '',
    confirmationStatus: (r.confirmation_status as string) || 'pendiente',
    createdById: (r.created_by_id as string) || '',
    createdByName: (r.created_by_name as string) || '',
    rowVersion: Number(r.row_version ?? 1) || 1,
    updatedAt: (r.updated_at as string) || '',
  };
}

app.get('/api/calendar/global', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  await syncPastEventsStatus();
  const user = req.user!;
  const isManagementOrManager =
    user.role === 'admin' || user.role === 'executive' || Boolean(user.isPlannerManager);
  const eventsRows = await db.prepare(`SELECT * FROM events WHERE deleted_at IS NULL ORDER BY start_at ASC`).all() as Record<string, unknown>[];
  const mappedEvents = await Promise.all(eventsRows.map((ev) => mapEventRow(ev, user)));

  // Planners see appointments for their assigned events; Admin, Ejecutivas & Planner Manager see all
  const entryQuery = isManagementOrManager
    ? `SELECT ce.*, e.name as event_name, e.code as event_code, v.color as venue_color
       FROM calendar_entries ce
       JOIN events e ON e.id = ce.event_id
       LEFT JOIN venues v ON v.id = e.venue_id WHERE ce.deleted_at IS NULL AND e.deleted_at IS NULL ORDER BY ce.start_at ASC`
    : `SELECT ce.*, e.name as event_name, e.code as event_code, v.color as venue_color
       FROM calendar_entries ce
       JOIN events e ON e.id = ce.event_id
       LEFT JOIN venues v ON v.id = e.venue_id
       WHERE e.planner_id = ? AND ce.deleted_at IS NULL AND e.deleted_at IS NULL ORDER BY ce.start_at ASC`;
  const entries = (
    isManagementOrManager ? await db.prepare(entryQuery).all() : await db.prepare(entryQuery).all(user.id)
  ) as Record<string, unknown>[];

  const visitRows = await db
    .prepare(
      `SELECT vv.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM venue_visits vv
       LEFT JOIN venues v ON v.id = vv.venue_id WHERE vv.deleted_at IS NULL ORDER BY vv.visit_date ASC, vv.visit_time ASC`
    )
    .all() as Record<string, unknown>[];

  res.json({
    events: mappedEvents,
    appointments: entries.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      eventName: r.event_name,
      eventCode: r.event_code,
      venueColor: r.venue_color || '#6B7B65',
      entryType: r.entry_type,
      title: r.title,
      startAt: r.start_at,
      endAt: r.end_at,
      allDay: r.all_day === 1,
      meetingUrl: r.meeting_url,
      locationText: r.location_text,
      participants: r.participants,
      invitedPeople: (r.invited_people as string) || '',
    })),
    visits: visitRows.map(mapVisitRow),
  });
});

// =======================
// VISITAS A SALONES (EJECUTIVAS Y ADMIN)
// =======================
const VALID_VISIT_STATUSES = ['confirmada', 'pendiente', 'reprogramada', 'cancelada'];

app.get('/api/visits', requireAuth, requireStaff, async (_req: AuthedRequest, res) => {
  const rows = await db
    .prepare(
      `SELECT vv.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM venue_visits vv
       LEFT JOIN venues v ON v.id = vv.venue_id WHERE vv.deleted_at IS NULL ORDER BY vv.visit_date ASC, vv.visit_time ASC`
    )
    .all() as Record<string, unknown>[];
  res.json(rows.map(mapVisitRow));
});

app.post('/api/visits', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const {
    visitDate,
    visitTime,
    slotNote,
    venueId,
    venueArea,
    venueHostExecutive,
    executiveUserId,
    executiveName,
    clientNames,
    comments,
    pax,
    tentativeEventDate,
    phone,
    meetingNotes,
    visitNotes,
    confirmationStatus,
  } = req.body as Record<string, string | undefined>;

  if (!visitDate || !/^\d{4}-\d{2}-\d{2}$/.test(visitDate.trim())) {
    res.status(400).json({ error: 'Indicá la fecha de la visita.' });
    return;
  }
  if (!visitTime || !visitTime.trim()) {
    res.status(400).json({ error: 'Indicá el horario de la visita.' });
    return;
  }
  if (!clientNames || !clientNames.trim()) {
    res.status(400).json({ error: 'Indicá el nombre de los novios o cliente.' });
    return;
  }

  let resolvedVenueName = '';
  let resolvedVenueId: string | null = null;
  if (venueId && venueId.trim()) {
    const v = await db.prepare(`SELECT id, name FROM venues WHERE id = ?`).get(venueId.trim()) as
      | { id: string; name: string }
      | undefined;
    if (v) {
      resolvedVenueId = v.id;
      resolvedVenueName = v.name;
    }
  }

  let resolvedExecUserId: string | null = executiveUserId?.trim() || null;
  let resolvedExecName = (executiveName || '').trim();
  if (resolvedExecUserId) {
    const u = await db.prepare(`SELECT id, display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(resolvedExecUserId) as
      | { id: string; display_name: string }
      | undefined;
    if (u) {
      resolvedExecName = resolvedExecName || u.display_name;
    } else {
      resolvedExecUserId = null;
    }
  }
  if (!resolvedExecName) {
    resolvedExecUserId = user.id;
    resolvedExecName = user.displayName;
  }

  const cleanStatus =
    confirmationStatus && VALID_VISIT_STATUSES.includes(confirmationStatus)
      ? confirmationStatus
      : 'pendiente';

  const id = `vis_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO venue_visits (
      id, visit_date, visit_time, slot_note, venue_id, venue_name, venue_area,
      venue_host_executive, executive_user_id, executive_name, client_names,
      comments, pax, tentative_event_date, phone, meeting_notes, visit_notes,
      confirmation_status, created_by_id, created_by_name, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    visitDate.trim(),
    visitTime.trim().slice(0, 20),
    (slotNote || '').trim().slice(0, 120),
    resolvedVenueId,
    resolvedVenueName,
    (venueArea || '').trim().slice(0, 100),
    (venueHostExecutive || '').trim().slice(0, 120),
    resolvedExecUserId,
    resolvedExecName.slice(0, 120),
    clientNames.trim().slice(0, 200),
    (comments || '').trim().slice(0, 500),
    (pax || '').trim().slice(0, 40),
    (tentativeEventDate || '').trim().slice(0, 80),
    (phone || '').trim().slice(0, 60),
    (meetingNotes || '').trim().slice(0, 1000),
    (visitNotes || '').trim().slice(0, 2000),
    cleanStatus,
    user.id,
    user.displayName,
    now
  );

  await logAudit(user.id, user.displayName, 'create_visit', 'venue_visit', id);
  const cleanVisitNotes = (visitNotes || '').trim().slice(0, 2000);
  if (cleanVisitNotes) {
    await notifyVisitNotesUpdated({
      actor: user,
      visitId: id,
      visitDate: visitDate.trim(),
      venueName: resolvedVenueName,
      clientNames: clientNames.trim().slice(0, 200),
      visitNotes: cleanVisitNotes,
    });
  }
  broadcastWsToStaff({ type: 'visits_updated', visitId: id }, { excludeUserId: user.id });
  const created = await db
    .prepare(
      `SELECT vv.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM venue_visits vv LEFT JOIN venues v ON v.id = vv.venue_id
       WHERE vv.id = ? AND vv.deleted_at IS NULL `
    )
    .get(id) as Record<string, unknown>;
  res.status(201).json(mapVisitRow(created));
});

app.patch('/api/visits/:visitId', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db.prepare(`SELECT * FROM venue_visits WHERE id = ? AND deleted_at IS NULL `).get(req.params.visitId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Visita no encontrada.' });
    return;
  }

  const body = req.body as Record<string, string | undefined>;
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion((req.body as Record<string, unknown>)?.rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta visita fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const nextDate = body.visitDate !== undefined ? body.visitDate.trim() : (existing.visit_date as string);
  const nextTime = body.visitTime !== undefined ? body.visitTime.trim() : (existing.visit_time as string);
  const nextClients = body.clientNames !== undefined ? body.clientNames.trim() : (existing.client_names as string);
  if (!nextDate || !nextTime || !nextClients) {
    res.status(400).json({ error: 'Fecha, horario y novios/cliente son obligatorios.' });
    return;
  }

  let nextVenueId = existing.venue_id as string | null;
  let nextVenueName = existing.venue_name as string;
  if (body.venueId !== undefined) {
    if (body.venueId.trim()) {
      const v = await db.prepare(`SELECT id, name FROM venues WHERE id = ?`).get(body.venueId.trim()) as
        | { id: string; name: string }
        | undefined;
      if (v) {
        nextVenueId = v.id;
        nextVenueName = v.name;
      }
    } else {
      nextVenueId = null;
      nextVenueName = '';
    }
  }

  let nextExecUserId = existing.executive_user_id as string | null;
  let nextExecName = existing.executive_name as string;
  if (body.executiveUserId !== undefined) {
    if (body.executiveUserId.trim()) {
      const u = await db.prepare(`SELECT id, display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(body.executiveUserId.trim()) as
        | { id: string; display_name: string }
        | undefined;
      if (u) {
        nextExecUserId = u.id;
        nextExecName = body.executiveName !== undefined ? body.executiveName.trim() : u.display_name;
      }
    } else {
      nextExecUserId = null;
    }
  }
  if (body.executiveName !== undefined) {
    nextExecName = body.executiveName.trim();
  }

  const nextStatus =
    body.confirmationStatus && VALID_VISIT_STATUSES.includes(body.confirmationStatus)
      ? body.confirmationStatus
      : (existing.confirmation_status as string);

  const nextVisitNotes =
    body.visitNotes !== undefined ? body.visitNotes.trim().slice(0, 2000) : ((existing.visit_notes as string) || '');
  const prevVisitNotes = ((existing.visit_notes as string) || '').trim();

  const updParams: DbParamValue[] = [
    nextDate,
    nextTime.slice(0, 20),
    body.slotNote !== undefined ? body.slotNote.trim().slice(0, 120) : (existing.slot_note as string),
    nextVenueId,
    nextVenueName,
    body.venueArea !== undefined ? body.venueArea.trim().slice(0, 100) : (existing.venue_area as string),
    body.venueHostExecutive !== undefined
      ? body.venueHostExecutive.trim().slice(0, 120)
      : (existing.venue_host_executive as string),
    nextExecUserId,
    nextExecName.slice(0, 120),
    nextClients.slice(0, 200),
    body.comments !== undefined ? body.comments.trim().slice(0, 500) : (existing.comments as string),
    body.pax !== undefined ? body.pax.trim().slice(0, 40) : (existing.pax as string),
    body.tentativeEventDate !== undefined
      ? body.tentativeEventDate.trim().slice(0, 80)
      : (existing.tentative_event_date as string),
    body.phone !== undefined ? body.phone.trim().slice(0, 60) : (existing.phone as string),
    body.meetingNotes !== undefined ? body.meetingNotes.trim().slice(0, 1000) : (existing.meeting_notes as string),
    nextVisitNotes,
    nextStatus,
    nowIso(),
    req.params.visitId,
  ];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);

  const upd = await db.prepare(
    `UPDATE venue_visits SET
      visit_date = ?, visit_time = ?, slot_note = ?, venue_id = ?, venue_name = ?, venue_area = ?,
      venue_host_executive = ?, executive_user_id = ?, executive_name = ?, client_names = ?,
      comments = ?, pax = ?, tentative_event_date = ?, phone = ?, meeting_notes = ?, visit_notes = ?,
      confirmation_status = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM venue_visits WHERE id = ? AND deleted_at IS NULL`)
      .get(req.params.visitId) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Esta visita fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  if (body.visitNotes !== undefined && nextVisitNotes && nextVisitNotes !== prevVisitNotes) {
    await notifyVisitNotesUpdated({
      actor: req.user!,
      visitId: req.params.visitId,
      visitDate: nextDate,
      venueName: nextVenueName,
      clientNames: nextClients.slice(0, 200),
      visitNotes: nextVisitNotes,
    });
  }
  broadcastWsToStaff({ type: 'visits_updated', visitId: req.params.visitId }, { excludeUserId: req.user!.id });

  const updated = await db
    .prepare(
      `SELECT vv.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM venue_visits vv LEFT JOIN venues v ON v.id = vv.venue_id
       WHERE vv.id = ? AND vv.deleted_at IS NULL `
    )
    .get(req.params.visitId) as Record<string, unknown>;

  await recordChangeHistory({
    tableName: 'venue_visits',
    recordId: req.params.visitId,
    eventId: null,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing,
    after: updated,
    rowVersion: Number(updated?.row_version ?? currentVersion + 1),
  });

  res.json(mapVisitRow(updated));
});

app.delete('/api/visits/:visitId', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db
    .prepare(`SELECT * FROM venue_visits WHERE id = ? AND deleted_at IS NULL `)
    .get(req.params.visitId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Visita no encontrada.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'venue_visits',
        recordId: req.params.visitId,
        eventId: null,
        label: String(existing.client_names || ''),
        row: existing,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'venue_visits',
      whereSql: 'id = ?',
      whereParams: [req.params.visitId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  await logAudit(req.user!.id, req.user!.displayName, 'delete_visit', 'venue_visit', req.params.visitId);
  res.json({ ok: true });
});

// =======================
// MI CALENDARIO — AGENDA PERSONAL (EJECUTIVAS / STAFF)
// =======================
const VALID_PERSONAL_CATEGORIES = ['visita', 'reunion', 'llamada', 'presupuesto', 'seguimiento', 'otro'];

function mapPersonalTaskRow(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    dueDate: r.due_date as string,
    dueTime: (r.due_time as string) || '',
    title: r.title as string,
    category: r.category as string,
    clientName: (r.client_name as string) || '',
    notes: (r.notes as string) || '',
    completed: r.completed === 1,
    rowVersion: Number(r.row_version ?? 1) || 1,
    updatedAt: r.updated_at as string,
  };
}

app.get('/api/my-calendar/tasks', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const targetUserId =
    req.user!.role === 'admin' && typeof req.query.userId === 'string' && req.query.userId.trim()
      ? req.query.userId.trim()
      : req.user!.id;
  const rows = await db
    .prepare(
      `SELECT * FROM personal_calendar_tasks
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY completed ASC, due_date ASC, due_time ASC`
    )
    .all(targetUserId) as Record<string, unknown>[];
  res.json(rows.map(mapPersonalTaskRow));
});

app.post('/api/my-calendar/tasks', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const { dueDate, dueTime, title, category, clientName, notes } = req.body as {
    dueDate?: string;
    dueTime?: string;
    title?: string;
    category?: string;
    clientName?: string;
    notes?: string;
  };
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
    res.status(400).json({ error: 'Indicá la fecha de la tarea.' });
    return;
  }
  if (!title || !title.trim()) {
    res.status(400).json({ error: 'Escribí qué tenés que hacer.' });
    return;
  }
  const cleanCat =
    category && VALID_PERSONAL_CATEGORIES.includes(category) ? category : 'seguimiento';
  const id = `ptsk_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO personal_calendar_tasks (
      id, user_id, due_date, due_time, title, category, client_name, notes, completed, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    req.user!.id,
    dueDate.trim(),
    (dueTime || '').trim().slice(0, 10),
    title.trim().slice(0, 200),
    cleanCat,
    (clientName || '').trim().slice(0, 150),
    (notes || '').trim().slice(0, 1000),
    now
  );
  const created = await db.prepare(`SELECT * FROM personal_calendar_tasks WHERE id = ? AND deleted_at IS NULL `).get(id) as Record<string, unknown>;
  res.status(201).json(mapPersonalTaskRow(created));
});

app.patch('/api/my-calendar/tasks/:taskId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const existing = await db
    .prepare(`SELECT * FROM personal_calendar_tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL `)
    .get(req.params.taskId, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tarea personal no encontrada.' });
    return;
  }
  const { dueDate, dueTime, title, category, clientName, notes, completed, rowVersion } = req.body as {
    dueDate?: string;
    dueTime?: string;
    title?: string;
    category?: string;
    clientName?: string;
    notes?: string;
    completed?: boolean;
    rowVersion?: number;
  };
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta tarea personal fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const nextTitle = title !== undefined ? title.trim() : (existing.title as string);
  if (!nextTitle) {
    res.status(400).json({ error: 'El título no puede quedar vacío.' });
    return;
  }
  const nextCat =
    category && VALID_PERSONAL_CATEGORIES.includes(category) ? category : (existing.category as string);
  const updParams: DbParamValue[] = [
    dueDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim()) ? dueDate.trim() : (existing.due_date as string),
    dueTime !== undefined ? dueTime.trim().slice(0, 10) : (existing.due_time as string),
    nextTitle.slice(0, 200),
    nextCat,
    clientName !== undefined ? clientName.trim().slice(0, 150) : (existing.client_name as string),
    notes !== undefined ? notes.trim().slice(0, 1000) : (existing.notes as string),
    completed !== undefined ? (completed ? 1 : 0) : (existing.completed as number),
    nowIso(),
    req.params.taskId,
    req.user!.id,
  ];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);

  const upd = await db.prepare(
    `UPDATE personal_calendar_tasks SET
      due_date = ?, due_time = ?, title = ?, category = ?, client_name = ?, notes = ?, completed = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM personal_calendar_tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL`)
      .get(req.params.taskId, req.user!.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Esta tarea personal fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  const updated = await db
    .prepare(`SELECT * FROM personal_calendar_tasks WHERE id = ? AND deleted_at IS NULL `)
    .get(req.params.taskId) as Record<string, unknown>;
  res.json(mapPersonalTaskRow(updated));
});

app.delete('/api/my-calendar/tasks/:taskId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const existing = await db
    .prepare(`SELECT * FROM personal_calendar_tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL `)
    .get(req.params.taskId, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tarea personal no encontrada.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'personal_calendar_tasks',
        recordId: req.params.taskId,
        eventId: null,
        label: String(existing.title || ''),
        row: existing,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'personal_calendar_tasks',
      whereSql: 'id = ? AND user_id = ?',
      whereParams: [req.params.taskId, req.user!.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.get('/api/events/:id/calendar', requireAuth, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const rows = await db
    .prepare(`SELECT * FROM calendar_entries WHERE event_id = ? AND deleted_at IS NULL ORDER BY start_at ASC`)
    .all(req.params.id) as Record<string, unknown>[];
  res.json(
    await Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        eventId: r.event_id,
        entryType: r.entry_type,
        title: r.title,
        startAt: r.start_at,
        endAt: r.end_at,
        allDay: r.all_day === 1,
        description: r.description,
        meetingUrl: r.meeting_url,
        locationText: r.location_text,
        mapsUrl: r.maps_url,
        participants: r.participants,
        invitedPeople: (r.invited_people as string) || '',
        reminders: await getRemindersForTarget('calendar_entry', r.id as string),
        rowVersion: Number(r.row_version ?? 1) || 1,
        updatedAt: r.updated_at,
      }))
    )
  );
});

app.post('/api/events/:id/calendar', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Solo administración, manager o la planner asignada pueden agendar citas.' });
    return;
  }
  const {
    entryType,
    title,
    startAt,
    endAt,
    allDay,
    description,
    meetingUrl,
    locationText,
    mapsUrl,
    participants,
    invitedPeople,
    reminders,
  } = req.body as {
    entryType?: 'reunion' | 'visita' | 'degustacion' | 'otro';
    title?: string;
    startAt?: string;
    endAt?: string;
    allDay?: boolean;
    description?: string;
    meetingUrl?: string;
    locationText?: string;
    mapsUrl?: string;
    participants?: 'couple' | 'planner' | 'both';
    invitedPeople?: string;
    reminders?: { ruleType: ReminderRuleType; customAt?: string }[];
  };
  if (!title?.trim() || !startAt) {
    res.status(400).json({ error: 'Título y fecha de inicio son obligatorios.' });
    return;
  }
  if (!allDay && endAt && endAt < startAt) {
    res.status(400).json({ error: 'El horario de finalización no puede ser anterior al de inicio.' });
    return;
  }
  if ((meetingUrl && !isValidHttpUrl(meetingUrl)) || (mapsUrl && !isValidHttpUrl(mapsUrl))) {
    res.status(400).json({ error: 'Los enlaces de reunión o mapa deben comenzar con http:// o https://' });
    return;
  }

  const calId = `cal_${crypto.randomUUID()}`;
  const cleanParticipants =
    participants === 'couple' || participants === 'planner' ? participants : 'both';

  if (reminders && reminders.length > 0) {
    const remRes = await scheduleRemindersForTarget(
      req.params.id,
      'calendar_entry',
      calId,
      startAt,
      Boolean(allDay),
      cleanParticipants,
      reminders
    );
    if (!remRes.ok) {
      res.status(400).json({ error: remRes.error });
      return;
    }
  }

  await db.prepare(
    `INSERT INTO calendar_entries (id, event_id, entry_type, title, start_at, end_at, all_day, description, meeting_url, location_text, maps_url, participants, invited_people, created_by_id, row_version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    calId,
    req.params.id,
    entryType && ['reunion', 'visita', 'degustacion', 'otro'].includes(entryType) ? entryType : 'reunion',
    title.trim().slice(0, 200),
    startAt,
    allDay ? '' : endAt || '',
    allDay ? 1 : 0,
    (description || '').trim().slice(0, 2000),
    (meetingUrl || '').trim().slice(0, 500),
    (locationText || '').trim().slice(0, 300),
    (mapsUrl || '').trim().slice(0, 500),
    cleanParticipants,
    (invitedPeople || '').trim().slice(0, 500),
    req.user!.id,
    nowIso()
  );

  res.status(201).json({ id: calId, rowVersion: 1 });
});

app.patch('/api/events/:id/calendar/:entryId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const existing = await db
    .prepare(`SELECT * FROM calendar_entries WHERE id = ? AND event_id = ? AND deleted_at IS NULL `)
    .get(req.params.entryId, req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Elemento de agenda no encontrado.' });
    return;
  }
  const {
    entryType,
    title,
    startAt,
    endAt,
    allDay,
    description,
    meetingUrl,
    locationText,
    mapsUrl,
    participants,
    invitedPeople,
    reminders,
    rowVersion,
  } = req.body as {
    entryType?: 'reunion' | 'visita' | 'degustacion' | 'otro';
    title?: string;
    startAt?: string;
    endAt?: string;
    allDay?: boolean;
    description?: string;
    meetingUrl?: string;
    locationText?: string;
    mapsUrl?: string;
    participants?: 'couple' | 'planner' | 'both';
    invitedPeople?: string;
    reminders?: { ruleType: ReminderRuleType; customAt?: string }[];
    rowVersion?: number;
  };
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion(rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Esta cita fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }
  const nextStart = startAt !== undefined ? startAt : (existing.start_at as string);
  const nextAllDay = allDay !== undefined ? Boolean(allDay) : existing.all_day === 1;
  const nextEnd = nextAllDay ? '' : endAt !== undefined ? endAt : (existing.end_at as string);
  if (nextEnd && nextEnd < nextStart) {
    res.status(400).json({ error: 'El horario de finalización no puede ser anterior al de inicio.' });
    return;
  }
  if ((meetingUrl && !isValidHttpUrl(meetingUrl)) || (mapsUrl && !isValidHttpUrl(mapsUrl))) {
    res.status(400).json({ error: 'Los enlaces deben ser URLs válidas.' });
    return;
  }
  const nextParticipants =
    participants === 'couple' || participants === 'planner' || participants === 'both'
      ? participants
      : (existing.participants as 'couple' | 'planner' | 'both');

  const updParams: DbParamValue[] = [
    entryType || (existing.entry_type as string),
    title !== undefined ? title.trim().slice(0, 200) : (existing.title as string),
    nextStart,
    nextEnd,
    nextAllDay ? 1 : 0,
    description !== undefined ? description.trim().slice(0, 2000) : (existing.description as string),
    meetingUrl !== undefined ? meetingUrl.trim().slice(0, 500) : (existing.meeting_url as string),
    locationText !== undefined ? locationText.trim().slice(0, 300) : (existing.location_text as string),
    mapsUrl !== undefined ? mapsUrl.trim().slice(0, 500) : (existing.maps_url as string),
    nextParticipants,
    invitedPeople !== undefined ? invitedPeople.trim().slice(0, 500) : ((existing.invited_people as string) || ''),
    nowIso(),
    req.params.entryId,
    req.params.id,
  ];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);

  const upd = await db.prepare(
    `UPDATE calendar_entries SET entry_type = ?, title = ?, start_at = ?, end_at = ?, all_day = ?, description = ?, meeting_url = ?, location_text = ?, maps_url = ?, participants = ?, invited_people = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND event_id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM calendar_entries WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.entryId, req.params.id) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Esta cita fue modificada en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  if (reminders !== undefined) {
    const remRes = await scheduleRemindersForTarget(
      req.params.id,
      'calendar_entry',
      req.params.entryId,
      nextStart,
      nextAllDay,
      nextParticipants,
      reminders
    );
    if (!remRes.ok) {
      res.status(400).json({ error: remRes.error });
      return;
    }
  }

  const updatedEntry = await db
    .prepare(`SELECT * FROM calendar_entries WHERE id = ? AND event_id = ?`)
    .get(req.params.entryId, req.params.id) as Record<string, unknown> | undefined;
  const nextRowVersion = Number(updatedEntry?.row_version ?? currentVersion + 1);

  await recordChangeHistory({
    tableName: 'calendar_entries',
    recordId: req.params.entryId,
    eventId: req.params.id,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing,
    after: updatedEntry || null,
    rowVersion: nextRowVersion,
  });

  res.json({ ok: true, rowVersion: nextRowVersion });
});

app.delete('/api/events/:id/calendar/:entryId', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const access = await checkEventAccess(req.user!, req.params.id);
  if (!access.allowed || !access.canEdit) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    const calRow = await tx
      .prepare(`SELECT * FROM calendar_entries WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
      .get(req.params.entryId, req.params.id) as Record<string, unknown> | undefined;
    if (calRow) {
      await archiveRecordBeforeDelete(
        {
          tableName: 'calendar_entries',
          recordId: req.params.entryId,
          eventId: req.params.id,
          label: String(calRow.title || ''),
          row: calRow,
          actorId: req.user!.id,
          actorName: req.user!.displayName,
        },
        tx
      );
    }
    await cancelTargetReminders('calendar_entry', req.params.entryId, tx);
    await tx.removeRecord({
      table: 'calendar_entries',
      whereSql: 'id = ? AND event_id = ?',
      whereParams: [req.params.entryId, req.params.id],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  res.json({ ok: true });
});

app.get('/api/notifications', requireAuth, async (req: AuthedRequest, res) => {
  const rows = await db
    .prepare(
      `SELECT n.*, COALESCE(e.name, '') as event_name
       FROM notifications n
       LEFT JOIN events e ON e.id = n.event_id
       WHERE n.recipient_user_id = ?
       ORDER BY n.created_at DESC
       LIMIT 100`
    )
    .all(req.user!.id) as Record<string, unknown>[];

  res.json(
    rows.map((r) => ({
      id: r.id,
      eventId: (r.event_id as string | null) || null,
      eventName: (r.event_name as string) || '',
      title: r.title,
      body: r.body,
      targetSection: r.target_section,
      linkId: (r.link_id as string) || '',
      readAt: r.read_at || null,
      createdAt: r.created_at,
    }))
  );
});

app.post('/api/notifications/:id/read', requireAuth, async (req: AuthedRequest, res) => {
  await db.prepare(`UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_user_id = ?`).run(
    nowIso(),
    req.params.id,
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, async (req: AuthedRequest, res) => {
  await db.prepare(`UPDATE notifications SET read_at = ? WHERE recipient_user_id = ? AND read_at IS NULL`).run(
    nowIso(),
    req.user!.id
  );
  res.json({ ok: true });
});

// =======================
// PANEL DE EJECUTIVAS — LÍNEA DE TIEMPO COMERCIAL
// =======================
const VALID_DEAL_STAGES = [
  'primer_contacto',
  'reunion_inicial',
  'visita_salon',
  'propuesta',
  'reserva',
  'cierre',
] as const;
const VALID_DEAL_STATUSES = ['activo', 'cerrado', 'descartado'] as const;

async function mapExecutiveDealRow(d: Record<string, unknown>) {
  const notes = await db
    .prepare(
      `SELECT id, deal_id, stage, content, author_id, author_name, created_at
       FROM executive_deal_notes
       WHERE deal_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`
    )
    .all(d.id as string) as Record<string, unknown>[];

  return {
    id: d.id as string,
    clientNames: (d.client_names as string) || '',
    phone: (d.phone as string) || '',
    email: (d.email as string) || '',
    venueId: (d.venue_id as string) || '',
    venueName: (d.venue_name as string) || '',
    venueArea: (d.venue_area as string) || '',
    venueColor: (d.venue_color as string) || '#6B7B65',
    venueMapsUrl: (d.venue_maps_url as string) || '',
    tentativeDate: (d.tentative_date as string) || '',
    pax: (d.pax as string) || '',
    currentStage: (d.current_stage as string) || 'primer_contacto',
    assignedExecutiveId: (d.assigned_executive_id as string) || null,
    assignedExecutiveName: (d.assigned_executive_name as string) || '',
    linkedVisitId: (d.linked_visit_id as string) || null,
    status: (d.status as string) || 'activo',
    rowVersion: Number(d.row_version ?? 1) || 1,
    createdAt: (d.created_at as string) || '',
    updatedAt: (d.updated_at as string) || '',
    notes: notes.map((n) => ({
      id: n.id as string,
      dealId: n.deal_id as string,
      stage: n.stage as string,
      content: n.content as string,
      authorId: n.author_id as string,
      authorName: n.author_name as string,
      createdAt: n.created_at as string,
    })),
  };
}

app.get('/api/executive-deals', requireAuth, requireManagement, async (_req: AuthedRequest, res) => {
  const rows = await db
    .prepare(
      `SELECT ed.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM executive_deals ed
       LEFT JOIN venues v ON v.id = ed.venue_id WHERE ed.deleted_at IS NULL ORDER BY CASE WHEN ed.status = 'activo' THEN 0 WHEN ed.status = 'cerrado' THEN 1 ELSE 2 END ASC, ed.updated_at DESC`
    )
    .all() as Record<string, unknown>[];
  res.json(await Promise.all(rows.map(mapExecutiveDealRow)));
});

app.post('/api/executive-deals', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const {
    clientNames,
    phone,
    email,
    venueId,
    venueArea,
    tentativeDate,
    pax,
    currentStage,
    assignedExecutiveId,
    assignedExecutiveName,
    linkedVisitId,
    initialNote,
  } = req.body as Record<string, string | undefined>;

  if (!clientNames || !clientNames.trim()) {
    res.status(400).json({ error: 'Indicá el nombre de los novios o cliente.' });
    return;
  }

  let resolvedVenueId: string | null = null;
  let resolvedVenueName = '';
  if (venueId && venueId.trim()) {
    const v = await db.prepare(`SELECT id, name FROM venues WHERE id = ?`).get(venueId.trim()) as
      | { id: string; name: string }
      | undefined;
    if (v) {
      resolvedVenueId = v.id;
      resolvedVenueName = v.name;
    }
  }

  let resolvedExecId: string | null = assignedExecutiveId?.trim() || null;
  let resolvedExecName = (assignedExecutiveName || '').trim();
  if (resolvedExecId) {
    const u = await db.prepare(`SELECT id, display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(resolvedExecId) as
      | { id: string; display_name: string }
      | undefined;
    if (u) {
      resolvedExecName = resolvedExecName || u.display_name;
    } else {
      resolvedExecId = null;
    }
  }
  if (!resolvedExecName) {
    resolvedExecId = user.id;
    resolvedExecName = user.displayName;
  }

  const cleanStage =
    currentStage && (VALID_DEAL_STAGES as readonly string[]).includes(currentStage)
      ? currentStage
      : 'primer_contacto';

  let cleanVisitId: string | null = null;
  if (linkedVisitId && linkedVisitId.trim()) {
    const vis = await db.prepare(`SELECT id FROM venue_visits WHERE id = ? AND deleted_at IS NULL `).get(linkedVisitId.trim()) as
      | { id: string }
      | undefined;
    if (vis) cleanVisitId = vis.id;
  }

  const dealId = `deal_${crypto.randomUUID()}`;
  const now = nowIso();
  const status = cleanStage === 'cierre' ? 'cerrado' : 'activo';

  await db.prepare(
    `INSERT INTO executive_deals (
      id, client_names, phone, email, venue_id, venue_name, venue_area,
      tentative_date, pax, current_stage, assigned_executive_id, assigned_executive_name,
      linked_visit_id, status, created_by_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    dealId,
    clientNames.trim().slice(0, 200),
    (phone || '').trim().slice(0, 60),
    (email || '').trim().slice(0, 150),
    resolvedVenueId,
    resolvedVenueName,
    (venueArea || '').trim().slice(0, 100),
    (tentativeDate || '').trim().slice(0, 80),
    (pax || '').trim().slice(0, 40),
    cleanStage,
    resolvedExecId,
    resolvedExecName.slice(0, 120),
    cleanVisitId,
    status,
    user.id,
    now,
    now
  );

  if (initialNote && initialNote.trim()) {
    await db.prepare(
      `INSERT INTO executive_deal_notes (id, deal_id, stage, content, author_id, author_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `dn_${crypto.randomUUID()}`,
      dealId,
      cleanStage,
      initialNote.trim().slice(0, 2000),
      user.id,
      user.displayName,
      now
    );
  }

  broadcastWsToStaff({ type: 'deals_updated', dealId }, { excludeUserId: user.id, roles: ['admin', 'executive'] });
  const created = await db
    .prepare(
      `SELECT ed.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM executive_deals ed LEFT JOIN venues v ON v.id = ed.venue_id
       WHERE ed.id = ? AND ed.deleted_at IS NULL `
    )
    .get(dealId) as Record<string, unknown>;
  res.status(201).json(await mapExecutiveDealRow(created));
});

app.patch('/api/executive-deals/:dealId', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db.prepare(`SELECT * FROM executive_deals WHERE id = ? AND deleted_at IS NULL `).get(req.params.dealId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Seguimiento no encontrado.' });
    return;
  }
  const body = req.body as Record<string, string | undefined>;
  const currentVersion = Number(existing.row_version ?? 1) || 1;
  const expectedVersion = parseExpectedRowVersion((req.body as Record<string, unknown>)?.rowVersion);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Este seguimiento comercial fue modificado en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: currentVersion,
    });
    return;
  }

  const nextClientNames =
    body.clientNames !== undefined ? body.clientNames.trim() : (existing.client_names as string);
  if (!nextClientNames) {
    res.status(400).json({ error: 'El nombre de los novios o cliente es obligatorio.' });
    return;
  }

  let nextVenueId = existing.venue_id as string | null;
  let nextVenueName = existing.venue_name as string;
  if (body.venueId !== undefined) {
    if (body.venueId.trim()) {
      const v = await db.prepare(`SELECT id, name FROM venues WHERE id = ?`).get(body.venueId.trim()) as
        | { id: string; name: string }
        | undefined;
      if (v) {
        nextVenueId = v.id;
        nextVenueName = v.name;
      }
    } else {
      nextVenueId = null;
      nextVenueName = '';
    }
  }

  let nextExecId = existing.assigned_executive_id as string | null;
  let nextExecName = existing.assigned_executive_name as string;
  if (body.assignedExecutiveId !== undefined) {
    if (body.assignedExecutiveId.trim()) {
      const u = await db.prepare(`SELECT id, display_name FROM users WHERE id = ? AND deleted_at IS NULL `).get(body.assignedExecutiveId.trim()) as
        | { id: string; display_name: string }
        | undefined;
      if (u) {
        nextExecId = u.id;
        nextExecName = body.assignedExecutiveName !== undefined ? body.assignedExecutiveName.trim() : u.display_name;
      }
    } else {
      nextExecId = null;
    }
  }
  if (body.assignedExecutiveName !== undefined) {
    nextExecName = body.assignedExecutiveName.trim();
  }

  const nextStage =
    body.currentStage && (VALID_DEAL_STAGES as readonly string[]).includes(body.currentStage)
      ? body.currentStage
      : (existing.current_stage as string);
  const nextStatus =
    body.status && (VALID_DEAL_STATUSES as readonly string[]).includes(body.status)
      ? body.status
      : nextStage === 'cierre'
        ? 'cerrado'
        : (existing.status as string);

  const updParams: DbParamValue[] = [
    nextClientNames.slice(0, 200),
    body.phone !== undefined ? body.phone.trim().slice(0, 60) : (existing.phone as string),
    body.email !== undefined ? body.email.trim().slice(0, 150) : (existing.email as string),
    nextVenueId,
    nextVenueName,
    body.venueArea !== undefined ? body.venueArea.trim().slice(0, 100) : (existing.venue_area as string),
    body.tentativeDate !== undefined ? body.tentativeDate.trim().slice(0, 80) : (existing.tentative_date as string),
    body.pax !== undefined ? body.pax.trim().slice(0, 40) : (existing.pax as string),
    nextStage,
    nextExecId,
    nextExecName.slice(0, 120),
    nextStatus,
    nowIso(),
    req.params.dealId,
  ];
  if (expectedVersion !== undefined) updParams.push(expectedVersion);

  const upd = await db.prepare(
    `UPDATE executive_deals SET
      client_names = ?, phone = ?, email = ?, venue_id = ?, venue_name = ?, venue_area = ?,
      tentative_date = ?, pax = ?, current_stage = ?, assigned_executive_id = ?, assigned_executive_name = ?,
      status = ?, row_version = COALESCE(row_version, 1) + 1, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL${expectedVersion !== undefined ? ' AND COALESCE(row_version, 1) = ?' : ''}`
  ).run(...updParams);

  if (upd.changes === 0) {
    const latest = await db
      .prepare(`SELECT row_version FROM executive_deals WHERE id = ? AND deleted_at IS NULL`)
      .get(req.params.dealId) as { row_version?: number } | undefined;
    res.status(409).json({
      error: 'Este seguimiento comercial fue modificado en otra sesión. Actualizá antes de guardar.',
      currentRowVersion: latest ? Number(latest.row_version ?? currentVersion) : currentVersion,
    });
    return;
  }

  broadcastWsToStaff(
    { type: 'deals_updated', dealId: req.params.dealId },
    { excludeUserId: req.user!.id, roles: ['admin', 'executive'] }
  );
  const updated = await db
    .prepare(
      `SELECT ed.*, v.color as venue_color, v.maps_url as venue_maps_url
       FROM executive_deals ed LEFT JOIN venues v ON v.id = ed.venue_id
       WHERE ed.id = ? AND ed.deleted_at IS NULL `
    )
    .get(req.params.dealId) as Record<string, unknown>;

  await recordChangeHistory({
    tableName: 'executive_deals',
    recordId: req.params.dealId,
    eventId: null,
    action: 'update',
    actorId: req.user!.id,
    actorName: req.user!.displayName,
    before: existing,
    after: updated,
    rowVersion: Number(updated?.row_version ?? currentVersion + 1),
  });

  res.json(await mapExecutiveDealRow(updated));
});

app.delete('/api/executive-deals/:dealId', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db
    .prepare(`SELECT * FROM executive_deals WHERE id = ? AND deleted_at IS NULL `)
    .get(req.params.dealId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Seguimiento no encontrado.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'executive_deals',
        recordId: req.params.dealId,
        eventId: null,
        label: String(existing.client_names || ''),
        row: existing,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'executive_deals',
      whereSql: 'id = ?',
      whereParams: [req.params.dealId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
  });
  broadcastWsToStaff(
    { type: 'deals_updated', dealId: req.params.dealId },
    { excludeUserId: req.user!.id, roles: ['admin', 'executive'] }
  );
  res.json({ ok: true });
});

app.post('/api/executive-deals/:dealId/notes', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db.prepare(`SELECT id, current_stage FROM executive_deals WHERE id = ? AND deleted_at IS NULL `).get(req.params.dealId) as
    | { id: string; current_stage: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Seguimiento no encontrado.' });
    return;
  }
  const { stage, content } = req.body as { stage?: string; content?: string };
  if (!content || !content.trim()) {
    res.status(400).json({ error: 'Escribí una anotación para guardar.' });
    return;
  }
  const cleanStage =
    stage && (VALID_DEAL_STAGES as readonly string[]).includes(stage)
      ? stage
      : existing.current_stage;

  const noteId = `dn_${crypto.randomUUID()}`;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO executive_deal_notes (id, deal_id, stage, content, author_id, author_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(noteId, req.params.dealId, cleanStage, content.trim().slice(0, 2000), req.user!.id, req.user!.displayName, now);
  await db.prepare(`UPDATE executive_deals SET updated_at = ? WHERE id = ?`).run(now, req.params.dealId);

  broadcastWsToStaff(
    { type: 'deals_updated', dealId: req.params.dealId },
    { excludeUserId: req.user!.id, roles: ['admin', 'executive'] }
  );
  res.status(201).json({
    id: noteId,
    dealId: req.params.dealId,
    stage: cleanStage,
    content: content.trim().slice(0, 2000),
    authorId: req.user!.id,
    authorName: req.user!.displayName,
    createdAt: now,
  });
});

app.delete('/api/executive-deals/:dealId/notes/:noteId', requireAuth, requireManagement, async (req: AuthedRequest, res) => {
  const existing = await db
    .prepare(`SELECT * FROM executive_deal_notes WHERE id = ? AND deal_id = ? AND deleted_at IS NULL `)
    .get(req.params.noteId, req.params.dealId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Nota no encontrada.' });
    return;
  }
  await db.withTransaction(async (tx) => {
    await archiveRecordBeforeDelete(
      {
        tableName: 'executive_deal_notes',
        recordId: req.params.noteId,
        eventId: null,
        label: String(existing.content || '').slice(0, 80),
        row: existing,
        actorId: req.user!.id,
        actorName: req.user!.displayName,
      },
      tx
    );
    await tx.removeRecord({
      table: 'executive_deal_notes',
      whereSql: 'id = ? AND deal_id = ?',
      whereParams: [req.params.noteId, req.params.dealId],
      actorId: req.user!.id,
      actorName: req.user!.displayName,
    });
    await tx.prepare(`UPDATE executive_deals SET updated_at = ? WHERE id = ?`).run(nowIso(), req.params.dealId);
  });
  broadcastWsToStaff(
    { type: 'deals_updated', dealId: req.params.dealId },
    { excludeUserId: req.user!.id, roles: ['admin', 'executive'] }
  );
  res.json({ ok: true });
});

// =======================
// SUGERENCIAS DE MEJORAS (CHAT STAFF + NOTIFICACIONES)
// =======================
app.get('/api/suggestions', requireAuth, requireStaff, async (_req: AuthedRequest, res) => {
  const rows = await db
    .prepare(
      `SELECT id, author_id, author_name, author_role, author_color, is_planner_manager, content, created_at
       FROM improvement_suggestions
       ORDER BY created_at ASC
       LIMIT 200`
    )
    .all() as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: r.id as string,
      authorId: r.author_id as string,
      authorName: r.author_name as string,
      authorRole: r.author_role as string,
      authorColor: (r.author_color as string) || '#6B7B65',
      isPlannerManager: Number(r.is_planner_manager) === 1,
      content: r.content as string,
      createdAt: r.created_at as string,
    }))
  );
});

app.post('/api/suggestions', requireAuth, requireStaff, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const { content } = req.body as { content?: string };
  if (!content || !content.trim()) {
    res.status(400).json({ error: 'Escribí un mensaje antes de enviar.' });
    return;
  }
  const cleanContent = content.trim().slice(0, 2000);
  const id = `sug_${crypto.randomUUID()}`;
  const createdAt = nowIso();

  await db.prepare(
    `INSERT INTO improvement_suggestions (id, author_id, author_name, author_role, author_color, is_planner_manager, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    user.id,
    user.displayName,
    user.role,
    user.plannerColor || '#6B7B65',
    user.isPlannerManager ? 1 : 0,
    cleanContent,
    createdAt
  );

  const message = {
    id,
    authorId: user.id,
    authorName: user.displayName,
    authorRole: user.role,
    authorColor: user.plannerColor || '#6B7B65',
    isPlannerManager: Boolean(user.isPlannerManager),
    content: cleanContent,
    createdAt,
  };

  broadcastWsToStaff({ type: 'suggestion_message', message });

  const otherStaff = await db
    .prepare(
      `SELECT id FROM users
       WHERE active = 1 AND role IN ('admin', 'planner', 'executive') AND id != ? AND deleted_at IS NULL `
    )
    .all(user.id) as { id: string }[];

  for (const s of otherStaff) {
    await createAndPushNotification({
      recipientUserId: s.id,
      eventId: null,
      title: `Sugerencia de mejora · ${user.displayName}`,
      body: cleanContent.slice(0, 150),
      targetSection: 'sugerencias',
      linkId: id,
    });
  }

  res.status(201).json(message);
});

// =======================
// PUBLIC INVITATION & RSVP EXPERIENCE (NO LOGIN)
// =======================
app.get('/api/public/event/:code', async (req, res) => {
  const ev = await db
    .prepare(
      `SELECT id, code, name, partner1_name, partner2_name, event_type, custom_event_type, start_at, end_at,
              venue_id, venue_name, venue_area, location_text, invitation_file_id, invitation_after_file_id,
              invitation_time_a_comer, invitation_time_despues,
              invitation_form_text_a_comer, invitation_form_text_despues
       FROM events WHERE lower(code) = lower(?) AND deleted_at IS NULL `
    )
    .get(req.params.code) as Record<string, unknown> | undefined;

  if (!ev) {
    res.status(404).json({ error: 'Invitación no encontrada.' });
    return;
  }

  let prefillGuest: {
    lastName: string;
    firstName: string;
    email: string;
    ageGroup: string;
    guestSegment: string;
    allowedCompanions: number;
    rsvpStatus: string;
    diet: string;
    celiacMode: string;
    dietOther: string;
    comment: string;
  } | null = null;

  const invToken = typeof req.query.inv === 'string' ? req.query.inv.trim() : '';
  const payloadToken = typeof req.query.g === 'string' ? req.query.g.trim() : '';
  let matchedRow: Record<string, unknown> | undefined;

  if (invToken) {
    matchedRow = await db
      .prepare(
        `SELECT last_name, first_name, email, age_group, guest_segment, allowed_companions, rsvp_status, diet, celiac_mode, diet_other, comment
         FROM guests WHERE event_id = ? AND invite_token = ? AND deleted_at IS NULL `
      )
      .get(ev.id as string, invToken) as Record<string, unknown> | undefined;
  }

  const verifiedPayload = payloadToken
    ? verifyGuestInvitePayload(payloadToken, ev.code as string)
    : null;

  if (!matchedRow && verifiedPayload) {
    const norm = normalizePersonName(verifiedPayload.lastName, verifiedPayload.firstName);
    matchedRow = await db
      .prepare(
        `SELECT last_name, first_name, email, age_group, guest_segment, allowed_companions, rsvp_status, diet, celiac_mode, diet_other, comment
         FROM guests WHERE event_id = ? AND normalized_name = ? AND deleted_at IS NULL LIMIT 1`
      )
      .get(ev.id as string, norm) as Record<string, unknown> | undefined;
  }

  if (matchedRow) {
    prefillGuest = {
      lastName: matchedRow.last_name as string,
      firstName: matchedRow.first_name as string,
      email: (matchedRow.email as string) || verifiedPayload?.email || '',
      ageGroup: (matchedRow.age_group as string) || 'adulto',
      guestSegment: (matchedRow.guest_segment as string) || 'a_comer',
      allowedCompanions: Number(matchedRow.allowed_companions) || 0,
      rsvpStatus: (matchedRow.rsvp_status as string) || 'pending',
      diet: (matchedRow.diet as string) || 'none',
      celiacMode: (matchedRow.celiac_mode as string) || '',
      dietOther: (matchedRow.diet_other as string) || '',
      comment: (matchedRow.comment as string) || '',
    };
  } else if (verifiedPayload) {
    prefillGuest = {
      lastName: verifiedPayload.lastName,
      firstName: verifiedPayload.firstName,
      email: verifiedPayload.email,
      ageGroup: verifiedPayload.ageGroup,
      guestSegment: verifiedPayload.guestSegment,
      allowedCompanions: 0,
      rsvpStatus: 'pending',
      diet: 'none',
      celiacMode: '',
      dietOther: '',
      comment: '',
    };
  }

  const querySeg = typeof req.query.segment === 'string' ? req.query.segment : '';
  const invitationSegment: 'a_comer' | 'despues_de_comer' = prefillGuest
    ? prefillGuest.guestSegment === 'despues_de_comer'
      ? 'despues_de_comer'
      : 'a_comer'
    : querySeg === 'despues_de_comer'
    ? 'despues_de_comer'
    : 'a_comer';

  const activeFileId =
    invitationSegment === 'despues_de_comer'
      ? (ev.invitation_after_file_id as string | null)
      : (ev.invitation_file_id as string | null);

  let fileMeta: { mime_type: string; original_name: string } | undefined;
  if (activeFileId) {
    fileMeta = await db
      .prepare(`SELECT mime_type, original_name FROM uploaded_files WHERE id = ? AND deleted_at IS NULL `)
      .get(activeFileId) as { mime_type: string; original_name: string } | undefined;
  }

  const startAtStr = (ev.start_at as string) || '';
  const defaultEventTime = startAtStr.includes('T') ? startAtStr.split('T')[1].slice(0, 5) : '';
  const invitationTime =
    invitationSegment === 'despues_de_comer'
      ? (ev.invitation_time_despues as string) || ''
      : (ev.invitation_time_a_comer as string) || defaultEventTime;

  const invitationFormText =
    invitationSegment === 'despues_de_comer'
      ? (ev.invitation_form_text_despues as string) || ''
      : (ev.invitation_form_text_a_comer as string) || '';

  const publicVenue = ev.venue_id
    ? (await db.prepare(`SELECT maps_url FROM venues WHERE id = ?`).get(ev.venue_id as string) as
        | { maps_url: string }
        | undefined)
    : ev.venue_name
    ? (await db
        .prepare(`SELECT maps_url FROM venues WHERE lower(name) = lower(?)`)
        .get(ev.venue_name as string) as { maps_url: string } | undefined)
    : undefined;

  // Strictly returns ONLY public event metadata (+ optional single tokenized prefill) — never guest lists or user IDs!
  res.json({
    id: ev.id,
    code: ev.code,
    name: ev.name,
    partner1Name: ev.partner1_name,
    partner2Name: ev.partner2_name,
    eventType: ev.event_type,
    customEventType: ev.custom_event_type,
    startAt: ev.start_at,
    endAt: ev.end_at,
    venueName: ev.venue_name,
    venueArea: ev.venue_area,
    locationText: ev.location_text,
    venueMapsUrl: publicVenue?.maps_url || '',
    invitationSegment,
    invitationTime,
    invitationFormText,
    hasInvitationFile: Boolean(activeFileId && fileMeta),
    invitationMime: fileMeta?.mime_type || null,
    invitationName: fileMeta?.original_name || null,
    prefillGuest,
  });
});

app.get('/api/public/invitation/:code/file', async (req, res) => {
  const ev = await db
    .prepare(
      `SELECT invitation_file_id, invitation_after_file_id FROM events WHERE lower(code) = lower(?) AND deleted_at IS NULL `
    )
    .get(req.params.code) as
    | { invitation_file_id: string | null; invitation_after_file_id: string | null }
    | undefined;
  const segment = req.query.segment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer';
  const targetFileId =
    segment === 'despues_de_comer' ? ev?.invitation_after_file_id : ev?.invitation_file_id;
  if (!ev || !targetFileId) {
    res.status(404).json({ error: 'Sin archivo de invitación.' });
    return;
  }
  const f = await db
    .prepare(
      `SELECT storage_path, mime_type, original_name, size_bytes, storage_backend, storage_bucket, object_generation, sha256_checksum
       FROM uploaded_files
       WHERE id = ? AND category = 'invitation' AND deleted_at IS NULL `
    )
    .get(targetFileId) as
    | {
        storage_path: string;
        mime_type: string;
        original_name: string;
        size_bytes: number;
        storage_backend: string;
        storage_bucket: string;
        object_generation: string;
        sha256_checksum: string;
      }
    | undefined;
  if (!f) {
    res.status(404).json({ error: 'Archivo no disponible.' });
    return;
  }
  let buffer: Buffer | null = null;
  try {
    buffer = await getStorageProvider().getObject(f.storage_path, {
      expectedBackend:
        f.storage_backend === 'gcs' || f.storage_backend === 'local' ? f.storage_backend : undefined,
      expectedBucket: f.storage_bucket || undefined,
      expectedGeneration: f.object_generation || undefined,
      expectedSha256: f.sha256_checksum || undefined,
      expectedSizeBytes: Number(f.size_bytes || 0) || undefined,
    });
  } catch (storageErr) {
    if (storageErr instanceof StorageIntegrityError) {
      res.status(409).json({ error: storageErr.message, code: storageErr.code });
      return;
    }
    console.error('[Storage] Error al leer archivo de invitación pública:', storageErr);
    res.status(503).json({ error: 'Archivo temporalmente no disponible.' });
    return;
  }
  if (!buffer) {
    res.status(404).json({ error: 'Archivo no disponible.' });
    return;
  }
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.original_name)}"`);
  res.send(buffer);
});

interface RsvpPersonInput {
  lastName: string;
  firstName: string;
  diet: 'none' | 'celiac' | 'vegetarian' | 'vegan' | 'other';
  celiacMode?: 'sealed' | 'adapted' | '';
  dietOther?: string;
  email: string;
  ageGroup?: 'adulto' | 'adolescente' | 'menor';
  relation?: string;
  relationOther?: string;
}

app.post('/api/public/rsvp/:code', async (req, res) => {
  const ev = await db
    .prepare(`SELECT id, code, name, planner_id FROM events WHERE lower(code) = lower(?) AND deleted_at IS NULL `)
    .get(req.params.code) as
    | { id: string; code: string; name: string; planner_id: string | null }
    | undefined;
  if (!ev) {
    res.status(404).json({ error: 'Evento no encontrado.' });
    return;
  }

  const { primary, attending, companions, comment, inviteToken, invitePayloadToken } = req.body as {
    primary?: RsvpPersonInput;
    attending?: boolean;
    companions?: RsvpPersonInput[];
    comment?: string;
    inviteToken?: string;
    invitePayloadToken?: string;
  };

  if (!primary?.lastName?.trim() || !primary?.firstName?.trim()) {
    res.status(400).json({ error: 'Completá apellido y nombre.' });
    return;
  }
  if (primary.lastName.trim().length > 150 || primary.firstName.trim().length > 150) {
    res.status(400).json({ error: 'Apellido y nombre no pueden superar los 150 caracteres.' });
    return;
  }
  if (primary.email?.trim() && !isValidEmail(primary.email)) {
    res.status(400).json({ error: 'Ingresá un email de contacto válido.' });
    return;
  }

  const cleanInviteToken = typeof inviteToken === 'string' ? inviteToken.trim() : '';
  const cleanPayloadToken = typeof invitePayloadToken === 'string' ? invitePayloadToken.trim() : '';

  type GuestLookupRow = {
    id: string;
    last_name: string;
    first_name: string;
    normalized_name: string;
    invite_token: string;
    guest_segment: string;
    age_group: string;
    allowed_companions: number;
  };

  // Indexed lookup by unique invite token (strongest authorization)
  const tokenizedPrimary = cleanInviteToken
    ? (await db
        .prepare(
          `SELECT id, last_name, first_name, normalized_name, invite_token, guest_segment, age_group, allowed_companions
           FROM guests WHERE event_id = ? AND invite_token = ? AND deleted_at IS NULL LIMIT 1`
        )
        .get(ev.id, cleanInviteToken) as GuestLookupRow | undefined)
    : undefined;

  // Cryptographically signed payload fallback
  const verifiedPayload =
    !tokenizedPrimary && cleanPayloadToken
      ? verifyGuestInvitePayload(cleanPayloadToken, ev.code)
      : null;

  // If a signed payload is present, only bind to an existing row if it matches uniquely (no homonym ambiguity)
  let signedPrimary: GuestLookupRow | undefined;
  if (!tokenizedPrimary && verifiedPayload) {
    const signedNorm = normalizePersonName(verifiedPayload.lastName, verifiedPayload.firstName);
    const signedMatches = await db
      .prepare(
        `SELECT id, last_name, first_name, normalized_name, invite_token, guest_segment, age_group, allowed_companions
         FROM guests WHERE event_id = ? AND normalized_name = ? AND deleted_at IS NULL LIMIT 2`
      )
      .all(ev.id, signedNorm) as GuestLookupRow[];
    if (signedMatches.length === 1) {
      signedPrimary = signedMatches[0];
    }
  }

  const authorizedPrimary = tokenizedPrimary || signedPrimary;

  const inheritedSegment: 'a_comer' | 'despues_de_comer' = authorizedPrimary
    ? authorizedPrimary.guest_segment === 'despues_de_comer'
      ? 'despues_de_comer'
      : 'a_comer'
    : verifiedPayload?.guestSegment === 'despues_de_comer'
    ? 'despues_de_comer'
    : 'a_comer';

  const isAttending = Boolean(attending);
  if (isAttending && inheritedSegment !== 'despues_de_comer') {
    if (!['none', 'celiac', 'vegetarian', 'vegan', 'other'].includes(primary.diet)) {
      res.status(400).json({ error: 'Seleccioná una opción de restricción alimentaria.' });
      return;
    }
    if (primary.diet === 'celiac' && primary.celiacMode !== 'sealed' && primary.celiacMode !== 'adapted') {
      res.status(400).json({ error: 'Para celiaquía debés elegir Menú sellado o Menú adaptado.' });
      return;
    }
    if (primary.diet === 'other' && !primary.dietOther?.trim()) {
      res.status(400).json({ error: 'Aclaración obligatoria cuando elegís "Otro" en restricción alimentaria.' });
      return;
    }
  }

  const safeCompanions = isAttending && Array.isArray(companions) ? companions : [];
  if (safeCompanions.length > 20) {
    res.status(400).json({ error: 'Se excedió el máximo de acompañantes permitido por envío.' });
    return;
  }

  for (let i = 0; i < safeCompanions.length; i++) {
    const c = safeCompanions[i];
    if (!c.lastName?.trim() || !c.firstName?.trim()) {
      res.status(400).json({ error: `Completá apellido y nombre del acompañante ${i + 1}.` });
      return;
    }
    if (c.lastName.trim().length > 150 || c.firstName.trim().length > 150) {
      res.status(400).json({ error: `El nombre del acompañante ${i + 1} supera los 150 caracteres.` });
      return;
    }
    if (!c.email?.trim() || !isValidEmail(c.email)) {
      res.status(400).json({ error: `Ingresá un email válido para el acompañante ${i + 1} (puede ser compartido).` });
      return;
    }
    if (c.diet === 'celiac' && c.celiacMode !== 'sealed' && c.celiacMode !== 'adapted') {
      res.status(400).json({ error: `Elegí menú sellado o adaptado para el acompañante ${i + 1}.` });
      return;
    }
    if (c.diet === 'other' && !c.dietOther?.trim()) {
      res.status(400).json({ error: `Aclaración de restricción obligatoria para el acompañante ${i + 1}.` });
      return;
    }
    if (!c.relation || !['Pareja', 'Familiar', 'Hijo/hija', 'Otro'].includes(c.relation)) {
      res.status(400).json({ error: `Elegí el vínculo del acompañante ${i + 1}.` });
      return;
    }
    if (c.relation === 'Otro' && !c.relationOther?.trim()) {
      res.status(400).json({ error: `Aclaración del vínculo obligatoria para el acompañante ${i + 1}.` });
      return;
    }
  }

  const now = nowIso();

  const effectivePrimary: RsvpPersonInput = authorizedPrimary
    ? {
        ...primary,
        lastName: authorizedPrimary.last_name,
        firstName: authorizedPrimary.first_name,
      }
    : verifiedPayload
    ? {
        ...primary,
        lastName: verifiedPayload.lastName,
        firstName: verifiedPayload.firstName,
      }
    : primary;

  const submissionId = `rsvp_${crypto.randomUUID()}`;
  let primaryId = '';
  let quotaError = '';

  class RsvpQuotaRollback extends Error {
    constructor(msg: string) {
      super(msg);
      this.name = 'RsvpQuotaRollback';
    }
  }

  try {
    await db.withTransaction(async (tx) => {
      const insertGuestRow = async (
        p: RsvpPersonInput,
        options: {
          isCompanion: boolean;
          primaryGuestId: string | null;
          status: 'confirmed' | 'declined';
          commentText: string;
          defaultSegment: 'a_comer' | 'despues_de_comer';
          possibleDuplicate: boolean;
        }
      ): Promise<string> => {
        const norm = normalizePersonName(p.lastName, p.firstName);
        const dietVal =
          options.status === 'declined' || options.defaultSegment === 'despues_de_comer'
            ? 'none'
            : p.diet || 'none';
        const celiacVal = dietVal === 'celiac' ? p.celiacMode || '' : '';
        const dietOtherVal = dietVal === 'other' ? (p.dietOther || '').trim().slice(0, 250) : '';
        const ageVal =
          p.ageGroup && ['adulto', 'adolescente', 'menor'].includes(p.ageGroup) ? p.ageGroup : 'adulto';
        const newId = `gst_${crypto.randomUUID()}`;
        await tx.prepare(
          `INSERT INTO guests (
            id, event_id, last_name, first_name, normalized_name, family_group,
            is_original_list, is_companion, primary_guest_id, companion_relation, companion_relation_other,
            rsvp_status, diet, celiac_mode, diet_other, email, comment, table_id, possible_duplicate,
            guest_segment, age_group, allowed_companions, whatsapp, invite_token, invitation_sent_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, '', ?, NULL, ?)`
        ).run(
          newId,
          ev.id,
          p.lastName.trim().slice(0, 150),
          p.firstName.trim().slice(0, 150),
          norm,
          options.isCompanion ? 1 : 0,
          options.primaryGuestId,
          options.isCompanion ? p.relation || '' : '',
          options.isCompanion ? (p.relationOther || '').trim().slice(0, 100) : '',
          options.status,
          dietVal,
          celiacVal,
          dietOtherVal,
          (p.email || '').trim().slice(0, 200),
          options.commentText,
          options.possibleDuplicate ? 1 : 0,
          options.defaultSegment,
          ageVal,
          generateInviteToken(),
          now
        );
        return newId;
      };

      const updateAuthorizedGuestRow = async (
        targetId: string,
        p: RsvpPersonInput,
        options: {
          isCompanion: boolean;
          primaryGuestId: string | null;
          status: 'confirmed' | 'declined';
          commentText: string;
          defaultSegment: 'a_comer' | 'despues_de_comer';
        }
      ): Promise<void> => {
        const norm = normalizePersonName(p.lastName, p.firstName);
        const dietVal =
          options.status === 'declined' || options.defaultSegment === 'despues_de_comer'
            ? 'none'
            : p.diet || 'none';
        const celiacVal = dietVal === 'celiac' ? p.celiacMode || '' : '';
        const dietOtherVal = dietVal === 'other' ? (p.dietOther || '').trim().slice(0, 250) : '';
        const ageVal =
          p.ageGroup && ['adulto', 'adolescente', 'menor'].includes(p.ageGroup) ? p.ageGroup : undefined;
        const cleanEmail = (p.email || '').trim().slice(0, 200);

        await tx.prepare(
          `UPDATE guests SET
            last_name = ?, first_name = ?, normalized_name = ?,
            is_companion = CASE WHEN is_companion = 1 THEN 1 ELSE ? END,
            primary_guest_id = COALESCE(?, primary_guest_id),
            companion_relation = CASE WHEN ? != '' THEN ? ELSE companion_relation END,
            companion_relation_other = CASE WHEN ? != '' THEN ? ELSE companion_relation_other END,
            rsvp_status = ?, diet = ?, celiac_mode = ?, diet_other = ?,
            email = CASE WHEN ? != '' THEN ? ELSE email END,
            age_group = COALESCE(?, age_group),
            comment = CASE WHEN ? != '' THEN ? ELSE comment END,
            table_id = CASE WHEN ? = 'declined' THEN NULL ELSE table_id END,
            updated_at = ?
           WHERE id = ? AND event_id = ?`
        ).run(
          p.lastName.trim().slice(0, 150),
          p.firstName.trim().slice(0, 150),
          norm,
          options.isCompanion ? 1 : 0,
          options.primaryGuestId,
          p.relation || '',
          p.relation || '',
          p.relationOther || '',
          (p.relationOther || '').trim().slice(0, 100),
          options.status,
          dietVal,
          celiacVal,
          dietOtherVal,
          cleanEmail,
          cleanEmail,
          ageVal || null,
          options.commentText,
          options.commentText,
          options.status,
          now,
          targetId,
          ev.id
        );
      };

      // Re-read authorized guest inside transaction to enforce allowed_companions atomically
      let txAllowedCompanions = 0;
      if (authorizedPrimary) {
        const freshPrimary = await tx
          .prepare(`SELECT id, allowed_companions FROM guests WHERE id = ? AND event_id = ? AND deleted_at IS NULL`)
          .get(authorizedPrimary.id, ev.id) as { id: string; allowed_companions: number } | undefined;
        txAllowedCompanions = Math.max(0, Math.min(20, Number(freshPrimary?.allowed_companions) || 0));
      }

      if (safeCompanions.length > txAllowedCompanions) {
        throw new RsvpQuotaRollback(
          txAllowedCompanions === 0
            ? 'Esta invitación es individual y no incluye cupo para acompañantes.'
            : `Tu invitación admite hasta ${txAllowedCompanions} acompañante${txAllowedCompanions === 1 ? '' : 's'}.`
        );
      }

      if (authorizedPrimary) {
        primaryId = authorizedPrimary.id;
        await updateAuthorizedGuestRow(primaryId, effectivePrimary, {
          isCompanion: false,
          primaryGuestId: null,
          status: isAttending ? 'confirmed' : 'declined',
          commentText: (comment || '').trim().slice(0, 2000),
          defaultSegment: inheritedSegment,
        });
      } else {
        // Open/unauthenticated RSVP: NEVER overwrite an existing guest record by name.
        // Insert a new row and mark possible_duplicate=1 when a matching name already exists for safe reconciliation.
        const primaryNorm = normalizePersonName(effectivePrimary.lastName, effectivePrimary.firstName);
        const existingSameName = await tx
          .prepare(`SELECT 1 FROM guests WHERE event_id = ? AND normalized_name = ? AND deleted_at IS NULL LIMIT 1`)
          .get(ev.id, primaryNorm);
        primaryId = await insertGuestRow(effectivePrimary, {
          isCompanion: false,
          primaryGuestId: null,
          status: isAttending ? 'confirmed' : 'declined',
          commentText: (comment || '').trim().slice(0, 2000),
          defaultSegment: inheritedSegment,
          possibleDuplicate: Boolean(existingSameName),
        });
      }

      // Only update companions that ALREADY belong to this authorized primaryGuestId; never overwrite unrelated guests.
      const ownCompanions = await tx
        .prepare(`SELECT id, normalized_name FROM guests WHERE event_id = ? AND primary_guest_id = ? AND deleted_at IS NULL`)
        .all(ev.id, primaryId) as { id: string; normalized_name: string }[];
      const claimedOwnCompanionIds = new Set<string>();
      let totalCompanionsAfter = ownCompanions.length;

      for (const comp of safeCompanions) {
        const compNorm = normalizePersonName(comp.lastName, comp.firstName);
        const ownMatch = ownCompanions.find(
          (oc) => oc.normalized_name === compNorm && !claimedOwnCompanionIds.has(oc.id)
        );
        if (ownMatch) {
          claimedOwnCompanionIds.add(ownMatch.id);
          await updateAuthorizedGuestRow(ownMatch.id, comp, {
            isCompanion: true,
            primaryGuestId: primaryId,
            status: 'confirmed',
            commentText: '',
            defaultSegment: inheritedSegment,
          });
        } else {
          if (totalCompanionsAfter + 1 > txAllowedCompanions) {
            throw new RsvpQuotaRollback(
              `Ya alcanzaste el cupo máximo de ${txAllowedCompanions} acompañante${txAllowedCompanions === 1 ? '' : 's'} para esta invitación.`
            );
          }
          const existingOther = await tx
            .prepare(`SELECT 1 FROM guests WHERE event_id = ? AND normalized_name = ? AND deleted_at IS NULL LIMIT 1`)
            .get(ev.id, compNorm);
          await insertGuestRow(comp, {
            isCompanion: true,
            primaryGuestId: primaryId,
            status: 'confirmed',
            commentText: '',
            defaultSegment: inheritedSegment,
            possibleDuplicate: Boolean(existingOther),
          });
          totalCompanionsAfter += 1;
        }
      }

      await tx.prepare(
        `INSERT INTO rsvp_submissions (id, event_id, primary_guest_id, attending, total_people, payload_json, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        submissionId,
        ev.id,
        primaryId,
        isAttending ? 1 : 0,
        1 + safeCompanions.length,
        JSON.stringify({
          primaryName: `${effectivePrimary.firstName} ${effectivePrimary.lastName}`,
          companionsCount: safeCompanions.length,
        }),
        now
      );

      const notifTitle = isAttending
        ? `Nueva confirmación de asistencia en ${ev.name}`
        : `Respuesta recibida (no asiste) en ${ev.name}`;
      const notifBody = `${effectivePrimary.firstName.trim()} ${effectivePrimary.lastName.trim()}${
        safeCompanions.length > 0 ? ` (+${safeCompanions.length} acompañante/s)` : ''
      } completó el formulario.`;
      const recipients = await resolveEventRecipientUserIds(ev.id, 'both', tx);
      for (const uid of recipients) {
        await tx.prepare(
          `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, read_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'invitados', NULL, ?)`
        ).run(crypto.randomUUID(), uid, ev.id, notifTitle, notifBody, now);
      }
    });
  } catch (err) {
    if (err instanceof RsvpQuotaRollback) {
      quotaError = err.message;
    } else {
      throw err;
    }
  }

  if (quotaError) {
    res.status(400).json({ error: quotaError });
    return;
  }

  res.status(201).json({
    ok: true,
    submissionId,
    eventId: ev.id,
    totalPeople: 1 + safeCompanions.length,
    message: '¡Gracias por responder! Recibimos tu respuesta.',
  });
});

// =======================
// API ERROR HANDLER
// =======================
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    if (err instanceof DatabaseUnavailableError || err instanceof PersistenceConfigError) {
      console.error('[Persistence Fail-Closed]', err.message);
      if (!res.headersSent) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      return;
    }
    if (err instanceof ConcurrencyConflictError || err instanceof StorageIntegrityError) {
      if (!res.headersSent) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          ...(err instanceof ConcurrencyConflictError ? { currentRowVersion: err.currentRowVersion } : {}),
        });
      }
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'El archivo supera el límite permitido de 10 MB.' });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_PART_COUNT' || err.code === 'LIMIT_FIELD_COUNT') {
        res.status(413).json({
          error: `Se excedió la cantidad máxima de archivos por envío (máximo ${MAX_MULTI_UPLOAD_FILES} archivos).`,
        });
        return;
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        res.status(400).json({ error: 'Campo o cantidad de archivos no permitida.' });
        return;
      }
      res.status(400).json({ error: `Error al recibir el archivo: ${err.message}` });
      return;
    }
    console.error('API Error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Error interno del servidor.',
      });
    }
  }
);

// =======================
// START SERVER + VITE
// =======================
function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function injectPublicInvitationMetaTags(baseHtml: string, req: express.Request): Promise<string> {
  if (startupPersistenceError) return baseHtml;
  if ((await getMaintenanceState()).enabled) return baseHtml;
  const pathMatch = req.path.match(
    /^\/(?:confirmacionarpilar|confirmacion|invitacion)\/([^/]+)(?:\/([^/]+))?/i
  );
  const invQuery = typeof req.query.invitacion === 'string' ? req.query.invitacion : '';
  let payloadCode = '';
  if (typeof req.query.g === 'string' && req.query.g.trim()) {
    try {
      const bodyPart = req.query.g.trim().split('.')[0];
      if (bodyPart) {
        const parsed = JSON.parse(Buffer.from(bodyPart, 'base64url').toString('utf8')) as {
          ec?: unknown;
        };
        if (typeof parsed.ec === 'string') payloadCode = parsed.ec.trim();
      }
    } catch {
      // ignore malformed payload
    }
  }
  const code = (pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : invQuery || payloadCode).trim();
  if (!code) return baseHtml;

  const ev = await db
    .prepare(
      `SELECT id, code, name, partner1_name, partner2_name, event_type,
              invitation_file_id, invitation_after_file_id, invitation_message
       FROM events WHERE lower(code) = lower(?) AND deleted_at IS NULL `
    )
    .get(code) as
    | {
        id: string;
        code: string;
        name: string;
        partner1_name: string;
        partner2_name: string;
        event_type: string;
        invitation_file_id: string | null;
        invitation_after_file_id: string | null;
        invitation_message: string;
      }
    | undefined;
  if (!ev) return baseHtml;

  const token =
    (pathMatch?.[2] ? decodeURIComponent(pathMatch[2]) : '') ||
    (typeof req.query.inv === 'string' ? req.query.inv.trim() : '');
  let segment: 'a_comer' | 'despues_de_comer' = 'a_comer';
  if (token) {
    const g = await db
      .prepare(`SELECT guest_segment FROM guests WHERE event_id = ? AND invite_token = ? AND deleted_at IS NULL LIMIT 1`)
      .get(ev.id, token) as { guest_segment: string } | undefined;
    if (g?.guest_segment === 'despues_de_comer') segment = 'despues_de_comer';
  }

  const fileId = segment === 'despues_de_comer' ? ev.invitation_after_file_id : ev.invitation_file_id;
  const fileRow = fileId
    ? (await db.prepare(`SELECT mime_type FROM uploaded_files WHERE id = ? AND deleted_at IS NULL `).get(fileId) as
        | { mime_type: string }
        | undefined)
    : undefined;
  const hasImage = Boolean(fileRow?.mime_type?.startsWith('image/'));

  const titleText =
    ev.event_type === 'casamiento' && ev.partner1_name && ev.partner2_name
      ? `${ev.partner1_name} & ${ev.partner2_name} — Invitación`
      : `${ev.name} — Invitación`;
  const descText =
    (ev.invitation_message || '').replace(/\[LINK\]/gi, '').trim() ||
    'Confirmá tu asistencia desde este link.';

  const host = req.get('host');
  const proto = req.protocol || 'https';
  const origin = host ? `${proto}://${host}` : '';
  const imageUrl = hasImage
    ? `${origin}/api/public/invitation/${encodeURIComponent(ev.code)}/file?segment=${segment}`
    : '';

  let html = baseHtml
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(titleText)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${escapeHtmlAttr(descText)}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${escapeHtmlAttr(titleText)}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${escapeHtmlAttr(descText)}" />`
    );

  if (imageUrl) {
    html = html.replace(
      '</head>',
      `    <meta property="og:image" content="${escapeHtmlAttr(imageUrl)}" />\n    <meta name="twitter:image" content="${escapeHtmlAttr(imageUrl)}" />\n  </head>`
    );
  }
  return html;
}

async function startServer() {
  // Inicialización fail-closed:
  // - En Cloud Run / PostgreSQL: valida configuración, conecta el pool pg, verifica esquema, migraciones y storage SIN DDL, SIN seeding y SIN caer a SQLite/disco local.
  // - Si falta configuración o falla la base externa, el servidor HTTP enlaza el puerto 3000 bloqueando toda /api con 503 para evitar crash loop sin perder la protección fail-closed.
  let persistenceInitialized = false;
  try {
    assertPersistenceBackendReady();
    activeStorageProvider = createConfiguredStorageProvider(UPLOADS_DIR);
    if (isPostgresBackend()) {
      await initAppDatabase();
      await db.healthCheck();
      const pgAdapter = getActivePostgresAdapter();
      if (!pgAdapter) {
        throw new PersistenceConfigError('El adaptador PostgreSQL no se inicializó correctamente.');
      }
      await pgAdapter.verifyRuntimeReadiness();
      const storageReadiness = await activeStorageProvider.checkReadiness();
      if (!storageReadiness.ok) {
        throw new PersistenceConfigError('El almacenamiento permanente no está disponible: ' + storageReadiness.detail);
      }
    } else {
      await initSchema();
      await seedInitialCatalogs();
    }
    persistenceInitialized = true;
    startScheduler();
  } catch (err) {
    const statusCode =
      err instanceof DatabaseUnavailableError || err instanceof PersistenceConfigError
        ? err.statusCode
        : 503;
    const code =
      err instanceof DatabaseUnavailableError || err instanceof PersistenceConfigError
        ? err.code
        : 'PERSISTENCE_INIT_FAILED';
    const message =
      err instanceof Error
        ? err.message
        : 'Fallo de configuración o conexión con la base de datos permanente. Operación bloqueada de forma segura.';
    startupPersistenceError = { message, code, statusCode };
    if (!activeStorageProvider) {
      activeStorageProvider = createFailClosedStorageStub(message, code);
    }
    console.error('[Persistence Fail-Closed Startup]', `${code}: ${message}`);
  }


  // Never serve internal AI Studio workspace attachments publicly in dev or prod
  app.use('/assets/aistudio', (_req, res) => {
    res.status(404).end();
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (req, res, next) => {
      try {
        const result = await vite.transformRequest(req.originalUrl || '/@vite/client');
        if (!result) {
          next();
          return;
        }
        const code = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR disabled in middleware mode */'
        );
        res.status(200).type('application/javascript; charset=utf-8').send(code);
      } catch (err) {
        next(err);
      }
    });
    app.get(
      ['/', /^\/(?:confirmacionarpilar|confirmacion|invitacion)(?:\/|$)/i],
      async (req, res, next) => {
        try {
          const rawHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
          const withMeta = await injectPublicInvitationMetaTags(rawHtml, req);
          const transformed = await vite.transformIndexHtml(req.originalUrl, withMeta);
          res.status(200).type('text/html; charset=utf-8').send(transformed);
        } catch (err) {
          next(err);
        }
      }
    );
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', async (req, res) => {
      const rawHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
      res.status(200).type('text/html; charset=utf-8').send(await injectPublicInvitationMetaTags(rawHtml, req));
    });
  }

  // Middleware global de errores (fail-closed 503 si cae PostgreSQL o falta configuración, 409 en conflicto de concurrencia).
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof DatabaseUnavailableError || err instanceof PersistenceConfigError) {
      console.error('[Persistence Fail-Closed]', err.message);
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof ConcurrencyConflictError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        currentRowVersion: err.currentRowVersion,
      });
      return;
    }
    if (err instanceof StorageIntegrityError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    console.error('[Server Error]', err);
    res.status(500).json({ error: 'Ocurrió un error interno al procesar la solicitud.' });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  const registerWsClient = (
    ws: WebSocket,
    sessionInfo: { user: AuthUser; realUser: AuthUser; sessionId: string; expiresAtMs: number }
  ) => {
    const entry: WsClientEntry = {
      ws,
      user: sessionInfo.user,
      realUserId: sessionInfo.realUser.id,
      sessionId: sessionInfo.sessionId,
      expiresAtMs: sessionInfo.expiresAtMs,
    };
    let bucket = staffWsClients.get(sessionInfo.realUser.id);
    if (!bucket) {
      bucket = new Set();
      staffWsClients.set(sessionInfo.realUser.id, bucket);
    }
    bucket.add(entry);
    ws.send(JSON.stringify({ type: 'connected', userId: sessionInfo.user.id }));
    ws.on('close', () => {
      bucket?.delete(entry);
      if (bucket && bucket.size === 0) {
        staffWsClients.delete(sessionInfo.realUser.id);
      }
    });
  };

  // Periodically evict expired/revoked/deactivated staff WebSocket connections
  const wsSweepInterval = setInterval(async () => {
    for (const [uid, entries] of Array.from(staffWsClients.entries())) {
      for (const entry of Array.from(entries)) {
        if (!await verifyActiveWsEntry(entry)) {
          entries.delete(entry);
        }
      }
      if (entries.size === 0) {
        staffWsClients.delete(uid);
      }
    }
  }, 60_000);
  wsSweepInterval.unref();

  wss.on('connection', async (ws, req) => {
    if (startupPersistenceError) {
      ws.close(4503, 'Persistence unavailable');
      return;
    }
    const cookieSession = await getSessionInfoFromCookieHeader(req.headers.cookie);
    if (cookieSession && ['admin', 'planner', 'executive'].includes(cookieSession.user.role)) {
      if ((await getMaintenanceState()).enabled && cookieSession.realUser.role !== 'admin') {
        ws.close(4003, 'Maintenance mode');
        return;
      }
      registerWsClient(ws, cookieSession);
      return;
    }

    let authenticated = false;
    const timeout = setTimeout(() => {
      if (!authenticated) {
        ws.close(4001, 'Auth timeout');
      }
    }, 5000);

    ws.on('message', async (raw) => {
      if (authenticated) return;
      try {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const tokenSession = await getSessionInfoFromToken(msg.token);
          if (tokenSession && ['admin', 'planner', 'executive'].includes(tokenSession.user.role)) {
            if ((await getMaintenanceState()).enabled && tokenSession.realUser.role !== 'admin') {
              clearTimeout(timeout);
              ws.close(4003, 'Maintenance mode');
              return;
            }
            authenticated = true;
            clearTimeout(timeout);
            registerWsClient(ws, tokenSession);
            return;
          }
        }
        ws.close(4001, 'Unauthorized');
      } catch {
        ws.close(4001, 'Invalid auth payload');
      }
    });

    ws.on('close', () => clearTimeout(timeout));
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws/staff') {
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  const listenPort = Number(process.env.PORT || process.env.ARPILAR_TEST_PORT || '3000');
  httpServer.listen(listenPort, '0.0.0.0', () => {
    console.log(`Arpilar Planner server running on http://0.0.0.0:${listenPort}`);
  });

  const gracefulShutdown = async () => {
    try {
      if (persistenceInitialized && !startupPersistenceError) {
        await saveDatabaseBackupSync();
      }
      await db.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(0);
  };
  process.once('SIGINT', gracefulShutdown);
  process.once('SIGTERM', gracefulShutdown);
}

startServer();
