/**
 * Bootstrap y migraciones locales EXCLUSIVAS para SQLite de desarrollo.
 * NUNCA se importa ni ejecuta cuando DATABASE_BACKEND=postgres ni en Cloud Run.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OFFICIAL_ARPILAR_VENDORS } from './officialVendors.ts';
import { ORGANIZATION_PHASES } from '../src/lib/phases.ts';
import { assertSqliteAllowedForRuntime, isCloudRunEnvironment, resolveDatabaseBackend } from './postgres/config.ts';
import { getDataDirPath, getSqliteFilePath, getBackupsDirPath, getUploadsDirPath } from './database.ts';
import { generateInviteToken, getBuenosAiresNowParts, nowIso } from './utils.ts';

let db: any = null;

function ensureSoftDeleteAndVersionColumns(): void {
  const versionedTables = [
    'users', 'venues', 'vendors', 'events', 'tables_seating', 'guests',
    'event_vendors', 'event_schedule_items', 'event_layout_notes',
    'event_production_sheets', 'catering_subfolders', 'notes',
    'event_phases', 'tasks', 'calendar_entries', 'venue_visits',
    'personal_calendar_tasks', 'executive_deals',
  ];
  for (const tbl of versionedTables) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as { name: string }[];
      if (cols.length > 0 && !cols.some((c) => c.name === 'row_version')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1;`);
      }
    } catch { /* ignore */ }
  }

  const softDeleteTables = [
    'users', 'venues', 'vendors', 'events', 'tables_seating', 'guests',
    'uploaded_files', 'event_vendors', 'event_schedule_items',
    'event_layout_notes', 'catering_subfolder_files', 'notes',
    'event_phases', 'tasks', 'calendar_entries', 'venue_visits',
    'personal_calendar_tasks', 'executive_deals', 'executive_deal_notes',
  ];
  for (const tbl of softDeleteTables) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as { name: string }[];
      if (cols.length === 0) continue;
      if (!cols.some((c) => c.name === 'deleted_at')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN deleted_at TEXT;`);
      }
      if (!cols.some((c) => c.name === 'deleted_by_id')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN deleted_by_id TEXT;`);
      }
      if (!cols.some((c) => c.name === 'deleted_by_name')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN deleted_by_name TEXT;`);
      }
    } catch { /* ignore */ }
  }

  // Asegurar columnas de almacenamiento externo en tablas de archivos (compatibilidad 31->33)
  for (const tbl of ['uploaded_files', 'catering_subfolder_files']) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as { name: string }[];
      if (cols.length === 0) continue;
      const extras: [string, string][] = [
        ['storage_backend', "TEXT NOT NULL DEFAULT 'local'"],
        ['storage_bucket', "TEXT NOT NULL DEFAULT ''"],
        ['object_generation', "TEXT NOT NULL DEFAULT ''"],
        ['sha256_checksum', "TEXT NOT NULL DEFAULT ''"],
      ];
      for (const [colName, colDef] of extras) {
        if (!cols.some((c) => c.name === colName)) {
          db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${colName} ${colDef};`);
        }
      }
    } catch { /* ignore */ }
  }
}

function seedDefaultEventTasksSync(eventId: string, createdById: string, createdByName: string): void {
  const evFlag = db.prepare('SELECT phases_initialized FROM events WHERE id = ?').get(eventId) as { phases_initialized: number } | undefined;
  if (evFlag && evFlag.phases_initialized === 1) return;
  const now = nowIso();
  const existingPhasesCount = (db.prepare('SELECT COUNT(*) as c FROM event_phases WHERE event_id = ?').get(eventId) as { c: number }).c;
  if (existingPhasesCount === 0) {
    const phaseStmt = db.prepare('INSERT INTO event_phases (id, event_id, phase_number, short_title, title, subtitle, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    ORGANIZATION_PHASES.forEach((p, idx) => {
      phaseStmt.run(`phs_${crypto.randomUUID()}`, eventId, p.phase, p.shortTitle, p.title, p.subtitle, idx + 1, now);
    });
  }
  const existingPhased = (db.prepare('SELECT COUNT(*) as c FROM tasks WHERE event_id = ? AND phase > 0').get(eventId) as { c: number }).c;
  if (existingPhased === 0) {
    const stmt = db.prepare("INSERT INTO tasks (id, event_id, title, description, assignee, completed, due_date, due_time, link_url, source_note_id, phase, invited_people, created_by_id, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, '', '', '', NULL, ?, '', ?, ?, ?, ?)");
    for (const phaseDef of ORGANIZATION_PHASES) {
      for (const t of phaseDef.defaultTasks) {
        stmt.run(`tsk_${crypto.randomUUID()}`, eventId, t.title, t.description, t.assignee, phaseDef.phase, createdById, createdByName, now, now);
      }
    }
  }
  db.prepare('UPDATE events SET phases_initialized = 1 WHERE id = ?').run(eventId);
}

function syncPastEventsStatusSync(): void {
  const { dateStr, timeStr } = getBuenosAiresNowParts();
  const currentIsoMinute = `${dateStr}T${timeStr.slice(0, 5)}`;
  const rows = db.prepare("SELECT id, start_at, end_at FROM events WHERE status = 'en_proceso' AND manual_status_override = 0 AND deleted_at IS NULL").all() as { id: string; start_at: string; end_at: string }[];
  if (rows.length === 0) return;
  const now = nowIso();
  const upd = db.prepare("UPDATE events SET status = 'finalizado', updated_at = ? WHERE id = ?");
  for (const r of rows) {
    const ref = (r.end_at || r.start_at || '').trim();
    if (!ref) continue;
    const isPast = ref.includes('T') ? ref.slice(0, 16) < currentIsoMinute : ref.slice(0, 10) < dateStr;
    if (isPast) upd.run(now, r.id);
  }
}

