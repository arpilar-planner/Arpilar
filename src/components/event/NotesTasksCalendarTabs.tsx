import React, { useMemo, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Edit3,
  ExternalLink,
  Folder,
  MapPin,
  Plus,
  Square,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiFetch, generateHalfHourSlots } from '../../lib/api';

const isSafeHttpUrl = (url: string) => /^https?:\/\//i.test((url || '').trim());
import type {
  CalendarEntry,
  EventPhase,
  EventSummary,
  EventTask,
  ReminderInput,
  ReminderRuleType,
  SharedNote,
  UserRole,
} from '../../types';

const REMINDER_LABELS: Record<ReminderRuleType, string> = {
  '1_week': 'Una semana antes',
  '1_day': 'Un día antes',
  event_day: 'El día del evento (09:00)',
  '2_hours': 'Dos horas antes',
  '1_hour': 'Una hora antes',
  custom: 'Personalizado',
};

const HALF_HOURS = generateHalfHourSlots();

// =======================
// NOTES TAB
// =======================
export const NotesTab: React.FC<{
  eventId: string;
  eventName: string;
  userRole: UserRole;
  notes: SharedNote[];
  canEdit?: boolean;
  isDrawer?: boolean;
  hideHeader?: boolean;
  onCloseDrawer?: () => void;
  onRefresh: () => Promise<void>;
}> = ({
  eventId,
  userRole,
  notes,
  canEdit = true,
  isDrawer = false,
  hideHeader = false,
  onCloseDrawer,
  onRefresh,
}) => {
  const isCouple = userRole === 'couple';
  const [activeFolder, setActiveFolder] = useState<'planner' | 'couple'>('planner');
  const [content, setContent] = useState('');
  const [editingNote, setEditingNote] = useState<SharedNote | null>(null);
  const [editContent, setEditContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const coupleNotes = useMemo(() => notes.filter((n) => n.section === 'couple'), [notes]);
  const plannerNotes = useMemo(() => notes.filter((n) => n.section === 'planner'), [notes]);

  const canEditNote = (n: SharedNote) => {
    if (isCouple) return n.section === 'couple';
    return n.section === 'planner';
  };

  const handleSaveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await apiFetch(`/api/events/${eventId}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          section: isCouple ? 'couple' : 'planner',
          content,
        }),
      });
      setContent('');
      setStatusMsg('Nota guardada');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar (conservamos tu borrador).');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingNote || !editContent.trim()) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/notes/${editingNote.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          content: editContent,
          revision: editingNote.revision,
          rowVersion: editingNote.rowVersion ?? editingNote.revision,
        }),
      });
      setEditingNote(null);
      setStatusMsg('Cambios guardados');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar la nota.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNote = async (note: SharedNote) => {
    if (!window.confirm('¿Querés eliminar esta nota?')) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await apiFetch(`/api/events/${eventId}/notes/${note.id}`, {
        method: 'DELETE',
      });
      if (editingNote?.id === note.id) setEditingNote(null);
      setStatusMsg('Nota eliminada');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la nota.');
    } finally {
      setSaving(false);
    }
  };

  const renderNoteCard = (n: SharedNote, readOnly = false) => {
    const isCoupleNote = n.section === 'couple';
    const allowEdit = !readOnly && canEdit && canEditNote(n);
    return (
      <article
        key={n.id}
        className={`rounded-xl border p-3 space-y-1.5 transition ${
          isCoupleNote
            ? 'border-[#E5DAC7] bg-[#FCF7F0]'
            : 'border-[#8D987F]/70 bg-[#F1F3EE]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#727570]">
          <span className="tabular-nums">
            {new Date(n.updatedAt).toLocaleString('es-AR', {
              timeZone: 'America/Argentina/Buenos_Aires',
              dateStyle: 'short',
              timeStyle: 'short',
            })}
          </span>
          {allowEdit && editingNote?.id !== n.id && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEditingNote(n);
                  setEditContent(n.content);
                }}
                className="font-medium text-[#232323] hover:text-[#111111] hover:underline"
              >
                Editar
              </button>
              <button
                type="button"
                onClick={() => handleDeleteNote(n)}
                disabled={saving}
                aria-label="Eliminar nota"
                className="text-[#727570] hover:text-[#8F3D38] transition"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {!readOnly && editingNote?.id === n.id ? (
          <div className="space-y-2">
            <textarea
              rows={3}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full rounded-xl border border-[#D2D6D0] bg-white p-2.5 text-xs sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingNote(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving}
                className="rounded-full bg-[#111111] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#232323] transition"
              >
                Guardar
              </button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-xs sm:text-[13px] leading-relaxed text-[#111111]">
            {n.content}
          </p>
        )}
      </article>
    );
  };

  return (
    <div className={hideHeader ? 'flex h-full min-h-0 flex-col' : 'space-y-4 sm:space-y-5'}>
      {!hideHeader && (
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E6E3] pb-3">
          <div>
            <h2 className="text-lg sm:text-2xl font-medium tracking-[-0.02em] text-[#111111]">
              Notas
            </h2>
            <p className="text-[11px] text-[#525550]">
              {isCouple
                ? 'Espacio compartido con tu planner para anotar ideas y acuerdos.'
                : 'Tus notas privadas y la vista de lectura de las notas de los novios.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {statusMsg && <span className="text-xs font-medium text-[#5A684C]">{statusMsg}</span>}
            {isDrawer && onCloseDrawer && (
              <button
                type="button"
                onClick={onCloseDrawer}
                className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
                aria-label="Cerrar panel de notas"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {hideHeader && (statusMsg || error) && (
        <div className="shrink-0 space-y-1.5 border-b border-[#E4E6E3] bg-[#F8F9F7]/60 px-3.5 py-2">
          {statusMsg && (
            <div className="rounded-lg border border-[#8D987F]/60 bg-[#F1F3EE] px-2.5 py-1 text-[11px] font-medium text-[#5A684C]">
              {statusMsg}
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-[#E5C6C3] bg-[#FDF2F1] px-2.5 py-1 text-[11px] text-[#8F3D38]">
              {error}
            </div>
          )}
        </div>
      )}

      {!hideHeader && error && (
        <div className="rounded-2xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}

      {isCouple ? (
        <div className={hideHeader ? 'flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-4 space-y-4' : 'space-y-4'}>
          {canEdit && (
            <form
              onSubmit={handleSaveNew}
              className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3.5 space-y-2.5"
            >
              <label className="block text-[11px] sm:text-xs font-medium text-[#111111]">
                Escribir en Notas de los novios
              </label>
              <textarea
                rows={3}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Anotá ideas, acuerdos o dudas..."
                className="w-full rounded-xl border border-[#D2D6D0] bg-white p-2.5 text-xs sm:text-sm text-[#111111] placeholder:text-[#727570] leading-snug focus:border-[#6F7E60] focus:outline-none"
                required
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-full bg-[#111111] px-4 py-1.5 text-[11px] sm:text-xs font-medium text-white hover:bg-[#232323] transition"
                >
                  {saving ? 'Guardando...' : 'Guardar nota'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 border-b border-[#E5DAC7] pb-1.5">
              <h3 className="text-xs sm:text-sm font-medium text-[#8A6823]">
                Notas de los novios ({coupleNotes.length})
              </h3>
              <span className="text-[10.5px] text-[#525550]">Visible para novios y planner</span>
            </div>
            {coupleNotes.length === 0 ? (
              <p className="text-xs text-[#525550]">Sin notas todavía.</p>
            ) : (
              coupleNotes.map((n) => renderNoteCard(n, false))
            )}
          </div>
        </div>
      ) : (
        <div
          className={`flex flex-col ${
            hideHeader ? 'flex-1 min-h-0 overflow-hidden' : 'rounded-2xl border border-[#E4E6E3] bg-white overflow-hidden'
          }`}
        >
          {/* Dos subcarpetas: Planner (abierta por default) y Novios (solo lectura al abrir) */}
          <div className="flex shrink-0 items-end gap-1.5 border-b border-[#E4E6E3] bg-[#F8F9F7] px-3 pt-2.5">
            <button
              type="button"
              onClick={() => setActiveFolder('planner')}
              className={`inline-flex items-center gap-1.5 rounded-t-xl border px-3 py-2 text-xs font-medium transition -mb-px whitespace-nowrap ${
                activeFolder === 'planner'
                  ? 'border-[#8D987F] border-b-white bg-white text-[#111111]'
                  : 'border-transparent bg-transparent text-[#525550] hover:bg-[#ECEEEB]/70 hover:text-[#111111]'
              }`}
            >
              <Folder
                className={`h-3.5 w-3.5 shrink-0 ${
                  activeFolder === 'planner' ? 'text-[#6F7E60]' : 'text-[#8A8D88]'
                }`}
              />
              <span>Planner</span>
              <span className="text-[10.5px] text-[#727570] tabular-nums">({plannerNotes.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFolder('couple')}
              className={`inline-flex items-center gap-1.5 rounded-t-xl border px-3 py-2 text-xs font-medium transition -mb-px whitespace-nowrap ${
                activeFolder === 'couple'
                  ? 'border-[#E5DAC7] border-b-[#FEFCF9] bg-[#FEFCF9] text-[#8A6823]'
                  : 'border-transparent bg-transparent text-[#525550] hover:bg-[#FAF4EB]/80 hover:text-[#8A6823]'
              }`}
            >
              <Folder
                className={`h-3.5 w-3.5 shrink-0 ${
                  activeFolder === 'couple' ? 'text-[#8A6823]' : 'text-[#8A8D88]'
                }`}
              />
              <span>Novios</span>
              <span className="text-[10.5px] text-[#727570] tabular-nums">({coupleNotes.length})</span>
            </button>
          </div>

          {activeFolder === 'planner' ? (
            <section className="flex flex-1 min-h-0 flex-col bg-white">
              <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5A684C]">
                    Notas privadas de la planner
                  </h3>
                </div>

                {canEdit && (
                  <form
                    onSubmit={handleSaveNew}
                    className="rounded-xl border border-[#D2D6D0] bg-[#F8F9F7] p-3 space-y-2"
                  >
                    <textarea
                      rows={3}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      className="w-full rounded-lg border border-[#D2D6D0] bg-white p-2.5 text-xs sm:text-[13px] text-[#111111] leading-snug focus:border-[#6F7E60] focus:outline-none resize-y"
                      required
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={saving}
                        className="rounded-full bg-[#111111] px-3.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#232323] transition disabled:opacity-60"
                      >
                        {saving ? 'Guardando...' : 'Guardar nota'}
                      </button>
                    </div>
                  </form>
                )}

                {plannerNotes.length === 0 ? (
                  <p className="text-xs text-[#727570]">Sin notas privadas todavía.</p>
                ) : (
                  <div className="space-y-2.5">
                    {plannerNotes.map((n) => renderNoteCard(n, false))}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className="flex flex-1 min-h-0 flex-col bg-[#FEFCF9]">
              <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-1">
                  <h3 className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8A6823]">
                    Notas de los novios
                  </h3>
                  <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#8A6823]/75">
                    Solo lectura
                  </span>
                </div>

                {coupleNotes.length === 0 ? (
                  <p className="text-xs text-[#727570]">Los novios todavía no escribieron notas.</p>
                ) : (
                  coupleNotes.map((n) => renderNoteCard(n, true))
                )}
              </div>
            </section>
          )}
        </div>
      )}

    </div>
  );
};

// =======================
// TASKS TAB
// =======================
export const TasksTab: React.FC<{
  eventId: string;
  eventName: string;
  userRole: UserRole;
  tasks: EventTask[];
  phases: EventPhase[];
  canEdit?: boolean;
  onRefresh: () => Promise<void>;
}> = ({ eventId, eventName, userRole, tasks, phases, canEdit = true, onRefresh }) => {
  const isCouple = userRole === 'couple';
  const [phaseFilter, setPhaseFilter] = useState<number | 'all'>('all');
  const [openCouplePhase, setOpenCouplePhase] = useState<number | 'other' | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showMoreModalFields, setShowMoreModalFields] = useState(false);
  const [editing, setEditing] = useState<EventTask | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignee, setAssignee] = useState<'couple' | 'planner'>('couple');
  const [phase, setPhase] = useState<number>(0);
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [invitedPeople, setInvitedPeople] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [reminders, setReminders] = useState<ReminderInput[]>([]);
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<EventTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Editable phases management modal
  const [showPhasesModal, setShowPhasesModal] = useState(false);
  const [newPhaseShort, setNewPhaseShort] = useState('');
  const [newPhaseSubtitle, setNewPhaseSubtitle] = useState('');
  const [editingPhaseId, setEditingPhaseId] = useState<string | null>(null);
  const [editPhaseShort, setEditPhaseShort] = useState('');
  const [editPhaseTitle, setEditPhaseTitle] = useState('');
  const [editPhaseSubtitle, setEditPhaseSubtitle] = useState('');
  const [confirmDeletePhaseId, setConfirmDeletePhaseId] = useState<string | null>(null);
  const [phaseBusy, setPhaseBusy] = useState(false);
  const [phaseError, setPhaseError] = useState('');

  const phaseMap = useMemo(() => {
    const m = new Map<number, EventPhase>();
    for (const p of phases) m.set(p.phaseNumber, p);
    return m;
  }, [phases]);

  const plannerTasks = useMemo(
    () => tasks.filter((t) => t.createdByRole !== 'couple'),
    [tasks]
  );

  const coupleTasks = useMemo(
    () => tasks.filter((t) => t.createdByRole === 'couple'),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    if (phaseFilter === 'all') return tasks;
    return tasks.filter((t) => (t.phase || 0) === phaseFilter);
  }, [tasks, phaseFilter]);

  const openNew = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setAssignee('couple');
    setPhase(isCouple ? 0 : phaseFilter === 'all' ? 0 : phaseFilter);
    setDueDate('');
    setDueTime('');
    setInvitedPeople('');
    setLinkUrl('');
    setReminders([]);
    setShowMoreModalFields(false);
    setError('');
    setShowModal(true);
  };

  const openEdit = (t: EventTask) => {
    if (isCouple && t.createdByRole !== 'couple') return;
    setEditing(t);
    setTitle(t.title);
    setDescription(t.description);
    setAssignee(t.assignee);
    setPhase(t.phase || 0);
    setDueDate(t.dueDate);
    setDueTime(t.dueTime);
    setInvitedPeople(t.invitedPeople || '');
    setLinkUrl(t.linkUrl);
    setReminders(t.reminders.map((r) => ({ ruleType: r.ruleType, customAt: r.remindAt.slice(0, 16) })));
    setShowMoreModalFields(
      Boolean(
        t.description ||
          t.dueTime ||
          t.invitedPeople ||
          t.linkUrl ||
          (t.reminders && t.reminders.length > 0)
      )
    );
    setError('');
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        title,
        description,
        assignee,
        phase,
        dueDate,
        dueTime,
        invitedPeople,
        linkUrl,
        reminders: dueDate ? reminders : [],
      };
      if (editing) {
        await apiFetch(`/api/events/${eventId}/tasks/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...payload,
            rowVersion: editing.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch(`/api/events/${eventId}/tasks`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la tarea.');
    } finally {
      setBusy(false);
    }
  };

  const toggleCompleted = async (t: EventTask) => {
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/tasks/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          completed: !t.completed,
          rowVersion: t.rowVersion ?? 1,
        }),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
    }
  };

  const handleConfirmDeleteTask = async () => {
    if (!confirmDeleteTask) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/tasks/${confirmDeleteTask.id}`, { method: 'DELETE' });
      setConfirmDeleteTask(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la tarea.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePhase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhaseShort.trim()) return;
    setPhaseBusy(true);
    setPhaseError('');
    try {
      await apiFetch(`/api/events/${eventId}/phases`, {
        method: 'POST',
        body: JSON.stringify({
          shortTitle: newPhaseShort.trim(),
          title: newPhaseShort.trim(),
          subtitle: newPhaseSubtitle.trim(),
        }),
      });
      setNewPhaseShort('');
      setNewPhaseSubtitle('');
      await onRefresh();
    } catch (err) {
      setPhaseError(err instanceof Error ? err.message : 'No se pudo crear la fase.');
    } finally {
      setPhaseBusy(false);
    }
  };

  const handleSavePhaseEdit = async (p: EventPhase) => {
    if (!editPhaseShort.trim()) return;
    setPhaseBusy(true);
    setPhaseError('');
    try {
      await apiFetch(`/api/events/${eventId}/phases/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          shortTitle: editPhaseShort.trim(),
          title: editPhaseTitle.trim() || editPhaseShort.trim(),
          subtitle: editPhaseSubtitle.trim(),
          rowVersion: p.rowVersion ?? 1,
        }),
      });
      setEditingPhaseId(null);
      await onRefresh();
    } catch (err) {
      setPhaseError(err instanceof Error ? err.message : 'No se pudo actualizar la fase.');
    } finally {
      setPhaseBusy(false);
    }
  };

  const handleDeletePhase = async (p: EventPhase) => {
    setPhaseBusy(true);
    setPhaseError('');
    try {
      await apiFetch(`/api/events/${eventId}/phases/${p.id}`, { method: 'DELETE' });
      if (phaseFilter === p.phaseNumber) {
        setPhaseFilter('all');
      }
      setConfirmDeletePhaseId(null);
      await onRefresh();
    } catch (err) {
      setPhaseError(err instanceof Error ? err.message : 'No se pudo eliminar la fase.');
    } finally {
      setPhaseBusy(false);
    }
  };

  const plannerDoneCount = plannerTasks.filter((t) => t.completed).length;
  const totalDoneCount = tasks.filter((t) => t.completed).length;
  const totalPct = tasks.length > 0 ? Math.round((totalDoneCount / tasks.length) * 100) : 0;

  const todayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }, []);

  const getTaskDateBadge = (iso: string, completed: boolean) => {
    const short = iso.split('-').reverse().join('/');
    if (completed) return { text: short, cls: 'bg-[#EFEFED] text-[#646962]' };
    if (iso < todayIso) return { text: `Atrasada · ${short}`, cls: 'bg-[#F9EAEA] text-[#8F3D38]' };
    if (iso === todayIso) return { text: 'Hoy', cls: 'bg-[#E7EFE4] text-[#2F4628]' };
    return { text: short, cls: 'bg-[#F3F4F1] text-[#525550]' };
  };

  const getTaskAccentColor = (t: EventTask) => {
    if (t.completed) return '#B8BCB6';
    if (t.createdByRole === 'couple') return '#7A609F';
    if (t.assignee === 'couple') return '#B08338';
    return '#4A5D41';
  };

  const renderCouplePlannerTaskRow = (t: EventTask) => {
    const dateBadge = t.dueDate ? getTaskDateBadge(t.dueDate, t.completed) : null;
    return (
      <li
        key={t.id}
        style={{ borderLeftColor: getTaskAccentColor(t) }}
        className={`flex items-start gap-3 border-l-[3px] px-5 sm:px-6 py-3.5 transition ${
          t.completed ? 'bg-[#F7F8F6] opacity-75' : 'bg-white'
        }`}
      >
        <span className="mt-0.5 shrink-0" aria-hidden="true">
          {t.completed ? (
            <CheckCircle2 className="h-4 w-4 text-[#4A5D41]" />
          ) : (
            <Circle className="h-4 w-4 text-[#C2C6C0]" />
          )}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p
            className={`text-sm font-medium ${
              t.completed ? 'line-through text-[#666B64]' : 'text-[#111111]'
            }`}
          >
            {t.title}
          </p>
          {t.description && <p className="text-xs text-[#6B6F69]">{t.description}</p>}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                t.assignee === 'couple'
                  ? 'bg-[#F5EFE2] text-[#664C24]'
                  : 'bg-[#E7EFE4] text-[#2F4628]'
              }`}
            >
              {t.assignee === 'couple' ? 'A cargo de ustedes' : 'A cargo de tu planner'}
            </span>
            {dateBadge && (
              <span className={`rounded-full px-2 py-0.5 font-medium tabular-nums ${dateBadge.cls}`}>
                {dateBadge.text}
                {t.dueTime ? ` · ${t.dueTime} hs` : ''}
              </span>
            )}
            {t.linkUrl && isSafeHttpUrl(t.linkUrl) && (
              <a
                href={t.linkUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#4A5D41] font-medium hover:underline px-1"
              >
                <ExternalLink className="h-3 w-3" />
                Ver enlace
              </a>
            )}
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
            Tareas
          </h2>
          {tasks.length > 0 && (
            <div className="flex items-center gap-2">
              <div className="h-2 w-20 sm:w-24 overflow-hidden rounded-full bg-[#E9EDE6]">
                <div
                  className="h-full rounded-full bg-[#4A5D41] transition-all duration-300"
                  style={{ width: `${totalPct}%` }}
                />
              </div>
              <span className="text-[11px] font-medium text-[#525550] tabular-nums">
                {totalDoneCount}/{tasks.length}
              </span>
            </div>
          )}
        </div>
        {!isCouple && canEdit && (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setPhaseError('');
                setEditingPhaseId(null);
                setConfirmDeletePhaseId(null);
                setShowPhasesModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D9DBD6] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition"
            >
              <Edit3 className="h-3.5 w-3.5 text-[#4A5D41]" />
              <span>Editar fases</span>
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#4A5D41] px-4 sm:px-5 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nueva tarea</span>
            </button>
          </div>
        )}
      </div>

      {isCouple ? (
        <div className="space-y-6">
          {/* BLOCK 1: Mis tareas (First and clearly visible) */}
          <section className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E4E6E3] px-5 sm:px-6 py-4">
              <h3 className="text-base font-medium text-[#111111]">
                Mis tareas{coupleTasks.length > 0 ? ` (${coupleTasks.length})` : ''}
              </h3>
              <button
                type="button"
                onClick={openNew}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#4A5D41] px-4 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] shrink-0 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nueva tarea</span>
              </button>
            </div>

            {coupleTasks.length === 0 ? (
              <div className="px-5 sm:px-6 py-8 text-center text-xs text-[#525550]">
                Todavía no agregaste tareas propias.
              </div>
            ) : (
              <ul className="divide-y divide-[#E4E6E3]">
                {coupleTasks.map((t) => (
                  <li
                    key={t.id}
                    className={`flex items-start justify-between gap-2.5 px-3 py-2.5 sm:px-6 sm:py-3.5 transition ${
                      t.completed ? 'bg-white opacity-70' : ''
                    }`}
                  >
                    <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleCompleted(t)}
                        className="mt-0.5 text-[#6F7E60] shrink-0"
                        aria-label={t.completed ? 'Marcar como pendiente' : 'Marcar como completada'}
                      >
                        {t.completed ? (
                          <CheckSquare className="h-4 w-4 sm:h-5 sm:w-5" />
                        ) : (
                          <Square className="h-4 w-4 sm:h-5 sm:w-5 text-[#727570]" />
                        )}
                      </button>
                      <div className="min-w-0 space-y-0.5">
                        <p
                          className={`text-xs sm:text-sm font-medium leading-snug ${
                            t.completed ? 'line-through text-[#525550]' : 'text-[#111111]'
                          }`}
                        >
                          {t.title}
                        </p>
                        {t.description && <p className="text-[11px] sm:text-xs text-[#525550] line-clamp-2 sm:line-clamp-none">{t.description}</p>}
                        {(t.dueDate || (t.linkUrl && isSafeHttpUrl(t.linkUrl))) && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10.5px] sm:text-[11px] text-[#525550]">
                            {t.dueDate && (
                              <span className="tabular-nums">
                                Fecha: {t.dueDate.split('-').reverse().join('/')}
                              </span>
                            )}
                            {t.dueDate && t.linkUrl && isSafeHttpUrl(t.linkUrl) && <span>·</span>}
                            {t.linkUrl && isSafeHttpUrl(t.linkUrl) && (
                              <a
                                href={t.linkUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#5A684C] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Ver enlace
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(t)}
                        className="rounded-full p-1.5 sm:px-3 sm:py-1 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4] transition"
                        title="Editar"
                      >
                        <Edit3 className="h-3.5 w-3.5 sm:hidden" />
                        <span className="hidden sm:inline">Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTask(t)}
                        className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1] transition"
                        title="Eliminar"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* BLOCK 2: Collapsible Phases (Click to open) */}
          <section className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-[#E4E6E3] bg-[#F4F5F4] px-5 sm:px-6 py-4">
              <h3 className="text-base font-medium text-[#111111]">Fases del evento</h3>
              <span className="text-xs font-medium text-[#5A684C] tabular-nums">
                {plannerDoneCount} / {plannerTasks.length} listas
              </span>
            </div>

            {phases.length === 0 && plannerTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#525550]">
                Tu planner todavía no cargó fases para este evento.
              </div>
            ) : (
              <div className="divide-y divide-[#E4E6E3]">
                {phases.map((p) => {
                  const phaseTasks = plannerTasks.filter((t) => (t.phase || 0) === p.phaseNumber);
                  const doneInPhase = phaseTasks.filter((t) => t.completed).length;
                  const allDone = phaseTasks.length > 0 && doneInPhase === phaseTasks.length;
                  const isOpen = openCouplePhase === p.phaseNumber;

                  return (
                    <div key={p.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenCouplePhase(isOpen ? null : p.phaseNumber)
                        }
                        className="flex w-full items-center justify-between gap-3 px-5 sm:px-6 py-4 text-left transition hover:bg-[#F4F5F4]/50"
                        aria-expanded={isOpen}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {allDone ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#6F7E60]" />
                          ) : (
                            <Circle className="h-4 w-4 shrink-0 text-[#D2D6D0]" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#111111] truncate">
                              {p.shortTitle}
                            </p>
                            {p.subtitle && (
                              <p className="text-xs text-[#525550] truncate">{p.subtitle}</p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs text-[#525550] tabular-nums">
                            {doneInPhase}/{phaseTasks.length}
                          </span>
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-[#525550]" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-[#525550]" />
                          )}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-[#E4E6E3] bg-[#F4F5F4]/40">
                          {phaseTasks.length === 0 ? (
                            <p className="px-5 sm:px-6 py-4 text-xs text-[#525550]">
                              Sin tareas en esta fase todavía.
                            </p>
                          ) : (
                            <ul className="divide-y divide-[#E4E6E3]">
                              {phaseTasks.map(renderCouplePlannerTaskRow)}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {(() => {
                  const phaseSet = new Set(phases.map((p) => p.phaseNumber));
                  const unphased = plannerTasks.filter(
                    (t) => !t.phase || !phaseSet.has(t.phase)
                  );
                  if (unphased.length === 0) return null;
                  const doneUnphased = unphased.filter((t) => t.completed).length;
                  const isOpen = openCouplePhase === 'other';
                  return (
                    <div>
                      <button
                        type="button"
                        onClick={() => setOpenCouplePhase(isOpen ? null : 'other')}
                        className="flex w-full items-center justify-between gap-3 px-5 sm:px-6 py-4 text-left transition hover:bg-[#F4F5F4]/50"
                        aria-expanded={isOpen}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Circle className="h-4 w-4 shrink-0 text-[#D2D6D0]" />
                          <p className="text-sm font-medium text-[#111111]">Otras tareas</p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs text-[#525550] tabular-nums">
                            {doneUnphased}/{unphased.length}
                          </span>
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-[#525550]" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-[#525550]" />
                          )}
                        </div>
                      </button>
                      {isOpen && (
                        <div className="border-t border-[#E4E6E3] bg-[#F4F5F4]/40">
                          <ul className="divide-y divide-[#E4E6E3]">
                            {unphased.map(renderCouplePlannerTaskRow)}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          {/* Phase filter (Staff view) */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
            <button
              type="button"
              onClick={() => setPhaseFilter('all')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                phaseFilter === 'all'
                  ? 'bg-[#4A5D41] text-white'
                  : 'border border-[#E2E5DF] bg-white text-[#525550] hover:bg-[#F5F6F3]'
              }`}
            >
              Todas ({tasks.length})
            </button>
            {phases.map((p) => {
              const count = tasks.filter((t) => t.phase === p.phaseNumber).length;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPhaseFilter(p.phaseNumber)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition tabular-nums whitespace-nowrap shrink-0 ${
                    phaseFilter === p.phaseNumber
                      ? 'bg-[#4A5D41] text-white'
                      : 'border border-[#E2E5DF] bg-white text-[#525550] hover:bg-[#F5F6F3]'
                  }`}
                >
                  {p.shortTitle} ({count})
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            {filteredTasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#D9DBD6] bg-[#FAFBF8] p-10 text-center text-xs sm:text-sm text-[#6B6F69]">
                Sin tareas registradas en esta vista.
              </div>
            ) : (
              <ul className="space-y-2">
                {filteredTasks.map((t) => {
                  const phaseDef = t.phase ? phaseMap.get(t.phase) : undefined;
                  const dateBadge = t.dueDate ? getTaskDateBadge(t.dueDate, t.completed) : null;
                  return (
                    <li
                      key={t.id}
                      style={{ borderLeftColor: getTaskAccentColor(t) }}
                      className={`group flex items-start justify-between gap-2.5 rounded-xl border border-[#E6E8E4] border-l-[3.5px] px-4 py-3.5 transition ${
                        t.completed
                          ? 'bg-[#F8F8F6] opacity-75'
                          : 'bg-white hover:shadow-[0_2px_8px_rgba(17,17,17,0.04)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => toggleCompleted(t)}
                            className="mt-0.5 text-[#6F7E60] shrink-0"
                            aria-label={t.completed ? 'Marcar como pendiente' : 'Marcar como completada'}
                          >
                            {t.completed ? (
                              <CheckSquare className="h-4 w-4 sm:h-5 sm:w-5" />
                            ) : (
                              <Square className="h-4 w-4 sm:h-5 sm:w-5 text-[#727570]" />
                            )}
                          </button>
                        ) : (
                          <span className="mt-0.5 shrink-0" aria-hidden="true">
                            {t.completed ? (
                              <CheckCircle2 className="h-4 w-4 sm:h-5 sm:w-5 text-[#6F7E60]" />
                            ) : (
                              <Circle className="h-4 w-4 sm:h-5 sm:w-5 text-[#D2D6D0]" />
                            )}
                          </span>
                        )}
                        <div className="min-w-0 space-y-0.5 sm:space-y-1">
                          <p
                            className={`text-xs sm:text-sm font-medium leading-snug ${
                              t.completed ? 'line-through text-[#525550]' : 'text-[#111111]'
                            }`}
                          >
                            {t.title}
                          </p>
                          {t.description && (
                            <p className="text-[11px] sm:text-xs text-[#525550] line-clamp-2 sm:line-clamp-none">
                              {t.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ${
                                t.createdByRole === 'couple'
                                  ? 'bg-[#EFEBF5] text-[#4C3B66]'
                                  : t.assignee === 'couple'
                                    ? 'bg-[#F5EFE2] text-[#664C24]'
                                    : 'bg-[#E7EFE4] text-[#2F4628]'
                              }`}
                            >
                              {t.createdByRole === 'couple'
                                ? 'Personal (Novios)'
                                : t.assignee === 'couple'
                                  ? 'Novios'
                                  : 'Planner'}
                            </span>
                            {phaseDef && (
                              <span className="inline-flex items-center rounded-full bg-[#F3F4F1] px-2 py-0.5 font-medium text-[#525550]">
                                {phaseDef.shortTitle}
                              </span>
                            )}
                            {dateBadge && (
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium tabular-nums ${dateBadge.cls}`}
                              >
                                {dateBadge.text}
                                {t.dueTime ? ` · ${t.dueTime} hs` : ''}
                              </span>
                            )}
                            {t.invitedPeople && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-[#232323]">
                                  <Users className="h-3 w-3 text-[#6F7E60]" />
                                  {t.invitedPeople}
                                </span>
                              </>
                            )}
                            {t.reminders.length > 0 && !t.completed && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-[#5A684C]">
                                  <Bell className="h-3 w-3 text-[#6F7E60]" />
                                  {t.reminders.length} alerta(s)
                                </span>
                              </>
                            )}
                            {t.linkUrl && isSafeHttpUrl(t.linkUrl) && (
                              <>
                                <span>·</span>
                                <a
                                  href={t.linkUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[#5A684C] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  Enlace
                                </a>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {canEdit && (
                        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            className="rounded-full p-1.5 sm:px-3 sm:py-1 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4] transition"
                            title="Editar"
                          >
                            <Edit3 className="h-3.5 w-3.5 sm:hidden" />
                            <span className="hidden sm:inline">Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTask(t)}
                            className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1] transition"
                            title="Eliminar"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {showModal && (isCouple || canEdit) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3.5">
              <h3 className="text-lg font-medium text-[#111111]">
                {isCouple
                  ? editing
                    ? 'Editar tarea personal'
                    : 'Nueva tarea personal'
                  : editing
                  ? 'Editar tarea'
                  : 'Nueva tarea'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="mt-3 rounded-2xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-xs text-[#8F3D38]">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">¿Qué hay que hacer? *</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isCouple ? 'Ej. Retirar vestido / Buscar alianzas' : 'Ej. Confirmar menú con catering'}
                  className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                  required
                />
              </div>

              {isCouple ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Fecha (opcional)
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowMoreModalFields((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#4A5D41] bg-[#E7EFE4]/70 hover:bg-[#E7EFE4] transition"
                  >
                    <Plus className={`h-3.5 w-3.5 transition-transform ${showMoreModalFields ? 'rotate-45' : ''}`} />
                    {showMoreModalFields ? 'Menos opciones' : 'Agregar nota o enlace'}
                  </button>

                  {showMoreModalFields && (
                    <div className="space-y-3 rounded-xl border border-[#EAEBE7] bg-[#FAFAF8] p-3.5">
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">Nota breve (opcional)</label>
                        <textarea
                          rows={2}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Algún detalle para recordar..."
                          className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">Enlace (opcional)</label>
                        <input
                          type="url"
                          value={linkUrl}
                          onChange={(e) => setLinkUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Responsable</label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setAssignee('couple')}
                          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                            assignee === 'couple'
                              ? 'border-[#D7BF90] bg-[#F5EFE2] text-[#7D5A1F]'
                              : 'border-[#D9DBD6] bg-white text-[#525550] hover:bg-[#FAFAF8]'
                          }`}
                        >
                          Novios
                        </button>
                        <button
                          type="button"
                          onClick={() => setAssignee('planner')}
                          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                            assignee === 'planner'
                              ? 'border-[#B5C6AC] bg-[#E7EFE4] text-[#3B4B33]'
                              : 'border-[#D9DBD6] bg-white text-[#525550] hover:bg-[#FAFAF8]'
                          }`}
                        >
                          Planner
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Fecha (opcional)</label>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Fase (opcional)</label>
                    <select
                      value={phase}
                      onChange={(e) => setPhase(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                    >
                      <option value={0}>Sin fase asignada</option>
                      {phases.map((p) => (
                        <option key={p.id} value={p.phaseNumber}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowMoreModalFields((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#4A5D41] bg-[#E7EFE4]/70 hover:bg-[#E7EFE4] transition"
                  >
                    <Plus className={`h-3.5 w-3.5 transition-transform ${showMoreModalFields ? 'rotate-45' : ''}`} />
                    {showMoreModalFields
                      ? 'Menos opciones'
                      : 'Más opciones (nota, horario, invitados, alertas)'}
                  </button>

                  {showMoreModalFields && (
                    <div className="space-y-3 rounded-xl border border-[#EAEBE7] bg-[#FAFAF8] p-3.5">
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">Descripción (opcional)</label>
                        <textarea
                          rows={2}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Detalles o pasos a seguir..."
                          className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#232323] mb-1">Horario</label>
                          <select
                            value={dueTime}
                            onChange={(e) => setDueTime(e.target.value)}
                            disabled={!dueDate}
                            className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#4A5D41] focus:outline-none disabled:opacity-50"
                          >
                            <option value="">Todo el día (09:00)</option>
                            {HALF_HOURS.map((h) => (
                              <option key={h} value={h}>
                                {h} hs
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#232323] mb-1">
                            Invitar personas
                          </label>
                          <input
                            type="text"
                            value={invitedPeople}
                            onChange={(e) => setInvitedPeople(e.target.value)}
                            placeholder="Ej. Novios, Catering..."
                            className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">Enlace (opcional)</label>
                        <input
                          type="url"
                          value={linkUrl}
                          onChange={(e) => setLinkUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full rounded-xl border border-[#D9DBD6] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
                        />
                      </div>

                      {dueDate && (
                        <ReminderSelector reminders={reminders} onChange={setReminders} />
                      )}
                    </div>
                  )}
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E6E3]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-full border border-[#D9DBD6] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[#4A5D41] px-5 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] transition disabled:opacity-60"
                >
                  Guardar tarea
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Task Modal */}
      {confirmDeleteTask && (isCouple || canEdit) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium text-[#111111]">Eliminar tarea</h3>
            <p className="mt-2 text-xs text-[#525550]">
              ¿Confirmás eliminar la tarea <strong className="text-[#111111]">{confirmDeleteTask.title}</strong>?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteTask(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeleteTask}
                className="rounded-full bg-[#8F3D38] px-4 py-2 text-xs font-medium text-white hover:bg-[#76302B] transition"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phases Management Modal */}
      {!isCouple && canEdit && showPhasesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-[#E4E6E3] pb-3.5">
              <div>
                <h3 className="text-lg font-medium text-[#111111]">Fases del evento</h3>
                <p className="mt-0.5 text-xs text-[#525550]">
                  Administrá las fases de planificación del evento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPhasesModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {phaseError && (
              <div className="rounded-2xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-xs text-[#8F3D38]">
                {phaseError}
              </div>
            )}

            <form
              onSubmit={handleCreatePhase}
              className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 space-y-3"
            >
              <p className="text-xs font-medium text-[#111111]">
                Nueva fase
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  maxLength={60}
                  value={newPhaseShort}
                  onChange={(e) => setNewPhaseShort(e.target.value)}
                  placeholder="Nombre de la fase * (ej. Vestuario)"
                  className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  required
                />
                <input
                  type="text"
                  maxLength={200}
                  value={newPhaseSubtitle}
                  onChange={(e) => setNewPhaseSubtitle(e.target.value)}
                  placeholder="Descripción breve (opcional)"
                  className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={phaseBusy || !newPhaseShort.trim()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{phaseBusy ? 'Guardando...' : 'Crear fase'}</span>
                </button>
              </div>
            </form>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#232323]">
                Fases actuales ({phases.length})
              </p>
              {phases.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white p-6 text-center text-xs text-[#525550]">
                  No hay fases cargadas. Creá una nueva arriba.
                </div>
              ) : (
                <ul className="divide-y divide-[#E4E6E3] rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] overflow-hidden">
                  {phases.map((p) => {
                    const taskCount = tasks.filter((t) => t.phase === p.phaseNumber).length;
                    const isEditingThis = editingPhaseId === p.id;
                    const isConfirmingDel = confirmDeletePhaseId === p.id;

                    return (
                      <li key={p.id} className="p-3.5 text-xs space-y-2">
                        {isEditingThis ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                maxLength={60}
                                value={editPhaseShort}
                                onChange={(e) => setEditPhaseShort(e.target.value)}
                                placeholder="Nombre corto (ej. Proveedores)"
                                className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                              />
                              <input
                                type="text"
                                maxLength={120}
                                value={editPhaseTitle}
                                onChange={(e) => setEditPhaseTitle(e.target.value)}
                                placeholder="Título completo"
                                className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                              />
                            </div>
                            <input
                              type="text"
                              maxLength={200}
                              value={editPhaseSubtitle}
                              onChange={(e) => setEditPhaseSubtitle(e.target.value)}
                              placeholder="Descripción breve (opcional)"
                              className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingPhaseId(null)}
                                className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={phaseBusy || !editPhaseShort.trim()}
                                onClick={() => handleSavePhaseEdit(p)}
                                className="rounded-full bg-[#111111] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                              >
                                Guardar
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-[#111111]">
                                {p.shortTitle}
                                {p.title && p.title !== p.shortTitle && (
                                  <span className="ml-1.5 font-normal text-[#525550]">
                                    ({p.title})
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] text-[#525550]">
                                {p.subtitle ? `${p.subtitle} · ` : ''}
                                {taskCount} {taskCount === 1 ? 'tarea' : 'tareas'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isConfirmingDel ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={phaseBusy}
                                    onClick={() => handleDeletePhase(p)}
                                    className="rounded-full bg-[#8F3D38] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#76302B] transition"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePhaseId(null)}
                                    className="rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
                                  >
                                    Cancelar
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPhaseId(p.id);
                                      setEditPhaseShort(p.shortTitle);
                                      setEditPhaseTitle(p.title);
                                      setEditPhaseSubtitle(p.subtitle || '');
                                      setConfirmDeletePhaseId(null);
                                    }}
                                    className="rounded-full px-3 py-1 text-[11px] font-medium text-[#232323] hover:bg-[#F4F5F4] transition"
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePhaseId(p.id)}
                                    className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1] transition"
                                    title="Eliminar fase"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const ReminderSelector: React.FC<{
  reminders: ReminderInput[];
  onChange: (next: ReminderInput[]) => void;
}> = ({ reminders, onChange }) => {
  const addReminder = () => {
    if (reminders.length >= 2) return;
    onChange([...reminders, { ruleType: '1_day' }]);
  };

  return (
    <div className="space-y-2 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[#111111]">
          Alertas (hasta 2)
        </span>
        {reminders.length < 2 && (
          <button
            type="button"
            onClick={addReminder}
            className="text-xs font-medium text-[#5A684C] hover:underline"
          >
            + Agregar alerta
          </button>
        )}
      </div>
      {reminders.length === 0 ? (
        <p className="text-[11px] text-[#525550]">Sin alertas programadas.</p>
      ) : (
        <div className="space-y-2">
          {reminders.map((r, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-2">
              <select
                value={r.ruleType}
                onChange={(e) => {
                  const val = e.target.value as ReminderRuleType;
                  onChange(
                    reminders.map((item, i) =>
                      i === idx ? { ruleType: val, customAt: val === 'custom' ? item.customAt || '' : undefined } : item
                    )
                  );
                }}
                className="flex-1 rounded-xl border border-[#D2D6D0] bg-white px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
              >
                {Object.entries(REMINDER_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              {r.ruleType === 'custom' && (
                <input
                  type="datetime-local"
                  value={r.customAt || ''}
                  onChange={(e) =>
                    onChange(
                      reminders.map((item, i) =>
                        i === idx ? { ...item, customAt: e.target.value } : item
                      )
                    )
                  }
                  className="rounded-xl border border-[#D2D6D0] bg-white px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  required
                />
              )}
              <button
                type="button"
                onClick={() => onChange(reminders.filter((_, i) => i !== idx))}
                className="p-1 text-[#8F3D38] hover:bg-[#FDF2F1] rounded-full transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// =======================
// EVENT CALENDAR TAB
// =======================
export const EventCalendarTab: React.FC<{
  event: EventSummary;
  userRole: UserRole;
  entries: CalendarEntry[];
  tasks: EventTask[];
  phases: EventPhase[];
  canEdit?: boolean;
  onRefresh: () => Promise<void>;
}> = ({ event, userRole, entries, tasks, phases, canEdit = true, onRefresh }) => {
  const canEditAppointments =
    canEdit && (userRole === 'admin' || userRole === 'planner' || userRole === 'executive');

  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [showCompletedTasks, setShowCompletedTasks] = useState(true);

  const [showModal, setShowModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<CalendarEntry | null>(null);
  const [entryType, setEntryType] = useState<'reunion' | 'visita' | 'degustacion' | 'otro'>('reunion');
  const [title, setTitle] = useState('');
  const [dateStr, setDateStr] = useState('');
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:00');
  const [allDay, setAllDay] = useState(false);
  const [description, setDescription] = useState('');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [locationText, setLocationText] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [participants, setParticipants] = useState<'couple' | 'planner' | 'both'>('both');
  const [invitedPeople, setInvitedPeople] = useState('');
  const [reminders, setReminders] = useState<ReminderInput[]>([]);
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Inline Task Edit Modal inside Event Calendar
  const [editingCalTask, setEditingCalTask] = useState<EventTask | null>(null);
  const [calTaskTitle, setCalTaskTitle] = useState('');
  const [calTaskDesc, setCalTaskDesc] = useState('');
  const [calTaskAssignee, setCalTaskAssignee] = useState<'couple' | 'planner'>('couple');
  const [calTaskPhase, setCalTaskPhase] = useState<number>(0);
  const [calTaskDueDate, setCalTaskDueDate] = useState('');
  const [calTaskDueTime, setCalTaskDueTime] = useState('');
  const [calTaskInvitedPeople, setCalTaskInvitedPeople] = useState('');
  const [calTaskLinkUrl, setCalTaskLinkUrl] = useState('');
  const [calTaskReminders, setCalTaskReminders] = useState<ReminderInput[]>([]);
  const [calTaskBusy, setCalTaskBusy] = useState(false);
  const [calTaskError, setCalTaskError] = useState('');

  const [selectedDayDetails, setSelectedDayDetails] = useState<string | null>(null);

  type CalendarItem = {
    id: string;
    day: string;
    kind: 'event' | 'appointment' | 'task';
    badgeLabel: string;
    label: string;
    cleanTitle: string;
    timeLabel: string;
    sortTime: string;
    completed?: boolean;
    raw?: CalendarEntry | EventTask;
  };

  const itemsByDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();

    const push = (day: string, item: CalendarItem) => {
      const arr = map.get(day) || [];
      arr.push(item);
      map.set(day, arr);
    };

    if (event.startAt) {
      const evDay = event.startAt.slice(0, 10);
      const evTime = event.startAt.slice(11, 16);
      push(evDay, {
        id: `ev-${event.id}`,
        day: evDay,
        kind: 'event',
        badgeLabel: 'Evento',
        label: event.name,
        cleanTitle: event.name,
        timeLabel: evTime ? `${evTime} hs` : 'Todo el día',
        sortTime: evTime || '00:00',
      });
    }

    for (const c of entries) {
      const cDay = c.startAt.slice(0, 10);
      const cTime = c.allDay ? '' : c.startAt.slice(11, 16);
      const badgeLabel =
        c.entryType === 'visita'
          ? 'Visita'
          : c.entryType === 'degustacion'
          ? 'Degustación'
          : c.entryType === 'reunion'
          ? 'Reunión'
          : 'Cita';
      push(cDay, {
        id: c.id,
        day: cDay,
        kind: 'appointment',
        badgeLabel,
        label: c.title,
        cleanTitle: c.title,
        timeLabel: c.allDay ? 'Todo el día' : `${cTime} hs`,
        sortTime: c.allDay ? '00:01' : cTime || '00:01',
        raw: c,
      });
    }

    for (const t of tasks) {
      if (!t.dueDate) continue;
      if (!showCompletedTasks && t.completed) continue;
      push(t.dueDate, {
        id: t.id,
        day: t.dueDate,
        kind: 'task',
        badgeLabel: 'Tarea',
        label: t.title,
        cleanTitle: t.title,
        timeLabel: t.dueTime ? `${t.dueTime} hs` : 'Todo el día',
        sortTime: t.dueTime || '23:59',
        completed: t.completed,
        raw: t,
      });
    }

    for (const arr of map.values()) {
      arr.sort((a, b) => {
        const rank = (k: CalendarItem['kind']) => (k === 'event' ? 0 : k === 'appointment' ? 1 : 2);
        const r = rank(a.kind) - rank(b.kind);
        if (r !== 0) return r;
        return a.sortTime.localeCompare(b.sortTime);
      });
    }

    return map;
  }, [event, entries, tasks, showCompletedTasks]);

  const monthCells = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const totalDaysNeeded = startOffset + last.getDate();
    const totalCells = totalDaysNeeded <= 35 ? 35 : 42;
    const start = new Date(year, month, 1 - startOffset);
    const cells: Date[] = [];
    for (let i = 0; i < totalCells; i++) {
      cells.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    }
    return cells;
  }, [cursorDate]);

  const weekCells = useMemo(() => {
    const dayIdx = (cursorDate.getDay() + 6) % 7;
    const monday = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() - dayIdx
    );
    const cells: Date[] = [];
    for (let i = 0; i < 7; i++) {
      cells.push(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
    }
    return cells;
  }, [cursorDate]);

  const toYmd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const shiftPeriod = (dir: -1 | 1) => {
    if (viewMode === 'month') {
      setCursorDate(new Date(cursorDate.getFullYear(), cursorDate.getMonth() + dir, 1));
    } else {
      setCursorDate(
        new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate() + dir * 7)
      );
    }
  };

  const openNewAppointment = (defaultDay?: string) => {
    setEditingEntry(null);
    setEntryType('reunion');
    setTitle('');
    setDateStr(defaultDay || toYmd(new Date()));
    setStartTime('10:00');
    setEndTime('11:00');
    setAllDay(false);
    setDescription('');
    setMeetingUrl('');
    setLocationText('');
    setMapsUrl('');
    setParticipants('both');
    setInvitedPeople('');
    setReminders([]);
    setError('');
    setShowModal(true);
  };

  const openEditAppointment = (c: CalendarEntry) => {
    setEditingEntry(c);
    setEntryType(c.entryType);
    setTitle(c.title);
    setDateStr(c.startAt.slice(0, 10));
    setStartTime(c.startAt.slice(11, 16) || '10:00');
    setEndTime(c.endAt ? c.endAt.slice(11, 16) : '11:00');
    setAllDay(c.allDay);
    setDescription(c.description);
    setMeetingUrl(c.meetingUrl);
    setLocationText(c.locationText);
    setMapsUrl(c.mapsUrl);
    setParticipants(c.participants);
    setInvitedPeople(c.invitedPeople || '');
    setReminders(c.reminders.map((r) => ({ ruleType: r.ruleType, customAt: r.remindAt.slice(0, 16) })));
    setError('');
    setShowModal(true);
  };

  const openEditCalTask = (t: EventTask) => {
    setEditingCalTask(t);
    setCalTaskTitle(t.title);
    setCalTaskDesc(t.description);
    setCalTaskAssignee(t.assignee);
    setCalTaskPhase(t.phase || 0);
    setCalTaskDueDate(t.dueDate);
    setCalTaskDueTime(t.dueTime);
    setCalTaskInvitedPeople(t.invitedPeople || '');
    setCalTaskLinkUrl(t.linkUrl);
    setCalTaskReminders(
      t.reminders.map((r) => ({ ruleType: r.ruleType, customAt: r.remindAt.slice(0, 16) }))
    );
    setCalTaskError('');
  };

  const handleSaveCalTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCalTask) return;
    setCalTaskBusy(true);
    setCalTaskError('');
    try {
      await apiFetch(`/api/events/${event.id}/tasks/${editingCalTask.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: calTaskTitle,
          description: calTaskDesc,
          assignee: calTaskAssignee,
          phase: calTaskPhase,
          dueDate: calTaskDueDate,
          dueTime: calTaskDueTime,
          invitedPeople: calTaskInvitedPeople,
          linkUrl: calTaskLinkUrl,
          reminders: calTaskDueDate ? calTaskReminders : [],
          rowVersion: editingCalTask.rowVersion ?? 1,
        }),
      });
      setEditingCalTask(null);
      await onRefresh();
    } catch (err) {
      setCalTaskError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
    } finally {
      setCalTaskBusy(false);
    }
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const startAt = allDay ? dateStr : `${dateStr}T${startTime}`;
      const endAt = allDay ? '' : `${dateStr}T${endTime}`;
      const payload = {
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
      };
      if (editingEntry) {
        await apiFetch(`/api/events/${event.id}/calendar/${editingEntry.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...payload,
            rowVersion: editingEntry.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch(`/api/events/${event.id}/calendar`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar en el calendario.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteEntry = async () => {
    if (!confirmDeleteEntryId) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${event.id}/calendar/${confirmDeleteEntryId}`, {
        method: 'DELETE',
      });
      setConfirmDeleteEntryId(null);
      setSelectedDayDetails(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la cita.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTaskCompletion = async (rawTask: EventTask) => {
    try {
      await apiFetch(`/api/events/${event.id}/tasks/${rawTask.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          completed: !rawTask.completed,
          rowVersion: rawTask.rowVersion ?? 1,
        }),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
    }
  };

  const activeCells = viewMode === 'month' ? monthCells : weekCells;
  const rawMonthLabel = cursorDate.toLocaleDateString('es-AR', {
    month: 'long',
    year: 'numeric',
  });
  const headerMonthLabel =
    rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  const todayYmd = toYmd(new Date());

  const agendaGroups = useMemo(() => {
    const allowedDays = new Set<string>();
    if (viewMode === 'week') {
      for (const c of weekCells) allowedDays.add(toYmd(c));
    } else {
      const targetYear = cursorDate.getFullYear();
      const targetMonth = cursorDate.getMonth();
      for (const ymd of itemsByDay.keys()) {
        const [y, m] = ymd.split('-').map(Number);
        if (y === targetYear && m - 1 === targetMonth) {
          allowedDays.add(ymd);
        }
      }
    }

    const weekdayShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const sortedDays = Array.from(allowedDays)
      .filter((d) => (itemsByDay.get(d)?.length || 0) > 0)
      .sort((a, b) => a.localeCompare(b));

    return sortedDays.map((ymd) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      return {
        ymd,
        dayNum: dt.getDate(),
        weekdayLabel: weekdayShort[dt.getDay()],
        items: itemsByDay.get(ymd) || [],
      };
    });
  }, [viewMode, weekCells, cursorDate, itemsByDay]);

  const getChipClass = (item: CalendarItem) => {
    if (item.kind === 'event') {
      return 'bg-[#E5ECE2] border-l-[2.5px] border-l-[#4A5D41] text-[#263820]';
    }
    if (item.kind === 'appointment') {
      return 'bg-[#E7EFE4] border-l-[2.5px] border-l-[#4A5D41] text-[#2E4227]';
    }
    if (item.completed) {
      return 'bg-[#EFEFED] border-l-[2.5px] border-l-[#B0B4AE] text-[#646962] line-through';
    }
    return 'bg-[#F5EFE2] border-l-[2.5px] border-l-[#AD8344] text-[#5B4523]';
  };

  const getBadgeClass = (item: CalendarItem) => {
    if (item.kind === 'event') {
      return 'bg-[#4A5D41] text-white';
    }
    if (item.kind === 'appointment') {
      return 'bg-[#E7EFE4] text-[#354B2E]';
    }
    if (item.completed) {
      return 'bg-[#EFEFED] text-[#5F645E]';
    }
    return 'bg-[#F5EFE2] text-[#664C24]';
  };

  const canEditTask = (t: EventTask) =>
    userRole === 'couple' ? t.createdByRole === 'couple' : canEdit;

  const handleOpenItem = (item: CalendarItem) => {
    if (item.kind === 'appointment' && item.raw && canEditAppointments) {
      openEditAppointment(item.raw as CalendarEntry);
      return;
    }
    if (item.kind === 'task' && item.raw && canEditTask(item.raw as EventTask)) {
      openEditCalTask(item.raw as EventTask);
      return;
    }
    setSelectedDayDetails(item.day);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header — keeps the exact existing title typography */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Calendario
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCompletedTasks(!showCompletedTasks)}
            className={`rounded-full border px-4 py-2 text-xs font-medium transition ${
              showCompletedTasks
                ? 'border-[#D9DBD6] bg-white text-[#232323] hover:bg-[#F5F6F3]'
                : 'border-[#8D987F] bg-[#F1F3EE] text-[#111111]'
            }`}
          >
            {showCompletedTasks ? 'Ocultar tareas completadas' : 'Mostrar tareas completadas'}
          </button>
          {canEditAppointments && (
            <button
              type="button"
              onClick={() => openNewAppointment()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#4A5D41] px-4 sm:px-5 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agendar cita</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <h3 className="text-base sm:text-[21px] font-semibold tracking-[-0.02em] text-[#111111] truncate">
            {headerMonthLabel}
          </h3>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F1] text-[#232323] hover:bg-[#E7E9E4] transition"
              aria-label="Anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F1] text-[#232323] hover:bg-[#E7E9E4] transition"
              aria-label="Siguiente"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setCursorDate(new Date())}
            className="rounded-full border border-[#D9DBD6] bg-white px-4 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition shrink-0"
          >
            Hoy
          </button>
        </div>

        <div className="inline-flex items-center rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1 shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
              viewMode === 'month'
                ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                : 'text-[#525550] hover:text-[#111111]'
            }`}
          >
            Mes
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
              viewMode === 'week'
                ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                : 'text-[#525550] hover:text-[#111111]'
            }`}
          >
            Semana
          </button>
        </div>
      </div>

      {/* Main 2-column layout: Calendar grid + Agenda del mes */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_320px] gap-6 lg:gap-8 items-start">
        {/* Calendar Grid Card */}
        <div className="overflow-hidden rounded-2xl border border-[#E4E6E2] bg-white">
          {/* Mobile Full-Width 7-Column Calendar Grid (< md) */}
          <div className="md:hidden">
            <div className="grid grid-cols-7 border-b border-[#E4E6E2] bg-[#F7F8F5] text-center text-[10px] font-medium text-[#4A4E48]">
              {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => (
                <div key={i} className="py-2">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-[#EAECE8]">
              {activeCells.map((cell) => {
                const ymd = toYmd(cell);
                const inMonth = cell.getMonth() === cursorDate.getMonth();
                const dayItems = itemsByDay.get(ymd) || [];
                const isToday = ymd === todayYmd;
                return (
                  <button
                    key={`m_${ymd}`}
                    type="button"
                    onClick={() => setSelectedDayDetails(ymd)}
                    className={`flex min-h-[60px] min-w-0 flex-col items-stretch p-1 text-left transition ${
                      isToday
                        ? 'bg-[#F2F5F0]'
                        : !inMonth && viewMode === 'month'
                          ? 'bg-white text-[#A4A8A2]'
                          : 'bg-white'
                    }`}
                  >
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] tabular-nums ${
                        isToday
                          ? 'bg-[#4A5D41] font-semibold text-white'
                          : !inMonth && viewMode === 'month'
                            ? 'font-normal text-[#A4A8A2]'
                            : 'font-medium text-[#111111]'
                      }`}
                    >
                      {cell.getDate()}
                    </span>
                    {dayItems.length > 0 && (
                      <div className="mt-1 space-y-0.5 min-w-0">
                        {dayItems.slice(0, 2).map((item) => (
                          <div
                            key={item.id}
                            className={`truncate rounded-[4px] px-1 py-[1px] text-[8px] font-medium leading-tight ${getChipClass(item)}`}
                          >
                            {item.cleanTitle}
                          </div>
                        ))}
                        {dayItems.length > 2 && (
                          <p className="text-center text-[8px] font-semibold text-[#4A5D41] leading-none">
                            +{dayItems.length - 2}
                          </p>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Desktop / Tablet Grid (md+) */}
          <div className="hidden md:block">
            <div className="grid grid-cols-7 border-b border-[#E4E6E2] bg-[#F7F8F5] text-center text-xs font-medium text-[#4A4E48]">
              {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
                <div key={d} className="py-2.5">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 divide-x divide-y divide-[#EAECE8]">
              {activeCells.map((cell) => {
                const ymd = toYmd(cell);
                const inMonth = cell.getMonth() === cursorDate.getMonth();
                const dayItems = itemsByDay.get(ymd) || [];
                const isToday = ymd === todayYmd;

                return (
                  <div
                    key={ymd}
                    onClick={() => setSelectedDayDetails(ymd)}
                    className={`${
                      viewMode === 'week' ? 'min-h-[240px]' : 'min-h-[112px]'
                    } min-w-0 p-2 cursor-pointer transition hover:bg-[#F7F8F5]/70 ${
                      isToday ? 'bg-[#F2F5F0]' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums ${
                          isToday
                            ? 'bg-[#4A5D41] font-semibold text-white'
                            : !inMonth && viewMode === 'month'
                              ? 'font-normal text-[#A4A8A2]'
                              : 'font-medium text-[#111111]'
                        }`}
                      >
                        {cell.getDate()}
                      </span>
                    </div>

                    {dayItems.length > 0 && (
                      <div className="mt-1.5 space-y-1.5">
                        {dayItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenItem(item);
                            }}
                            title={item.cleanTitle}
                            className={`block w-full rounded-[7px] px-2 py-1 text-left text-[11px] font-medium leading-[1.3] whitespace-normal break-words transition hover:brightness-[0.97] ${getChipClass(item)}`}
                          >
                            {item.cleanTitle}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Side: Agenda del mes / semana */}
        <aside className="min-w-0 pt-1">
          <h3 className="text-lg sm:text-[19px] font-semibold tracking-[-0.02em] text-[#111111] mb-4">
            {viewMode === 'month' ? 'Agenda del mes' : 'Agenda de la semana'}
          </h3>

          {agendaGroups.length === 0 ? (
            <div className="border-t border-[#E6E8E4] pt-4 text-xs text-[#6B6F69]">
              {viewMode === 'month'
                ? 'Sin citas ni tareas programadas para este mes.'
                : 'Sin citas ni tareas programadas para esta semana.'}
            </div>
          ) : (
            <div className="divide-y divide-[#E6E8E4] border-t border-[#E6E8E4]">
              {agendaGroups.map((group) => (
                <div
                  key={group.ymd}
                  className="grid grid-cols-[40px_minmax(0,1fr)] gap-3.5 py-4 items-start"
                >
                  <div className="text-center select-none">
                    <div className="text-[22px] leading-none font-normal text-[#111111] tabular-nums">
                      {group.dayNum}
                    </div>
                    <div className="mt-1 text-xs text-[#6B6F69]">{group.weekdayLabel}</div>
                  </div>

                  <div className="space-y-4 min-w-0">
                    {group.items.map((item) => {
                      const rawCal =
                        item.kind === 'appointment' ? (item.raw as CalendarEntry) : null;
                      const rawTask = item.kind === 'task' ? (item.raw as EventTask) : null;
                      const editableTask = Boolean(rawTask && canEditTask(rawTask));

                      return (
                        <div key={item.id} className="group min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getBadgeClass(item)}`}
                            >
                              {item.badgeLabel}
                            </span>
                            {item.timeLabel && item.timeLabel !== 'Todo el día' && (
                              <span className="text-[11px] text-[#6B6F69] tabular-nums">
                                {item.timeLabel}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenItem(item)}
                            className={`mt-1.5 block w-full text-left text-[13.5px] leading-snug break-words transition hover:text-[#4A5D41] ${
                              item.completed ? 'line-through text-[#666B64]' : 'text-[#111111]'
                            }`}
                          >
                            {item.cleanTitle}
                          </button>

                          {rawCal && (rawCal.locationText || rawCal.invitedPeople) && (
                            <p className="mt-1 text-[11px] text-[#6B6F69] break-words">
                              {[rawCal.locationText, rawCal.invitedPeople]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}

                          {rawCal && (rawCal.meetingUrl || rawCal.mapsUrl) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2">
                              {rawCal.meetingUrl && (
                                <a
                                  href={rawCal.meetingUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4A5D41] hover:underline"
                                >
                                  <Video className="h-3 w-3" />
                                  Unirme
                                </a>
                              )}
                              {rawCal.mapsUrl && (
                                <a
                                  href={rawCal.mapsUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4A5D41] hover:underline"
                                >
                                  <MapPin className="h-3 w-3" />
                                  Cómo llegar
                                </a>
                              )}
                            </div>
                          )}

                          {(editableTask || (rawCal && canEditAppointments)) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                              {rawTask && editableTask && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleTaskCompletion(rawTask)}
                                  className="inline-flex items-center gap-1 font-medium text-[#4A5D41] hover:underline"
                                >
                                  <Check className="h-3 w-3" />
                                  {rawTask.completed ? 'Marcar pendiente' : 'Completar'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenItem(item)}
                                className="inline-flex items-center gap-1 font-medium text-[#525550] hover:text-[#111111] hover:underline"
                              >
                                <Edit3 className="h-3 w-3" />
                                Editar
                              </button>
                              {rawCal && canEditAppointments && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteEntryId(rawCal.id)}
                                  className="inline-flex items-center gap-1 font-medium text-[#8F3D38] hover:underline"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Eliminar
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Selected Day Drawer Modal */}
      {selectedDayDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#E4E6E2] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4E6E2] pb-3.5">
              <h3 className="text-lg font-medium text-[#111111] tabular-nums">
                {selectedDayDetails.split('-').reverse().join('/')}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedDayDetails(null)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {(itemsByDay.get(selectedDayDetails) || []).length === 0 ? (
              <p className="text-xs text-[#525550]">Sin actividades registradas este día.</p>
            ) : (
              <ul className="space-y-2.5">
                {(itemsByDay.get(selectedDayDetails) || []).map((item) => {
                  const rawCal =
                    item.kind === 'appointment' ? (item.raw as CalendarEntry) : null;
                  const rawTask = item.kind === 'task' ? (item.raw as EventTask) : null;

                  return (
                    <li
                      key={item.id}
                      className="rounded-xl border border-[#E4E6E2] bg-white p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${getBadgeClass(item)}`}
                        >
                          {item.badgeLabel}
                        </span>
                        <span className="text-[#6B6F69] tabular-nums shrink-0 text-[11px]">
                          {item.timeLabel}
                        </span>
                      </div>
                      <p
                        className={`text-[13px] font-medium ${
                          item.completed ? 'line-through text-[#666B64]' : 'text-[#111111]'
                        }`}
                      >
                        {item.cleanTitle}
                      </p>
                      {rawCal?.invitedPeople && (
                        <p className="text-[11px] text-[#525550]">
                          Invitados: {rawCal.invitedPeople}
                        </p>
                      )}
                      {rawTask?.invitedPeople && (
                        <p className="text-[11px] text-[#525550]">
                          Invitados: {rawTask.invitedPeople}
                        </p>
                      )}
                      {rawCal && (rawCal.meetingUrl || rawCal.mapsUrl) && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          {rawCal.meetingUrl && (
                            <a
                              href={rawCal.meetingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#4A5D41] font-medium hover:underline"
                            >
                              <Video className="h-3 w-3" />
                              Unirme a la reunión
                            </a>
                          )}
                          {rawCal.mapsUrl && (
                            <a
                              href={rawCal.mapsUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#4A5D41] font-medium hover:underline"
                            >
                              <MapPin className="h-3 w-3" />
                              Cómo llegar
                            </a>
                          )}
                        </div>
                      )}
                      {rawCal && canEditAppointments && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDayDetails(null);
                              openEditAppointment(rawCal);
                            }}
                            className="text-[#4A5D41] font-medium hover:underline"
                          >
                            Editar cita
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDayDetails(null);
                              setConfirmDeleteEntryId(rawCal.id);
                            }}
                            className="text-[#8F3D38] font-medium hover:underline"
                          >
                            Eliminar
                          </button>
                        </div>
                      )}
                      {rawTask && canEditTask(rawTask) && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleToggleTaskCompletion(rawTask)}
                            className="inline-flex items-center gap-1 text-[#4A5D41] font-medium hover:underline"
                          >
                            <Check className="h-3 w-3" />
                            {item.completed ? 'Marcar pendiente' : 'Completar tarea'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDayDetails(null);
                              openEditCalTask(rawTask);
                            }}
                            className="inline-flex items-center gap-1 text-[#111111] font-medium hover:underline"
                          >
                            <Edit3 className="h-3 w-3" />
                            Editar tarea
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex justify-end gap-2 pt-2">
              {canEditAppointments && (
                <button
                  type="button"
                  onClick={() => {
                    const d = selectedDayDetails;
                    setSelectedDayDetails(null);
                    openNewAppointment(d);
                  }}
                  className="rounded-full bg-[#4A5D41] px-4 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] transition"
                >
                  Agendar este día
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedDayDetails(null)}
                className="rounded-full border border-[#D9DBD6] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Appointment Modal */}
      {showModal && canEditAppointments && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3.5">
              <h3 className="text-lg font-medium text-[#111111] flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-[#6F7E60]" />
                {editingEntry ? 'Editar cita de agenda' : 'Nueva cita en calendario'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="mt-3 rounded-2xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-xs text-[#8F3D38]">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveEntry} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Tipo *</label>
                  <select
                    value={entryType}
                    onChange={(e) => setEntryType(e.target.value as typeof entryType)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="reunion">Reunión</option>
                    <option value="visita">Visita al salón</option>
                    <option value="degustacion">Degustación</option>
                    <option value="otro">Otro</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Participantes</label>
                  <select
                    value={participants}
                    onChange={(e) => setParticipants(e.target.value as typeof participants)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="both">Novios y Planner</option>
                    <option value="couple">Solo Novios</option>
                    <option value="planner">Solo Planner</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Título *</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Fecha *</label>
                  <input
                    type="date"
                    value={dateStr}
                    onChange={(e) => setDateStr(e.target.value)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
                {!allDay && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Inicio</label>
                      <select
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      >
                        {HALF_HOURS.map((h) => (
                          <option key={h} value={h}>
                            {h} hs
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Fin</label>
                      <select
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      >
                        {HALF_HOURS.map((h) => (
                          <option key={h} value={h}>
                            {h} hs
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-[#232323] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  className="accent-[#6F7E60]"
                />
                <span>Todo el día (referencia 09:00 hs)</span>
              </label>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Enlace Meet / Zoom (opcional)
                </label>
                <input
                  type="url"
                  value={meetingUrl}
                  onChange={(e) => setMeetingUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Ubicación (opcional)
                  </label>
                  <input
                    type="text"
                    value={locationText}
                    onChange={(e) => setLocationText(e.target.value)}
                    placeholder="Ej. Salón o Dirección"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Link de Maps (opcional)
                  </label>
                  <input
                    type="url"
                    value={mapsUrl}
                    onChange={(e) => setMapsUrl(e.target.value)}
                    placeholder="https://maps.google.com/..."
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Invitar personas (opcional)
                </label>
                <input
                  type="text"
                  value={invitedPeople}
                  onChange={(e) => setInvitedPeople(e.target.value)}
                  placeholder="Ej. Novios, Ambientadora, Catering..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Descripción</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>

              <ReminderSelector reminders={reminders} onChange={setReminders} />

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E6E3]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] transition"
                >
                  Guardar cita
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inline Task Edit Modal from Calendar */}
      {editingCalTask &&
        (userRole === 'couple' ? editingCalTask.createdByRole === 'couple' : canEdit) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3.5">
              <h3 className="text-lg font-medium text-[#111111]">Editar tarea</h3>
              <button
                type="button"
                onClick={() => setEditingCalTask(null)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {calTaskError && (
              <div className="mt-3 rounded-2xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-xs text-[#8F3D38]">
                {calTaskError}
              </div>
            )}

            <form onSubmit={handleSaveCalTask} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Título *</label>
                <input
                  type="text"
                  value={calTaskTitle}
                  onChange={(e) => setCalTaskTitle(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Descripción</label>
                <textarea
                  rows={2}
                  value={calTaskDesc}
                  onChange={(e) => setCalTaskDesc(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              {userRole === 'couple' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Fecha</label>
                    <input
                      type="date"
                      value={calTaskDueDate}
                      onChange={(e) => setCalTaskDueDate(e.target.value)}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Enlace opcional</label>
                    <input
                      type="url"
                      value={calTaskLinkUrl}
                      onChange={(e) => setCalTaskLinkUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Responsable</label>
                      <select
                        value={calTaskAssignee}
                        onChange={(e) => setCalTaskAssignee(e.target.value as 'couple' | 'planner')}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      >
                        <option value="couple">Novios</option>
                        <option value="planner">Planner</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Fase</label>
                      <select
                        value={calTaskPhase}
                        onChange={(e) => setCalTaskPhase(Number(e.target.value))}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      >
                        <option value={0}>Sin fase asignada</option>
                        {phases.map((p) => (
                          <option key={p.id} value={p.phaseNumber}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Fecha</label>
                      <input
                        type="date"
                        value={calTaskDueDate}
                        onChange={(e) => setCalTaskDueDate(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">Horario</label>
                      <select
                        value={calTaskDueTime}
                        onChange={(e) => setCalTaskDueTime(e.target.value)}
                        disabled={!calTaskDueDate}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:opacity-50"
                      >
                        <option value="">Todo el día (09:00)</option>
                        {HALF_HOURS.map((h) => (
                          <option key={h} value={h}>
                            {h} hs
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Invitar personas (opcional)
                    </label>
                    <input
                      type="text"
                      value={calTaskInvitedPeople}
                      onChange={(e) => setCalTaskInvitedPeople(e.target.value)}
                      placeholder="Ej. Novios, Ambientadora, DJ..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Enlace opcional</label>
                    <input
                      type="url"
                      value={calTaskLinkUrl}
                      onChange={(e) => setCalTaskLinkUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>

                  {calTaskDueDate && (
                    <ReminderSelector reminders={calTaskReminders} onChange={setCalTaskReminders} />
                  )}
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E6E3]">
                <button
                  type="button"
                  onClick={() => setEditingCalTask(null)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={calTaskBusy}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] transition"
                >
                  {calTaskBusy ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Calendar Entry Modal */}
      {confirmDeleteEntryId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium text-[#111111]">Eliminar cita</h3>
            <p className="mt-2 text-xs text-[#525550]">
              ¿Seguro que querés eliminar esta cita del calendario?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteEntryId(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeleteEntry}
                className="rounded-full bg-[#8F3D38] px-4 py-2 text-xs font-medium text-white hover:bg-[#76302B] transition"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
