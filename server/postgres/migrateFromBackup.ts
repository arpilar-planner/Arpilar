/**
 * Script y validador de preparación e importación segura: respaldo JSON verificado -> PostgreSQL.
 *
 * Uso (una vez creada la instancia Cloud SQL y cargado el conector `pg`):
 *   - Simulación sin escribir nada (por defecto):
 *       npx tsx server/postgres/migrateFromBackup.ts ./arpilar-respaldo-YYYY-MM-DD.json
 *   - Ejecución real (solo cuando el entorno de pruebas esté validado):
 *       npx tsx server/postgres/migrateFromBackup.ts ./arpilar-respaldo-YYYY-MM-DD.json --apply
 *
 * Garantías:
 *   - Exige versión reconocida (1 o 2) y SHA-256 válido obligatorio.
 *   - Compatibiliza explícitamente respaldos de 31 tablas (legado) y 34 tablas (actual).
 *   - Rechaza tablas o columnas desconocidas enumerando diferencias estructurales sin filtrar datos privados.
 *   - Conserva IDs originales, códigos de evento, roles, permisos y password_hash (scrypt).
 *   - Rechaza ejecutarse si la base PostgreSQL destino ya contiene datos (evita sobrescrituras).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BackupTableManifestEntry {
  tableName: string;
  readable: true;
  status: 'empty' | 'populated';
  rowCount: number;
  columns: { name: string; type: string }[];
  privileges?: { select: boolean };
}

export interface BackupIntegrityChecks {
  singleSnapshot: true;
  connectionEngine: 'postgres' | 'sqlite';
  schemaMigrationsTrackedSeparately: true;
  referentialChecks: {
    orphanGuestsEventCount: number;
    orphanCompanionsCount: number;
    orphanFilesEventCount: number;
    orphanCateringFilesEventCount: number;
    orphanTablesEventCount: number;
    orphanTasksEventCount: number;
    orphanAssignmentsEventCount: number;
    ok: boolean;
  };
}

export interface BackupManifest {
  schemaVersion: string;
  expectedTablesCount: number;
  legacyTablesCount: number;
  exportedTablesCount: number;
  populatedTablesCount: number;
  emptyTablesCount: number;
  totalRows: number;
  tables: Record<string, BackupTableManifestEntry>;
  integrityChecks: BackupIntegrityChecks;
}

export interface BackupPayloadShape {
  version: number;
  exportedAt: string;
  checksum?: string;
  manifest?: BackupManifest;
  tables: Record<string, Record<string, unknown>[]>;
}

export const CURRENT_34_TABLES = [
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

export const LEGACY_ONLY_OMITTED_TABLES = new Set<string>([
  'user_sessions',
  'deleted_records_trash',
  'change_history',
]);

export const LEGACY_31_TABLES = CURRENT_34_TABLES.filter(
  (t) => !LEGACY_ONLY_OMITTED_TABLES.has(t)
);

export const RECOGNIZED_BACKUP_VERSIONS = new Set([1, 2]);

export const KNOWN_TABLE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  app_settings: ['key', 'value', 'updated_by', 'updated_at'],
  counters: ['key', 'value'],
  users: [
    'id', 'username', 'password_hash', 'role', 'display_name', 'phone', 'email',
    'planner_color', 'is_planner_manager', 'active', 'session_version',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at', 'updated_at',
  ],
  access_tokens: ['id', 'token_hash', 'user_id', 'expires_at', 'used_at', 'created_by', 'created_at'],
  user_sessions: ['id', 'user_id', 'session_version', 'expires_at', 'revoked_at', 'view_as_user_id', 'created_at'],
  venues: [
    'id', 'name', 'areas_json', 'location_text', 'maps_url', 'color', 'active',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  vendors: [
    'id', 'name', 'category', 'subcategory', 'description', 'website_url',
    'instagram_handle', 'phone', 'email', 'image_url', 'active',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  events: [
    'id', 'code', 'name', 'partner1_name', 'partner2_name', 'event_type', 'custom_event_type',
    'start_at', 'end_at', 'venue_id', 'venue_name', 'venue_area', 'location_text',
    'expected_guests', 'planner_id', 'assigned_by_id', 'assigned_by_name', 'sales_executive',
    'status', 'manual_status_override', 'revision', 'row_version',
    'invitation_file_id', 'invitation_after_file_id', 'invitation_time_a_comer', 'invitation_time_despues',
    'invitation_form_text_a_comer', 'invitation_form_text_despues', 'invitation_message',
    'closing_date', 'event_format', 'executive_comments', 'confirmed_time', 'confirmed_guests',
    'groom_name', 'groom_phone', 'groom_email', 'bride_name', 'bride_phone', 'bride_email',
    'ceremony_in_venue', 'ceremony_type', 'ceremony_has_mass', 'ceremony_officiant',
    'ceremony_duration', 'ceremony_comments', 'ceremony_location', 'ceremony_bride_entry_time',
    'salon_round_tables_manual', 'salon_tables_custom_note', 'head_table_type', 'head_table_capacity',
    'menu_subfolder_enabled', 'vendors_notes', 'vendors_planner_notes', 'phases_initialized',
    'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_by', 'created_at', 'updated_at',
  ],
  event_assignments: [
    'id', 'event_id', 'previous_planner_id', 'previous_planner_name',
    'new_planner_id', 'new_planner_name', 'changed_by_id', 'changed_by_name', 'created_at',
  ],
  event_user_access: ['event_id', 'user_id', 'created_at'],
  tables_seating: [
    'id', 'event_id', 'name', 'size_type', 'capacity',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  guests: [
    'id', 'event_id', 'last_name', 'first_name', 'normalized_name', 'family_group',
    'is_original_list', 'is_companion', 'primary_guest_id', 'companion_relation', 'companion_relation_other',
    'rsvp_status', 'diet', 'celiac_mode', 'diet_other', 'email', 'comment', 'table_id',
    'possible_duplicate', 'guest_segment', 'age_group', 'allowed_companions', 'whatsapp',
    'invite_token', 'invitation_sent_at',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  rsvp_submissions: ['id', 'event_id', 'primary_guest_id', 'attending', 'total_people', 'payload_json', 'submitted_at'],
  uploaded_files: [
    'id', 'event_id', 'category', 'entity_id', 'original_name', 'mime_type', 'size_bytes',
    'storage_backend', 'storage_bucket', 'storage_path', 'object_generation', 'sha256_checksum',
    'version', 'is_current', 'uploaded_by_id', 'uploaded_by_name',
    'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at',
  ],
  event_vendors: [
    'id', 'event_id', 'vendor_id', 'name', 'category', 'status', 'notes', 'planner_private_notes',
    'couple_liked', 'planner_confirmed', 'catering_format',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  event_schedule_items: [
    'id', 'event_id', 'start_time', 'end_time', 'title', 'responsible', 'notes', 'created_by_name',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  event_layout_notes: [
    'id', 'event_id', 'title', 'content', 'author_id', 'author_name',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  event_production_sheets: [
    'event_id', 'tables_summary_override', 'general_comments', 'salon_head_table_type',
    'salon_linen_type', 'salon_details', 'salon_centerpieces', 'salon_comments',
    'decor_living_indoor', 'decor_living_gallery', 'decor_living_outdoor', 'decor_detail',
    'decor_high_tables', 'decor_comments', 'menu_reception_stations', 'menu_reception_premium',
    'menu_reception_comments', 'menu_main_course', 'menu_dessert', 'menu_comments',
    'menu_cake', 'menu_sweet_table', 'menu_party_end', 'drinks_bar_options', 'drinks_comments',
    'row_version', 'updated_by_name', 'updated_at',
  ],
  catering_subfolders: [
    'id', 'event_id', 'event_vendor_id', 'notes', 'reception_stations', 'reception_premium',
    'reception_comments', 'main_course', 'dessert', 'menu_comments', 'cake', 'sweet_table',
    'party_end', 'selected_modality', 'selected_items_json', 'row_version', 'updated_by_name', 'updated_at',
  ],
  catering_subfolder_files: [
    'id', 'event_id', 'event_vendor_id', 'original_name', 'mime_type', 'size_bytes',
    'storage_backend', 'storage_bucket', 'storage_path', 'object_generation', 'sha256_checksum',
    'uploaded_by_id', 'uploaded_by_name', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at',
  ],
  notes: [
    'id', 'event_id', 'section', 'content', 'author_id', 'author_name', 'author_role',
    'revision', 'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at', 'updated_at',
  ],
  event_phases: [
    'id', 'event_id', 'phase_number', 'short_title', 'title', 'subtitle', 'sort_order',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  tasks: [
    'id', 'event_id', 'title', 'description', 'assignee', 'completed', 'due_date', 'due_time',
    'link_url', 'source_note_id', 'phase', 'invited_people', 'created_by_id', 'created_by_name',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at', 'updated_at',
  ],
  calendar_entries: [
    'id', 'event_id', 'entry_type', 'title', 'start_at', 'end_at', 'all_day', 'description',
    'meeting_url', 'location_text', 'maps_url', 'participants', 'invited_people', 'created_by_id',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  reminders: [
    'id', 'event_id', 'target_type', 'target_id', 'rule_type', 'remind_at',
    'recipients_json', 'sent_at', 'cancelled_at', 'created_at',
  ],
  notifications: [
    'id', 'recipient_user_id', 'event_id', 'title', 'body', 'target_section', 'link_id', 'read_at', 'created_at',
  ],
  venue_visits: [
    'id', 'visit_date', 'visit_time', 'slot_note', 'venue_id', 'venue_name', 'venue_area',
    'venue_host_executive', 'executive_user_id', 'executive_name', 'client_names', 'comments',
    'pax', 'tentative_event_date', 'phone', 'meeting_notes', 'visit_notes', 'confirmation_status',
    'created_by_id', 'created_by_name', 'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  personal_calendar_tasks: [
    'id', 'user_id', 'due_date', 'due_time', 'title', 'category', 'client_name', 'notes',
    'completed', 'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'updated_at',
  ],
  executive_deals: [
    'id', 'client_names', 'phone', 'email', 'venue_id', 'venue_name', 'venue_area',
    'tentative_date', 'pax', 'current_stage', 'assigned_executive_id', 'assigned_executive_name',
    'linked_visit_id', 'status', 'created_by_id',
    'row_version', 'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at', 'updated_at',
  ],
  executive_deal_notes: [
    'id', 'deal_id', 'stage', 'content', 'author_id', 'author_name',
    'deleted_at', 'deleted_by_id', 'deleted_by_name', 'created_at',
  ],
  improvement_suggestions: [
    'id', 'author_id', 'author_name', 'author_role', 'author_color', 'is_planner_manager', 'content', 'created_at',
  ],
  deleted_records_trash: [
    'id', 'table_name', 'record_id', 'event_id', 'label', 'snapshot_json',
    'deleted_by_id', 'deleted_by_name', 'deleted_at', 'restored_at', 'restored_by_id', 'restored_by_name',
  ],
  change_history: [
    'id', 'table_name', 'record_id', 'event_id', 'action', 'actor_id', 'actor_name',
    'changed_fields_json', 'before_json', 'after_json', 'row_version', 'created_at',
  ],
  audit_logs: ['id', 'actor_id', 'actor_name', 'action', 'entity_type', 'entity_id', 'details_json', 'created_at'],
};

const EXPECTED_SET_34 = new Set<string>(CURRENT_34_TABLES);
const EXPECTED_SET_31 = new Set<string>(LEGACY_31_TABLES);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const SAFE_COL_RE = /^[a-z_][a-z0-9_]*$/;

export type BackupFormatKind = 'current_34' | 'legacy_31' | 'unrecognized';

export interface BackupValidationReport {
  ok: boolean;
  format: BackupFormatKind;
  recognizedVersion: boolean;
  checksumProvided: boolean;
  validChecksum: boolean;
  extraTables: string[];
  missingTables: string[];
  extraColumnsByTable: Record<string, string[]>;
  manifestMismatches: string[];
  rowCounts: Record<string, number>;
  errors: string[];
}

export function validateBackupPayloadStructure(
  payload: unknown,
  options?: { destinationColsByTable?: Map<string, Set<string>> }
): BackupValidationReport {
  const errors: string[] = [];
  const extraTables: string[] = [];
  const missingTables: string[] = [];
  const extraColumnsByTable: Record<string, string[]> = {};
  const manifestMismatches: string[] = [];
  const rowCounts: Record<string, number> = {};

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      format: 'unrecognized',
      recognizedVersion: false,
      checksumProvided: false,
      validChecksum: false,
      extraTables,
      missingTables: [...CURRENT_34_TABLES],
      extraColumnsByTable,
      manifestMismatches,
      rowCounts,
      errors: ['El archivo no es un objeto JSON válido de respaldo.'],
    };
  }

  const candidate = payload as BackupPayloadShape;
  const recognizedVersion =
    typeof candidate.version === 'number' &&
    Number.isInteger(candidate.version) &&
    RECOGNIZED_BACKUP_VERSIONS.has(candidate.version);
  if (!recognizedVersion) {
    errors.push(`Versión de respaldo no reconocida (${String((candidate as { version?: unknown }).version)}). Se requiere versión 1 o 2.`);
  }

  if (!candidate.tables || typeof candidate.tables !== 'object' || Array.isArray(candidate.tables)) {
    return {
      ok: false,
      format: 'unrecognized',
      recognizedVersion,
      checksumProvided: false,
      validChecksum: false,
      extraTables,
      missingTables: [...CURRENT_34_TABLES],
      extraColumnsByTable,
      manifestMismatches,
      rowCounts,
      errors: [...errors, 'El respaldo no contiene el objeto "tables".'],
    };
  }

  const rawChecksum = typeof candidate.checksum === 'string' ? candidate.checksum.trim() : '';
  const checksumProvided = rawChecksum.length > 0;
  let validChecksum = false;
  if (!checksumProvided) {
    errors.push('Falta el checksum SHA-256 obligatorio del respaldo.');
  } else if (!SHA256_HEX_RE.test(rawChecksum)) {
    errors.push('El checksum SHA-256 tiene formato inválido (se requieren 64 dígitos hexadecimales).');
  } else {
    const computed = crypto.createHash('sha256').update(JSON.stringify(candidate.tables)).digest('hex');
    validChecksum = computed.toLowerCase() === rawChecksum.toLowerCase();
    if (!validChecksum) {
      errors.push('El checksum SHA-256 del respaldo no coincide con el contenido de las tablas.');
    }
  }

  const tableNames = Object.keys(candidate.tables);
  for (const t of tableNames) {
    if (!EXPECTED_SET_34.has(t)) {
      extraTables.push(t);
    }
  }
  if (extraTables.length > 0) {
    errors.push(`Tablas adicionales no reconocidas en el esquema: ${extraTables.join(', ')}.`);
  }

  let format: BackupFormatKind = 'unrecognized';
  const hasAll34 = CURRENT_34_TABLES.every((t) => Object.prototype.hasOwnProperty.call(candidate.tables, t));
  const hasAll31 = LEGACY_31_TABLES.every((t) => Object.prototype.hasOwnProperty.call(candidate.tables, t));
  const hasAnyNew3 = ['user_sessions', 'deleted_records_trash', 'change_history'].some((t) =>
    Object.prototype.hasOwnProperty.call(candidate.tables, t)
  );

  if (extraTables.length === 0 && hasAll34) {
    format = 'current_34';
  } else if (extraTables.length === 0 && hasAll31 && !hasAnyNew3) {
    format = 'legacy_31';
  } else {
    const referenceSet = hasAnyNew3 ? CURRENT_34_TABLES : LEGACY_31_TABLES;
    for (const expectedTable of referenceSet) {
      if (!Object.prototype.hasOwnProperty.call(candidate.tables, expectedTable)) {
        missingTables.push(expectedTable);
      }
    }
    if (missingTables.length > 0) {
      errors.push(
        `Faltan tablas esperadas (${missingTables.length}) respecto al formato compatible: ${missingTables.join(', ')}.`
      );
    }
  }

  if (candidate.version === 2 && !candidate.manifest) {
    manifestMismatches.push('La versión 2 exige un manifiesto de exportación.');
  }

  for (const [tableName, rows] of Object.entries(candidate.tables)) {
    if (!Array.isArray(rows)) {
      errors.push(`La tabla "${tableName}" no contiene un arreglo de filas válido.`);
      rowCounts[tableName] = 0;
      continue;
    }
    rowCounts[tableName] = rows.length;

    if (!EXPECTED_SET_34.has(tableName)) {
      continue;
    }

    const knownCols = new Set<string>(KNOWN_TABLE_COLUMNS[tableName] || []);
    const destCols = options?.destinationColsByTable?.get(tableName);
    if (options?.destinationColsByTable && (!destCols || destCols.size === 0)) {
      errors.push(`La tabla destino "${tableName}" no existe en la base PostgreSQL.`);
      continue;
    }

    const extraCols = new Set<string>();
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(`La tabla "${tableName}" tiene una fila inválida en la posición ${idx}.`);
        continue;
      }
      for (const col of Object.keys(row)) {
        if (!SAFE_COL_RE.test(col)) {
          extraCols.add(col);
          continue;
        }
        if (!knownCols.has(col)) {
          extraCols.add(col);
          continue;
        }
        if (destCols && !destCols.has(col)) {
          extraCols.add(col);
        }
      }
    }

    if (extraCols.size > 0) {
      const sorted = Array.from(extraCols).sort();
      extraColumnsByTable[tableName] = sorted;
      errors.push(
        `Columnas no reconocidas en "${tableName}": ${sorted.map((c) => `${tableName}.${c}`).join(', ')}.`
      );
    }
  }

  if (candidate.manifest) {
    if (candidate.manifest.expectedTablesCount !== CURRENT_34_TABLES.length) {
      manifestMismatches.push(
        `expectedTablesCount del manifiesto (${candidate.manifest.expectedTablesCount}) difiere de ${CURRENT_34_TABLES.length}.`
      );
    }
    const manifestTables = candidate.manifest.tables || {};
    for (const expectedTable of CURRENT_34_TABLES) {
      const entry = manifestTables[expectedTable];
      if (!entry || entry.readable !== true) {
        manifestMismatches.push(`Manifiesto sin lectura verificada para tabla "${expectedTable}".`);
        continue;
      }
      const actualCount = rowCounts[expectedTable] ?? 0;
      if (entry.rowCount !== actualCount) {
        manifestMismatches.push(
          `Conteo divergente en "${expectedTable}": manifiesto=${entry.rowCount}, contenido=${actualCount}.`
        );
      }
      const expectedStatus = actualCount === 0 ? 'empty' : 'populated';
      if (entry.status !== expectedStatus) {
        manifestMismatches.push(
          `Estado divergente en "${expectedTable}": manifiesto=${entry.status}, contenido=${expectedStatus}.`
        );
      }
    }
  }

  if (manifestMismatches.length > 0) {
    errors.push(`Inconsistencias en el manifiesto: ${manifestMismatches.join(' | ')}`);
  }

  const ok =
    recognizedVersion &&
    checksumProvided &&
    validChecksum &&
    format !== 'unrecognized' &&
    extraTables.length === 0 &&
    missingTables.length === 0 &&
    Object.keys(extraColumnsByTable).length === 0 &&
    manifestMismatches.length === 0 &&
    errors.length === 0;

  return {
    ok,
    format,
    recognizedVersion,
    checksumProvided,
    validChecksum,
    extraTables,
    missingTables,
    extraColumnsByTable,
    manifestMismatches,
    rowCounts,
    errors,
  };
}

export function assertValidBackupPayload(
  payload: unknown,
  options?: { destinationColsByTable?: Map<string, Set<string>> }
): { payload: BackupPayloadShape; validation: BackupValidationReport } {
  const validation = validateBackupPayloadStructure(payload, options);
  if (!validation.ok) {
    throw new Error(
      `Respaldo rechazado por validación estructural/integridad: ${validation.errors.join(' ')}`
    );
  }
  return { payload: payload as BackupPayloadShape, validation };
}

export interface BackupParitySummary {
  ok: boolean;
  format: BackupFormatKind;
  recognizedVersion: boolean;
  checksumProvided: boolean;
  validChecksum: boolean;
  exportedAt: string;
  totalTables: number;
  usersCount: number;
  usersWithPasswordHash: number;
  eventsCount: number;
  guestsCount: number;
  vendorsCount: number;
  venuesCount: number;
  uploadedFilesCount: number;
  extraTables: string[];
  missingTables: string[];
  extraColumnsByTable: Record<string, string[]>;
  manifestMismatches: string[];
  errors: string[];
  tableCounts: Record<string, number>;
}

export function inspectBackupForPostgresMigration(backupFilePath: string): {
  payload: BackupPayloadShape;
  summary: BackupParitySummary;
} {
  const resolved = path.resolve(backupFilePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`No se encontró el archivo de respaldo: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  const payload = JSON.parse(raw) as BackupPayloadShape;
  const validation = validateBackupPayloadStructure(payload);

  const users = payload?.tables && Array.isArray(payload.tables.users) ? payload.tables.users : [];
  const tableCounts = validation.rowCounts;

  return {
    payload,
    summary: {
      ok: validation.ok,
      format: validation.format,
      recognizedVersion: validation.recognizedVersion,
      checksumProvided: validation.checksumProvided,
      validChecksum: validation.validChecksum,
      exportedAt: payload?.exportedAt || '',
      totalTables: Object.keys(tableCounts).length,
      usersCount: users.length,
      usersWithPasswordHash: users.filter((u) => typeof u.password_hash === 'string' && u.password_hash.includes(':')).length,
      eventsCount: tableCounts.events || 0,
      guestsCount: tableCounts.guests || 0,
      vendorsCount: tableCounts.vendors || 0,
      venuesCount: tableCounts.venues || 0,
      uploadedFilesCount: (tableCounts.uploaded_files || 0) + (tableCounts.catering_subfolder_files || 0),
      extraTables: validation.extraTables,
      missingTables: validation.missingTables,
      extraColumnsByTable: validation.extraColumnsByTable,
      manifestMismatches: validation.manifestMismatches,
      errors: validation.errors,
      tableCounts,
    },
  };
}

// Ejecución por CLI en modo dry-run (por defecto) o --apply (solo hacia PostgreSQL vacío)
async function runCli() {
  const fileArg = process.argv[2];
  const applyFlag = process.argv.includes('--apply');

  if (!fileArg) {
    console.error('Uso: npx tsx server/postgres/migrateFromBackup.ts <ruta-respaldo.json> [--apply]');
    process.exit(1);
  }

  const { payload, summary } = inspectBackupForPostgresMigration(fileArg);
  if (!summary.ok) {
    console.error('[Abortado] El respaldo no superó la validación estructural o de integridad:');
    for (const errLine of summary.errors) {
      console.error(` - ${errLine}`);
    }
    process.exit(2);
  }

  console.log('[Dry-run verificado] Resumen de integridad del respaldo:');
  console.log(JSON.stringify(summary, null, 2));

  if (!applyFlag) return;

  const host = (process.env.SQL_HOST || '').trim();
  const database = (process.env.SQL_DB_NAME || '').trim();
  const user = (process.env.SQL_MIGRATOR_USER || '').trim();
  const password = process.env.SQL_MIGRATOR_PASSWORD || '';
  const portRaw = Number(process.env.SQL_PORT || '5432');
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 5432;

  const missing: string[] = [];
  if (!host) missing.push('SQL_HOST');
  if (!database) missing.push('SQL_DB_NAME');
  if (!user) missing.push('SQL_MIGRATOR_USER');
  if (!password) missing.push('SQL_MIGRATOR_PASSWORD');

  if (missing.length > 0) {
    console.error(
      `[Abortado] Para ejecutar --apply faltan variables del rol migrador: ${missing.join(', ')}. No se modificó ningún dato.`
    );
    process.exit(3);
  }

  const { default: pg } = await import('pg');
  const { applySchemaAndVerify, importBackupToPostgres } = await import('./adapter.ts');
  const isUnixSocket = host.startsWith('/');
  const pool = new pg.Pool({
    host,
    port: isUnixSocket ? undefined : port,
    database,
    user,
    password,
    ssl: !isUnixSocket && process.env.SQL_SSL !== 'false'
      ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== 'false' }
      : false,
    max: 4,
    connectionTimeoutMillis: 10_000,
  });

  try {
    const schemaPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      await applySchemaAndVerify(pool, {
        version: '0001_initial_schema',
        description: 'Esquema inicial completo de Arpilar Planner',
        sql: schemaSql,
        appliedBy: user,
      });
    }

    const result = await importBackupToPostgres(pool, payload);
    console.log('[Importación verificada en PostgreSQL]:');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith('migrateFromBackup.ts')) {
  runCli().catch((err) => {
    console.error('[Error de importación]:', err instanceof Error ? err.message : String(err));
    process.exit(4);
  });
}
