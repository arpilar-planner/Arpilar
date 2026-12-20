import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { appDb } from './database.ts';
import { nowIso } from './utils.ts';

export interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'planner' | 'executive' | 'couple';
  displayName: string;
  phone: string;
  email: string;
  plannerColor: string;
  isPlannerManager: boolean;
  active: boolean;
  sessionVersion: number;
  sessionId?: string;
  impersonatingFromAdmin?: {
    id: string;
    username: string;
    displayName: string;
  } | null;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  realUser?: AuthUser;
}

export interface SessionInfo {
  user: AuthUser;
  realUser: AuthUser;
  sessionId: string;
  expiresAtMs: number;
}

const SESSION_COOKIE_NAME = 'arpilar_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function loadIndependentSecret(envName: string, otherSecret?: string): string {
  const raw = (process.env[envName] || '').trim();
  const requireExplicit = process.env.REQUIRE_EXPLICIT_SECRETS === 'true';

  if (raw.length >= 32) {
    if (otherSecret && raw === otherSecret) {
      throw new Error(`[Security] ${envName} debe ser una clave independiente y distinta de las demás.`);
    }
    return raw;
  }

  if (requireExplicit) {
    throw new Error(
      `[Security] Falta configurar ${envName} (mínimo 32 caracteres aleatorios). Definilo en variables de entorno/Secrets antes de iniciar.`
    );
  }

  console.warn(
    `[Security] ${envName} no está configurado con >= 32 caracteres; usando secreto aleatorio efímero en memoria. Configurá ${envName} en Secrets para producción.`
  );
  return crypto.randomBytes(32).toString('hex');
}

export const SESSION_SECRET = loadIndependentSecret('SESSION_SECRET');
export const INVITE_SIGNING_SECRET = loadIndependentSecret('INVITE_SIGNING_SECRET', SESSION_SECRET);

// Basic in-memory login rate limiter (per IP + username)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 15) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function resetLoginRateLimit(key: string): void {
  loginAttempts.delete(key);
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

export async function createSessionToken(user: { id: string; session_version: number }): Promise<string> {
  const sessionId = `ses_${crypto.randomUUID()}`;
  const expMs = Date.now() + SESSION_TTL_MS;
  const now = nowIso();
  const expiresIso = new Date(expMs).toISOString();

  await appDb
    .prepare(
      `INSERT INTO user_sessions (id, user_id, session_version, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`
    )
    .run(sessionId, user.id, user.session_version, expiresIso, now);

  // Best-effort cleanup of expired/revoked sessions older than 14 days
  try {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    await appDb
      .prepare(`DELETE FROM user_sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)`)
      .run(cutoff, cutoff);
  } catch {
    // non-fatal cleanup
  }

  const payload = {
    sid: sessionId,
    uid: user.id,
    sv: user.session_version,
    exp: expMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function isSecureRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === 'production';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const origin = String(req.headers.origin || '');
  return req.secure || proto === 'https' || origin.startsWith('https://');
}

function appendSetCookieHeader(res: Response, cookieStr: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

export async function createSessionCookie(
  res: Response,
  user: { id: string; session_version: number },
  req?: Request
): Promise<string> {
  const token = await createSessionToken(user);
  const secure = isSecureRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  appendSetCookieHeader(res, parts.join('; '));
  return token;
}

export function clearSessionCookie(res: Response, req?: Request): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  appendSetCookieHeader(res, parts.join('; '));
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
}

export function extractTokenFromRequest(req: Request): { token: string; source: 'cookie' | 'bearer' | 'none' } {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  if (bearerToken) {
    return { token: bearerToken, source: 'bearer' };
  }
  return { token: '', source: 'none' };
}

export async function getSessionInfoFromToken(token: string): Promise<SessionInfo | null> {
  if (!token || !token.includes('.')) return null;
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  let parsed: { sid?: string; uid?: string; sv?: number; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sid?: string;
      uid?: string;
      sv?: number;
      exp?: number;
    };
  } catch {
    return null;
  }
  if (!parsed.sid || !parsed.uid || typeof parsed.sv !== 'number' || !parsed.exp || parsed.exp < Date.now()) {
    return null;
  }

  const sessionRow = await appDb
    .prepare(
      `SELECT id, user_id, session_version, expires_at, revoked_at, view_as_user_id
       FROM user_sessions WHERE id = ?`
    )
    .get<{
      id: string;
      user_id: string;
      session_version: number;
      expires_at: string;
      revoked_at: string | null;
      view_as_user_id: string | null;
    }>(parsed.sid);

  if (
    !sessionRow ||
    sessionRow.user_id !== parsed.uid ||
    sessionRow.session_version !== parsed.sv ||
    sessionRow.revoked_at !== null ||
    new Date(sessionRow.expires_at).getTime() < Date.now()
  ) {
    return null;
  }

  const row = await appDb
    .prepare(
      `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version
       FROM users WHERE id = ? AND deleted_at IS NULL`
    )
    .get<{
      id: string;
      username: string;
      role: 'admin' | 'planner' | 'executive' | 'couple';
      display_name: string;
      phone: string;
      email: string;
      planner_color: string;
      is_planner_manager: number;
      active: number;
      session_version: number;
    }>(parsed.uid);

  if (!row || row.active !== 1 || row.session_version !== parsed.sv) {
    return null;
  }

  const realUser: AuthUser = {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    phone: row.phone,
    email: row.email,
    plannerColor: row.planner_color,
    isPlannerManager: row.role === 'planner' && row.is_planner_manager === 1,
    active: true,
    sessionVersion: row.session_version,
    sessionId: sessionRow.id,
    impersonatingFromAdmin: null,
  };

  let effectiveUser: AuthUser = realUser;
  if (realUser.role === 'admin' && sessionRow.view_as_user_id) {
    const targetRow = await appDb
      .prepare(
        `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version
         FROM users WHERE id = ? AND role = 'planner' AND active = 1 AND deleted_at IS NULL`
      )
      .get<{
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
      }>(sessionRow.view_as_user_id);
    if (targetRow) {
      effectiveUser = {
        id: targetRow.id,
        username: targetRow.username,
        role: 'planner',
        displayName: targetRow.display_name,
        phone: targetRow.phone,
        email: targetRow.email,
        plannerColor: targetRow.planner_color,
        isPlannerManager: targetRow.is_planner_manager === 1,
        active: true,
        sessionVersion: targetRow.session_version,
        sessionId: sessionRow.id,
        impersonatingFromAdmin: {
          id: realUser.id,
          username: realUser.username,
          displayName: realUser.displayName,
        },
      };
    } else {
      await appDb.prepare(`UPDATE user_sessions SET view_as_user_id = NULL WHERE id = ?`).run(sessionRow.id);
    }
  }

  return {
    sessionId: sessionRow.id,
    expiresAtMs: Math.min(parsed.exp, new Date(sessionRow.expires_at).getTime()),
    user: effectiveUser,
    realUser,
  };
}

