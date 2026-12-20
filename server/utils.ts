import crypto from 'node:crypto';

export function generateInviteToken(): string {
  return crypto.randomBytes(6).toString('hex');
}

export function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePersonName(lastName: string, firstName: string): string {
  return normalizeText(`${lastName} ${firstName}`);
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  const norm = normalizeUsername(username);
  return norm.length >= 3 && norm.length <= 50 && /^[a-z0-9._-]+$/.test(norm);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function hashPasswordAsync(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hashHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const hashBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== hashBuf.length) return false;
  return crypto.timingSafeEqual(derived, hashBuf);
}

export function verifyPasswordAsync(password: string, stored: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    if (!stored || !stored.includes(':')) {
      resolve(false);
      return;
    }
    const [salt, hashHex] = stored.split(':');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        resolve(false);
        return;
      }
      const hashBuf = Buffer.from(hashHex, 'hex');
      if (derived.length !== hashBuf.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, hashBuf));
    });
  });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function getBuenosAiresNowParts(): { dateStr: string; timeStr: string; fullIsoLike: string } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date());
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = map.hour === '24' ? '00' : map.hour;
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const timeStr = `${hour}:${map.minute}:${map.second}`;
  return { dateStr, timeStr, fullIsoLike: `${dateStr}T${timeStr}` };
}
