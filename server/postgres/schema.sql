-- Arpilar Planner · Esquema PostgreSQL 16 definitivo (migración segura, aditiva y sin pérdida de datos)
-- Ejecutar únicamente con el rol administrativo `arpilar_migrator`, NUNCA con `arpilar_app`.
-- No contiene DROP TABLE, DROP COLUMN ni TRUNCATE.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  applied_by TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'planner', 'executive', 'couple')),
  display_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  planner_color TEXT NOT NULL DEFAULT '#6B7B65',
  is_planner_manager INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  session_version INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_version INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  view_as_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_user_sessions_user ON user_sessions(user_id);

CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  areas_json TEXT NOT NULL DEFAULT '[]',
  location_text TEXT NOT NULL DEFAULT '',
  maps_url TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6B7B65',
  active INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('catering', 'barra', 'djs', 'foto_video', 'ambientadoras', 'extras')),
  subcategory TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  instagram_handle TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  partner1_name TEXT NOT NULL DEFAULT '',
  partner2_name TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL CHECK (event_type IN ('casamiento', 'corporativo', 'xv', 'cumpleanos', 'personalizado')),
  custom_event_type TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL DEFAULT '',
  venue_id TEXT REFERENCES venues(id) ON DELETE RESTRICT,
  venue_name TEXT NOT NULL DEFAULT '',
  venue_area TEXT NOT NULL DEFAULT '',
  location_text TEXT NOT NULL DEFAULT '',
  expected_guests INTEGER NOT NULL DEFAULT 0,
  planner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  assigned_by_id TEXT,
  assigned_by_name TEXT NOT NULL DEFAULT '',
  sales_executive TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'en_proceso' CHECK (status IN ('en_proceso', 'finalizado')),
  manual_status_override INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  invitation_file_id TEXT,
  invitation_after_file_id TEXT,
  invitation_time_a_comer TEXT NOT NULL DEFAULT '',
  invitation_time_despues TEXT NOT NULL DEFAULT '',
  invitation_form_text_a_comer TEXT NOT NULL DEFAULT '',
  invitation_form_text_despues TEXT NOT NULL DEFAULT '',
  invitation_message TEXT NOT NULL DEFAULT '',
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
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_assignments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  previous_planner_id TEXT,
  previous_planner_name TEXT NOT NULL DEFAULT '',
  new_planner_id TEXT,
  new_planner_name TEXT NOT NULL DEFAULT '',
  changed_by_id TEXT NOT NULL,
  changed_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_user_access (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS tables_seating (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  size_type TEXT NOT NULL DEFAULT 'medium' CHECK (size_type IN ('medium', 'large')),
  capacity INTEGER NOT NULL DEFAULT 10,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  last_name TEXT NOT NULL,
  first_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  family_group TEXT NOT NULL DEFAULT '',
  is_original_list INTEGER NOT NULL DEFAULT 1,
  is_companion INTEGER NOT NULL DEFAULT 0,
  primary_guest_id TEXT REFERENCES guests(id) ON DELETE RESTRICT,
  companion_relation TEXT NOT NULL DEFAULT '',
  companion_relation_other TEXT NOT NULL DEFAULT '',
  rsvp_status TEXT NOT NULL DEFAULT 'pending' CHECK (rsvp_status IN ('pending', 'confirmed', 'declined')),
  diet TEXT NOT NULL DEFAULT 'none' CHECK (diet IN ('none', 'celiac', 'vegetarian', 'vegan', 'other')),
  celiac_mode TEXT NOT NULL DEFAULT '' CHECK (celiac_mode IN ('', 'sealed', 'adapted')),
  diet_other TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  table_id TEXT,
  possible_duplicate INTEGER NOT NULL DEFAULT 0,
  guest_segment TEXT NOT NULL DEFAULT 'a_comer' CHECK (guest_segment IN ('a_comer', 'despues_de_comer')),
  age_group TEXT NOT NULL DEFAULT 'adulto' CHECK (age_group IN ('adulto', 'adolescente', 'menor')),
  allowed_companions INTEGER NOT NULL DEFAULT 0,
  whatsapp TEXT NOT NULL DEFAULT '',
  invite_token TEXT NOT NULL DEFAULT '',
  invitation_sent_at TEXT,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_guests_event ON guests(event_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pg_guests_norm ON guests(event_id, normalized_name) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pg_guests_token ON guests(event_id, invite_token);

CREATE TABLE IF NOT EXISTS rsvp_submissions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  primary_guest_id TEXT,
  attending INTEGER NOT NULL,
  total_people INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS uploaded_files (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK (category IN ('invitation', 'proposal', 'tables_pdf', 'vendor_doc', 'guest_list_a_comer', 'guest_list_despues', 'event_layout')),
  entity_id TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_backend TEXT NOT NULL DEFAULT 'gcs',
  storage_bucket TEXT NOT NULL DEFAULT '',
  storage_path TEXT NOT NULL,
  object_generation TEXT NOT NULL DEFAULT '',
  sha256_checksum TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  is_current INTEGER NOT NULL DEFAULT 1,
  uploaded_by_id TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_vendors (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  vendor_id TEXT REFERENCES vendors(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'contratado' CHECK (status IN ('seleccionado', 'contratado', 'confirmado')),
  notes TEXT NOT NULL DEFAULT '',
  planner_private_notes TEXT NOT NULL DEFAULT '',
  couple_liked INTEGER NOT NULL DEFAULT 0,
  planner_confirmed INTEGER NOT NULL DEFAULT 0,
  catering_format TEXT NOT NULL DEFAULT '',
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_schedule_items (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  responsible TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_layout_notes (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_production_sheets (
  event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE RESTRICT,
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
  row_version INTEGER NOT NULL DEFAULT 1,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS catering_subfolders (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  event_vendor_id TEXT NOT NULL REFERENCES event_vendors(id) ON DELETE RESTRICT,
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
  row_version INTEGER NOT NULL DEFAULT 1,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  UNIQUE (event_id, event_vendor_id)
);

CREATE TABLE IF NOT EXISTS catering_subfolder_files (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  event_vendor_id TEXT NOT NULL REFERENCES event_vendors(id) ON DELETE RESTRICT,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_backend TEXT NOT NULL DEFAULT 'gcs',
  storage_bucket TEXT NOT NULL DEFAULT '',
  storage_path TEXT NOT NULL,
  object_generation TEXT NOT NULL DEFAULT '',
  sha256_checksum TEXT NOT NULL DEFAULT '',
  uploaded_by_id TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  section TEXT NOT NULL CHECK (section IN ('couple', 'planner')),
  content TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS event_phases (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  phase_number INTEGER NOT NULL,
  short_title TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (event_id, phase_number)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assignee TEXT NOT NULL CHECK (assignee IN ('couple', 'planner')),
  completed INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL DEFAULT '',
  due_time TEXT NOT NULL DEFAULT '',
  link_url TEXT NOT NULL DEFAULT '',
  source_note_id TEXT,
  phase INTEGER NOT NULL DEFAULT 0,
  invited_people TEXT NOT NULL DEFAULT '',
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_entries (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('reunion', 'visita', 'degustacion', 'otro')),
  title TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL DEFAULT '',
  all_day INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  meeting_url TEXT NOT NULL DEFAULT '',
  location_text TEXT NOT NULL DEFAULT '',
  maps_url TEXT NOT NULL DEFAULT '',
  participants TEXT NOT NULL DEFAULT 'both' CHECK (participants IN ('couple', 'planner', 'both')),
  invited_people TEXT NOT NULL DEFAULT '',
  created_by_id TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK (target_type IN ('task', 'calendar_entry')),
  target_id TEXT NOT NULL,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('1_week', '1_day', 'event_day', '2_hours', '1_hour', 'custom')),
  remind_at TEXT NOT NULL,
  recipients_json TEXT NOT NULL DEFAULT '[]',
  sent_at TEXT,
  cancelled_at TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_id TEXT REFERENCES events(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  target_section TEXT NOT NULL DEFAULT 'notificaciones',
  link_id TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_notifications_user ON notifications(recipient_user_id, created_at);

CREATE TABLE IF NOT EXISTS venue_visits (
  id TEXT PRIMARY KEY,
  visit_date TEXT NOT NULL,
  visit_time TEXT NOT NULL,
  slot_note TEXT NOT NULL DEFAULT '',
  venue_id TEXT REFERENCES venues(id) ON DELETE RESTRICT,
  venue_name TEXT NOT NULL DEFAULT '',
  venue_area TEXT NOT NULL DEFAULT '',
  venue_host_executive TEXT NOT NULL DEFAULT '',
  executive_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  executive_name TEXT NOT NULL DEFAULT '',
  client_names TEXT NOT NULL,
  comments TEXT NOT NULL DEFAULT '',
  pax TEXT NOT NULL DEFAULT '',
  tentative_event_date TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  meeting_notes TEXT NOT NULL DEFAULT '',
  visit_notes TEXT NOT NULL DEFAULT '',
  confirmation_status TEXT NOT NULL DEFAULT 'pendiente' CHECK (confirmation_status IN ('confirmada', 'pendiente', 'reprogramada', 'cancelada')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_venue_visits_date ON venue_visits(visit_date, visit_time) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS personal_calendar_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  due_date TEXT NOT NULL,
  due_time TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'seguimiento' CHECK (category IN ('visita', 'reunion', 'llamada', 'presupuesto', 'seguimiento', 'otro')),
  client_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  completed INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS executive_deals (
  id TEXT PRIMARY KEY,
  client_names TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  venue_id TEXT REFERENCES venues(id) ON DELETE RESTRICT,
  venue_name TEXT NOT NULL DEFAULT '',
  venue_area TEXT NOT NULL DEFAULT '',
  tentative_date TEXT NOT NULL DEFAULT '',
  pax TEXT NOT NULL DEFAULT '',
  current_stage TEXT NOT NULL DEFAULT 'primer_contacto' CHECK (current_stage IN ('primer_contacto', 'reunion_inicial', 'visita_salon', 'propuesta', 'reserva', 'cierre')),
  assigned_executive_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  assigned_executive_name TEXT NOT NULL DEFAULT '',
  linked_visit_id TEXT REFERENCES venue_visits(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'cerrado', 'descartado')),
  created_by_id TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS executive_deal_notes (
  id TEXT PRIMARY KEY,
  deal_id TEXT NOT NULL REFERENCES executive_deals(id) ON DELETE RESTRICT,
  stage TEXT NOT NULL CHECK (stage IN ('primer_contacto', 'reunion_inicial', 'visita_salon', 'propuesta', 'reserva', 'cierre')),
  content TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  deleted_by_id TEXT,
  deleted_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS improvement_suggestions (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  author_color TEXT NOT NULL DEFAULT '#6B7B65',
  is_planner_manager INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

-- Papelera de recuperación centralizada (permite restaurar registros archivados sin perder IDs ni relaciones)
CREATE TABLE IF NOT EXISTS deleted_records_trash (
  id TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  event_id TEXT,
  label TEXT NOT NULL DEFAULT '',
  snapshot_json JSONB NOT NULL,
  deleted_by_id TEXT,
  deleted_by_name TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restored_at TIMESTAMPTZ,
  restored_by_id TEXT,
  restored_by_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_pg_trash_table_record ON deleted_records_trash(table_name, record_id);

-- Historial inmutable de modificaciones (solo INSERT/SELECT para arpilar_app; prohibido UPDATE/DELETE)
CREATE TABLE IF NOT EXISTS change_history (
  id TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  event_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'archive', 'restore')),
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  changed_fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  before_json JSONB,
  after_json JSONB,
  row_version INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_change_history_record ON change_history(table_name, record_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL
);