export async function runSqliteBootstrap(options?: { seedCatalogs?: boolean }): Promise<void> {
  if (resolveDatabaseBackend() === 'postgres' || isCloudRunEnvironment()) {
    assertSqliteAllowedForRuntime();
    return;
  }
  const dataDir = getDataDirPath();
  for (const dir of [dataDir, getUploadsDirPath(), getBackupsDirPath(), path.join(getBackupsDirPath(), 'history')]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(getSqliteFilePath());
  try {
    rawDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch { /* ignore */ }
  rawDb.exec('PRAGMA journal_mode = DELETE;');
  rawDb.exec('PRAGMA synchronous = FULL;');
  rawDb.exec('PRAGMA busy_timeout = 5000;');
  rawDb.exec('PRAGMA foreign_keys = ON;');
  db = rawDb;
  try {
    initSchema();
    if (options?.seedCatalogs !== false) {
      seedInitialCatalogs();
    }
  } finally {
    rawDb.close();
    db = null;
  }
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL CHECK(role IN ('admin', 'planner', 'executive', 'couple')),
      display_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      planner_color TEXT NOT NULL DEFAULT '#6B7B65',
      is_planner_manager INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      session_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS access_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_version INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      view_as_user_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

    CREATE TABLE IF NOT EXISTS venues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      areas_json TEXT NOT NULL DEFAULT '[]',
      location_text TEXT NOT NULL DEFAULT '',
      maps_url TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#6B7B65',
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS counters (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      partner1_name TEXT NOT NULL DEFAULT '',
      partner2_name TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL CHECK(event_type IN ('casamiento', 'corporativo', 'xv', 'cumpleanos', 'personalizado')),
      custom_event_type TEXT NOT NULL DEFAULT '',
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL DEFAULT '',
      venue_id TEXT REFERENCES venues(id) ON DELETE SET NULL,
      venue_name TEXT NOT NULL DEFAULT '',
      venue_area TEXT NOT NULL DEFAULT '',
      location_text TEXT NOT NULL DEFAULT '',
      expected_guests INTEGER NOT NULL DEFAULT 0,
      planner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      assigned_by_id TEXT,
      assigned_by_name TEXT NOT NULL DEFAULT '',
      sales_executive TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'en_proceso' CHECK(status IN ('en_proceso', 'finalizado')),
      manual_status_override INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      invitation_file_id TEXT,
      invitation_after_file_id TEXT,
      invitation_time_a_comer TEXT NOT NULL DEFAULT '',
      invitation_time_despues TEXT NOT NULL DEFAULT '',
      invitation_form_text_a_comer TEXT NOT NULL DEFAULT '',
      invitation_form_text_despues TEXT NOT NULL DEFAULT '',
      invitation_message TEXT NOT NULL DEFAULT 'Hola!! te invitamos a nuestro casamiento, confirma asistencia mediante este link',
      closing_date TEXT NOT NULL DEFAULT '',
      event_format TEXT NOT NULL DEFAULT '',
      executive_comments TEXT NOT NULL DEFAULT '',
      confirmed_time TEXT NOT NULL DEFAULT '',
      confirmed_guests INTEGER,
      groom_name TEXT NOT NULL DEFAULT '',
      groom_phone TEXT NOT NULL DEFAULT '',
      groom_email TEXT NOT NULL DEFAULT '',
      bride_name TEXT NOT NULL DEFAULT '',
      bride_phone TEXT NOT NULL DEFAULT '',
      bride_email TEXT NOT NULL DEFAULT '',
      ceremony_in_venue TEXT NOT NULL DEFAULT '',
      ceremony_type TEXT NOT NULL DEFAULT '',
      ceremony_has_mass TEXT NOT NULL DEFAULT '',
      ceremony_officiant TEXT NOT NULL DEFAULT '',
      ceremony_duration TEXT NOT NULL DEFAULT '',
      ceremony_comments TEXT NOT NULL DEFAULT '',
      ceremony_location TEXT NOT NULL DEFAULT '',
      ceremony_bride_entry_time TEXT NOT NULL DEFAULT '',
      salon_round_tables_manual INTEGER,
      salon_tables_custom_note TEXT NOT NULL DEFAULT '',
      head_table_type TEXT NOT NULL DEFAULT '',
      head_table_capacity INTEGER,
      menu_subfolder_enabled INTEGER NOT NULL DEFAULT 0,
      vendors_notes TEXT NOT NULL DEFAULT '',
      vendors_planner_notes TEXT NOT NULL DEFAULT '',
      phases_initialized INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_assignments (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      previous_planner_id TEXT,
      previous_planner_name TEXT NOT NULL DEFAULT '',
      new_planner_id TEXT,
      new_planner_name TEXT NOT NULL DEFAULT '',
      changed_by_id TEXT NOT NULL,
      changed_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_user_access (
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      last_name TEXT NOT NULL,
      first_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      family_group TEXT NOT NULL DEFAULT '',
      is_original_list INTEGER NOT NULL DEFAULT 1,
      is_companion INTEGER NOT NULL DEFAULT 0,
      primary_guest_id TEXT REFERENCES guests(id) ON DELETE SET NULL,
      companion_relation TEXT NOT NULL DEFAULT '',
      companion_relation_other TEXT NOT NULL DEFAULT '',
      rsvp_status TEXT NOT NULL DEFAULT 'pending' CHECK(rsvp_status IN ('pending', 'confirmed', 'declined')),
      diet TEXT NOT NULL DEFAULT 'none' CHECK(diet IN ('none', 'celiac', 'vegetarian', 'vegan', 'other')),
      celiac_mode TEXT NOT NULL DEFAULT '' CHECK(celiac_mode IN ('', 'sealed', 'adapted')),
      diet_other TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT '',
      table_id TEXT,
      possible_duplicate INTEGER NOT NULL DEFAULT 0,
      guest_segment TEXT NOT NULL DEFAULT 'a_comer' CHECK(guest_segment IN ('a_comer', 'despues_de_comer')),
      age_group TEXT NOT NULL DEFAULT 'adulto' CHECK(age_group IN ('adulto', 'adolescente', 'menor')),
      allowed_companions INTEGER NOT NULL DEFAULT 0,
      whatsapp TEXT NOT NULL DEFAULT '',
      invite_token TEXT NOT NULL DEFAULT '',
      invitation_sent_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_guests_event ON guests(event_id);
    CREATE INDEX IF NOT EXISTS idx_guests_norm ON guests(event_id, normalized_name);
    CREATE INDEX IF NOT EXISTS idx_guests_token ON guests(event_id, invite_token);
    CREATE INDEX IF NOT EXISTS idx_guests_primary ON guests(event_id, primary_guest_id);

    CREATE TABLE IF NOT EXISTS rsvp_submissions (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      primary_guest_id TEXT,
      attending INTEGER NOT NULL,
      total_people INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tables_seating (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      size_type TEXT NOT NULL DEFAULT 'medium' CHECK(size_type IN ('medium', 'large')),
      capacity INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('invitation', 'proposal', 'tables_pdf', 'vendor_doc', 'guest_list_a_comer', 'guest_list_despues', 'event_layout')),
      entity_id TEXT NOT NULL DEFAULT '',
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      is_current INTEGER NOT NULL DEFAULT 1,
      uploaded_by_id TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('catering', 'barra', 'djs', 'foto_video', 'ambientadoras', 'extras')),
      subcategory TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      instagram_handle TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_vendors (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      vendor_id TEXT REFERENCES vendors(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'contratado' CHECK(status IN ('seleccionado', 'contratado', 'confirmado')),
      notes TEXT NOT NULL DEFAULT '',
      planner_private_notes TEXT NOT NULL DEFAULT '',
      couple_liked INTEGER NOT NULL DEFAULT 0,
      planner_confirmed INTEGER NOT NULL DEFAULT 0,
      catering_format TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_schedule_items (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      responsible TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_layout_notes (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_production_sheets (
      event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
      tables_summary_override TEXT NOT NULL DEFAULT '',
      general_comments TEXT NOT NULL DEFAULT '',
      salon_head_table_type TEXT NOT NULL DEFAULT '',
      salon_linen_type TEXT NOT NULL DEFAULT '',
      salon_details TEXT NOT NULL DEFAULT '',
      salon_centerpieces TEXT NOT NULL DEFAULT '',
      salon_comments TEXT NOT NULL DEFAULT '',
      decor_living_indoor TEXT NOT NULL DEFAULT '',
      decor_living_gallery TEXT NOT NULL DEFAULT '',
      decor_living_outdoor TEXT NOT NULL DEFAULT '',
      decor_detail TEXT NOT NULL DEFAULT '',
      decor_high_tables TEXT NOT NULL DEFAULT '',
      decor_comments TEXT NOT NULL DEFAULT '',
      menu_reception_stations TEXT NOT NULL DEFAULT '',
      menu_reception_premium TEXT NOT NULL DEFAULT '',
      menu_reception_comments TEXT NOT NULL DEFAULT '',
      menu_main_course TEXT NOT NULL DEFAULT '',
      menu_dessert TEXT NOT NULL DEFAULT '',
      menu_comments TEXT NOT NULL DEFAULT '',
      menu_cake TEXT NOT NULL DEFAULT '',
      menu_sweet_table TEXT NOT NULL DEFAULT '',
      menu_party_end TEXT NOT NULL DEFAULT '',
      drinks_bar_options TEXT NOT NULL DEFAULT '',
      drinks_comments TEXT NOT NULL DEFAULT '',
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS catering_subfolders (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      event_vendor_id TEXT NOT NULL REFERENCES event_vendors(id) ON DELETE CASCADE,
      notes TEXT NOT NULL DEFAULT '',
      reception_stations TEXT NOT NULL DEFAULT '',
      reception_premium TEXT NOT NULL DEFAULT '',
      reception_comments TEXT NOT NULL DEFAULT '',
      main_course TEXT NOT NULL DEFAULT '',
      dessert TEXT NOT NULL DEFAULT '',
      menu_comments TEXT NOT NULL DEFAULT '',
      cake TEXT NOT NULL DEFAULT '',
      sweet_table TEXT NOT NULL DEFAULT '',
      party_end TEXT NOT NULL DEFAULT '',
      selected_modality TEXT NOT NULL DEFAULT '',
      selected_items_json TEXT NOT NULL DEFAULT '[]',
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      UNIQUE(event_id, event_vendor_id)
    );

    CREATE TABLE IF NOT EXISTS catering_subfolder_files (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      event_vendor_id TEXT NOT NULL REFERENCES event_vendors(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      uploaded_by_id TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      section TEXT NOT NULL CHECK(section IN ('couple', 'planner')),
      content TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_phases (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      phase_number INTEGER NOT NULL,
      short_title TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(event_id, phase_number)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assignee TEXT NOT NULL CHECK(assignee IN ('couple', 'planner')),
      completed INTEGER NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL DEFAULT '',
      due_time TEXT NOT NULL DEFAULT '',
      link_url TEXT NOT NULL DEFAULT '',
      source_note_id TEXT,
      phase INTEGER NOT NULL DEFAULT 0,
      invited_people TEXT NOT NULL DEFAULT '',
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS calendar_entries (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('reunion', 'visita', 'degustacion', 'otro')),
      title TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL DEFAULT '',
      all_day INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      meeting_url TEXT NOT NULL DEFAULT '',
      location_text TEXT NOT NULL DEFAULT '',
      maps_url TEXT NOT NULL DEFAULT '',
      participants TEXT NOT NULL DEFAULT 'both' CHECK(participants IN ('couple', 'planner', 'both')),
      invited_people TEXT NOT NULL DEFAULT '',
      created_by_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL CHECK(target_type IN ('task', 'calendar_entry')),
      target_id TEXT NOT NULL,
      rule_type TEXT NOT NULL CHECK(rule_type IN ('1_week', '1_day', 'event_day', '2_hours', '1_hour', 'custom')),
      remind_at TEXT NOT NULL,
      recipients_json TEXT NOT NULL DEFAULT '[]',
      sent_at TEXT,
      cancelled_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      target_section TEXT NOT NULL DEFAULT 'notificaciones',
      link_id TEXT NOT NULL DEFAULT '',
      read_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(recipient_user_id, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS venue_visits (
      id TEXT PRIMARY KEY,
      visit_date TEXT NOT NULL,
      visit_time TEXT NOT NULL,
      slot_note TEXT NOT NULL DEFAULT '',
      venue_id TEXT REFERENCES venues(id) ON DELETE SET NULL,
      venue_name TEXT NOT NULL DEFAULT '',
      venue_area TEXT NOT NULL DEFAULT '',
      venue_host_executive TEXT NOT NULL DEFAULT '',
      executive_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      executive_name TEXT NOT NULL DEFAULT '',
      client_names TEXT NOT NULL,
      comments TEXT NOT NULL DEFAULT '',
      pax TEXT NOT NULL DEFAULT '',
      tentative_event_date TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      meeting_notes TEXT NOT NULL DEFAULT '',
      visit_notes TEXT NOT NULL DEFAULT '',
      confirmation_status TEXT NOT NULL DEFAULT 'pendiente' CHECK(confirmation_status IN ('confirmada', 'pendiente', 'reprogramada', 'cancelada')),
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_venue_visits_date ON venue_visits(visit_date, visit_time);

    CREATE TABLE IF NOT EXISTS personal_calendar_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      due_date TEXT NOT NULL,
      due_time TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'seguimiento' CHECK(category IN ('visita', 'reunion', 'llamada', 'presupuesto', 'seguimiento', 'otro')),
      client_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_personal_tasks_user ON personal_calendar_tasks(user_id, due_date);

    CREATE TABLE IF NOT EXISTS executive_deals (
      id TEXT PRIMARY KEY,
      client_names TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      venue_id TEXT REFERENCES venues(id) ON DELETE SET NULL,
      venue_name TEXT NOT NULL DEFAULT '',
      venue_area TEXT NOT NULL DEFAULT '',
      tentative_date TEXT NOT NULL DEFAULT '',
      pax TEXT NOT NULL DEFAULT '',
      current_stage TEXT NOT NULL DEFAULT 'primer_contacto' CHECK(current_stage IN ('primer_contacto', 'reunion_inicial', 'visita_salon', 'propuesta', 'reserva', 'cierre')),
      assigned_executive_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      assigned_executive_name TEXT NOT NULL DEFAULT '',
      linked_visit_id TEXT REFERENCES venue_visits(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'activo' CHECK(status IN ('activo', 'cerrado', 'descartado')),
      created_by_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_executive_deals_stage ON executive_deals(current_stage, updated_at);

    CREATE TABLE IF NOT EXISTS executive_deal_notes (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL REFERENCES executive_deals(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK(stage IN ('primer_contacto', 'reunion_inicial', 'visita_salon', 'propuesta', 'reserva', 'cierre')),
      content TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_executive_deal_notes_deal ON executive_deal_notes(deal_id, created_at);

    CREATE TABLE IF NOT EXISTS improvement_suggestions (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      author_color TEXT NOT NULL DEFAULT '#6B7B65',
      is_planner_manager INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_improvement_suggestions_created ON improvement_suggestions(created_at);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS deleted_records_trash (
      id TEXT PRIMARY KEY,
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      event_id TEXT,
      label TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL,
      deleted_by_id TEXT,
      deleted_by_name TEXT NOT NULL DEFAULT '',
      deleted_at TEXT NOT NULL,
      restored_at TEXT,
      restored_by_id TEXT,
      restored_by_name TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_trash_table_record ON deleted_records_trash(table_name, record_id);

    CREATE TABLE IF NOT EXISTS change_history (
      id TEXT PRIMARY KEY,
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      event_id TEXT,
      action TEXT NOT NULL CHECK(action IN ('create', 'update', 'archive', 'restore')),
      actor_id TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      changed_fields_json TEXT NOT NULL DEFAULT '[]',
      before_json TEXT,
      after_json TEXT,
      row_version INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_change_history_record ON change_history(table_name, record_id, created_at);
  `);

  db.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)`
  ).run('maintenance_mode', '0', 'Administración', nowIso());

  migrateUsersRoleIfNeeded();
  normalizeExistingEventCodes();
  migrateVendorsSchemaIfNeeded();
  migratePhase2SchemasIfNeeded();
  ensureSoftDeleteAndVersionColumns();
  // Backup restore runs via async helper after initAppDatabase().
}

export function migrateUsersRoleIfNeeded(): void {
  const tableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { sql?: string } | undefined;
  if (tableMeta?.sql?.includes("'executive'")) {
    return;
  }
  const existingCols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  const hasPlannerManager = existingCols.some((c) => c.name === 'is_planner_manager');
  const managerSelect = hasPlannerManager ? 'is_planner_manager' : '0';

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        role TEXT NOT NULL CHECK(role IN ('admin', 'planner', 'executive', 'couple')),
        display_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        planner_color TEXT NOT NULL DEFAULT '#6B7B65',
        is_planner_manager INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        session_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO users_new (id, username, password_hash, role, display_name, phone, email, planner_color, is_planner_manager, active, session_version, created_at, updated_at)
      SELECT id, username, password_hash, role, display_name, phone, email, planner_color, ${managerSelect}, active, session_version, created_at, updated_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}


export function migratePhase2SchemasIfNeeded(): void {
  const guestCols = db.prepare(`PRAGMA table_info(guests)`).all() as { name: string }[];
  const hasGuestCol = (name: string) => guestCols.some((c) => c.name === name);

  if (!hasGuestCol('guest_segment')) {
    db.exec(`ALTER TABLE guests ADD COLUMN guest_segment TEXT NOT NULL DEFAULT 'a_comer';`);
  }
  if (!hasGuestCol('age_group')) {
    db.exec(`ALTER TABLE guests ADD COLUMN age_group TEXT NOT NULL DEFAULT 'adulto';`);
  }
  if (!hasGuestCol('allowed_companions')) {
    db.exec(`ALTER TABLE guests ADD COLUMN allowed_companions INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!hasGuestCol('whatsapp')) {
    db.exec(`ALTER TABLE guests ADD COLUMN whatsapp TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasGuestCol('invite_token')) {
    db.exec(`ALTER TABLE guests ADD COLUMN invite_token TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasGuestCol('invitation_sent_at')) {
    db.exec(`ALTER TABLE guests ADD COLUMN invitation_sent_at TEXT;`);
  }

  const missingTokenRows = db
    .prepare(`SELECT id FROM guests WHERE invite_token = '' OR invite_token IS NULL`)
    .all() as { id: string }[];
  if (missingTokenRows.length > 0) {
    const upd = db.prepare(`UPDATE guests SET invite_token = ? WHERE id = ?`);
    for (const r of missingTokenRows) {
      upd.run(generateInviteToken(), r.id);
    }
  }

  db.exec(
    `UPDATE guests SET table_id = NULL WHERE guest_segment = 'despues_de_comer' AND table_id IS NOT NULL;`
  );

  const taskCols = db.prepare(`PRAGMA table_info(tasks)`).all() as { name: string }[];
  if (!taskCols.some((c) => c.name === 'phase')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN phase INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!taskCols.some((c) => c.name === 'invited_people')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN invited_people TEXT NOT NULL DEFAULT '';`);
  }

  const calCols = db.prepare(`PRAGMA table_info(calendar_entries)`).all() as { name: string }[];
  if (!calCols.some((c) => c.name === 'invited_people')) {
    db.exec(`ALTER TABLE calendar_entries ADD COLUMN invited_people TEXT NOT NULL DEFAULT '';`);
  }

  const eventCols = db.prepare(`PRAGMA table_info(events)`).all() as { name: string }[];
  const hasEventCol = (name: string) => eventCols.some((c) => c.name === name);
  if (!hasEventCol('invitation_after_file_id')) {
    db.exec(`ALTER TABLE events ADD COLUMN invitation_after_file_id TEXT;`);
  }
  if (!hasEventCol('invitation_time_a_comer')) {
    db.exec(`ALTER TABLE events ADD COLUMN invitation_time_a_comer TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasEventCol('invitation_time_despues')) {
    db.exec(`ALTER TABLE events ADD COLUMN invitation_time_despues TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasEventCol('invitation_form_text_a_comer')) {
    db.exec(`ALTER TABLE events ADD COLUMN invitation_form_text_a_comer TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasEventCol('invitation_form_text_despues')) {
    db.exec(`ALTER TABLE events ADD COLUMN invitation_form_text_despues TEXT NOT NULL DEFAULT '';`);
  }
  if (!hasEventCol('phases_initialized')) {
    db.exec(`ALTER TABLE events ADD COLUMN phases_initialized INTEGER NOT NULL DEFAULT 0;`);
  }
  const eventNewCols: [string, string][] = [
    ['closing_date', `TEXT NOT NULL DEFAULT ''`],
    ['event_format', `TEXT NOT NULL DEFAULT ''`],
    ['executive_comments', `TEXT NOT NULL DEFAULT ''`],
    ['confirmed_time', `TEXT NOT NULL DEFAULT ''`],
    ['confirmed_guests', `INTEGER`],
    ['groom_name', `TEXT NOT NULL DEFAULT ''`],
    ['groom_phone', `TEXT NOT NULL DEFAULT ''`],
    ['groom_email', `TEXT NOT NULL DEFAULT ''`],
    ['bride_name', `TEXT NOT NULL DEFAULT ''`],
    ['bride_phone', `TEXT NOT NULL DEFAULT ''`],
    ['bride_email', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_in_venue', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_type', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_has_mass', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_officiant', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_duration', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_comments', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_location', `TEXT NOT NULL DEFAULT ''`],
    ['ceremony_bride_entry_time', `TEXT NOT NULL DEFAULT ''`],
    ['salon_round_tables_manual', `INTEGER`],
    ['salon_tables_custom_note', `TEXT NOT NULL DEFAULT ''`],
    ['head_table_type', `TEXT NOT NULL DEFAULT ''`],
    ['head_table_capacity', `INTEGER`],
    ['menu_subfolder_enabled', `INTEGER NOT NULL DEFAULT 0`],
    ['vendors_notes', `TEXT NOT NULL DEFAULT ''`],
    ['vendors_planner_notes', `TEXT NOT NULL DEFAULT ''`],
  ];
  for (const [colName, colDef] of eventNewCols) {
    if (!hasEventCol(colName)) {
      db.exec(`ALTER TABLE events ADD COLUMN ${colName} ${colDef};`);
    }
  }

  const evVendorCols = db.prepare(`PRAGMA table_info(event_vendors)`).all() as { name: string }[];
  const hasEvVendorCol = (name: string) => evVendorCols.some((c) => c.name === name);
  const evVendorNewCols: [string, string][] = [
    ['planner_private_notes', `TEXT NOT NULL DEFAULT ''`],
    ['couple_liked', `INTEGER NOT NULL DEFAULT 0`],
    ['planner_confirmed', `INTEGER NOT NULL DEFAULT 0`],
    ['catering_format', `TEXT NOT NULL DEFAULT ''`],
  ];
  for (const [colName, colDef] of evVendorNewCols) {
    if (!hasEvVendorCol(colName)) {
      db.exec(`ALTER TABLE event_vendors ADD COLUMN ${colName} ${colDef};`);
    }
  }

  const cateringSubCols = db.prepare(`PRAGMA table_info(catering_subfolders)`).all() as { name: string }[];
  if (cateringSubCols.length > 0) {
    if (!cateringSubCols.some((c) => c.name === 'selected_modality')) {
      db.exec(`ALTER TABLE catering_subfolders ADD COLUMN selected_modality TEXT NOT NULL DEFAULT '';`);
    }
    if (!cateringSubCols.some((c) => c.name === 'selected_items_json')) {
      db.exec(`ALTER TABLE catering_subfolders ADD COLUMN selected_items_json TEXT NOT NULL DEFAULT '[]';`);
    }
  }

  db.prepare(
    `UPDATE events
     SET invitation_message = 'Hola!! te invitamos a nuestro casamiento, confirma asistencia mediante este link'
     WHERE invitation_message = '¡Nos casamos! Nos encantaría compartir este día con vos. Mirá la invitación y confirmá tu asistencia: [LINK]'`
  ).run();

  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (userCols.length > 0 && !userCols.some((c) => c.name === 'is_planner_manager')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_planner_manager INTEGER NOT NULL DEFAULT 0;`);
  }

  const sessionCols = db.prepare(`PRAGMA table_info(user_sessions)`).all() as { name: string }[];
  if (sessionCols.length > 0 && !sessionCols.some((c) => c.name === 'view_as_user_id')) {
    db.exec(`ALTER TABLE user_sessions ADD COLUMN view_as_user_id TEXT;`);
  }

  const visitCols = db.prepare(`PRAGMA table_info(venue_visits)`).all() as { name: string }[];
  if (visitCols.length > 0 && !visitCols.some((c) => c.name === 'visit_notes')) {
    db.exec(`ALTER TABLE venue_visits ADD COLUMN visit_notes TEXT NOT NULL DEFAULT '';`);
  }

  const venueCols = db.prepare(`PRAGMA table_info(venues)`).all() as { name: string }[];
  if (venueCols.length > 0 && !venueCols.some((c) => c.name === 'maps_url')) {
    db.exec(`ALTER TABLE venues ADD COLUMN maps_url TEXT NOT NULL DEFAULT '';`);
  }

  const notifCols = db.prepare(`PRAGMA table_info(notifications)`).all() as { name: string; notnull: number }[];
  const notifEventCol = notifCols.find((c) => c.name === 'event_id');
  const hasNotifLinkId = notifCols.some((c) => c.name === 'link_id');
  if ((notifEventCol && notifEventCol.notnull === 1) || !hasNotifLinkId) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE notifications_new (
          id TEXT PRIMARY KEY,
          recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          target_section TEXT NOT NULL DEFAULT 'notificaciones',
          link_id TEXT NOT NULL DEFAULT '',
          read_at TEXT,
          created_at TEXT NOT NULL
        );
      `);
      const linkSelect = hasNotifLinkId ? 'link_id' : "''";
      db.exec(`
        INSERT INTO notifications_new (id, recipient_user_id, event_id, title, body, target_section, link_id, read_at, created_at)
        SELECT id, recipient_user_id, event_id, title, body, target_section, ${linkSelect}, read_at, created_at
        FROM notifications;
        DROP TABLE notifications;
        ALTER TABLE notifications_new RENAME TO notifications;
        CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(recipient_user_id, created_at);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const filesMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'uploaded_files'`)
    .get() as { sql?: string } | undefined;
  const filesCols = db.prepare(`PRAGMA table_info(uploaded_files)`).all() as { name: string }[];
  const hasEntityId = filesCols.some((c) => c.name === 'entity_id');
  const hasVendorDocCat = Boolean(
    filesMeta?.sql?.includes("'vendor_doc'") &&
      filesMeta?.sql?.includes("'guest_list_a_comer'") &&
      filesMeta?.sql?.includes("'event_layout'")
  );

  if (!hasEntityId || !hasVendorDocCat) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE uploaded_files_new (
          id TEXT PRIMARY KEY,
          event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
          category TEXT NOT NULL CHECK(category IN ('invitation', 'proposal', 'tables_pdf', 'vendor_doc', 'guest_list_a_comer', 'guest_list_despues', 'event_layout')),
          entity_id TEXT NOT NULL DEFAULT '',
          original_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          storage_path TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          is_current INTEGER NOT NULL DEFAULT 1,
          uploaded_by_id TEXT NOT NULL,
          uploaded_by_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      const entitySelect = hasEntityId ? 'entity_id' : "''";
      db.exec(`
        INSERT INTO uploaded_files_new (id, event_id, category, entity_id, original_name, mime_type, size_bytes, storage_path, version, is_current, uploaded_by_id, uploaded_by_name, created_at)
        SELECT id, event_id, category, ${entitySelect}, original_name, mime_type, size_bytes, storage_path, version, is_current, uploaded_by_id, uploaded_by_name, created_at
        FROM uploaded_files;
        DROP TABLE uploaded_files;
        ALTER TABLE uploaded_files_new RENAME TO uploaded_files;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

export function migrateVendorsSchemaIfNeeded(): void {
  const tableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vendors'`)
    .get() as { sql?: string } | undefined;
  const cols = db.prepare(`PRAGMA table_info(vendors)`).all() as { name: string }[];
  const hasEmail = cols.some((c) => c.name === 'email');
  const hasNewCategories = Boolean(tableMeta?.sql?.includes("'catering'") && tableMeta?.sql?.includes("'foto_video'"));

  if (hasEmail && hasNewCategories) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE vendors_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL CHECK(category IN ('catering', 'barra', 'djs', 'foto_video', 'ambientadoras', 'extras')),
        subcategory TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        website_url TEXT NOT NULL DEFAULT '',
        instagram_handle TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
    `);
    const emailSelect = hasEmail ? 'email' : "''";
    db.exec(`
      INSERT INTO vendors_new (id, name, category, subcategory, description, website_url, instagram_handle, phone, email, image_url, active, updated_at)
      SELECT id, name, category, subcategory, description, website_url, instagram_handle, phone, ${emailSelect}, image_url, active, updated_at
      FROM vendors;
      DROP TABLE vendors;
      ALTER TABLE vendors_new RENAME TO vendors;
    `);
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function normalizeExistingEventCodes(): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const rows = db
      .prepare(`SELECT id, code FROM events ORDER BY created_at ASC, id ASC`)
      .all() as { id: string; code: string }[];

    if (rows.length === 0) {
      db.exec('COMMIT;');
      return;
    }

    const usedNums = new Set<number>();
    const invalidRows: { id: string; code: string }[] = [];

    for (const r of rows) {
      if (/^\d{4}$/.test(r.code)) {
        const parsed = parseInt(r.code, 10);
        if (parsed >= 100 && !usedNums.has(parsed)) {
          usedNums.add(parsed);
          continue;
        }
      }
      invalidRows.push(r);
    }

    let nextCandidate = 100;
    const updateCode = db.prepare(`UPDATE events SET code = ? WHERE id = ?`);

    for (const r of invalidRows) {
      while (usedNums.has(nextCandidate)) {
        nextCandidate++;
      }
      if (nextCandidate > 9999) {
        throw new Error('Se alcanzó el límite máximo de IDs de eventos (9999).');
      }
      const codeStr = String(nextCandidate).padStart(4, '0');
      updateCode.run(codeStr, r.id);
      usedNums.add(nextCandidate);
      nextCandidate++;
    }

    let maxUsed = 99;
    for (const n of usedNums) {
      if (n > maxUsed) maxUsed = n;
    }

    const existingCounter = db
      .prepare(`SELECT value FROM counters WHERE key = 'wedding_code'`)
      .get() as { value: number } | undefined;
    const targetNext = Math.max(100, maxUsed + 1, existingCounter?.value || 100);

    db.prepare(
      `INSERT INTO counters (key, value) VALUES ('wedding_code', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(targetNext);
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function seedInitialCatalogs(): void {
  const now = nowIso();
  const venueCount = (db.prepare(`SELECT COUNT(*) as c FROM venues`).get() as { c: number }).c;
  if (venueCount === 0) {
    const initialVenues = [
      {
        id: 'venue_el_tata',
        name: 'El Tata',
        areas: [],
        locationText: '',
        color: '#256B12',
      },
      {
        id: 'venue_espacio_mendoza',
        name: 'Espacio Mendoza',
        areas: ['Bosque', 'Molino', 'Posada', 'Vivero'],
        locationText: '',
        color: '#7A0B7A',
      },
      {
        id: 'venue_finca_madero',
        name: 'Finca Madero',
        areas: ['Ombú', 'Roble'],
        locationText: '',
        color: '#800E13',
      },
      {
        id: 'venue_las_cortaderas',
        name: 'Las Cortaderas',
        areas: [],
        locationText: '',
        color: '#8B8E8D',
      },
      {
        id: 'venue_santa_lucia',
        name: 'Santa Lucía',
        areas: [],
        locationText: '',
        color: '#11258F',
      },
    ];

    const stmt = db.prepare(
      `INSERT INTO venues (id, name, areas_json, location_text, color, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)`
    );
    for (const v of initialVenues) {
      stmt.run(v.id, v.name, JSON.stringify(v.areas), v.locationText, v.color, now);
    }
  }

  const allowLegacyRewrites = process.env.ALLOW_LEGACY_STARTUP_REWRITES === 'true';

  const paletteSynced = db
    .prepare(`SELECT value FROM counters WHERE key = 'venues_initials_palette_v1'`)
    .get() as { value: number } | undefined;

  if (!paletteSynced && allowLegacyRewrites) {
    const paletteUpdates: { id: string; color: string; areas?: string[] }[] = [
      { id: 'venue_espacio_mendoza', color: '#7A0B7A', areas: ['Bosque', 'Molino', 'Posada', 'Vivero'] },
      { id: 'venue_finca_madero', color: '#800E13', areas: ['Ombú', 'Roble'] },
      { id: 'venue_las_cortaderas', color: '#8B8E8D' },
      { id: 'venue_el_tata', color: '#256B12' },
      { id: 'venue_santa_lucia', color: '#11258F' },
    ];
    for (const pu of paletteUpdates) {
      if (pu.areas) {
        db.prepare(`UPDATE venues SET color = ?, areas_json = ?, updated_at = ? WHERE id = ?`).run(
          pu.color,
          JSON.stringify(pu.areas),
          now,
          pu.id
        );
      } else {
        db.prepare(`UPDATE venues SET color = ?, updated_at = ? WHERE id = ?`).run(pu.color, now, pu.id);
      }
    }
    db.prepare(
      `INSERT INTO counters (key, value) VALUES ('venues_initials_palette_v1', 1)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run();
  }

  const paletteV2Synced = db
    .prepare(`SELECT value FROM counters WHERE key = 'venues_color_scheme_v2'`)
    .get() as { value: number } | undefined;

  if (!paletteV2Synced && allowLegacyRewrites) {
    const emRow = db
      .prepare(`SELECT areas_json FROM venues WHERE id = 'venue_espacio_mendoza'`)
      .get() as { areas_json: string } | undefined;
    let emAreas = ['Bosque', 'Molino', 'Posada', 'Vivero'];
    if (emRow) {
      try {
        const parsed = JSON.parse(emRow.areas_json) as unknown;
        if (Array.isArray(parsed)) {
          const clean = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
          if (!clean.some((a) => a.trim().toLowerCase() === 'posada')) {
            clean.push('Posada');
          }
          emAreas = clean;
        }
      } catch {
        emAreas = ['Bosque', 'Molino', 'Posada', 'Vivero'];
      }
    }
    const v2Updates: { id: string; color: string; areas?: string[] }[] = [
      { id: 'venue_espacio_mendoza', color: '#7A0B7A', areas: emAreas },
      { id: 'venue_finca_madero', color: '#800E13' },
      { id: 'venue_las_cortaderas', color: '#8B8E8D' },
      { id: 'venue_el_tata', color: '#256B12' },
      { id: 'venue_santa_lucia', color: '#11258F' },
    ];
    for (const u of v2Updates) {
      if (u.areas) {
        db.prepare(`UPDATE venues SET color = ?, areas_json = ?, updated_at = ? WHERE id = ?`).run(
          u.color,
          JSON.stringify(u.areas),
          now,
          u.id
        );
      } else {
        db.prepare(`UPDATE venues SET color = ?, updated_at = ? WHERE id = ?`).run(u.color, now, u.id);
      }
    }
    db.prepare(
      `INSERT INTO counters (key, value) VALUES ('venues_color_scheme_v2', 1)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run();
  }

  const bosqueMigrated = db
    .prepare(`SELECT value FROM counters WHERE key = 'venue_em_bosque_migration_v1'`)
    .get() as { value: number } | undefined;

  if (!bosqueMigrated && allowLegacyRewrites) {
    const emVenue = db
      .prepare(`SELECT areas_json FROM venues WHERE id = 'venue_espacio_mendoza'`)
      .get() as { areas_json: string } | undefined;
    if (emVenue) {
      try {
        const parsed = JSON.parse(emVenue.areas_json) as unknown;
        if (Array.isArray(parsed)) {
          const updatedAreas = parsed.map((a) =>
            typeof a === 'string' && a.trim().toLowerCase() === 'bodega' ? 'Bosque' : a
          );
          db.prepare(
            `UPDATE venues SET areas_json = ?, updated_at = ? WHERE id = 'venue_espacio_mendoza'`
          ).run(JSON.stringify(updatedAreas), now);
        }
      } catch {
        db.prepare(
          `UPDATE venues SET areas_json = ?, updated_at = ? WHERE id = 'venue_espacio_mendoza'`
        ).run(JSON.stringify(['Bosque', 'Molino', 'Vivero']), now);
      }
    }
    db.prepare(
      `UPDATE events
       SET venue_area = 'Bosque',
           location_text = REPLACE(location_text, 'Espacio Mendoza · Bodega', 'Espacio Mendoza · Bosque'),
           updated_at = ?
       WHERE (venue_id = 'venue_espacio_mendoza' OR LOWER(venue_name) LIKE '%espacio mendoza%')
         AND LOWER(TRIM(venue_area)) = 'bodega'`
    ).run(now);
    db.prepare(
      `UPDATE venue_visits
       SET venue_area = 'Bosque',
           updated_at = ?
       WHERE (venue_id = 'venue_espacio_mendoza' OR LOWER(venue_name) LIKE '%espacio mendoza%')
         AND LOWER(TRIM(venue_area)) = 'bodega'`
    ).run(now);
    db.prepare(
      `INSERT INTO counters (key, value) VALUES ('venue_em_bosque_migration_v1', 1)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run();
  }

  const copyCleaned = db
    .prepare(`SELECT value FROM counters WHERE key = 'venue_clean_copy_v1'`)
    .get() as { value: number } | undefined;

  if (!copyCleaned && allowLegacyRewrites) {
    db.prepare(
      `UPDATE venues
       SET location_text = '', updated_at = ?
       WHERE location_text LIKE 'Ubicación verificada por Arpilar%'`
    ).run(now);
    db.prepare(
      `UPDATE events
       SET location_text = '', updated_at = ?
       WHERE location_text LIKE 'Ubicación verificada por Arpilar%'`
    ).run(now);
    db.prepare(
      `UPDATE events
       SET location_text = REPLACE(location_text, ' · Sector ', ' · '), updated_at = ?
       WHERE location_text LIKE '% · Sector %'`
    ).run(now);
    db.prepare(
      `UPDATE calendar_entries
       SET location_text = REPLACE(location_text, ' · Sector ', ' · '), updated_at = ?
       WHERE location_text LIKE '% · Sector %'`
    ).run(now);
    db.prepare(
      `UPDATE calendar_entries
       SET title = REPLACE(title, 'sector ', 'salón '), updated_at = ?
       WHERE title LIKE '%sector %'`
    ).run(now);
    db.prepare(
      `UPDATE notes
       SET content = REPLACE(content, 'sector ', 'salón '), updated_at = ?
       WHERE content LIKE '%sector %'`
    ).run(now);
    db.prepare(
      `UPDATE event_schedule_items
       SET notes = REPLACE(notes, 'sector ', 'salón '), updated_at = ?
       WHERE notes LIKE '%sector %'`
    ).run(now);
    db.prepare(
      `INSERT INTO counters (key, value) VALUES ('venue_clean_copy_v1', 1)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run();
  }

  const officialSynced = db
    .prepare(`SELECT value FROM counters WHERE key = 'official_vendors_2026_v3'`)
    .get() as { value: number } | undefined;
  const vendorCount = (db.prepare(`SELECT COUNT(*) as c FROM vendors`).get() as { c: number }).c;

  if (!officialSynced || vendorCount === 0) {
    const legacyIds = [
      'vendor_amb_1',
      'vendor_amb_2',
      'vendor_dj_1',
      'vendor_dj_2',
      'vendor_barra_1',
      'vendor_barra_2',
      'vendor_ext_zapatos',
      'vendor_ext_cotillon',
      'vendor_ext_trajes',
      'vendor_ext_juegos',
      'vendor_ext_cabina',
    ];
    db.exec('BEGIN IMMEDIATE;');
    try {
      const deactivateStmt = db.prepare(`UPDATE vendors SET active = 0, updated_at = ? WHERE id = ?`);
      for (const lid of legacyIds) {
        deactivateStmt.run(now, lid);
      }

      // Política estricta: nunca sobrescribir proveedores existentes ni personalizados al iniciar.
      // Solo inserta los que no existan aún por ID.
      const insertIgnoreStmt = db.prepare(
        `INSERT OR IGNORE INTO vendors (id, name, category, subcategory, description, website_url, instagram_handle, phone, email, image_url, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      );
      for (const v of OFFICIAL_ARPILAR_VENDORS) {
        insertIgnoreStmt.run(
          v.id,
          v.name,
          v.category,
          v.subcategory,
          v.description,
          v.websiteUrl,
          v.instagramHandle,
          v.phone,
          v.email,
          v.imageUrl,
          now
        );
      }

      db.prepare(
        `INSERT INTO counters (key, value) VALUES ('official_vendors_2026_v3', 1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run();
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  // Ensure every existing event has the 6-phase checklist tasks pre-established
  const allEvents = db.prepare(`SELECT id, created_by FROM events`).all() as { id: string; created_by: string }[];
  for (const ev of allEvents) {
    seedDefaultEventTasksSync(ev.id, ev.created_by || 'system', 'Arpilar');
  }

  syncPastEventsStatusSync();
}
