import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Lock, Search, Trash2 } from 'lucide-react';
import { apiFetch, formatShortDate } from '../../lib/api';
import type { GroupedNotesEvent, SharedNote, UserRole } from '../../types';

export const SidebarNotesView: React.FC<{
  activeEventId: string;
  activeEventName: string;
  userRole: UserRole;
  canEditActiveEvent: boolean;
  activeEventNotes: SharedNote[];
  onRefreshActiveEvent: () => Promise<void>;
  onSwitchEvent?: (eventId: string) => void;
}> = ({
  activeEventId,
  activeEventName,
  userRole,
  canEditActiveEvent,
  activeEventNotes,
  onRefreshActiveEvent,
  onSwitchEvent,
}) => {
  const isCouple = userRole === 'couple';
  const [searchQuery, setSearchQuery] = useState('');
  const [groupedEvents, setGroupedEvents] = useState<GroupedNotesEvent[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);

  const [newContent, setNewContent] = useState('');
  const [editingNote, setEditingNote] = useState<SharedNote | null>(null);
  const [editContent, setEditContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const loadGroupedNotes = useCallback(async (q: string) => {
    setLoadingGroups(true);
    try {
      const url = q.trim() ? `/api/notes?q=${encodeURIComponent(q.trim())}` : '/api/notes';
      const data = await apiFetch<GroupedNotesEvent[]>(url);
      setGroupedEvents(Array.isArray(data) ? data : []);
    } catch {
      // Keep previous list on transient error
    } finally {
      setLoadingGroups(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadGroupedNotes(searchQuery);
    }, 180);
    return () => window.clearTimeout(t);
  }, [searchQuery, activeEventNotes, loadGroupedNotes]);

  const activePlannerNotes = useMemo(
    () => activeEventNotes.filter((n) => n.section === 'planner'),
    [activeEventNotes]
  );
  const activeCoupleNotes = useMemo(
    () => activeEventNotes.filter((n) => n.section === 'couple'),
    [activeEventNotes]
  );

  const otherEventGroups = useMemo(
    () => groupedEvents.filter((g) => g.eventId !== activeEventId && (g.notes.length > 0 || searchQuery.trim())),
    [groupedEvents, activeEventId, searchQuery]
  );

  const canModifyNote = (note: SharedNote) => {
    if (!canEditActiveEvent) return false;
    return isCouple ? note.section === 'couple' : note.section === 'planner';
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim() || !canEditActiveEvent) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await apiFetch(`/api/events/${activeEventId}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          section: isCouple ? 'couple' : 'planner',
          content: newContent,
        }),
      });
      setNewContent('');
      setStatusMsg('Nota guardada');
      await onRefreshActiveEvent();
      await loadGroupedNotes(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la nota.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingNote || !editContent.trim()) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await apiFetch(`/api/events/${editingNote.eventId}/notes/${editingNote.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          content: editContent,
          revision: editingNote.revision,
          rowVersion: editingNote.rowVersion ?? editingNote.revision,
        }),
      });
      setEditingNote(null);
      setStatusMsg('Cambios guardados');
      await onRefreshActiveEvent();
      await loadGroupedNotes(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la nota.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (note: SharedNote) => {
    if (!window.confirm('¿Querés eliminar esta nota?')) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await apiFetch(`/api/events/${note.eventId}/notes/${note.id}`, {
        method: 'DELETE',
      });
      if (editingNote?.id === note.id) setEditingNote(null);
      setStatusMsg('Nota eliminada');
      await onRefreshActiveEvent();
      await loadGroupedNotes(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la nota.');
    } finally {
      setSaving(false);
    }
  };

  const matchesSearch = (n: SharedNote) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return `${n.content} ${n.authorName} ${activeEventName}`.toLowerCase().includes(q);
  };

  const renderNoteCard = (n: SharedNote, allowControls: boolean) => {
    const isCoupleNote = n.section === 'couple';
    const editable = allowControls && canModifyNote(n);
    return (
      <article
        key={n.id}
        className={`rounded-xl border p-3.5 space-y-2 transition ${
          isCoupleNote
            ? 'border-[#E5DAC7] bg-[#FCF7F0]'
            : 'border-[#8D987F]/70 bg-[#F1F3EE]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#727570]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-[#232323] truncate">{n.authorName}</span>
            <span className="tabular-nums shrink-0">
              {new Date(n.updatedAt).toLocaleString('es-AR', {
                timeZone: 'America/Argentina/Buenos_Aires',
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </span>
          </div>
          {editable && editingNote?.id !== n.id && (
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
                onClick={() => handleDelete(n)}
                disabled={saving}
                aria-label="Eliminar nota"
                className="text-[#727570] hover:text-[#8F3D38] transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {editable && editingNote?.id === n.id ? (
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
                className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving || !editContent.trim()}
                className="rounded-full bg-[#111111] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#232323] disabled:opacity-50"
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

  const filteredPlannerNotes = activePlannerNotes.filter(matchesSearch);
  const filteredCoupleNotes = activeCoupleNotes.filter(matchesSearch);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#E4E6E3] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#6F7E60]">
            Evento activo
          </p>
          <h1 className="mt-0.5 text-2xl sm:text-[28px] font-medium tracking-[-0.02em] text-[#111111] truncate">
            Notas · {activeEventName}
          </h1>
          <p className="mt-1 text-xs text-[#525550]">
            {isCouple
              ? 'Tu espacio de notas para compartir ideas y acuerdos con tu planner. Sincronizado con el acceso flotante.'
              : 'Notas privadas de la planner y lectura de las notas de los novios. Sincronizado con el acceso flotante.'}
          </p>
        </div>

        <div className="relative w-full sm:w-72 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#727570]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar notas o eventos..."
            className="h-9 w-full rounded-xl border border-[#D2D6D0] bg-white pl-9 pr-3 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
          />
        </div>
      </div>

      {(statusMsg || error) && (
        <div className="space-y-1.5">
          {statusMsg && (
            <div className="rounded-xl border border-[#8D987F]/60 bg-[#F1F3EE] px-3.5 py-2 text-xs font-medium text-[#5A684C]">
              {statusMsg}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2 text-xs text-[#8F3D38]">
              {error}
            </div>
          )}
        </div>
      )}

      {/* Active Event Notes Area */}
      {isCouple ? (
        <section className="space-y-4 rounded-2xl border border-[#E5DAC7] bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 border-b border-[#E5DAC7]/70 pb-3">
            <div>
              <h2 className="text-base font-medium text-[#8A6823]">Notas de los Novios</h2>
              <p className="text-[11px] text-[#727570]">
                Creá, editá o eliminá tus notas para {activeEventName}.
              </p>
            </div>
            <span className="text-[11px] font-medium text-[#8A6823] tabular-nums">
              {filteredCoupleNotes.length}
            </span>
          </div>

          {canEditActiveEvent && (
            <form onSubmit={handleCreate} className="space-y-2.5">
              <textarea
                rows={3}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder={`Escribir una nota para ${activeEventName}...`}
                className="w-full rounded-xl border border-[#E5DAC7] bg-[#FCF7F0]/50 p-3 text-xs sm:text-sm text-[#111111] placeholder:text-[#8A6823]/60 focus:border-[#8A6823] focus:bg-white focus:outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving || !newContent.trim()}
                  className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar nota'}
                </button>
              </div>
            </form>
          )}

          {filteredCoupleNotes.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#727570]">
              Todavía no hay notas en este evento.
            </p>
          ) : (
            <div className="space-y-2.5">
              {filteredCoupleNotes.map((n) => renderNoteCard(n, true))}
            </div>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-6 rounded-2xl border border-[#E4E6E3] bg-white p-4 sm:p-6 md:grid-cols-2 md:gap-0">
          {/* Left column: Notas de la Planner */}
          <section className="space-y-4 md:pr-6">
            <div className="flex items-center justify-between gap-2 border-b border-[#E4E6E3] pb-3">
              <div>
                <h2 className="flex items-center gap-1.5 text-base font-medium text-[#5A684C]">
                  <Lock className="h-3.5 w-3.5" />
                  <span>Notas de la Planner</span>
                </h2>
                <p className="text-[11px] text-[#727570]">
                  Privado del equipo · Evento: {activeEventName}
                </p>
              </div>
              <span className="text-[11px] font-medium text-[#5A684C] tabular-nums">
                {filteredPlannerNotes.length}
              </span>
            </div>

            {canEditActiveEvent && (
              <form onSubmit={handleCreate} className="space-y-2.5">
                <textarea
                  rows={3}
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder={`Nueva nota privada para ${activeEventName}...`}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-[#F8F9F7] p-3 text-xs sm:text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving || !newContent.trim()}
                    className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-50"
                  >
                    {saving ? 'Guardando...' : 'Guardar nota privada'}
                  </button>
                </div>
              </form>
            )}

            {filteredPlannerNotes.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#727570]">
                Sin notas privadas registradas para este evento.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredPlannerNotes.map((n) => renderNoteCard(n, true))}
              </div>
            )}
          </section>

          {/* Right column: Notas de los Novios (solo lectura para planner) */}
          <section className="space-y-4 border-t border-[#E4E6E3] pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <div className="flex items-center justify-between gap-2 border-b border-[#E5DAC7]/80 pb-3">
              <div>
                <h2 className="text-base font-medium text-[#8A6823]">Notas de los Novios</h2>
                <p className="text-[11px] text-[#727570]">
                  Solo lectura · Escritas por los novios
                </p>
              </div>
              <span className="text-[11px] font-medium text-[#8A6823] tabular-nums">
                {filteredCoupleNotes.length}
              </span>
            </div>

            {filteredCoupleNotes.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#727570]">
                Los novios todavía no dejaron notas en este evento.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredCoupleNotes.map((n) => renderNoteCard(n, false))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Other events grouped notes (staff only) */}
      {!isCouple && (otherEventGroups.length > 0 || loadingGroups) && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-[#111111]">
              Notas en otros eventos
            </h3>
            {loadingGroups && <span className="text-[11px] text-[#727570]">Buscando...</span>}
          </div>

          <div className="space-y-3">
            {otherEventGroups.map((group) => {
              const pNotes = group.notes.filter((n) => n.section === 'planner');
              const cNotes = group.notes.filter((n) => n.section === 'couple');
              return (
                <div
                  key={group.eventId}
                  className="rounded-2xl border border-[#E4E6E3] bg-white p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] pb-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#111111] truncate">{group.eventName}</p>
                      <p className="flex items-center gap-1.5 text-[11px] text-[#727570]">
                        <CalendarDays className="h-3 w-3" />
                        <span>{group.startAt ? formatShortDate(group.startAt) : 'Sin fecha'}</span>
                        {group.venueName && <span>· {group.venueName}</span>}
                      </p>
                    </div>
                    {onSwitchEvent && (
                      <button
                        type="button"
                        onClick={() => onSwitchEvent(group.eventId)}
                        className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                      >
                        Abrir evento
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-0">
                    <div className="space-y-2 md:pr-4">
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                        Planner ({pNotes.length})
                      </p>
                      {pNotes.length === 0 ? (
                        <p className="text-xs text-[#727570]">—</p>
                      ) : (
                        pNotes.map((n) => renderNoteCard(n, false))
                      )}
                    </div>
                    <div className="space-y-2 border-t border-[#E4E6E3] pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8A6823]">
                        Novios ({cNotes.length})
                      </p>
                      {cNotes.length === 0 ? (
                        <p className="text-xs text-[#727570]">—</p>
                      ) : (
                        cNotes.map((n) => renderNoteCard(n, false))
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
