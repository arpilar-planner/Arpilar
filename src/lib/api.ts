const LEGACY_SESSION_STORAGE_KEY = 'arpilar_session_token';
export const MAINTENANCE_EVENT = 'arpilar-maintenance-active';

// Keep bearer fallback token strictly in JS memory (never persisted in localStorage/sessionStorage)
let memorySessionToken: string | null = null;

if (typeof sessionStorage !== 'undefined') {
  try {
    sessionStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getSessionToken(): string | null {
  return memorySessionToken;
}

export function setSessionToken(token: string | null): void {
  memorySessionToken = token || null;
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

function formatFetchNetworkError(err: unknown): Error {
  if (err instanceof TypeError || (err instanceof Error && /failed to fetch|load failed|networkerror/i.test(err.message))) {
    return new Error(
      'No se pudo conectar con el servidor. Verificá tu conexión o intentá nuevamente en unos segundos.'
    );
  }
  return err instanceof Error ? err : new Error('No se pudo completar la solicitud.');
}

async function cloneFormDataSafely(source: FormData): Promise<FormData> {
  const safe = new FormData();
  for (const [key, value] of source.entries()) {
    if (typeof File !== 'undefined' && value instanceof File) {
      if (value.size > 10 * 1024 * 1024) {
        throw new Error(`El archivo "${value.name}" supera el límite permitido de 10 MB.`);
      }
      const buf = await value.arrayBuffer();
      safe.append(
        key,
        new File([buf], value.name, { type: value.type || 'application/octet-stream' })
      );
    } else {
      safe.append(key, value);
    }
  }
  return safe;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const safeBody = isFormData ? await cloneFormDataSafely(options.body as FormData) : options.body;
  const token = getSessionToken();
  const headers: Record<string, string> = isFormData
    ? { 'X-Requested-With': 'XMLHttpRequest', ...(options.headers as Record<string, string> | undefined) }
    : {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(options.headers as Record<string, string> | undefined),
      };

  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const method = (options.method || 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? 2 : 1;
  let res: Response | null = null;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetch(url, {
        cache: 'no-store',
        ...options,
        body: safeBody,
        credentials: 'include',
        headers,
      });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

    if (!res) {
      throw formatFetchNetworkError(lastErr);
    }

    if (!res.ok) {
      if (res.status === 401) {
        setSessionToken(null);
      }
      let errMsg = `Error (${res.status})`;
      let errCode: string | undefined;
      let currentRowVersion: number | undefined;
      try {
        const data = (await res.json()) as {
          error?: string;
          code?: string;
          currentRowVersion?: number;
          maintenanceMode?: boolean;
          persistenceBlocked?: boolean;
        };
        if (data?.error) errMsg = data.error;
        if (typeof data?.code === 'string') errCode = data.code;
        if (typeof data?.currentRowVersion === 'number') currentRowVersion = data.currentRowVersion;
        if (
          res.status === 503 &&
          data?.maintenanceMode &&
          !url.includes('/api/auth/login') &&
          typeof window !== 'undefined'
        ) {
          window.dispatchEvent(
            new CustomEvent(MAINTENANCE_EVENT, {
              detail: {
                message: data.error || '',
                persistenceBlocked: Boolean(data.persistenceBlocked),
              },
            })
          );
        }
      } catch {
        // ignore non-json error bodies
      }
      throw new ApiError(errMsg, res.status, errCode, currentRowVersion);
    }

    return (await res.json()) as T;
  }

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly currentRowVersion?: number;

  constructor(message: string, status: number, code?: string, currentRowVersion?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.currentRowVersion = currentRowVersion;
  }
}

export async function downloadAuthedFile(url: string, fallbackFilename: string): Promise<void> {
  const token = getSessionToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'include',
      headers,
    });
  } catch (err) {
    throw formatFetchNetworkError(err);
  }
  if (!res.ok) {
    let errMsg = `Error (${res.status})`;
    let errCode: string | undefined;
    try {
      const data = (await res.json()) as {
        error?: string;
        code?: string;
        maintenanceMode?: boolean;
        persistenceBlocked?: boolean;
      };
      if (data?.error) errMsg = data.error;
      if (typeof data?.code === 'string') errCode = data.code;
      if (res.status === 503 && data?.maintenanceMode && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(MAINTENANCE_EVENT, {
            detail: {
              message: data.error || '',
              persistenceBlocked: Boolean(data.persistenceBlocked),
            },
          })
        );
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new ApiError(errMsg, res.status, errCode);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

export async function fetchAuthedBlobUrl(url: string): Promise<string> {
  const token = getSessionToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'include',
      headers,
    });
  } catch (err) {
    throw formatFetchNetworkError(err);
  }
  if (!res.ok) {
    throw new Error(`Error (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function generateHalfHourSlots(): string[] {
  const slots: string[] = [];
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    slots.push(`${hh}:00`);
    slots.push(`${hh}:30`);
  }
  return slots;
}

export function formatEventDateTime(isoLike: string): string {
  if (!isoLike) return 'Sin fecha';
  const [datePart, timePart] = isoLike.split('T');
  if (!datePart) return isoLike;
  const [y, m, d] = datePart.split('-');
  const formattedDate = `${d}/${m}/${y}`;
  if (timePart) {
    return `${formattedDate} · ${timePart.slice(0, 5)} hs`;
  }
  return formattedDate;
}

export function formatShortDate(isoLike: string): string {
  if (!isoLike) return '';
  const datePart = isoLike.slice(0, 10);
  const [y, m, d] = datePart.split('-');
  if (!y || !m || !d) return isoLike;
  return `${d}/${m}/${y}`;
}

const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export function formatLongDate(isoLike: string): string {
  if (!isoLike) return '';
  const datePart = isoLike.slice(0, 10);
  const [y, m, d] = datePart.split('-');
  const dayNum = Number(d);
  const monthIndex = Number(m) - 1;
  const monthName = MONTHS_ES[monthIndex];
  if (!y || !dayNum || !monthName) return formatShortDate(isoLike);
  return `${dayNum} de ${monthName} ${y}`;
}

export function formatLongDateFull(isoLike: string): string {
  if (!isoLike) return '';
  const datePart = isoLike.slice(0, 10);
  const [y, m, d] = datePart.split('-');
  const dayNum = Number(d);
  const monthIndex = Number(m) - 1;
  const monthName = MONTHS_ES[monthIndex];
  if (!y || !dayNum || !monthName) return formatShortDate(isoLike);
  return `${dayNum} de ${monthName} de ${y}`;
}

export function formatLongEventDateTime(isoLike: string): string {
  if (!isoLike) return 'Sin fecha';
  const [datePart, timePart] = isoLike.split('T');
  if (!datePart) return isoLike;
  const formattedDate = formatLongDate(datePart);
  if (timePart) {
    return `${formattedDate} · ${timePart.slice(0, 5)} hs`;
  }
  return formattedDate;
}

const WEEKDAYS_ES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

export function getWeekdayNameEs(isoLike: string): string {
  if (!isoLike) return '';
  const datePart = isoLike.slice(0, 10);
  const [y, m, d] = datePart.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (Number.isNaN(dt.getTime())) return '';
  return WEEKDAYS_ES[dt.getUTCDay()] || '';
}

export function formatDateWithWeekday(isoLike: string): string {
  if (!isoLike) return 'Sin fecha';
  const weekday = getWeekdayNameEs(isoLike);
  const shortDate = formatLongDate(isoLike);
  if (!shortDate) return 'Sin fecha';
  return weekday ? `${weekday.charAt(0).toUpperCase() + weekday.slice(1)} ${shortDate}` : shortDate;
}

function normalizeArgentineWhatsAppDigits(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Ignore 0810 / toll-free or labeled landline branches without mobile prefix
  if (/^0800|^0810/i.test(trimmed)) return null;
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (trimmed.startsWith('+') && digits.length >= 10) {
    if (digits.startsWith('5411') && !digits.startsWith('549') && digits.length === 12) {
      return `549${digits.slice(2)}`;
    }
    return digits;
  }
  if (digits.startsWith('549') && digits.length >= 12) return digits;
  if (digits.startsWith('15') && digits.length === 10) return `54911${digits.slice(2)}`;
  if (digits.startsWith('11') && digits.length === 10) return `549${digits}`;
  if (digits.startsWith('2324') && digits.length === 10) return `549${digits}`;
  return null;
}

export function extractVendorWhatsAppNumber(phone: string): string | null {
  if (!phone) return null;
  const segments = phone
    .split(/\s*(?:\/|\||·|\by\b|\s-\s)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    const wa = normalizeArgentineWhatsAppDigits(seg);
    if (wa) return wa;
  }
  return null;
}

export function buildWhatsAppLink(phone: string, text?: string): string {
  const waDigits = extractVendorWhatsAppNumber(phone);
  const digits = waDigits || phone.replace(/[^\d]/g, '');
  if (text) {
    return digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  }
  return `https://wa.me/${digits}`;
}

export function extractPrimaryTelUri(phone: string): string | null {
  if (!phone) return null;
  const firstSegment = phone
    .split(/\s*(?:\/|\||·|\by\b|\s-\s)\s*/i)
    .map((s) => s.trim())
    .find(Boolean);
  if (!firstSegment) return null;
  const clean = firstSegment.replace(/^[a-zA-ZáéíóúÁÉÍÓÚ\s]+:\s*/, '');
  const digits = clean.replace(/[^\d+]/g, '');
  return digits.length >= 6 ? `tel:${digits}` : null;
}

export function getCoupleInitials(name: string, p1?: string, p2?: string): string {
  if (p1?.trim() && p2?.trim()) {
    return `${p1.trim()[0]}${p2.trim()[0]}`.toUpperCase();
  }
  const clean = name.replace(/casamiento/i, '').trim();
  const parts = clean.split(/[\s&/]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (clean.slice(0, 2) || 'AR').toUpperCase();
}

const PREVIEW_ORIGIN_STORAGE_KEY = 'arpilar_preview_use_current_origin';
export const LINK_ORIGIN_CHANGE_EVENT = 'arpilar-link-origin-change';

export function isDevPreviewOrigin(): boolean {
  return typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');
}

export function getUseCurrentOriginForPreview(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(PREVIEW_ORIGIN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setUseCurrentOriginForPreview(enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    try {
      if (enabled) localStorage.setItem(PREVIEW_ORIGIN_STORAGE_KEY, '1');
      else localStorage.removeItem(PREVIEW_ORIGIN_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LINK_ORIGIN_CHANGE_EVENT));
  }
}

export const DEFAULT_INVITATION_MESSAGE =
  'Hola!! te invitamos a nuestro casamiento, confirma asistencia mediante este link';

function parseValidPublicOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    const tld = host.split('.').pop() || '';
    if (!/^[a-z]{2,24}$/.test(tld)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getPublicAppOrigin(): string {
  const configuredPublicOrigin = parseValidPublicOrigin(
    String(import.meta.env.VITE_PUBLIC_APP_URL || '')
  );
  if (configuredPublicOrigin) {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname.startsWith('ais-dev-') &&
      getUseCurrentOriginForPreview()
    ) {
      return window.location.origin;
    }
    return configuredPublicOrigin;
  }
  if (typeof window === 'undefined') return '';
  if (window.location.hostname.startsWith('ais-dev-')) {
    if (getUseCurrentOriginForPreview()) {
      return window.location.origin;
    }
    return window.location.origin.replace(/^https?:\/\/ais-dev-/, 'https://ais-pre-');
  }
  return window.location.origin;
}

export function buildGuestPublicInviteUrl(
  origin: string,
  eventCode: string,
  guest?: { inviteToken?: string | null; invitePayloadToken?: string | null } | null
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanCode = encodeURIComponent(eventCode.trim());
  const cleanInviteToken = guest?.inviteToken?.trim();
  if (cleanInviteToken) {
    return `${cleanOrigin}/confirmacionarpilar/${cleanCode}/${encodeURIComponent(cleanInviteToken)}`;
  }
  const cleanPayload = guest?.invitePayloadToken?.trim();
  if (cleanPayload) {
    return `${cleanOrigin}/confirmacionarpilar/${cleanCode}?g=${encodeURIComponent(cleanPayload)}`;
  }
  return `${cleanOrigin}/confirmacionarpilar/${cleanCode}`;
}

export function formatInvitationMessage(
  customTemplate: string | null | undefined,
  url: string
): string {
  const base = (customTemplate || '').trim() || DEFAULT_INVITATION_MESSAGE;
  if (/\[LINK\]/i.test(base)) {
    return base.replace(/\[LINK\]/gi, url);
  }
  return `${base}\n${url}`;
}

export interface CachedInvitationImageAsset {
  fileId: string;
  previewUrl: string;
  rawFile: File;
  pngBlob: Blob | null;
}

async function convertImageBlobToPng(blob: Blob): Promise<Blob | null> {
  if (blob.type === 'image/png') return blob;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = objUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return null;
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((res) => resolve(res), 'image/png')
    );
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export async function fetchInvitationImageAssets(
  fileId: string,
  originalName?: string | null,
  mime?: string | null
): Promise<CachedInvitationImageAsset | null> {
  const token = getSessionToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/files/${fileId}`, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  const finalMime = blob.type || mime || 'image/png';
  if (!finalMime.startsWith('image/')) return null;
  const ext = finalMime === 'image/jpeg' ? 'jpg' : finalMime.split('/')[1] || 'png';
  const fileName = (originalName || `invitacion.${ext}`).trim();
  const rawFile = new File([blob], fileName, { type: finalMime });
  const pngBlob = await convertImageBlobToPng(blob);
  const previewUrl = URL.createObjectURL(blob);
  return { fileId, previewUrl, rawFile, pngBlob };
}

export function copyImageBlobSync(pngBlob: Blob | null | undefined): boolean {
  if (
    !pngBlob ||
    typeof navigator === 'undefined' ||
    typeof ClipboardItem === 'undefined' ||
    typeof navigator.clipboard?.write !== 'function'
  ) {
    return false;
  }
  try {
    void navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function canUseNativeFileShare(file?: File | null): boolean {
  if (
    !file ||
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below when iframe blocks Clipboard API
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
