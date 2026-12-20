import crypto from 'node:crypto';
import { appDb, type AppDatabase, type AppDbExecutor } from './database.ts';
import { getBuenosAiresNowParts, nowIso } from './utils.ts';

export type ReminderRuleType =
  | '1_week'
  | '1_day'
  | 'event_day'
  | '2_hours'
  | '1_hour'
  | 'custom';

/**
 * Converts a local Argentina (UTC-03:00) YYYY-MM-DD and optional HH:mm into a UTC Date.
 */
export function argentinaLocalToDate(dateStr: string, timeStr?: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const dateOnly = dateStr.slice(0, 10);
  const timePart = timeStr && /^\d{2}:\d{2}/.test(timeStr) ? timeStr.slice(0, 5) : '09:00';
  const iso = `${dateOnly}T${timePart}:00-03:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function argentinaDateTimeStringToDate(dateTimeStr: string): Date | null {
  if (!dateTimeStr) return null;
  if (dateTimeStr.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(dateTimeStr)) {
    const d = new Date(dateTimeStr);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const normalized = dateTimeStr.length === 10 ? `${dateTimeStr}T09:00:00-03:00` : `${dateTimeStr.slice(0, 16)}:00-03:00`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function computeReminderInstant(
  targetStartAt: string,
  allDay: boolean,
  ruleType: ReminderRuleType,
  customAt?: string
): { ok: true; remindAtIso: string } | { ok: false; error: string } {
  const baseDate = allDay
    ? argentinaLocalToDate(targetStartAt.slice(0, 10), '09:00')
    : argentinaDateTimeStringToDate(targetStartAt);

  if (!baseDate) {
    return { ok: false, error: 'Fecha de referencia inválida para programar la alerta.' };
  }

  let remindDate: Date;
  if (ruleType === '1_week') {
    remindDate = new Date(baseDate.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (ruleType === '1_day') {
    remindDate = new Date(baseDate.getTime() - 24 * 60 * 60 * 1000);
  } else if (ruleType === 'event_day') {
    const sameDay09 = argentinaLocalToDate(targetStartAt.slice(0, 10), '09:00');
    if (!sameDay09) return { ok: false, error: 'No se pudo calcular el día del evento.' };
    if (!allDay && baseDate.getTime() < sameDay09.getTime()) {
      return {
        ok: false,
        error: 'La cita comienza antes de las 09:00. Elegí una alerta personalizada o anticipada.',
      };
    }
    remindDate = sameDay09;
  } else if (ruleType === '2_hours') {
    remindDate = new Date(baseDate.getTime() - 2 * 60 * 60 * 1000);
  } else if (ruleType === '1_hour') {
    remindDate = new Date(baseDate.getTime() - 1 * 60 * 60 * 1000);
  } else {
    if (!customAt) {
      return { ok: false, error: 'Indicá fecha y hora para la alerta personalizada.' };
    }
    const parsedCustom = argentinaDateTimeStringToDate(customAt);
    if (!parsedCustom) {
      return { ok: false, error: 'Fecha y hora personalizada inválida.' };
    }
    if (parsedCustom.getTime() >= baseDate.getTime()) {
      return { ok: false, error: 'La alerta personalizada debe ser previa al inicio o vencimiento.' };
    }
    remindDate = parsedCustom;
  }

  if (remindDate.getTime() <= Date.now()) {
    return { ok: false, error: 'No se pueden programar alertas en el pasado.' };
  }

  return { ok: true, remindAtIso: remindDate.toISOString() };
}

export async function resolveEventRecipientUserIds(
  eventId: string,
  scope: 'couple' | 'planner' | 'both',
  executor: AppDbExecutor = appDb
): Promise<string[]> {
  const recipients = new Set<string>();
  const ev = await executor
    .prepare(`SELECT planner_id FROM events WHERE id = ? AND deleted_at IS NULL`)
    .get<{ planner_id: string | null }>(eventId);
  if (!ev) return [];

  if ((scope === 'planner' || scope === 'both') && ev.planner_id) {
    recipients.add(ev.planner_id);
  }
  if (scope === 'couple' || scope === 'both') {
    const coupleRows = await executor
      .prepare(`SELECT user_id FROM event_user_access WHERE event_id = ?`)
      .all<{ user_id: string }>(eventId);
    for (const row of coupleRows) {
      recipients.add(row.user_id);
    }
  }
  return Array.from(recipients);
}

export async function cancelTargetReminders(
  targetType: 'task' | 'calendar_entry',
  targetId: string,
  executor: AppDbExecutor = appDb
): Promise<void> {
  await executor
    .prepare(
      `UPDATE reminders SET cancelled_at = ? WHERE target_type = ? AND target_id = ? AND sent_at IS NULL AND cancelled_at IS NULL`
    )
    .run(nowIso(), targetType, targetId);
}

let maintenanceRunning = false;

export interface ProcessDueRemindersResult {
  claimedReminders: number;
  cancelledReminders: number;
  notificationsCreated: number;
}

export async function processDueReminders(
  executor: AppDatabase = appDb,
  nowOverride?: string
): Promise<ProcessDueRemindersResult> {
  const now = nowOverride || nowIso();
  const dueIds = (
    await executor
      .prepare(
        `SELECT id FROM reminders WHERE sent_at IS NULL AND cancelled_at IS NULL AND remind_at <= ? ORDER BY remind_at ASC`
      )
      .all<{ id: string }>(now)
  ).map((r) => r.id);

  let claimedReminders = 0;
  let cancelledReminders = 0;
  let notificationsCreated = 0;

  for (const remId of dueIds) {
    await executor.withTransaction(async (tx) => {
      const remQuery =
        tx.backend === 'postgres'
          ? `SELECT * FROM reminders WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL FOR UPDATE SKIP LOCKED`
          : `SELECT * FROM reminders WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL`;
      const rem = await tx.prepare(remQuery).get<{
        id: string;
        event_id: string;
        target_type: 'task' | 'calendar_entry';
        target_id: string;
        rule_type: string;
        remind_at: string;
        recipients_json: string;
      }>(remId);

      if (!rem) {
        return;
      }

      const ev = await tx
        .prepare(`SELECT id, name, planner_id FROM events WHERE id = ? AND deleted_at IS NULL`)
        .get<{ id: string; name: string; planner_id: string | null }>(rem.event_id);

      if (!ev) {
        const cancelRes = await tx
          .prepare(`UPDATE reminders SET cancelled_at = ? WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL`)
          .run(now, rem.id);
        if (Number(cancelRes.changes) > 0) cancelledReminders += 1;
        return;
      }

      let title = 'Recordatorio de evento';
      let body = '';
      let targetSection = 'calendario';

      if (rem.target_type === 'task') {
        const task = await tx
          .prepare(`SELECT title, completed, due_date, due_time FROM tasks WHERE id = ? AND deleted_at IS NULL`)
          .get<{ title: string; completed: number; due_date: string; due_time: string }>(rem.target_id);
        if (!task || task.completed === 1) {
          const cancelRes = await tx
            .prepare(`UPDATE reminders SET cancelled_at = ? WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL`)
            .run(now, rem.id);
          if (Number(cancelRes.changes) > 0) cancelledReminders += 1;
          return;
        }
        title = `Recordatorio de tarea: ${task.title}`;
        body = task.due_date ? `Vencimiento: ${task.due_date}${task.due_time ? ` ${task.due_time} hs` : ''}` : '';
        targetSection = 'tareas';
      } else {
        const cal = await tx
          .prepare(`SELECT title, start_at FROM calendar_entries WHERE id = ? AND deleted_at IS NULL`)
          .get<{ title: string; start_at: string }>(rem.target_id);
        if (!cal) {
          const cancelRes = await tx
            .prepare(`UPDATE reminders SET cancelled_at = ? WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL`)
            .run(now, rem.id);
          if (Number(cancelRes.changes) > 0) cancelledReminders += 1;
          return;
        }
        title = `Recordatorio de agenda: ${cal.title}`;
        body = `Programado para ${cal.start_at.replace('T', ' ').slice(0, 16)} hs`;
        targetSection = 'calendario';
      }

      // Reserva atómica antes de emitir cualquier notificación: garantiza exactamente 1 envío incluso entre múltiples instancias.
      const claimRes = await tx
        .prepare(`UPDATE reminders SET sent_at = ? WHERE id = ? AND sent_at IS NULL AND cancelled_at IS NULL`)
        .run(now, rem.id);
      if (Number(claimRes.changes) === 0) {
        return;
      }
      claimedReminders += 1;

      // Revalidar destinatarios autorizados (si cambió la planner asignada, no recibe alertas viejas).
      const allowedCouple = new Set(
        (
          await tx
            .prepare(`SELECT user_id FROM event_user_access WHERE event_id = ?`)
            .all<{ user_id: string }>(ev.id)
        ).map((r) => r.user_id)
      );

      let parsedRecipients: unknown[] = [];
      try {
        const raw = JSON.parse(rem.recipients_json);
        if (Array.isArray(raw)) parsedRecipients = raw;
      } catch {
        parsedRecipients = [];
      }
      const uniqueRecipients = Array.from(
        new Set(parsedRecipients.filter((x): x is string => typeof x === 'string' && x.length > 0))
      );

      for (const uid of uniqueRecipients) {
        const isCurrentPlanner = ev.planner_id === uid;
        const isCouple = allowedCouple.has(uid);
        if (!isCurrentPlanner && !isCouple) continue;

        const alreadyDelivered = await tx
          .prepare(`SELECT id FROM notifications WHERE recipient_user_id = ? AND link_id = ? LIMIT 1`)
          .get<{ id: string }>(uid, rem.id);
        if (alreadyDelivered) continue;

        await tx
          .prepare(
            `INSERT INTO notifications (id, recipient_user_id, event_id, title, body, target_section, link_id, read_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
          )
          .run(crypto.randomUUID(), uid, ev.id, title, body, targetSection, rem.id, now);
        notificationsCreated += 1;
      }
    });
  }

  return { claimedReminders, cancelledReminders, notificationsCreated };
}

