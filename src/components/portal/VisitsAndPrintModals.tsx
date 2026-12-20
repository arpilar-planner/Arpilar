import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Edit3,
  ExternalLink,
  MessageCircle,
  Plus,
  Printer,
  Search,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, buildWhatsAppLink } from '../../lib/api';
import { getEventVenueBadge } from '../../lib/venues';
import type {
  EventSummary,
  PersonalCalendarTask,
  PersonalTaskCategory,
  PlannerUser,
  UserSession,
  Venue,
  VenueVisit,
  VisitConfirmationStatus,
} from '../../types';

export const VISIT_STATUS_OPTIONS: { value: VisitConfirmationStatus; label: string }[] = [
  { value: 'confirmada', label: 'Confirmada' },
  { value: 'pendiente', label: 'Pendiente' },
  { value: 'reprogramada', label: 'Reprogramada' },
  { value: 'cancelada', label: 'Cancelada' },
];

export const VISIT_STATUS_STYLE: Record<VisitConfirmationStatus, string> = {
  confirmada: 'bg-[#F1F3EE] text-[#111111]',
  pendiente: 'bg-[#FBF3E4] text-[#7A5922]',
  reprogramada: 'bg-[#E8EDF3] text-[#334A66]',
  cancelada: 'bg-[#FDF2F1] text-[#8F3D38]',
};

export const PERSONAL_CATEGORY_LABELS: Record<PersonalTaskCategory, string> = {
  visita: 'Visita',
  reunion: 'Reunión',
  llamada: 'Llamada',
  presupuesto: 'Presupuesto',
  seguimiento: 'Seguimiento',
  otro: 'Otro',
};

const VISIT_TIME_SLOTS = [
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:15',
  '16:30',
  '16:45',
  '17:00',
  '17:30',
  '18:00',
  '18:30',
  '19:00',
];

function getLocalTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatShortDateAr(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate;
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

// ==========================================
// 1. VISIT CREATE / EDIT MODAL
// ==========================================
interface VisitFormModalProps {
  visit: VenueVisit | null;
  defaultDate: string;
  venues: Venue[];
  executives: PlannerUser[];
  currentUser: UserSession;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const VisitFormModal: React.FC<VisitFormModalProps> = ({
  visit,
  defaultDate,
  venues,
  executives,
  currentUser,
  onClose,
  onSaved,
}) => {
  const [visitDate, setVisitDate] = useState(visit?.visitDate || defaultDate || new Date().toISOString().slice(0, 10));
  const [visitTime, setVisitTime] = useState(visit?.visitTime || '16:00');
  const [slotNote, setSlotNote] = useState(visit?.slotNote || '');
  const [venueId, setVenueId] = useState(visit?.venueId || venues[0]?.id || '');
  const [venueArea, setVenueArea] = useState(visit?.venueArea || '');
  const [venueHostExecutive, setVenueHostExecutive] = useState(visit?.venueHostExecutive || '');
  const [executiveUserId, setExecutiveUserId] = useState(
    visit?.executiveUserId ||
      (currentUser.role === 'executive' ? currentUser.id : executives[0]?.id || '')
  );
  const [executiveName, setExecutiveName] = useState(
    visit?.executiveName || (currentUser.role === 'executive' ? currentUser.displayName : executives[0]?.displayName || currentUser.displayName)
  );
  const [clientNames, setClientNames] = useState(visit?.clientNames || '');
  const [comments, setComments] = useState(visit?.comments || '');
  const [pax, setPax] = useState(visit?.pax || '');
  const [tentativeEventDate, setTentativeEventDate] = useState(visit?.tentativeEventDate || '');
  const [phone, setPhone] = useState(visit?.phone || '');
  const [meetingNotes, setMeetingNotes] = useState(visit?.meetingNotes || '');
  const [visitNotes, setVisitNotes] = useState(visit?.visitNotes || '');
  const [confirmationStatus, setConfirmationStatus] = useState<VisitConfirmationStatus>(
    visit?.confirmationStatus || 'confirmada'
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const selectedVenue = useMemo(() => venues.find((v) => v.id === venueId), [venues, venueId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        visitDate,
        visitTime,
        slotNote,
        venueId,
        venueArea,
        venueHostExecutive,
        executiveUserId,
        executiveName,
        clientNames,
        comments,
        pax,
        tentativeEventDate,
        phone,
        meetingNotes,
        visitNotes,
        confirmationStatus,
      };
      if (visit) {
        await apiFetch(`/api/visits/${visit.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...payload,
            rowVersion: visit.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch('/api/visits', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la visita.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!visit) return;
    setDeleting(true);
    setError('');
    try {
      await apiFetch(`/api/visits/${visit.id}`, { method: 'DELETE' });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la visita.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-3 sm:p-4 backdrop-blur-[2px] overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-[#E4E6E3] bg-white p-5 sm:p-8 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 border-b border-[#E4E6E3] pb-4">
          <h3 className="text-xl sm:text-2xl font-medium tracking-[-0.025em] text-[#111111]">
            {visit ? 'Editar visita' : 'Agregar visita'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
              {error}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Fecha de la visita *
              </label>
              <input
                type="date"
                value={visitDate}
                onChange={(e) => setVisitDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">Horario *</label>
              <input
                type="text"
                list="arpilar-visit-times"
                value={visitTime}
                onChange={(e) => setVisitTime(e.target.value)}
                placeholder="16:30"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none"
                required
              />
              <datalist id="arpilar-visit-times">
                {VISIT_TIME_SLOTS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Nota de horario
              </label>
              <input
                type="text"
                value={slotNote}
                onChange={(e) => setSlotNote(e.target.value)}
                placeholder="Ej. No sumar a nadie más"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">Locación *</label>
              <select
                value={venueId}
                onChange={(e) => {
                  setVenueId(e.target.value);
                  setVenueArea('');
                }}
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                required
              >
                <option value="">Elegir locación...</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">Salón</label>
              {selectedVenue && selectedVenue.areas.length > 0 ? (
                <select
                  value={venueArea}
                  onChange={(e) => setVenueArea(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                >
                  <option value="">General / Todos</option>
                  {selectedVenue.areas.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={venueArea}
                  onChange={(e) => setVenueArea(e.target.value)}
                  placeholder="Opcional"
                  className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Guardia / Ejecutiva del salón
              </label>
              <input
                type="text"
                value={venueHostExecutive}
                onChange={(e) => setVenueHostExecutive(e.target.value)}
                placeholder="Ej. Sofi E y Vicky / Belu / Majo"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Novios / Cliente *
              </label>
              <input
                type="text"
                value={clientNames}
                onChange={(e) => setClientNames(e.target.value)}
                placeholder="Ej. Lucila Pozzati y Manuel"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Ejecutiva de la visita
              </label>
              <div className="flex gap-2">
                <select
                  value={executiveUserId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setExecutiveUserId(nextId);
                    const found = executives.find((x) => x.id === nextId);
                    if (found) setExecutiveName(found.displayName);
                  }}
                  className="h-10 w-1/2 rounded-xl border border-[#D2D6D0] bg-white px-2.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                >
                  <option value="">Otra / manual</option>
                  {executives.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.displayName}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={executiveName}
                  onChange={(e) => setExecutiveName(e.target.value)}
                  placeholder="Nombre en planilla"
                  className="h-10 w-1/2 rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Comentarios / Qué visitan
              </label>
              <input
                type="text"
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="Ej. Visitan FMO / FM + QT"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">PAX estimado</label>
              <input
                type="text"
                value={pax}
                onChange={(e) => setPax(e.target.value)}
                placeholder="Ej. 180 o 250/300"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Fecha tentativa del evento
              </label>
              <input
                type="text"
                value={tentativeEventDate}
                onChange={(e) => setTentativeEventDate(e.target.value)}
                placeholder="Ej. octubre 2027 o A definir"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Teléfono de contacto
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ej. 54 9 11 3881-3640"
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">Confirmación</label>
              <select
                value={confirmationStatus}
                onChange={(e) => setConfirmationStatus(e.target.value as VisitConfirmationStatus)}
                className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              >
                {VISIT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-[#E7D8A8] bg-[#FEFBEB] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[#6B5318]">
                <StickyNote className="h-3.5 w-3.5 text-[#A37E22]" />
                <span>Notas de la visita</span>
              </label>
              <span className="text-[11px] font-medium text-[#7D6320]">
                Notifica al equipo
              </span>
            </div>
            <textarea
              rows={3}
              value={visitNotes}
              onChange={(e) => setVisitNotes(e.target.value)}
              placeholder="Impresiones del salón, pedidos especiales, fecha elegida..."
              className="w-full rounded-xl border border-[#E7D8A8] bg-white p-3 text-xs text-[#111111] focus:border-[#A37E22] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#232323] mb-1">
              Notas de la reunión (previa)
            </label>
            <textarea
              rows={2}
              value={meetingNotes}
              onChange={(e) => setMeetingNotes(e.target.value)}
              placeholder="Ej. Ya tuvimos reunión el jueves y tienen presupuesto a medida..."
              className="w-full rounded-xl border border-[#D2D6D0] bg-white p-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E6E3] pt-4">
            <div>
              {visit && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2 text-xs font-medium text-[#8F3D38] hover:bg-[#F9E3E1]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deleting ? 'Eliminando...' : 'Eliminar visita'}</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
              >
                {saving ? 'Guardando...' : visit ? 'Guardar cambios' : 'Agendar visita'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

// ==========================================
// 1B. VISIT DETAIL / INSPECT MODAL
// ==========================================
interface VisitDetailModalProps {
  visit: VenueVisit;
  canManageVisits: boolean;
  onClose: () => void;
  onEditFull: (v: VenueVisit) => void;
  onSaveVisitNotes: (visitId: string, visitNotes: string) => Promise<void>;
  onMoveToTimeline?: (v: VenueVisit) => Promise<void>;
  onOpenPrintDay?: (date: string) => void;
}

export const VisitDetailModal: React.FC<VisitDetailModalProps> = ({
  visit,
  canManageVisits,
  onClose,
  onEditFull,
  onSaveVisitNotes,
  onMoveToTimeline,
  onOpenPrintDay,
}) => {
  const badge = getEventVenueBadge(visit.venueName, visit.venueArea, visit.venueColor);
  const [editingNotes, setEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState(visit.visitNotes || '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [movingTimeline, setMovingTimeline] = useState(false);
  const [noteError, setNoteError] = useState('');

  const handleSaveInlineNotes = async () => {
    setSavingNotes(true);
    setNoteError('');
    try {
      await onSaveVisitNotes(visit.id, draftNotes);
      setEditingNotes(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'No se pudieron guardar las notas.');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleTimelineAction = async () => {
    if (!onMoveToTimeline) return;
    setMovingTimeline(true);
    try {
      await onMoveToTimeline(visit);
    } finally {
      setMovingTimeline(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-3 sm:p-4 backdrop-blur-[2px] overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-[#E4E6E3] bg-white p-5 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-[#E4E6E3] pb-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#232323]">
              <span
                className="inline-block rounded px-2 py-0.5 text-[11px] font-bold text-white"
                style={{ backgroundColor: badge.color }}
              >
                {badge.code}
              </span>
              <span className="font-medium tabular-nums">
                {formatShortDateAr(visit.visitDate)} · {visit.visitTime} hs
              </span>
              <span>·</span>
              <span className="font-medium text-[#111111]">
                {VISIT_STATUS_OPTIONS.find((o) => o.value === visit.confirmationStatus)?.label ||
                  visit.confirmationStatus}
              </span>
            </div>
            <h3 className="text-2xl font-medium tracking-[-0.025em] text-[#111111]">
              {visit.clientNames}
            </h3>
            {visit.slotNote && (
              <p className="text-xs font-medium text-[#7D6320]">{visit.slotNote}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Highlighted Notas de la visita */}
        <div className="rounded-xl border border-[#E7D8A8] bg-[#FEFBEB] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-[#6B5318]">
              <StickyNote className="h-4 w-4 text-[#A37E22]" />
              <span className="font-semibold">Notas de la visita</span>
              <span className="text-[#8A6823]">· Notifica al equipo</span>
            </div>
            <div className="flex items-center gap-2">
              {savedNotice && (
                <span className="text-[11px] font-medium text-[#5A684C]">
                  Guardado y notificado
                </span>
              )}
              {canManageVisits && !editingNotes && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftNotes(visit.visitNotes || '');
                    setEditingNotes(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#DEC987] bg-white px-3 py-1 text-[11px] font-medium text-[#6B5318] hover:bg-[#FDF6DC]"
                >
                  <Edit3 className="h-3 w-3" />
                  <span>{visit.visitNotes?.trim() ? 'Editar notas' : 'Agregar notas'}</span>
                </button>
              )}
            </div>
          </div>

          {noteError && (
            <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3 py-2 text-xs text-[#8F3D38]">
              {noteError}
            </div>
          )}

          {editingNotes ? (
            <div className="space-y-2">
              <textarea
                rows={4}
                value={draftNotes}
                onChange={(e) => setDraftNotes(e.target.value)}
                placeholder="Observaciones de la visita, impresiones del salón, próximos pasos..."
                autoFocus
                className="w-full rounded-xl border border-[#E7D8A8] bg-white p-3 text-xs text-[#111111] focus:border-[#A37E22] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingNotes(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={savingNotes}
                  onClick={handleSaveInlineNotes}
                  className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                >
                  {savingNotes ? 'Guardando...' : 'Guardar notas'}
                </button>
              </div>
            </div>
          ) : visit.visitNotes?.trim() ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#2F2710]">
              {visit.visitNotes}
            </p>
          ) : (
            <p className="text-xs text-[#8A6823]">
              Sin notas cargadas todavía.
            </p>
          )}
        </div>

        {/* Full Visit Info Grid */}
        <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-[#E4E6E3] bg-white p-4 text-xs">
          <div>
            <p className="text-xs font-medium text-[#525550]">Locación y salón</p>
            <p className="mt-1 font-medium text-[#111111]">{badge.fullLabel}</p>
            {visit.venueMapsUrl && (
              <a
                href={visit.venueMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 font-medium text-[#5A684C] underline underline-offset-2"
              >
                <span>Ver en Google Maps</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-[#525550]">Ejecutiva comercial</p>
            <p className="mt-1 font-medium text-[#111111]">{visit.executiveName || 'Sin asignar'}</p>
            {visit.venueHostExecutive && (
              <p className="mt-0.5 text-[#525550]">Guardia salón: {visit.venueHostExecutive}</p>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-[#525550]">PAX y fecha tentativa</p>
            <p className="mt-1 text-[#111111]">
              {visit.pax ? `${visit.pax} pax` : 'PAX sin definir'} ·{' '}
              {visit.tentativeEventDate || 'Fecha tentativa a definir'}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#525550]">Teléfono / WhatsApp</p>
            {visit.phone ? (
              <a
                href={buildWhatsAppLink(visit.phone)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1.5 font-medium text-[#5A684C] hover:underline"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>{visit.phone}</span>
              </a>
            ) : (
              <p className="mt-1 text-[#727570]">Sin teléfono</p>
            )}
          </div>
        </div>

        {(visit.comments || visit.meetingNotes) && (
          <div className="rounded-xl border border-[#E4E6E3] bg-white p-4 space-y-2 text-xs text-[#232323]">
            {visit.comments && (
              <p>
                <strong className="font-medium text-[#111111]">Visitando / Comentarios:</strong>{' '}
                {visit.comments}
              </p>
            )}
            {visit.meetingNotes && (
              <p>
                <strong className="font-medium text-[#111111]">Notas de la reunión previa:</strong>{' '}
                {visit.meetingNotes}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E6E3] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {onOpenPrintDay && (
              <button
                type="button"
                onClick={() => onOpenPrintDay(visit.visitDate)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
              >
                <Printer className="h-3.5 w-3.5 text-[#6F7E60]" />
                <span>Planilla del día</span>
              </button>
            )}
            {canManageVisits && onMoveToTimeline && (
              <button
                type="button"
                disabled={movingTimeline}
                onClick={handleTimelineAction}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#E5EAE0] disabled:opacity-60"
              >
                <span>
                  {movingTimeline ? 'Pasando...' : 'Pasar a seguimiento'}
                </span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {canManageVisits && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditFull(visit);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Editar ficha</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ==========================================
// 2A. MI CALENDARIO (SUBSECCIÓN)
// ==========================================
interface MyCalendarSectionViewProps {
  user: UserSession;
  events: EventSummary[];
  visits: VenueVisit[];
  personalTasks: PersonalCalendarTask[];
  canManageVisits: boolean;
  onCreateVisit: (defaultDate?: string) => void;
  onEditVisit: (v: VenueVisit) => void;
  onInspectVisit?: (v: VenueVisit) => void;
  onQuickStatusChange: (visitId: string, status: VisitConfirmationStatus) => Promise<void>;
  onQuickUpdateNotes: (
    visitId: string,
    payload: { comments?: string; meetingNotes?: string; visitNotes?: string }
  ) => Promise<void>;
  onOpenEvent: (eventId: string) => void;
  onGoToTasks: () => void;
  onOpenPrint: (mode: 'mi_calendario' | 'planilla_dia', date?: string) => void;
}

export const MyCalendarSectionView: React.FC<MyCalendarSectionViewProps> = ({
  user,
  events,
  visits,
  personalTasks,
  canManageVisits,
  onCreateVisit,
  onEditVisit,
  onInspectVisit,
  onQuickStatusChange,
  onQuickUpdateNotes,
  onOpenEvent,
  onGoToTasks,
  onOpenPrint,
}) => {
  const [visitScope, setVisitScope] = useState<'upcoming' | 'all'>('upcoming');
  const [calMode, setCalMode] = useState<'month' | 'week'>('month');
  const [calCursor, setCalCursor] = useState(() => new Date());
  const [selectedCalDate, setSelectedCalDate] = useState(() => getLocalTodayIso());
  const [calFilter, setCalFilter] = useState<'all' | 'visits' | 'tasks'>('all');
  const [showCompletedTasks, setShowCompletedTasks] = useState(true);
  const [editingVisitNotesId, setEditingVisitNotesId] = useState<string | null>(null);
  const [quickVisitNotes, setQuickVisitNotes] = useState('');
  const [editingPreNotesId, setEditingPreNotesId] = useState<string | null>(null);
  const [quickMeetingNotes, setQuickMeetingNotes] = useState('');
  const [quickComments, setQuickComments] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSavedId, setNotesSavedId] = useState<string | null>(null);

  const normName = user.displayName.trim().toLowerCase();

  const myVisits = useMemo(() => {
    return visits
      .filter(
        (v) =>
          v.executiveUserId === user.id ||
          v.createdById === user.id ||
          (normName && v.executiveName.trim().toLowerCase() === normName)
      )
      .sort((a, b) => `${a.visitDate} ${a.visitTime}`.localeCompare(`${b.visitDate} ${b.visitTime}`));
  }, [visits, user.id, normName]);

  const displayedVisitsList = useMemo(() => {
    const todayIsoNow = getLocalTodayIso();
    return myVisits.filter((v) => (visitScope === 'upcoming' ? v.visitDate >= todayIsoNow : true));
  }, [myVisits, visitScope]);

  const myEvents = useMemo(() => {
    return events.filter(
      (ev) =>
        ev.plannerId === user.id ||
        (normName && ev.salesExecutive.trim().toLowerCase() === normName)
    );
  }, [events, user.id, normName]);

  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  const todayIso = getLocalTodayIso();
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  const rawMonthLabel = calCursor.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
  const monthLabel = rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  const monthCells = useMemo(() => {
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const startOffset = (first.getDay() + 6) % 7;
    const totalDaysNeeded = startOffset + last.getDate();
    const totalCells = totalDaysNeeded <= 35 ? 35 : 42;
    const start = new Date(year, month, 1 - startOffset);
    const cells: Date[] = [];
    for (let i = 0; i < totalCells; i++) {
      cells.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    }
    return cells;
  }, [year, month]);

  const weekCells = useMemo(() => {
    const base = new Date(calCursor);
    const dayIdx = (base.getDay() + 6) % 7;
    base.setDate(base.getDate() - dayIdx);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return d;
    });
  }, [calCursor]);

  type PersonalGridItem =
    | {
        kind: 'visit';
        id: string;
        day: string;
        sortTime: string;
        visit: VenueVisit;
        color: string;
        venueCode: string;
        venueLabel: string;
      }
    | {
        kind: 'event';
        id: string;
        day: string;
        sortTime: string;
        event: EventSummary;
        color: string;
        venueCode: string;
        venueLabel: string;
      }
    | {
        kind: 'task';
        id: string;
        day: string;
        sortTime: string;
        task: PersonalCalendarTask;
      };

  const myItemsByDate = useMemo(() => {
    const map = new Map<string, PersonalGridItem[]>();
    const push = (day: string, item: PersonalGridItem) => {
      if (!day) return;
      const arr = map.get(day) || [];
      arr.push(item);
      map.set(day, arr);
    };

    if (calFilter === 'all' || calFilter === 'visits') {
      for (const v of myVisits) {
        const badge = getEventVenueBadge(v.venueName, v.venueArea, v.venueColor);
        push(v.visitDate, {
          kind: 'visit',
          id: v.id,
          day: v.visitDate,
          sortTime: v.visitTime || '00:01',
          visit: v,
          color: badge.color,
          venueCode: badge.code,
          venueLabel: badge.fullLabel,
        });
      }
    }

    if (calFilter === 'all') {
      for (const ev of myEvents) {
        const evDay = ev.startAt.slice(0, 10);
        const evTime = ev.startAt.length >= 16 ? ev.startAt.slice(11, 16) : '';
        const badge = getEventVenueBadge(ev.venueName, ev.venueArea, ev.venueColor);
        push(evDay, {
          kind: 'event',
          id: ev.id,
          day: evDay,
          sortTime: evTime || '00:00',
          event: ev,
          color: badge.color,
          venueCode: badge.code,
          venueLabel: badge.fullLabel,
        });
      }
    }

    if (calFilter === 'all' || calFilter === 'tasks') {
      for (const t of personalTasks) {
        if (!t.dueDate) continue;
        if (!showCompletedTasks && t.completed) continue;
        push(t.dueDate, {
          kind: 'task',
          id: t.id,
          day: t.dueDate,
          sortTime: t.dueTime || '23:59',
          task: t,
        });
      }
    }

    for (const arr of map.values()) {
      arr.sort((a, b) => {
        const rank = (k: PersonalGridItem['kind']) =>
          k === 'event' ? 0 : k === 'visit' ? 1 : 2;
        const r = rank(a.kind) - rank(b.kind);
        if (r !== 0) return r;
        return a.sortTime.localeCompare(b.sortTime);
      });
    }

    return map;
  }, [myVisits, myEvents, personalTasks, calFilter, showCompletedTasks]);

  const agendaGroups = useMemo(() => {
    const allowedDays = new Set<string>();
    if (calMode === 'week') {
      for (const c of weekCells) allowedDays.add(toIso(c));
    } else {
      for (const ymd of myItemsByDate.keys()) {
        const [y, m] = ymd.split('-').map(Number);
        if (y === year && m - 1 === month) {
          allowedDays.add(ymd);
        }
      }
    }
    const weekdayShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const sortedDays = Array.from(allowedDays)
      .filter((d) => (myItemsByDate.get(d)?.length || 0) > 0)
      .sort((a, b) => a.localeCompare(b));

    return sortedDays.map((ymd) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      return {
        ymd,
        dayNum: dt.getDate(),
        weekdayLabel: weekdayShort[dt.getDay()],
        items: myItemsByDate.get(ymd) || [],
      };
    });
  }, [calMode, weekCells, myItemsByDate, year, month]);

  const pendingTasksCount = personalTasks.filter((t) => !t.completed).length;
  const completedTasksCount = personalTasks.filter((t) => t.completed && Boolean(t.dueDate)).length;
  const activeCells = calMode === 'month' ? monthCells : weekCells;

  const getEventTypeLabel = (ev: EventSummary) =>
    ev.eventType === 'personalizado' && ev.customEventType?.trim()
      ? ev.customEventType.trim()
      : ev.eventType === 'casamiento'
        ? 'Casamiento'
        : ev.eventType === 'corporativo'
          ? 'Corporativo'
          : ev.eventType === 'xv'
            ? 'Fiesta de 15'
            : ev.eventType === 'cumpleanos'
              ? 'Cumpleaños'
              : 'Evento';

  const getEventTimeRange = (ev: EventSummary) => {
    const startT = ev.startAt.length >= 16 ? ev.startAt.slice(11, 16) : '';
    const endT = ev.endAt && ev.endAt.length >= 16 ? ev.endAt.slice(11, 16) : '';
    return startT && endT ? `${startT} - ${endT}` : startT ? `${startT} hs` : 'Todo el día';
  };

  const [visitActionError, setVisitActionError] = useState('');

  const handleOpenPersonalItem = (it: PersonalGridItem) => {
    if (it.kind === 'visit') {
      if (onInspectVisit) onInspectVisit(it.visit);
      else if (canManageVisits) onEditVisit(it.visit);
    } else if (it.kind === 'event') {
      if (it.event.canAccessDetail) onOpenEvent(it.event.id);
    } else {
      onGoToTasks();
    }
  };

  const getPersonalChipStyle = (it: PersonalGridItem): { className: string; style?: React.CSSProperties } => {
    if (it.kind === 'event') {
      return {
        className: 'bg-[#E5ECE2] border-l-[3px] text-[#24361F]',
        style: { borderLeftColor: it.color || '#4A5D41' },
      };
    }
    if (it.kind === 'visit') {
      return {
        className: 'bg-[#EDF3EA] border-l-[3px] text-[#24361F]',
        style: { borderLeftColor: it.color || '#4A5D41' },
      };
    }
    if (it.task.completed) {
      return {
        className: 'bg-[#EFEFED] border-l-[3px] border-l-[#B0B4AE] text-[#646962] line-through',
      };
    }
    return {
      className: 'bg-[#F5EFE2] border-l-[3px] border-l-[#AD8344] text-[#5B4523]',
    };
  };

  const shiftPeriod = (dir: -1 | 1) => {
    const d = new Date(calCursor);
    if (calMode === 'month') {
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
    } else {
      d.setDate(d.getDate() + dir * 7);
    }
    setCalCursor(d);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header — keeps exact existing typography */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#E4E6E3] pb-3 sm:pb-4 no-print">
        <h1 className="text-lg sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
          Mi calendario
        </h1>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {completedTasksCount > 0 && (
            <button
              type="button"
              onClick={() => setShowCompletedTasks((prev) => !prev)}
              className={`rounded-full border px-4 py-2 text-xs font-medium transition whitespace-nowrap ${
                showCompletedTasks
                  ? 'border-[#D9DBD6] bg-white text-[#232323] hover:bg-[#F5F6F3]'
                  : 'border-[#8D987F] bg-[#F1F3EE] text-[#111111]'
              }`}
            >
              {showCompletedTasks ? 'Ocultar tareas completadas' : 'Mostrar tareas completadas'}
            </button>
          )}
          <button
            type="button"
            onClick={onGoToTasks}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D9DBD6] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition whitespace-nowrap"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-[#4A5D41]" />
            <span>Tareas ({pendingTasksCount})</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenPrint('mi_calendario')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D9DBD6] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 text-[#4A5D41]" />
            <span>Imprimir mis visitas</span>
          </button>
          {canManageVisits && (
            <button
              type="button"
              onClick={() => onCreateVisit(selectedCalDate)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#4A5D41] px-4 sm:px-5 py-2 text-xs font-medium text-white hover:bg-[#3D4E35] transition whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agregar visita</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls row */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <h2 className="text-base sm:text-[21px] font-semibold tracking-[-0.02em] text-[#111111] truncate">
            {monthLabel}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F1] text-[#232323] hover:bg-[#E7E9E4] transition"
              aria-label="Período anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F1] text-[#232323] hover:bg-[#E7E9E4] transition"
              aria-label="Período siguiente"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setCalCursor(new Date());
              setSelectedCalDate(getLocalTodayIso());
            }}
            className="rounded-full border border-[#D9DBD6] bg-white px-4 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F5F6F3] transition shrink-0"
          >
            Hoy
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1">
            {(
              [
                { id: 'all', label: 'Todo' },
                { id: 'visits', label: 'Mis visitas' },
                { id: 'tasks', label: 'Mis tareas' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCalFilter(opt.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  calFilter === opt.id
                    ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                    : 'text-[#525550] hover:text-[#111111]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1">
            <button
              type="button"
              onClick={() => setCalMode('month')}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
                calMode === 'month'
                  ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                  : 'text-[#525550] hover:text-[#111111]'
              }`}
            >
              Mes
            </button>
            <button
              type="button"
              onClick={() => setCalMode('week')}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
                calMode === 'week'
                  ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                  : 'text-[#525550] hover:text-[#111111]'
              }`}
            >
              Semana
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-column layout: Calendar Grid + Agenda del mes / semana */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_290px] xl:grid-cols-[minmax(0,1fr)_330px] gap-6 lg:gap-8 items-start">
        {/* Calendar Grid Card */}
        <div className="overflow-hidden rounded-2xl border border-[#E4E6E2] bg-white">
          {/* Mobile Full-Width 7-Column Grid (< md) */}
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
                const iso = toIso(cell);
                const inMonth = cell.getMonth() === month;
                const items = myItemsByDate.get(iso) || [];
                const isToday = iso === todayIso;
                const isSelected = iso === selectedCalDate;
                return (
                  <button
                    key={`mc_${iso}`}
                    type="button"
                    onClick={() => {
                      if (!inMonth && calMode === 'month') setCalCursor(cell);
                      setSelectedCalDate(iso);
                    }}
                    className={`flex min-h-[62px] min-w-0 flex-col items-stretch p-1 text-left transition ${
                      isToday
                        ? 'bg-[#F2F5F0]'
                        : isSelected
                          ? 'bg-[#F7F9F5] ring-1 ring-inset ring-[#8D987F]/60'
                          : 'bg-white'
                    }`}
                  >
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] tabular-nums ${
                        isToday
                          ? 'bg-[#4A5D41] font-semibold text-white'
                          : isSelected
                            ? 'bg-[#111111] font-semibold text-white'
                            : !inMonth && calMode === 'month'
                              ? 'font-normal text-[#A4A8A2]'
                              : 'font-medium text-[#111111]'
                      }`}
                    >
                      {cell.getDate()}
                    </span>
                    {items.length > 0 && (
                      <div className="mt-1 space-y-0.5 min-w-0">
                        {items.slice(0, 2).map((it) => {
                          const chip = getPersonalChipStyle(it);
                          const text =
                            it.kind === 'visit'
                              ? it.visit.visitTime || it.visit.clientNames
                              : it.kind === 'event'
                                ? it.event.name
                                : it.task.title;
                          return (
                            <div
                              key={it.id}
                              style={chip.style}
                              className={`truncate rounded-[4px] px-1 py-[1px] text-[8px] font-medium leading-tight ${chip.className}`}
                            >
                              {text}
                            </div>
                          );
                        })}
                        {items.length > 2 && (
                          <p className="text-center text-[8px] font-semibold text-[#4A5D41] leading-none">
                            +{items.length - 2}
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
                const iso = toIso(cell);
                const inMonth = cell.getMonth() === month;
                const items = myItemsByDate.get(iso) || [];
                const isToday = iso === todayIso;
                const isSelected = iso === selectedCalDate;

                return (
                  <div
                    key={iso}
                    onClick={() => {
                      if (!inMonth && calMode === 'month') setCalCursor(cell);
                      setSelectedCalDate(iso);
                    }}
                    className={`group/cell ${
                      calMode === 'week' ? 'min-h-[260px]' : 'min-h-[116px]'
                    } min-w-0 p-2 cursor-pointer transition hover:bg-[#F7F8F5]/70 ${
                      isToday
                        ? 'bg-[#F2F5F0]'
                        : isSelected
                          ? 'bg-[#F7F9F5] ring-1 ring-inset ring-[#8D987F]/50'
                          : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums ${
                          isToday
                            ? 'bg-[#4A5D41] font-semibold text-white'
                            : isSelected
                              ? 'bg-[#111111] font-semibold text-white'
                              : !inMonth && calMode === 'month'
                                ? 'font-normal text-[#A4A8A2]'
                                : 'font-medium text-[#111111]'
                        }`}
                      >
                        {cell.getDate()}
                      </span>
                      {canManageVisits && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCalDate(iso);
                            onCreateVisit(iso);
                          }}
                          className="rounded-full p-0.5 text-[#727570] opacity-0 group-hover/cell:opacity-100 hover:bg-[#E4E6E2] hover:text-[#111111] transition"
                          title={`Agregar visita el ${iso.split('-').reverse().join('/')}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {items.length > 0 && (
                      <div className="mt-1.5 space-y-1.5">
                        {items.map((it) => {
                          const chip = getPersonalChipStyle(it);
                          if (it.kind === 'visit') {
                            return (
                              <button
                                key={it.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenPersonalItem(it);
                                }}
                                style={chip.style}
                                className={`block w-full rounded-[7px] px-2 py-1 text-left text-[11px] leading-[1.3] whitespace-normal break-words transition hover:brightness-[0.97] ${chip.className}`}
                              >
                                <span className="font-semibold tabular-nums">
                                  {it.visit.visitTime}
                                </span>{' '}
                                <span className="font-medium">{it.visit.clientNames}</span>
                                <span className="block text-[9.5px] opacity-75">
                                  Visita · {it.venueCode}
                                  {it.visit.pax ? ` · ${it.visit.pax}p` : ''}
                                  {it.visit.visitNotes.trim() ? ' · Notas' : ''}
                                </span>
                              </button>
                            );
                          }
                          if (it.kind === 'event') {
                            const ev = it.event;
                            const qCount =
                              ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
                            return (
                              <button
                                key={it.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenPersonalItem(it);
                                }}
                                style={chip.style}
                                className={`block w-full rounded-[7px] px-2 py-1 text-left text-[11px] leading-[1.3] whitespace-normal break-words transition hover:brightness-[0.97] ${chip.className}`}
                              >
                                <span className="font-semibold">{ev.name}</span>
                                <span className="block text-[9.5px] opacity-80 tabular-nums">
                                  {getEventTypeLabel(ev)} · {it.venueCode}
                                  {qCount > 0 ? ` · ${qCount}p` : ''}
                                </span>
                              </button>
                            );
                          }
                          return (
                            <button
                              key={it.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenPersonalItem(it);
                              }}
                              className={`block w-full rounded-[7px] px-2 py-1 text-left text-[11px] font-medium leading-[1.3] whitespace-normal break-words transition hover:brightness-[0.97] ${chip.className}`}
                            >
                              {it.task.dueTime ? `${it.task.dueTime} · ` : ''}
                              {it.task.title}
                            </button>
                          );
                        })}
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
            {calMode === 'month' ? 'Agenda del mes' : 'Agenda de la semana'}
          </h3>

          {agendaGroups.length === 0 ? (
            <div className="border-t border-[#E6E8E4] pt-4 space-y-2">
              <p className="text-xs text-[#6B6F69]">
                {calMode === 'month'
                  ? 'Sin visitas, eventos ni tareas para este mes.'
                  : 'Sin visitas, eventos ni tareas para esta semana.'}
              </p>
              {canManageVisits && (
                <button
                  type="button"
                  onClick={() => onCreateVisit(selectedCalDate)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4A5D41] hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Agregar visita
                </button>
              )}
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
                    {group.items.map((it) => {
                      if (it.kind === 'visit') {
                        return (
                          <div key={it.id} className="group min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF3EA] px-2.5 py-0.5 text-[11px] font-medium text-[#2E4227]">
                                <span
                                  className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: it.color }}
                                />
                                Visita
                              </span>
                              <span className="text-[11px] text-[#6B6F69] tabular-nums">
                                {it.visit.visitTime} hs · {it.venueCode}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenPersonalItem(it)}
                              className="mt-1.5 block w-full text-left text-[13.5px] leading-snug text-[#111111] break-words transition hover:text-[#4A5D41]"
                            >
                              {it.visit.clientNames}
                            </button>
                            <p className="mt-0.5 text-[11px] text-[#6B6F69] break-words">
                              {it.venueLabel}
                              {it.visit.pax ? ` · ${it.visit.pax} pax` : ''}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[11px]">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  VISIT_STATUS_STYLE[it.visit.confirmationStatus]
                                }`}
                              >
                                {VISIT_STATUS_OPTIONS.find(
                                  (o) => o.value === it.visit.confirmationStatus
                                )?.label || it.visit.confirmationStatus}
                              </span>
                              {it.visit.visitNotes.trim() && (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#6B5318]">
                                  <StickyNote className="h-3 w-3 text-[#A37E22]" />
                                  Con notas
                                </span>
                              )}
                              {canManageVisits && (
                                <button
                                  type="button"
                                  onClick={() => onEditVisit(it.visit)}
                                  className="font-medium text-[#525550] hover:text-[#111111] hover:underline lg:opacity-0 lg:group-hover:opacity-100 transition-opacity"
                                >
                                  Editar
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      if (it.kind === 'event') {
                        const ev = it.event;
                        const qCount =
                          ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
                        return (
                          <div key={it.id} className="group min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E5ECE2] px-2.5 py-0.5 text-[11px] font-medium text-[#263820]">
                                <span
                                  className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: it.color }}
                                />
                                {getEventTypeLabel(ev)}
                              </span>
                              <span className="text-[11px] text-[#6B6F69] tabular-nums">
                                {getEventTimeRange(ev)}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenPersonalItem(it)}
                              className="mt-1.5 block w-full text-left text-[13.5px] leading-snug text-[#111111] break-words transition hover:text-[#4A5D41]"
                            >
                              {ev.name}
                            </button>
                            <p className="mt-0.5 text-[11px] text-[#6B6F69] tabular-nums break-words">
                              {it.venueLabel}
                              {qCount > 0 ? ` · ${qCount} invitados` : ''}
                            </p>
                          </div>
                        );
                      }

                      return (
                        <div key={it.id} className="group min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                it.task.completed
                                  ? 'bg-[#EFEFED] text-[#5F645E]'
                                  : 'bg-[#F5EFE2] text-[#664C24]'
                              }`}
                            >
                              {PERSONAL_CATEGORY_LABELS[it.task.category] || 'Tarea'}
                            </span>
                            {it.task.dueTime && (
                              <span className="text-[11px] text-[#6B6F69] tabular-nums">
                                {it.task.dueTime} hs
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={onGoToTasks}
                            className={`mt-1.5 block w-full text-left text-[13.5px] leading-snug break-words transition hover:text-[#4A5D41] ${
                              it.task.completed ? 'line-through text-[#666B64]' : 'text-[#111111]'
                            }`}
                          >
                            {it.task.title}
                          </button>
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

      {/* Detailed List of My Visits — keeps inline notes, quick status, WhatsApp & daily print sheet */}
      <div className="rounded-2xl border border-[#E4E6E2] bg-white p-5 sm:p-6 space-y-4">
        {visitActionError && (
          <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2 text-xs text-[#8F3D38]">
            {visitActionError}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E8E4] pb-3.5">
          <h3 className="text-base sm:text-lg font-medium text-[#111111]">
            Mis visitas ({displayedVisitsList.length})
          </h3>
          <div className="inline-flex items-center rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1">
            <button
              type="button"
              onClick={() => setVisitScope('upcoming')}
              className={`rounded-full px-3.5 py-1 text-xs font-medium transition ${
                visitScope === 'upcoming'
                  ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                  : 'text-[#525550] hover:text-[#111111]'
              }`}
            >
              Próximas
            </button>
            <button
              type="button"
              onClick={() => setVisitScope('all')}
              className={`rounded-full px-3.5 py-1 text-xs font-medium transition ${
                visitScope === 'all'
                  ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                  : 'text-[#525550] hover:text-[#111111]'
              }`}
            >
              Todas
            </button>
          </div>
        </div>

        {displayedVisitsList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D9DBD6] py-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-[#111111]">
              No tenés visitas {visitScope === 'upcoming' ? 'próximas' : 'registradas'}
            </p>
            <p className="text-xs text-[#6B6F69]">
              Agregá una visita o cambiá a &quot;Todas&quot;.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {displayedVisitsList.map((v) => {
              const badge = getEventVenueBadge(v.venueName, v.venueArea, v.venueColor);
              return (
                <div
                  key={v.id}
                  className="rounded-xl border border-[#E4E6E2] bg-white border-l-[3px] p-4 space-y-2.5"
                  style={{ borderLeftColor: badge.color }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                          style={{ backgroundColor: badge.color }}
                        >
                          {badge.code}
                        </span>
                        <span className="font-semibold text-[#111111] tabular-nums">
                          {v.visitDate.split('-').reverse().join('/')} · {v.visitTime} hs
                        </span>
                        {v.slotNote && (
                          <span className="text-[11px] font-medium text-[#7D6320]">
                            ({v.slotNote})
                          </span>
                        )}
                      </div>
                      <p className="text-base font-medium text-[#111111]">{v.clientNames}</p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        value={v.confirmationStatus}
                        onChange={async (e) => {
                          setVisitActionError('');
                          try {
                            await onQuickStatusChange(v.id, e.target.value as VisitConfirmationStatus);
                          } catch (err) {
                            setVisitActionError(
                              err instanceof Error
                                ? err.message
                                : 'No se pudo actualizar el estado de la visita.'
                            );
                          }
                        }}
                        disabled={!canManageVisits}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium border border-transparent ${
                          VISIT_STATUS_STYLE[v.confirmationStatus]
                        }`}
                      >
                        {VISIT_STATUS_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {canManageVisits && (
                        <button
                          type="button"
                          onClick={() => onEditVisit(v)}
                          className="rounded-full p-1.5 text-[#232323] hover:bg-[#E4E6E3]"
                          title="Editar visita"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#232323]">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-[#525550]" />
                      <span>
                        {badge.fullLabel}
                        {v.venueHostExecutive ? ` (Guardia: ${v.venueHostExecutive})` : ''}
                      </span>
                      {v.venueMapsUrl && (
                        <a
                          href={v.venueMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 font-medium text-[#5A684C] underline underline-offset-2 hover:text-[#111111]"
                        >
                          <span>Maps</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </span>
                    {v.pax && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Users className="h-3.5 w-3.5 text-[#525550]" />
                        {v.pax} pax
                      </span>
                    )}
                    {v.tentativeEventDate && (
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5 text-[#525550]" />
                        Fecha: {v.tentativeEventDate}
                      </span>
                    )}
                  </div>

                  {/* 1. NOTAS DE LA VISITA */}
                  {(editingVisitNotesId === v.id || v.visitNotes || canManageVisits) && (
                    <div className="pt-0.5">
                      {editingVisitNotesId === v.id ? (
                        <div className="rounded-xl border border-[#E7D8A8] bg-[#FEFBEB] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#6B5318]">
                              <StickyNote className="h-3.5 w-3.5 text-[#A37E22]" />
                              <span>Notas de la visita</span>
                            </label>
                            <span className="text-[11px] text-[#7D6320]">
                              Notifica al equipo
                            </span>
                          </div>
                          <textarea
                            rows={3}
                            value={quickVisitNotes}
                            onChange={(e) => setQuickVisitNotes(e.target.value)}
                            placeholder="Observaciones de la visita..."
                            autoFocus
                            className="w-full rounded-xl border border-[#E7D8A8] bg-white px-2.5 py-2 text-xs text-[#111111] focus:border-[#A37E22] focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingVisitNotesId(null)}
                              className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={savingNotes}
                              onClick={async () => {
                                setSavingNotes(true);
                                setVisitActionError('');
                                try {
                                  await onQuickUpdateNotes(v.id, {
                                    visitNotes: quickVisitNotes,
                                  });
                                  setEditingVisitNotesId(null);
                                  setNotesSavedId(v.id);
                                  setTimeout(() => {
                                    setNotesSavedId((cur) => (cur === v.id ? null : cur));
                                  }, 2500);
                                } catch (err) {
                                  setVisitActionError(
                                    err instanceof Error
                                      ? err.message
                                      : 'No se pudieron guardar las notas de la visita.'
                                  );
                                } finally {
                                  setSavingNotes(false);
                                }
                              }}
                              className="rounded-full bg-[#111111] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                            >
                              {savingNotes ? 'Guardando...' : 'Guardar y notificar'}
                            </button>
                          </div>
                        </div>
                      ) : v.visitNotes ? (
                        <div className="rounded-xl border border-[#E7D8A8] bg-[#FEFBEB] px-3.5 py-2.5 text-xs text-[#2F2710] space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#6B5318]">
                              <StickyNote className="h-3.5 w-3.5 text-[#A37E22]" />
                              <span>Notas de la visita</span>
                            </span>
                            {canManageVisits && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingVisitNotesId(v.id);
                                  setQuickVisitNotes(v.visitNotes || '');
                                }}
                                className="text-[11px] font-medium text-[#6B5318] hover:underline"
                              >
                                Editar
                              </button>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-[#111111]">
                            {v.visitNotes}
                          </p>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVisitNotesId(v.id);
                            setQuickVisitNotes('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#E7D8A8] bg-[#FEFBEB] px-3 py-1.5 text-xs font-medium text-[#6B5318] transition hover:bg-[#FDF4D7]"
                        >
                          <StickyNote className="h-3.5 w-3.5 text-[#A37E22]" />
                          <span>Agregar notas de la visita</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* 2. Notas de la reunión (previa) y comentarios */}
                  {(v.comments || v.meetingNotes) && editingPreNotesId !== v.id && (
                    <div className="rounded-xl bg-white/80 px-3 py-2 text-xs text-[#232323] space-y-1 border border-[#E4E6E3]">
                      {v.comments && (
                        <p>
                          <strong className="font-medium text-[#111111]">Visitando / Comentarios:</strong>{' '}
                          {v.comments}
                        </p>
                      )}
                      {v.meetingNotes && (
                        <p>
                          <strong className="font-medium text-[#111111]">Notas de la reunión:</strong>{' '}
                          {v.meetingNotes}
                        </p>
                      )}
                    </div>
                  )}

                  {editingPreNotesId === v.id && (
                    <div className="rounded-xl border border-[#D2D6D0] bg-white p-3 space-y-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[#232323]">
                          Notas de la reunión (previa)
                        </label>
                        <textarea
                          rows={2}
                          value={quickMeetingNotes}
                          onChange={(e) => setQuickMeetingNotes(e.target.value)}
                          placeholder="Notas de la reunión previa con la pareja..."
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[#232323]">
                          Comentarios (qué visitan)
                        </label>
                        <input
                          type="text"
                          value={quickComments}
                          onChange={(e) => setQuickComments(e.target.value)}
                          placeholder="Ej: Visitan FMO, buscan barra y ceremonia en parque..."
                          className="h-8 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPreNotesId(null)}
                          className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={savingNotes}
                          onClick={async () => {
                            setSavingNotes(true);
                            setVisitActionError('');
                            try {
                              await onQuickUpdateNotes(v.id, {
                                comments: quickComments,
                                meetingNotes: quickMeetingNotes,
                              });
                              setEditingPreNotesId(null);
                              setNotesSavedId(v.id);
                              setTimeout(() => {
                                setNotesSavedId((cur) => (cur === v.id ? null : cur));
                              }, 2500);
                            } catch (err) {
                              setVisitActionError(
                                err instanceof Error
                                  ? err.message
                                  : 'No se pudieron guardar las notas de la reunión.'
                              );
                            } finally {
                              setSavingNotes(false);
                            }
                          }}
                          className="rounded-full bg-[#111111] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                        >
                          {savingNotes ? 'Guardando...' : 'Guardar'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3">
                      {v.phone ? (
                        <a
                          href={buildWhatsAppLink(v.phone)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[#5A684C] hover:underline"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp: {v.phone}</span>
                        </a>
                      ) : (
                        <span className="text-[#727570]">Sin teléfono registrado</span>
                      )}
                      {canManageVisits && editingPreNotesId !== v.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPreNotesId(v.id);
                            setQuickMeetingNotes(v.meetingNotes || '');
                            setQuickComments(v.comments || '');
                          }}
                          className="font-medium text-[#232323] hover:text-[#111111] hover:underline"
                        >
                          Editar reunión / comentarios
                        </button>
                      )}
                      {notesSavedId === v.id && (
                        <span className="font-medium text-[#5A684C]">Guardado y notificado</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPrint('planilla_dia', v.visitDate)}
                      className="inline-flex items-center gap-1 font-medium text-[#232323] hover:text-[#111111]"
                    >
                      <Printer className="h-3 w-3" />
                      <span>Planilla del día</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// ==========================================
// 2B. TAREAS / COSAS POR HACER (SUBSECCIÓN)
// ==========================================
interface PersonalTasksSectionViewProps {
  user: UserSession;
  personalTasks: PersonalCalendarTask[];
  onRefreshPersonalTasks: () => Promise<void>;
}

const PERSONAL_CATEGORY_STYLES: Record<
  PersonalTaskCategory,
  { badge: string; border: string; activePill: string; dot: string }
> = {
  visita: {
    badge: 'bg-[#E7EFE4] text-[#2F4628]',
    border: '#4A5D41',
    activePill: 'bg-[#4A5D41] text-white border-[#4A5D41]',
    dot: '#4A5D41',
  },
  reunion: {
    badge: 'bg-[#E6EEF5] text-[#2B4660]',
    border: '#4B7299',
    activePill: 'bg-[#4B7299] text-white border-[#4B7299]',
    dot: '#4B7299',
  },
  llamada: {
    badge: 'bg-[#F6E9E3] text-[#6E3E2A]',
    border: '#B86A4A',
    activePill: 'bg-[#B86A4A] text-white border-[#B86A4A]',
    dot: '#B86A4A',
  },
  presupuesto: {
    badge: 'bg-[#F6EFE0] text-[#6B4E1E]',
    border: '#B08338',
    activePill: 'bg-[#B08338] text-white border-[#B08338]',
    dot: '#B08338',
  },
  seguimiento: {
    badge: 'bg-[#EFEBF5] text-[#4C3B66]',
    border: '#7A609F',
    activePill: 'bg-[#7A609F] text-white border-[#7A609F]',
    dot: '#7A609F',
  },
  otro: {
    badge: 'bg-[#EFEFED] text-[#4E534C]',
    border: '#8D928B',
    activePill: 'bg-[#5E635C] text-white border-[#5E635C]',
    dot: '#8D928B',
  },
};

export const PersonalTasksSectionView: React.FC<PersonalTasksSectionViewProps> = ({
  personalTasks,
  onRefreshPersonalTasks,
}) => {
  const [taskFilter, setTaskFilter] = useState<'pending' | 'completed' | 'all'>('pending');
  const [categoryFilter, setCategoryFilter] = useState<'all' | PersonalTaskCategory>('all');
  const [search, setSearch] = useState('');
  const [showMoreFields, setShowMoreFields] = useState(false);

  // Quick-add personal task
  const [dueDate, setDueDate] = useState(() => getLocalTodayIso());
  const [dueTime, setDueTime] = useState('');
  const [category, setCategory] = useState<PersonalTaskCategory>('seguimiento');
  const [clientName, setClientName] = useState('');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [taskError, setTaskError] = useState('');

  const todayIso = getLocalTodayIso();
  const pendingCount = personalTasks.filter((t) => !t.completed).length;
  const completedCount = personalTasks.filter((t) => t.completed).length;
  const completionPct =
    personalTasks.length > 0 ? Math.round((completedCount / personalTasks.length) * 100) : 0;

  const tomorrowIso = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }, []);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return personalTasks
      .filter((t) => {
        if (taskFilter === 'pending' && t.completed) return false;
        if (taskFilter === 'completed' && !t.completed) return false;
        if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
        if (q) {
          const hay = `${t.title} ${t.clientName} ${t.notes}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => `${a.dueDate} ${a.dueTime}`.localeCompare(`${b.dueDate} ${b.dueTime}`));
  }, [personalTasks, taskFilter, categoryFilter, search]);

  const groupedPending = useMemo(() => {
    if (taskFilter !== 'pending') return null;
    const overdue = filteredTasks.filter((t) => t.dueDate && t.dueDate < todayIso);
    const today = filteredTasks.filter((t) => t.dueDate === todayIso);
    const upcoming = filteredTasks.filter((t) => !t.dueDate || t.dueDate > todayIso);
    return [
      { key: 'overdue', label: 'Atrasadas', tone: 'text-[#8F3D38]', dot: '#C25B54', items: overdue },
      { key: 'today', label: 'Para hoy', tone: 'text-[#2F4628]', dot: '#4A5D41', items: today },
      { key: 'upcoming', label: 'Próximas', tone: 'text-[#5B4523]', dot: '#B08338', items: upcoming },
    ].filter((g) => g.items.length > 0);
  }, [taskFilter, filteredTasks, todayIso]);

  const handleAddPersonalTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setAddingTask(true);
    setTaskError('');
    try {
      await apiFetch('/api/my-calendar/tasks', {
        method: 'POST',
        body: JSON.stringify({ dueDate, dueTime, title, category, clientName, notes }),
      });
      setTitle('');
      setClientName('');
      setNotes('');
      setDueTime('');
      setShowMoreFields(false);
      await onRefreshPersonalTasks();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : 'No se pudo agregar la tarea.');
    } finally {
      setAddingTask(false);
    }
  };

  const handleToggleTask = async (t: PersonalCalendarTask) => {
    setTaskError('');
    try {
      await apiFetch(`/api/my-calendar/tasks/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          completed: !t.completed,
          rowVersion: t.rowVersion ?? 1,
        }),
      });
      await onRefreshPersonalTasks();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
      await onRefreshPersonalTasks().catch(() => {});
    }
  };

  const handleDeleteTask = async (id: string) => {
    setTaskError('');
    try {
      await apiFetch(`/api/my-calendar/tasks/${id}`, { method: 'DELETE' });
      await onRefreshPersonalTasks();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : 'No se pudo eliminar la tarea.');
      await onRefreshPersonalTasks().catch(() => {});
    }
  };

  const formatDateBadge = (iso: string, completed: boolean) => {
    if (!iso) return { text: 'Sin fecha', className: 'bg-[#F3F4F1] text-[#6B6F69]' };
    const short = iso.split('-').reverse().join('/');
    if (completed) return { text: short, className: 'bg-[#EFEFED] text-[#646962]' };
    if (iso < todayIso) return { text: `Atrasada · ${short}`, className: 'bg-[#F9EAEA] text-[#8F3D38]' };
    if (iso === todayIso) return { text: 'Hoy', className: 'bg-[#E7EFE4] text-[#2F4628]' };
    if (iso === tomorrowIso) return { text: 'Mañana', className: 'bg-[#F6EFE0] text-[#6B4E1E]' };
    return { text: short, className: 'bg-[#F3F4F1] text-[#525550]' };
  };

  const renderTaskCard = (t: PersonalCalendarTask) => {
    const catStyle = PERSONAL_CATEGORY_STYLES[t.category] || PERSONAL_CATEGORY_STYLES.otro;
    const dateBadge = formatDateBadge(t.dueDate, t.completed);
    return (
      <div
        key={t.id}
        style={{ borderLeftColor: t.completed ? '#B8BCB6' : catStyle.border }}
        className={`group flex items-start justify-between gap-3 rounded-xl border border-[#E6E8E4] border-l-[3.5px] px-4 py-3.5 transition ${
          t.completed
            ? 'bg-[#F8F8F6] opacity-75'
            : 'bg-white hover:shadow-[0_2px_8px_rgba(17,17,17,0.04)]'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => handleToggleTask(t)}
            className="mt-0.5 shrink-0 transition hover:scale-105"
            aria-label={t.completed ? 'Marcar como pendiente' : 'Marcar como hecha'}
          >
            {t.completed ? (
              <CheckCircle2 className="h-5 w-5 text-[#4A5D41]" />
            ) : (
              <Circle className="h-5 w-5 text-[#B4B8B2] hover:text-[#4A5D41]" />
            )}
          </button>
          <div className="min-w-0 flex-1 space-y-1">
            <p
              className={`text-sm font-medium leading-snug break-words ${
                t.completed ? 'line-through text-[#666B64]' : 'text-[#111111]'
              }`}
            >
              {t.title}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ${catStyle.badge}`}>
                {PERSONAL_CATEGORY_LABELS[t.category] || 'Tarea'}
              </span>
              <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium tabular-nums ${dateBadge.className}`}>
                {dateBadge.text}
                {t.dueTime ? ` · ${t.dueTime} hs` : ''}
              </span>
              {t.clientName && (
                <span className="text-[#525550] font-medium">· {t.clientName}</span>
              )}
            </div>
            {t.notes && (
              <p className="text-xs text-[#6B6F69] leading-relaxed break-words">{t.notes}</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => handleDeleteTask(t.id)}
          className="rounded-full p-1.5 text-[#8A8E88] hover:bg-[#FDF2F1] hover:text-[#8F3D38] shrink-0 transition lg:opacity-0 lg:group-hover:opacity-100"
          title="Eliminar tarea"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header — clean title + mini progress indicator */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between border-b border-[#E4E6E3] pb-3 sm:pb-4 no-print">
        <h1 className="text-lg sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
          Tareas
        </h1>
        {personalTasks.length > 0 && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-[#525550] tabular-nums">
              {completedCount} de {personalTasks.length} listas
            </span>
            <div className="h-2 w-24 overflow-hidden rounded-full bg-[#E9EDE6]">
              <div
                className="h-full rounded-full bg-[#4A5D41] transition-all duration-300"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Ultra-simple Quick Add Bar */}
      <form
        onSubmit={handleAddPersonalTask}
        className="rounded-2xl border border-[#E4E6E2] bg-[#FAFBF8] p-3 sm:p-4 space-y-3"
      >
        {taskError && <p className="text-xs text-[#8F3D38] px-1">{taskError}</p>}

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Escribí una tarea rápida..."
            className="h-10 flex-1 rounded-full border border-[#DCE0D8] bg-white px-4 text-sm text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
            required
          />
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="h-10 rounded-full border border-[#DCE0D8] bg-white px-3.5 text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
              required
            />
            <button
              type="button"
              onClick={() => setShowMoreFields((prev) => !prev)}
              className={`h-10 rounded-full border px-3.5 text-xs font-medium transition whitespace-nowrap ${
                showMoreFields
                  ? 'border-[#4A5D41] bg-[#E7EFE4] text-[#2F4628]'
                  : 'border-[#DCE0D8] bg-white text-[#525550] hover:text-[#111111]'
              }`}
            >
              {showMoreFields ? 'Menos' : '+ Detalles'}
            </button>
            <button
              type="submit"
              disabled={addingTask}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#4A5D41] px-4 sm:px-5 text-xs font-medium text-white hover:bg-[#3D4E35] transition disabled:opacity-60 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{addingTask ? 'Guardando...' : 'Agregar'}</span>
            </button>
          </div>
        </div>

        {/* Optional Details (collapsed by default so screen stays super calm) */}
        {showMoreFields && (
          <div className="space-y-3 border-t border-[#E6E8E4] pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.entries(PERSONAL_CATEGORY_LABELS) as [PersonalTaskCategory, string][]).map(
                ([k, label]) => {
                  const st = PERSONAL_CATEGORY_STYLES[k];
                  const active = category === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setCategory(k)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                        active ? st.activePill : `${st.badge} border-transparent hover:opacity-85`
                      }`}
                    >
                      {label}
                    </button>
                  );
                }
              )}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="h-9 rounded-xl border border-[#DCE0D8] bg-white px-3 text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                title="Hora (opcional)"
              />
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Novios / Cliente (opcional)"
                className="h-9 rounded-xl border border-[#DCE0D8] bg-white px-3 text-xs text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Nota breve (opcional)"
                className="h-9 rounded-xl border border-[#DCE0D8] bg-white px-3 text-xs text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
              />
            </div>
          </div>
        )}
      </form>

      {/* Filters Row */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex items-center rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1 self-start">
            {(
              [
                { id: 'pending', label: `Pendientes (${pendingCount})` },
                { id: 'completed', label: `Hechas (${completedCount})` },
                { id: 'all', label: `Todas (${personalTasks.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTaskFilter(tab.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  taskFilter === tab.id
                    ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                    : 'text-[#525550] hover:text-[#111111]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8A8E88]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar tarea o cliente..."
              className="h-9 w-full rounded-full border border-[#E2E5DF] bg-white pl-9 pr-3 text-xs text-[#111111] placeholder:text-[#8A8E88] focus:border-[#4A5D41] focus:outline-none"
            />
          </div>
        </div>

        {/* Colorful category filter pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`rounded-full border px-3 py-1 text-[11px] font-medium transition whitespace-nowrap shrink-0 ${
              categoryFilter === 'all'
                ? 'border-[#111111] bg-[#111111] text-white'
                : 'border-[#E2E5DF] bg-white text-[#525550] hover:bg-[#F5F6F3]'
            }`}
          >
            Todas
          </button>
          {(Object.entries(PERSONAL_CATEGORY_LABELS) as [PersonalTaskCategory, string][]).map(
            ([k, label]) => {
              const st = PERSONAL_CATEGORY_STYLES[k];
              const active = categoryFilter === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCategoryFilter(active ? 'all' : k)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition whitespace-nowrap shrink-0 ${
                    active ? st.activePill : 'border-[#E2E5DF] bg-white text-[#525550] hover:bg-[#F5F6F3]'
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: active ? '#FFFFFF' : st.dot }}
                  />
                  {label}
                </button>
              );
            }
          )}
        </div>
      </div>

      {/* Tasks List */}
      {filteredTasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D9DBD6] bg-[#FAFBF8] py-12 text-center space-y-1">
          <p className="text-sm font-medium text-[#111111]">
            {taskFilter === 'pending' ? '¡Todo al día!' : 'Sin tareas por acá'}
          </p>
          <p className="text-xs text-[#6B6F69]">
            {taskFilter === 'pending'
              ? 'No tenés tareas pendientes con este filtro.'
              : 'Probá cambiar de filtro o agregá una nueva arriba.'}
          </p>
        </div>
      ) : groupedPending ? (
        <div className="space-y-5">
          {groupedPending.map((group) => (
            <section key={group.key} className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: group.dot }}
                />
                <h3 className={`text-xs font-semibold uppercase tracking-[0.06em] ${group.tone}`}>
                  {group.label} ({group.items.length})
                </h3>
              </div>
              <div className="space-y-2">{group.items.map(renderTaskCard)}</div>
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-2">{filteredTasks.map(renderTaskCard)}</div>
      )}
    </div>
  );
};

// ==========================================
// 3. PRINT PREVIEW MODAL (PLANILLA DEL DÍA + CALENDARIO + MI CALENDARIO)
// ==========================================
export type CalendarPrintMode =
  | 'planilla_dia'
  | 'visitas_finde'
  | 'weddings_finde'
  | 'periodo'
  | 'mi_calendario';

function formatIsoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getWeekendDates(anchorIso: string): { iso: string; dayLabel: string; shortLabel: string }[] {
  const base = new Date(`${anchorIso || formatIsoLocal(new Date())}T12:00:00`);
  if (Number.isNaN(base.getTime())) {
    return getWeekendDates(formatIsoLocal(new Date()));
  }
  const dow = base.getDay(); // 0=Dom, 1=Lun, ..., 5=Vie, 6=Sáb
  const diffToFriday = dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow;
  const friday = new Date(base);
  friday.setDate(base.getDate() + diffToFriday);

  return [0, 1, 2].map((offset) => {
    const d = new Date(friday);
    d.setDate(friday.getDate() + offset);
    const iso = formatIsoLocal(d);
    const raw = formatShortDateAr(iso);
    const dayShort = d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');
    const ddmm = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    return {
      iso,
      dayLabel: raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : iso,
      shortLabel: `${dayShort.charAt(0).toUpperCase() + dayShort.slice(1)} ${ddmm}`,
    };
  });
}

function shiftIsoDays(iso: string, delta: number): string {
  const d = new Date(`${iso || formatIsoLocal(new Date())}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + delta);
  return formatIsoLocal(d);
}

interface PrintVenueGroup {
  key: string;
  venueName: string;
  headerSummary: string;
  hostExecutive: string;
  rows: VenueVisit[];
}

function buildVenueVisitGroups(
  allVisits: VenueVisit[],
  allEvents: EventSummary[],
  dateIso: string,
  venueIdFilter: string
): PrintVenueGroup[] {
  const dayVisits = allVisits
    .filter((v) => v.visitDate === dateIso)
    .filter((v) => (venueIdFilter === 'all' ? true : v.venueId === venueIdFilter))
    .sort((a, b) => a.visitTime.localeCompare(b.visitTime));

  const dayEvents = allEvents.filter((ev) => ev.startAt.slice(0, 10) === dateIso);
  const groups: PrintVenueGroup[] = [];
  const venueMap = new Map<string, VenueVisit[]>();

  for (const v of dayVisits) {
    const key = v.venueName || 'Sin salón';
    const arr = venueMap.get(key) || [];
    arr.push(v);
    venueMap.set(key, arr);
  }

  for (const [vName, rows] of venueMap.entries()) {
    const sameDayVenueEvents = dayEvents.filter(
      (e) => (e.venueName || '').toLowerCase() === vName.toLowerCase()
    );
    const eventSummaryText = sameDayVenueEvents
      .map((e) => {
        const time = e.startAt.slice(11, 16);
        const area = e.venueArea ? ` ${e.venueArea.toUpperCase()}` : '';
        const pax = e.expectedGuests > 0 ? ` - ${e.expectedGuests} pax` : '';
        return `${vName.toUpperCase()}${area}${time ? ` - ${time} hs` : ''}${pax} (${e.name})`;
      })
      .join('  |  ');

    const hostExec =
      rows.find((r) => r.venueHostExecutive.trim())?.venueHostExecutive.trim() || '';

    groups.push({
      key: vName,
      venueName: vName.toUpperCase(),
      headerSummary: eventSummaryText || vName.toUpperCase(),
      hostExecutive: hostExec,
      rows,
    });
  }

  return groups;
}

interface CalendarPrintModalProps {
  initialMode: CalendarPrintMode;
  initialDate: string;
  user: UserSession;
  venues: Venue[];
  events: EventSummary[];
  visits: VenueVisit[];
  periodLabel: string;
  periodStartIso: string;
  periodEndIso: string;
  onClose: () => void;
}

export const CalendarPrintModal: React.FC<CalendarPrintModalProps> = ({
  initialMode,
  initialDate,
  user,
  venues,
  events,
  visits,
  periodLabel,
  periodStartIso,
  periodEndIso,
  onClose,
}) => {
  const [mode, setMode] = useState<CalendarPrintMode>(initialMode);
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [selectedVenueId, setSelectedVenueId] = useState<string>('all');

  const weekendDays = useMemo(() => getWeekendDates(selectedDate), [selectedDate]);
  const weekendRangeLabel = useMemo(() => {
    const fri = weekendDays[0];
    const sun = weekendDays[2];
    if (!fri || !sun) return '';
    return `Viernes ${fri.iso.split('-').reverse().join('/')} al domingo ${sun.iso
      .split('-')
      .reverse()
      .join('/')}`;
  }, [weekendDays]);

  const dayVisitsByVenue = useMemo(
    () => buildVenueVisitGroups(visits, events, selectedDate, selectedVenueId),
    [visits, events, selectedDate, selectedVenueId]
  );

  const weekendVisitsByDay = useMemo(
    () =>
      weekendDays.map((wd) => {
        const groups = buildVenueVisitGroups(visits, events, wd.iso, selectedVenueId);
        return {
          ...wd,
          groups,
          count: groups.reduce((acc, g) => acc + g.rows.length, 0),
        };
      }),
    [weekendDays, visits, events, selectedVenueId]
  );

  const weekendVisitsTotal = useMemo(
    () => weekendVisitsByDay.reduce((acc, d) => acc + d.count, 0),
    [weekendVisitsByDay]
  );

  const weekendWeddingsByDay = useMemo(() => {
    return weekendDays.map((wd) => {
      const weddings = events
        .filter((ev) => ev.eventType === 'casamiento')
        .filter((ev) => ev.startAt.slice(0, 10) === wd.iso)
        .filter((ev) => (selectedVenueId === 'all' ? true : ev.venueId === selectedVenueId))
        .sort((a, b) =>
          `${a.startAt.slice(11, 16)} ${a.venueName}`.localeCompare(
            `${b.startAt.slice(11, 16)} ${b.venueName}`
          )
        );
      return {
        ...wd,
        weddings,
      };
    });
  }, [weekendDays, events, selectedVenueId]);

  const weekendWeddingsSummary = useMemo(() => {
    let count = 0;
    let totalPax = 0;
    for (const d of weekendWeddingsByDay) {
      count += d.weddings.length;
      for (const w of d.weddings) {
        totalPax += w.expectedGuests || 0;
      }
    }
    return { count, totalPax };
  }, [weekendWeddingsByDay]);

  const periodEventsAndVisits = useMemo(() => {
    const items: {
      date: string;
      time: string;
      kind: 'Evento' | 'Visita';
      venue: string;
      title: string;
      executiveOrPlanner: string;
      pax: string;
      statusOrNotes: string;
    }[] = [];

    for (const ev of events) {
      const d = ev.startAt.slice(0, 10);
      if (d < periodStartIso || d > periodEndIso) continue;
      if (selectedVenueId !== 'all' && ev.venueId !== selectedVenueId) continue;
      items.push({
        date: d,
        time: ev.startAt.slice(11, 16) || '—',
        kind: 'Evento',
        venue: getEventVenueBadge(ev.venueName, ev.venueArea).fullLabel,
        title: `${ev.name} (ID ${ev.code})`,
        executiveOrPlanner: ev.plannerName || 'Sin asignar',
        pax: ev.expectedGuests > 0 ? `${ev.expectedGuests}` : '—',
        statusOrNotes: ev.status === 'finalizado' ? 'Finalizado' : 'En proceso',
      });
    }
    for (const v of visits) {
      if (v.visitDate < periodStartIso || v.visitDate > periodEndIso) continue;
      if (selectedVenueId !== 'all' && v.venueId !== selectedVenueId) continue;
      items.push({
        date: v.visitDate,
        time: v.visitTime,
        kind: 'Visita',
        venue: getEventVenueBadge(v.venueName, v.venueArea).fullLabel,
        title: `${v.clientNames}${v.comments ? ` · ${v.comments}` : ''}`,
        executiveOrPlanner: v.executiveName || '—',
        pax: v.pax || '—',
        statusOrNotes:
          VISIT_STATUS_OPTIONS.find((o) => o.value === v.confirmationStatus)?.label ||
          v.confirmationStatus,
      });
    }
    return items.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }, [events, visits, periodStartIso, periodEndIso, selectedVenueId]);

  const myAgendaVisits = useMemo(() => {
    const normName = user.displayName.trim().toLowerCase();
    return visits
      .filter(
        (v) =>
          v.executiveUserId === user.id ||
          v.createdById === user.id ||
          (normName && v.executiveName.trim().toLowerCase() === normName)
      )
      .sort((a, b) => `${a.visitDate} ${a.visitTime}`.localeCompare(`${b.visitDate} ${b.visitTime}`));
  }, [visits, user.id, user.displayName]);

  const isWeekendMode = mode === 'visitas_finde' || mode === 'weddings_finde';

  const renderVisitGroupsTable = (groups: PrintVenueGroup[]) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse border border-[#4A4C46] text-[10.5px] leading-tight text-[#111111]">
        <thead>
          <tr className="bg-[#F3F2EC] text-center font-bold uppercase tracking-wider">
            <th className="border border-[#4A4C46] px-1.5 py-2 w-24">Salón / Guardia</th>
            <th className="border border-[#4A4C46] px-1.5 py-2 w-24">Horario</th>
            <th className="border border-[#4A4C46] px-1.5 py-2 w-20">Ejecutiva</th>
            <th className="border border-[#4A4C46] px-2 py-2">Novios</th>
            <th className="border border-[#4A4C46] px-2 py-2">Comentarios</th>
            <th className="border border-[#4A4C46] px-1.5 py-2 w-16">PAX</th>
            <th className="border border-[#4A4C46] px-2 py-2 w-24">Fecha</th>
            <th className="border border-[#4A4C46] px-2 py-2 w-28">Teléfono</th>
            <th className="border border-[#4A4C46] px-2 py-2">Reunión</th>
            <th className="border border-[#4A4C46] px-1.5 py-2 w-24">Confirmaciones</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <React.Fragment key={group.key}>
              <tr className="bg-[#DFE5DA] font-bold text-[#1B2218]">
                <td colSpan={10} className="border border-[#4A4C46] px-2.5 py-1.5 text-center">
                  {group.headerSummary}
                </td>
              </tr>
              {group.rows.map((v, idx) => (
                <tr key={v.id} className="bg-white">
                  {idx === 0 && (
                    <td
                      rowSpan={group.rows.length}
                      className="border border-[#4A4C46] px-2 py-2 text-center font-semibold align-middle bg-[#FAF9F6]"
                    >
                      {group.hostExecutive || '—'}
                    </td>
                  )}
                  <td className="border border-[#4A4C46] px-1.5 py-1.5 text-center font-medium tabular-nums">
                    <div>{v.visitTime} hs</div>
                    {v.slotNote && (
                      <div className="text-[9px] font-semibold text-[#7A352E]">{v.slotNote}</div>
                    )}
                  </td>
                  <td className="border border-[#4A4C46] px-1.5 py-1.5 text-center font-medium">
                    {v.executiveName || '—'}
                  </td>
                  <td className="border border-[#4A4C46] px-2 py-1.5 font-medium">
                    {v.clientNames}
                  </td>
                  <td className="border border-[#4A4C46] px-2 py-1.5">{v.comments || '—'}</td>
                  <td className="border border-[#4A4C46] px-1.5 py-1.5 text-center tabular-nums">
                    {v.pax || '—'}
                  </td>
                  <td className="border border-[#4A4C46] px-2 py-1.5 text-center">
                    {v.tentativeEventDate || '—'}
                  </td>
                  <td className="border border-[#4A4C46] px-2 py-1.5 text-center tabular-nums">
                    {v.phone || '—'}
                  </td>
                  <td className="border border-[#4A4C46] px-2 py-1.5">
                    <div>{v.meetingNotes || '—'}</div>
                    {v.visitNotes && (
                      <div className="mt-0.5 text-[9.5px] font-medium text-[#2F3D2B]">
                        Visita: {v.visitNotes}
                      </div>
                    )}
                  </td>
                  <td className="border border-[#4A4C46] px-1.5 py-1.5 text-center capitalize font-medium">
                    {v.confirmationStatus}
                  </td>
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#111111]/50 p-3 sm:p-6 backdrop-blur-[2px] print:static print:inset-auto print:overflow-visible print:bg-white print:p-0">
      <div className="mx-auto max-w-6xl space-y-4 print:max-w-none print:space-y-0">
        {/* Print Toolbar (.no-print) */}
        <div className="no-print space-y-3 rounded-2xl border border-[#E4E6E2] bg-white p-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'planilla_dia', label: 'Visitas del día' },
                  { id: 'visitas_finde', label: 'Visitas del fin de semana' },
                  { id: 'weddings_finde', label: 'Weddings del fin de semana' },
                  { id: 'periodo', label: `Calendario (${periodLabel})` },
                  { id: 'mi_calendario', label: `Mis visitas (${user.displayName})` },
                ] as { id: CalendarPrintMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    mode === tab.id
                      ? 'bg-[#4A5D41] text-white'
                      : 'border border-[#D9DBD6] bg-white text-[#232323] hover:bg-[#F7F8F5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimir / Guardar PDF</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[#D9DBD6] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F7F8F5]"
              >
                Cerrar
              </button>
            </div>
          </div>

          {mode !== 'mi_calendario' && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#ECEEE9] pt-2.5">
              {mode === 'planilla_dia' && (
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="h-8 rounded-xl border border-[#D9DBD6] bg-white px-2.5 text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                />
              )}

              {isWeekendMode && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedDate((prev) => shiftIsoDays(prev, -7))}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[#D9DBD6] bg-white px-2.5 text-xs font-medium text-[#232323] hover:bg-[#F7F8F5]"
                    title="Fin de semana anterior"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Anterior</span>
                  </button>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="h-8 rounded-xl border border-[#D9DBD6] bg-white px-2.5 text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                    title="Elegí cualquier fecha del fin de semana"
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedDate((prev) => shiftIsoDays(prev, 7))}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[#D9DBD6] bg-white px-2.5 text-xs font-medium text-[#232323] hover:bg-[#F7F8F5]"
                    title="Próximo fin de semana"
                  >
                    <span className="hidden sm:inline">Siguiente</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <span className="inline-flex items-center rounded-full bg-[#EEF2EA] px-3 py-1 text-[11px] font-medium text-[#2F3D28] tabular-nums">
                    {weekendDays.map((d) => d.shortLabel).join(' · ')}
                  </span>
                </div>
              )}

              <select
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="h-8 rounded-xl border border-[#D9DBD6] bg-white px-2.5 text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
              >
                <option value="all">Todos los salones</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Printable Sheet */}
        <div
          id="arpilar-print-sheet"
          className="rounded-3xl border border-[#EAE6DD] bg-white p-5 sm:p-8 shadow-2xl print:rounded-none print:border-none print:p-0 print:shadow-none"
        >
          {mode === 'planilla_dia' && (
            <div className="space-y-4">
              <div className="flex items-end justify-between border-b border-[#2B2D29] pb-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5A5D55]">
                    Arpilar · Planilla de visitas a salones
                  </p>
                  <h2 className="text-xl font-medium text-[#111111]">
                    {(() => {
                      const s = formatShortDateAr(selectedDate);
                      return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
                    })()}
                  </h2>
                </div>
                <p className="text-xs text-[#5A5D55] tabular-nums">
                  {dayVisitsByVenue.reduce((acc, g) => acc + g.rows.length, 0)} visitas programadas
                </p>
              </div>

              {dayVisitsByVenue.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#DFDAD0] py-12 text-center text-xs text-[#787B72]">
                  No hay visitas cargadas para el {selectedDate.split('-').reverse().join('/')}. Probá elegir otra fecha arriba.
                </div>
              ) : (
                renderVisitGroupsTable(dayVisitsByVenue)
              )}
            </div>
          )}

          {mode === 'visitas_finde' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#2B2D29] pb-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5A5D55]">
                    Arpilar · Visitas del fin de semana (Viernes a Domingo)
                  </p>
                  <h2 className="text-xl font-medium text-[#111111]">{weekendRangeLabel}</h2>
                </div>
                <p className="text-xs text-[#5A5D55] tabular-nums">
                  {weekendVisitsTotal}{' '}
                  {weekendVisitsTotal === 1 ? 'visita programada' : 'visitas programadas'}
                </p>
              </div>

              {weekendVisitsTotal === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#DFDAD0] py-12 text-center text-xs text-[#787B72]">
                  No hay visitas cargadas para este fin de semana ({weekendRangeLabel}). Probá
                  cambiar la fecha o el filtro de salón.
                </div>
              ) : (
                <div className="space-y-6">
                  {weekendVisitsByDay.map((day) => (
                    <section key={day.iso} className="space-y-2 break-inside-avoid-page">
                      <div className="flex items-center justify-between border-b border-[#D5D9D1] pb-1">
                        <h3 className="text-sm font-semibold text-[#1B2218]">{day.dayLabel}</h3>
                        <span className="text-[11px] font-medium text-[#5A5D55] tabular-nums">
                          {day.count} {day.count === 1 ? 'visita' : 'visitas'}
                        </span>
                      </div>
                      {day.groups.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-[#E4E6E2] px-3 py-3 text-[11px] text-[#787B72]">
                          Sin visitas programadas para este día.
                        </p>
                      ) : (
                        renderVisitGroupsTable(day.groups)
                      )}
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'weddings_finde' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#2B2D29] pb-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5A5D55]">
                    Arpilar · Weddings del fin de semana (Viernes a Domingo)
                  </p>
                  <h2 className="text-xl font-medium text-[#111111]">{weekendRangeLabel}</h2>
                </div>
                <p className="text-xs text-[#5A5D55] tabular-nums">
                  {weekendWeddingsSummary.count}{' '}
                  {weekendWeddingsSummary.count === 1 ? 'casamiento' : 'casamientos'}
                  {weekendWeddingsSummary.totalPax > 0
                    ? ` · ${weekendWeddingsSummary.totalPax} invitados esperados`
                    : ''}
                </p>
              </div>

              {weekendWeddingsSummary.count === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#DFDAD0] py-12 text-center text-xs text-[#787B72]">
                  No hay casamientos cargados para este fin de semana ({weekendRangeLabel}). Probá
                  cambiar la fecha o el filtro de salón.
                </div>
              ) : (
                <div className="space-y-5">
                  {weekendWeddingsByDay.map((day) => (
                    <section key={day.iso} className="space-y-2 break-inside-avoid-page">
                      <div className="flex items-center justify-between border-b border-[#D5D9D1] pb-1">
                        <h3 className="text-sm font-semibold text-[#1B2218]">{day.dayLabel}</h3>
                        <span className="text-[11px] font-medium text-[#5A5D55] tabular-nums">
                          {day.weddings.length}{' '}
                          {day.weddings.length === 1 ? 'casamiento' : 'casamientos'}
                        </span>
                      </div>
                      {day.weddings.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-[#E4E6E2] px-3 py-3 text-[11px] text-[#787B72]">
                          Sin casamientos programados para este día.
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse border border-[#4A4C46] text-[11px] leading-tight text-[#111111]">
                            <thead>
                              <tr className="bg-[#F3F2EC] text-left font-bold uppercase tracking-wider">
                                <th className="border border-[#4A4C46] px-2 py-2 w-24">Horario</th>
                                <th className="border border-[#4A4C46] px-2 py-2">Salón</th>
                                <th className="border border-[#4A4C46] px-2 py-2">Casamiento / Novios</th>
                                <th className="border border-[#4A4C46] px-2 py-2 w-28">Planner</th>
                                <th className="border border-[#4A4C46] px-2 py-2 w-28">Ejecutiva</th>
                                <th className="border border-[#4A4C46] px-2 py-2 text-center w-24">PAX</th>
                                <th className="border border-[#4A4C46] px-2 py-2 text-center w-24">Estado</th>
                              </tr>
                            </thead>
                            <tbody>
                              {day.weddings.map((w) => {
                                const badge = getEventVenueBadge(w.venueName, w.venueArea);
                                const startTime = w.startAt.slice(11, 16);
                                const endTime = w.endAt ? w.endAt.slice(11, 16) : '';
                                const timeRange =
                                  startTime && endTime
                                    ? `${startTime}–${endTime}`
                                    : startTime || '—';
                                const coupleLabel =
                                  w.partner1Name && w.partner2Name
                                    ? `${w.partner1Name} & ${w.partner2Name}`
                                    : w.name;
                                return (
                                  <tr key={w.id} className="bg-white">
                                    <td className="border border-[#4A4C46] px-2 py-2 font-medium tabular-nums">
                                      {timeRange} hs
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2">
                                      <span className="font-semibold">{badge.code}</span> ·{' '}
                                      {badge.fullLabel}
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2">
                                      <div className="font-semibold">{coupleLabel}</div>
                                      {w.name !== coupleLabel && (
                                        <div className="text-[10px] text-[#5A5D55]">{w.name}</div>
                                      )}
                                      <div className="text-[9.5px] text-[#6E726A] tabular-nums">
                                        ID {w.code}
                                      </div>
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2">
                                      {w.plannerName || 'Sin asignar'}
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2">
                                      {w.salesExecutive || '—'}
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2 text-center tabular-nums">
                                      <div className="font-semibold">
                                        {w.expectedGuests > 0 ? w.expectedGuests : '—'}
                                      </div>
                                      {w.confirmedCount > 0 && (
                                        <div className="text-[9.5px] text-[#4A5D41]">
                                          {w.confirmedCount} conf.
                                        </div>
                                      )}
                                    </td>
                                    <td className="border border-[#4A4C46] px-2 py-2 text-center font-medium">
                                      {w.status === 'finalizado' ? 'Finalizado' : 'En proceso'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'periodo' && (
            <div className="space-y-4">
              <div className="flex items-end justify-between border-b border-[#2B2D29] pb-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5A5D55]">
                    Arpilar · Calendario general de eventos y visitas
                  </p>
                  <h2 className="text-xl font-medium capitalize text-[#111111]">{periodLabel}</h2>
                </div>
                <p className="text-xs text-[#5A5D55] tabular-nums">
                  {periodEventsAndVisits.length} registros
                </p>
              </div>
              {periodEventsAndVisits.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#787B72]">
                  No hay eventos ni visitas en este período con los filtros actuales.
                </p>
              ) : (
                <table className="w-full border-collapse border border-[#4A4C46] text-[11px] text-[#111111]">
                  <thead>
                    <tr className="bg-[#F3F2EC] text-left font-bold uppercase tracking-wider">
                      <th className="border border-[#4A4C46] px-2 py-2">Fecha</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Hora</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Tipo</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Salón</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Evento / Novios</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Responsable</th>
                      <th className="border border-[#4A4C46] px-2 py-2 text-center">PAX</th>
                      <th className="border border-[#4A4C46] px-2 py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodEventsAndVisits.map((it, idx) => (
                      <tr key={idx}>
                        <td className="border border-[#4A4C46] px-2 py-1.5 tabular-nums">
                          {it.date.split('-').reverse().join('/')}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5 tabular-nums">
                          {it.time}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5 font-semibold">
                          {it.kind}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5">{it.venue}</td>
                        <td className="border border-[#4A4C46] px-2 py-1.5 font-medium">
                          {it.title}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5">
                          {it.executiveOrPlanner}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5 text-center tabular-nums">
                          {it.pax}
                        </td>
                        <td className="border border-[#4A4C46] px-2 py-1.5">{it.statusOrNotes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {mode === 'mi_calendario' && (
            <div className="space-y-4">
              <div className="border-b border-[#2B2D29] pb-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5A5D55]">
                  Arpilar · Mis visitas asignadas
                </p>
                <h2 className="text-xl font-medium text-[#111111]">
                  Visitas de {user.displayName}
                </h2>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#2B2D29]">
                  Visitas asignadas ({myAgendaVisits.length})
                </h3>
                {myAgendaVisits.length === 0 ? (
                  <p className="text-xs text-[#787B72]">Sin visitas registradas.</p>
                ) : (
                  <table className="w-full border-collapse border border-[#4A4C46] text-[10.5px]">
                    <thead>
                      <tr className="bg-[#F3F2EC] text-left font-bold uppercase">
                        <th className="border border-[#4A4C46] px-2 py-1.5">Fecha</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Hora</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Salón</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Novios</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Comentarios</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">PAX / Fecha</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Teléfono</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Notas reunión</th>
                        <th className="border border-[#4A4C46] px-2 py-1.5">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myAgendaVisits.map((v) => (
                        <tr key={v.id}>
                          <td className="border border-[#4A4C46] px-2 py-1.5 tabular-nums">
                            {v.visitDate.split('-').reverse().join('/')}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5 tabular-nums">
                            {v.visitTime} hs
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5">
                            {getEventVenueBadge(v.venueName, v.venueArea).fullLabel}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5 font-medium">
                            {v.clientNames}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5">
                            {v.comments || '—'}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5">
                            {v.pax || '—'} · {v.tentativeEventDate || '—'}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5 tabular-nums">
                            {v.phone || '—'}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5">
                            {v.meetingNotes || '—'}
                          </td>
                          <td className="border border-[#4A4C46] px-2 py-1.5 capitalize font-semibold">
                            {v.confirmationStatus}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
