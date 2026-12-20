/**
 * Repositorio de consultas parametrizadas para PostgreSQL 16 (Arpilar Planner).
 * Cubre todos los dominios principales utilizando `PostgresAdapter`,
 * eliminación lógica + archivado atómico en transacción y concurrencia optimista (`row_version`).
 */
import crypto from 'node:crypto';
import type { PostgresAdapter } from './adapter.ts';

export interface PgActor {
  id: string | null;
  name: string;
}

export class PostgresRepository {
  private readonly db: PostgresAdapter;

  constructor(db: PostgresAdapter) {
    this.db = db;
  }

  // --- Usuarios, credenciales y sesiones ---

  async findActiveUserByUsername(username: string) {
    return this.db.get(
      `SELECT id, username, password_hash, role, display_name, phone, email, planner_color,
              is_planner_manager, active, session_version, row_version, created_at, updated_at
       FROM users
       WHERE LOWER(username) = LOWER($1) AND active = 1 AND deleted_at IS NULL`,
      [username.trim()]
    );
  }

  async createSession(params: {
    userId: string;
    sessionVersion: number;
    expiresAtIso: string;
    viewAsUserId?: string | null;
  }) {
    const id = crypto.randomBytes(32).toString('hex');
    await this.db.run(
      `INSERT INTO user_sessions (id, user_id, session_version, expires_at, view_as_user_id, created_at)
       VALUES ($1, $2, $3, $4::timestamptz, $5, NOW())`,
      [id, params.userId, params.sessionVersion, params.expiresAtIso, params.viewAsUserId ?? null]
    );
    return id;
  }

  async findValidSession(sessionId: string) {
    return this.db.get(
      `SELECT s.*, u.username, u.role, u.display_name, u.planner_color, u.is_planner_manager, u.active, u.session_version AS user_session_version
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.active = 1
         AND u.deleted_at IS NULL
         AND s.session_version = u.session_version`,
      [sessionId]
    );
  }

  async revokeSession(sessionId: string) {
    await this.db.run(
      `UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`,
      [sessionId]
    );
  }

  // --- Eventos y concurrencia optimista ---

  async listEventsForUser(params: { role: string; userId: string }) {
    if (params.role === 'admin') {
      return this.db.all(`SELECT * FROM events WHERE deleted_at IS NULL ORDER BY start_at ASC`);
    }
    return this.db.all(
      `SELECT DISTINCT e.*
       FROM events e
       LEFT JOIN event_user_access eua ON eua.event_id = e.id
       WHERE e.deleted_at IS NULL
         AND (e.planner_id = $1 OR eua.user_id = $1)
       ORDER BY e.start_at ASC`,
      [params.userId]
    );
  }

  async getEventById(eventId: string) {
    return this.db.get(`SELECT * FROM events WHERE id = $1 AND deleted_at IS NULL`, [eventId]);
  }

  async updateEventWithGuard(params: {
    eventId: string;
    expectedRowVersion: number;
    updates: Record<string, unknown>;
    actor: PgActor;
  }) {
    return this.db.updateWithConcurrencyGuard({
      tableName: 'events',
      recordId: params.eventId,
      expectedRowVersion: params.expectedRowVersion,
      updates: params.updates,
      actorId: params.actor.id,
      actorName: params.actor.name,
      eventId: params.eventId,
    });
  }

  // --- Invitados, mesas y RSVP ---

  async listGuestsByEvent(eventId: string) {
    return this.db.all(
      `SELECT * FROM guests WHERE event_id = $1 AND deleted_at IS NULL ORDER BY last_name ASC, first_name ASC`,
      [eventId]
    );
  }