export async function getUserFromToken(token: string): Promise<AuthUser | null> {
  return (await getSessionInfoFromToken(token))?.user ?? null;
}

export async function getSessionInfoFromCookieHeader(cookieHeader: string | undefined): Promise<SessionInfo | null> {
  const cookies = parseCookies(cookieHeader);
  const token = cookies[SESSION_COOKIE_NAME];
  return token ? getSessionInfoFromToken(token) : null;
}

export async function getUserFromCookieHeader(cookieHeader: string | undefined): Promise<AuthUser | null> {
  return (await getSessionInfoFromCookieHeader(cookieHeader))?.user ?? null;
}

export async function getSessionInfoFromRequest(req: Request): Promise<SessionInfo | null> {
  const { token } = extractTokenFromRequest(req);
  return token ? getSessionInfoFromToken(token) : null;
}

export async function getUserFromRequest(req: Request): Promise<AuthUser | null> {
  return (await getSessionInfoFromRequest(req))?.user ?? null;
}

export async function setSessionViewAsPlanner(
  sessionId: string,
  adminUserId: string,
  plannerId: string | null
): Promise<boolean> {
  const res = await appDb
    .prepare(
      `UPDATE user_sessions SET view_as_user_id = ?
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
    .run(plannerId, sessionId, adminUserId);
  return Number(res.changes || 0) > 0;
}

export async function revokeSessionToken(token: string): Promise<{ userId: string; sessionId: string } | null> {
  const info = await getSessionInfoFromToken(token);
  if (!info) return null;
  await appDb
    .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
    .run(nowIso(), info.sessionId);
  return { userId: info.realUser.id, sessionId: info.sessionId };
}

export async function revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  const now = nowIso();
  if (exceptSessionId) {
    await appDb
      .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`)
      .run(now, userId, exceptSessionId);
  } else {
    await appDb
      .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
      .run(now, userId);
  }
}