export async function runScheduledMaintenance(): Promise<void> {
  if (maintenanceRunning) return;
  maintenanceRunning = true;
  try {
    const now = nowIso();
    const ba = getBuenosAiresNowParts();

    // 1. Auto-finalize events past their end_at (or end of start_at day if no end_at) in Argentina time
    const activeEvents = await appDb
      .prepare(
        `SELECT id, start_at, end_at, manual_status_override FROM events WHERE status = 'en_proceso' AND deleted_at IS NULL`
      )
      .all<{ id: string; start_at: string; end_at: string; manual_status_override: number }>();

    for (const ev of activeEvents) {
      if (ev.manual_status_override === 1) continue;
      let cutoff: string;
      if (ev.end_at && ev.end_at.trim()) {
        cutoff = ev.end_at.length === 10 ? `${ev.end_at}T23:59:59` : `${ev.end_at.slice(0, 16)}:00`;
      } else {
        const startDate = ev.start_at.slice(0, 10);
        cutoff = `${startDate}T23:59:59`;
      }
      if (ba.fullIsoLike > cutoff) {
        await appDb.withTransaction(async (tx) => {
          const updated = await tx
            .prepare(`UPDATE events SET status = 'finalizado', updated_at = ? WHERE id = ? AND status = 'en_proceso' AND deleted_at IS NULL`)
            .run(now, ev.id);
          if (updated.changes > 0) {
            await tx
              .prepare(
                `INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, details_json, created_at)
                 VALUES (?, NULL, 'Sistema', 'auto_finalize', 'event', ?, ?, ?)`
              )
              .run(crypto.randomUUID(), ev.id, JSON.stringify({ cutoff, baNow: ba.fullIsoLike }), now);
          }
        });
      }
    }

    // 2. Deliver due reminders atomically across multiple workers
    await processDueReminders(appDb, now);
  } finally {
    maintenanceRunning = false;
  }
}

export function startScheduler(): ReturnType<typeof setInterval> {
  void runScheduledMaintenance().catch((err) => {
    console.error('Scheduler initial pass error:', err);
  });
  const timer = setInterval(() => {
    void runScheduledMaintenance().catch((err) => {
      console.error('Scheduler interval error:', err);
    });
  }, 30_000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}