  async archiveGuest(guestId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'guests',
      recordId: guestId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listTablesByEvent(eventId: string) {
    return this.db.all(
      `SELECT * FROM tables_seating WHERE event_id = $1 AND deleted_at IS NULL ORDER BY name ASC`,
      [eventId]
    );
  }

  async archiveTable(tableId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'tables_seating',
      recordId: tableId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  // --- Proveedores, salones y catering ---

  async listActiveVendors() {
    return this.db.all(`SELECT * FROM vendors WHERE active = 1 AND deleted_at IS NULL ORDER BY category, name`);
  }

  async listActiveVenues() {
    return this.db.all(`SELECT * FROM venues WHERE active = 1 AND deleted_at IS NULL ORDER BY name`);
  }

  async listEventVendors(eventId: string) {
    return this.db.all(
      `SELECT * FROM event_vendors WHERE event_id = $1 AND deleted_at IS NULL ORDER BY category, name`,
      [eventId]
    );
  }

  async archiveEventVendor(eventVendorId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'event_vendors',
      recordId: eventVendorId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  // --- Tareas, cronograma, notas, visitas, calendario y CRM ---

  async listTasks(eventId: string) {
    return this.db.all(
      `SELECT * FROM tasks WHERE event_id = $1 AND deleted_at IS NULL ORDER BY phase, due_date, created_at`,
      [eventId]
    );
  }

  async archiveTask(taskId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'tasks',
      recordId: taskId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listScheduleItems(eventId: string) {
    return this.db.all(
      `SELECT * FROM event_schedule_items WHERE event_id = $1 AND deleted_at IS NULL ORDER BY start_time`,
      [eventId]
    );
  }

  async archiveScheduleItem(itemId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'event_schedule_items',
      recordId: itemId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listNotes(eventId: string, section?: 'couple' | 'planner') {
    if (section) {
      return this.db.all(
        `SELECT * FROM notes WHERE event_id = $1 AND section = $2 AND deleted_at IS NULL ORDER BY updated_at DESC`,
        [eventId, section]
      );
    }
    return this.db.all(
      `SELECT * FROM notes WHERE event_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC`,
      [eventId]
    );
  }

  async listVenueVisits(dateFrom?: string, dateTo?: string) {
    if (dateFrom && dateTo) {
      return this.db.all(
        `SELECT * FROM venue_visits WHERE visit_date BETWEEN $1 AND $2 AND deleted_at IS NULL ORDER BY visit_date, visit_time`,
        [dateFrom, dateTo]
      );
    }
    return this.db.all(
      `SELECT * FROM venue_visits WHERE deleted_at IS NULL ORDER BY visit_date DESC, visit_time ASC`
    );
  }

  async archiveVenueVisit(visitId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'venue_visits',
      recordId: visitId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listPersonalCalendarTasks(userId: string) {
    return this.db.all(
      `SELECT * FROM personal_calendar_tasks WHERE user_id = $1 AND deleted_at IS NULL ORDER BY due_date, due_time`,
      [userId]
    );
  }

  async archivePersonalCalendarTask(taskId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'personal_calendar_tasks',
      recordId: taskId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listCalendarEntries(eventId: string) {
    return this.db.all(
      `SELECT * FROM calendar_entries WHERE event_id = $1 AND deleted_at IS NULL ORDER BY start_at`,
      [eventId]
    );
  }

  async archiveCalendarEntry(entryId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'calendar_entries',
      recordId: entryId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listExecutiveDeals() {
    return this.db.all(
      `SELECT * FROM executive_deals WHERE deleted_at IS NULL ORDER BY updated_at DESC`
    );
  }

  async archiveExecutiveDeal(dealId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'executive_deals',
      recordId: dealId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async archiveExecutiveDealNote(noteId: string, actor: PgActor) {
    return this.db.archiveAndDeleteInTransaction({
      tableName: 'executive_deal_notes',
      recordId: noteId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  // --- Archivos (metadatos persistentes vinculados a GCS) ---

  async insertUploadedFileMetadata(params: {
    id: string;
    eventId: string;
    category: string;
    entityId?: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    storageBackend: 'gcs' | 'local';
    storageBucket: string;
    storagePath: string;
    objectGeneration: string;
    sha256Checksum: string;
    uploadedById: string;
    uploadedByName: string;
  }) {
    await this.db.run(
      `INSERT INTO uploaded_files
        (id, event_id, category, entity_id, original_name, mime_type, size_bytes,
         storage_backend, storage_bucket, storage_path, object_generation, sha256_checksum,
         uploaded_by_id, uploaded_by_name, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())`,
      [
        params.id,
        params.eventId,
        params.category,
        params.entityId || '',
        params.originalName,
        params.mimeType,
        params.sizeBytes,
        params.storageBackend,
        params.storageBucket,
        params.storagePath,
        params.objectGeneration,
        params.sha256Checksum,
        params.uploadedById,
        params.uploadedByName,
      ]
    );
  }

  // --- Papelera, historial y auditoría ---

  async listTrash(limit = 100) {
    return this.db.all(
      `SELECT * FROM deleted_records_trash ORDER BY deleted_at DESC LIMIT $1`,
      [Math.min(500, Math.max(1, limit))]
    );
  }

  async restoreTrashItem(trashId: string, actor: PgActor) {
    return this.db.restoreFromTrashInTransaction({
      trashId,
      actorId: actor.id,
      actorName: actor.name,
    });
  }

  async listChangeHistory(params: { tableName?: string; recordId?: string; limit?: number }) {
    const limit = Math.min(500, Math.max(1, params.limit ?? 100));
    if (params.tableName && params.recordId) {
      return this.db.all(
        `SELECT * FROM change_history WHERE table_name = $1 AND record_id = $2 ORDER BY created_at DESC LIMIT $3`,
        [params.tableName, params.recordId, limit]
      );
    }
    if (params.tableName) {
      return this.db.all(
        `SELECT * FROM change_history WHERE table_name = $1 ORDER BY created_at DESC LIMIT $2`,
        [params.tableName, limit]
      );
    }
    return this.db.all(
      `SELECT * FROM change_history ORDER BY created_at DESC LIMIT $1`,
      [limit]
    );
  }

  async writeAuditLog(params: {
    actorId: string | null;
    actorName: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  }) {
    await this.db.run(
      `INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, details_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
      [
        `aud_${crypto.randomUUID()}`,
        params.actorId,
        params.actorName,
        params.action,
        params.entityType,
        params.entityId,
        JSON.stringify(params.details || {}),
      ]
    );
  }
}
