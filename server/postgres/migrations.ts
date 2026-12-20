import crypto from 'node:crypto';

export interface MigrationSafetyCheckResult {
  safe: boolean;
  violations: string[];
  checksumSha256: string;
}

const DESTRUCTIVE_SQL_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: 'DROP TABLE prohibido en migraciones automáticas', regex: /\bDROP\s+TABLE\b/i },
  { label: 'DROP COLUMN prohibido (usá deprecación aditiva)', regex: /\bDROP\s+COLUMN\b/i },
  { label: 'DROP DATABASE prohibido', regex: /\bDROP\s+DATABASE\b/i },
  { label: 'DROP SCHEMA prohibido', regex: /\bDROP\s+SCHEMA\b/i },
  { label: 'TRUNCATE prohibido', regex: /\bTRUNCATE\b/i },
  { label: 'ALTER TABLE ... RENAME TABLE riesgoso (revisar manualmente)', regex: /\bALTER\s+TABLE\s+\S+\s+RENAME\s+TO\b/i },
  { label: 'DELETE FROM sin WHERE prohibido', regex: /\bDELETE\s+FROM\s+[a-zA-Z0-9_."]+\s*(;|$)/im },
];

export function computeSqlChecksum(sql: string): string {
  const normalized = sql.replace(/\r\n/g, '\n').trim();
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Strip single-line (--) and block comments before checking for destructive DDL/DML
 * so comments documenting what is forbidden do not cause false positives.
 */
function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--.*$/gm, ' ');
}

export function validateMigrationSqlIsNonDestructive(sql: string): MigrationSafetyCheckResult {
  const checksumSha256 = computeSqlChecksum(sql);
  const executableSql = stripSqlComments(sql);
  const violations: string[] = [];

  for (const rule of DESTRUCTIVE_SQL_PATTERNS) {
    if (rule.regex.test(executableSql)) {
      violations.push(rule.label);
    }
  }

  return {
    safe: violations.length === 0,
    violations,
    checksumSha256,
  };
}

export function assertMigrationSafeOrThrow(version: string, sql: string): string {
  const check = validateMigrationSqlIsNonDestructive(sql);
  if (!check.safe) {
    throw new Error(
      `[Migration Guard] Migración "${version}" bloqueada por contener operaciones destructivas: ${check.violations.join('; ')}`
    );
  }
  return check.checksumSha256;
}