export async function isSessionActive(sessionId: string, userId: string): Promise<SessionInfo | null> {
  const sessionRow = await appDb
    .prepare(
      `SELECT id, user_id, session_version, expires_at, revoked_at, view_as_user_id
       FROM user_sessions WHERE id = ? AND user_id = ?`
    )
    .get<{
      id: string;
      user_id: string;
      session_version: number;
      expires_at: string;
      revoked_at: string | null;
      view_as_user_id: string | null;
    }>(sessionId, userId);
  if (
    !sessionRow ||
    sessionRow.revoked_at !== null ||
    new Date(sessionRow.expires_at).getTime() < Date.now()
  ) {
    return null;
  }
  const row = await appDb
    .prepare(
      `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version
       FROM users WHERE id = ? AND deleted_at IS NULL`
    )
    .get<{
      id: string;
      username: string;
      role: 'admin' | 'planner' | 'executive' | 'couple';
      display_name: string;
      phone: string;
      email: string;
      planner_color: string;
      is_planner_manager: number;
      active: number;
      session_version: number;
    }>(userId);
  if (!row || row.active !== 1 || row.session_version !== sessionRow.session_version) {
    return null;
  }
  const realUser: AuthUser = {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    phone: row.phone,
    email: row.email,
    plannerColor: row.planner_color,
    isPlannerManager: row.role === 'planner' && row.is_planner_manager === 1,
    active: true,
    sessionVersion: row.session_version,
    sessionId: sessionRow.id,
    impersonatingFromAdmin: null,
  };
  let effectiveUser: AuthUser = realUser;
  if (realUser.role === 'admin' && sessionRow.view_as_user_id) {
    const targetRow = await appDb
      .prepare(
        `SELECT id, username, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version
         FROM users WHERE id = ? AND role = 'planner' AND active = 1 AND deleted_at IS NULL`
      )
      .get<{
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
      }>(sessionRow.view_as_user_id);
    if (targetRow) {
      effectiveUser = {
        id: targetRow.id,
        username: targetRow.username,
        role: 'planner',
        displayName: targetRow.display_name,
        phone: targetRow.phone,
        email: targetRow.email,
        plannerColor: targetRow.planner_color,
        isPlannerManager: targetRow.is_planner_manager === 1,
        active: true,
        sessionVersion: targetRow.session_version,
        sessionId: sessionRow.id,
        impersonatingFromAdmin: {
          id: realUser.id,
          username: realUser.username,
          displayName: realUser.displayName,
        },
      };
    }
  }
  return {
    sessionId: sessionRow.id,
    expiresAtMs: new Date(sessionRow.expires_at).getTime(),
    user: effectiveUser,
    realUser,
  };
}

export function isAllowedOrigin(req: IncomingMessage): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!originHeader) {
    return true;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const allowedHosts = new Set<string>();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const directHost = String(req.headers.host || '').trim().toLowerCase();
  if (forwardedHost) allowedHosts.add(forwardedHost);
  if (directHost) allowedHosts.add(directHost);

  if (process.env.APP_URL) {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const item of process.env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      try {
        allowedHosts.add(new URL(trimmed).host.toLowerCase());
      } catch {
        allowedHosts.add(trimmed.toLowerCase());
      }
    }
  }

  return allowedHosts.has(parsedOrigin.host.toLowerCase());
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  getSessionInfoFromRequest(req)
    .then((sessionInfo) => {
      if (!sessionInfo) {
        res.status(401).json({ error: 'Sesión no válida o expirada. Iniciá sesión nuevamente.' });
        return;
      }
      req.user = sessionInfo.user;
      req.realUser = sessionInfo.realUser;
      next();
    })
    .catch((err) => next(err));
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'No autenticado.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Acceso restringido a administración general.' });
    return;
  }
  next();
}

export function requireManagement(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'No autenticado.' });
    return;
  }
  if (req.user.role !== 'admin' && req.user.role !== 'executive') {
    res.status(403).json({ error: 'Acceso restringido a administración y ejecutivas.' });
    return;
  }
  next();
}

export function requireStaff(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'No autenticado.' });
    return;
  }
  if (req.user.role !== 'admin' && req.user.role !== 'planner' && req.user.role !== 'executive') {
    res.status(403).json({ error: 'Acceso restringido al equipo de Arpilar.' });
    return;
  }
  next();
}

export async function checkEventAccess(
  user: AuthUser,
  eventId: string
): Promise<{ allowed: boolean; canEdit: boolean; eventRow?: Record<string, unknown> }> {
  const ev = await appDb
    .prepare(`SELECT * FROM events WHERE id = ? AND deleted_at IS NULL`)
    .get<{ id: string; planner_id: string | null; status: string } & Record<string, unknown>>(eventId);
  if (!ev) return { allowed: false, canEdit: false };
  if (user.role === 'admin' || user.role === 'executive') {
    return { allowed: true, canEdit: true, eventRow: ev };
  }
  if (user.role === 'planner') {
    const canEdit = Boolean(user.isPlannerManager) || ev.planner_id === user.id;
    return { allowed: true, canEdit, eventRow: ev };
  }
  if (user.role === 'couple') {
    const link = await appDb
      .prepare(`SELECT 1 FROM event_user_access WHERE event_id = ? AND user_id = ?`)
      .get(eventId, user.id);
    return { allowed: Boolean(link), canEdit: Boolean(link), eventRow: ev };
  }
  return { allowed: false, canEdit: false };
}

export function requireEventEditAccess(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'No autenticado.' });
    return;
  }
  const eventId = req.params.id;
  if (!eventId) {
    res.status(400).json({ error: 'Evento inválido.' });
    return;
  }
  checkEventAccess(req.user, eventId)
    .then((access) => {
      if (!access.allowed || !access.canEdit) {
        res.status(403).json({ error: 'Acceso denegado.' });
        return;
      }
      next();
    })
    .catch((err) => next(err));
}

export async function createActivationToken(userId: string, createdBy: string | null): Promise<string> {
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await appDb
    .prepare(
      `INSERT INTO access_tokens (id, token_hash, user_id, expires_at, used_at, created_by, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    )
    .run(crypto.randomUUID(), tokenHash, userId, expiresAt, createdBy, nowIso());
  return rawToken;
}

export function hashActivationToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
