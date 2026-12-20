import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  FileUp,
  Plus,
  Search,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Guest, PdfTableDraft, SeatingTable } from '../../types';

interface TablesTabProps {
  eventId: string;
  eventName: string;
  canEdit?: boolean;
  eventFormat?: '' | 'formal' | 'coctel';
  guests: Guest[];
  tables: SeatingTable[];
  onRefresh: () => Promise<void>;
}

export const TablesTab: React.FC<TablesTabProps> = ({
  eventId,
  eventName,
  canEdit = true,
  eventFormat = '',
  guests,
  tables,
  onRefresh,
}) => {
  const isCoctel = eventFormat === 'coctel';
  const canMutate = canEdit && !isCoctel;
  const [showTableModal, setShowTableModal] = useState(false);
  const [editingTable, setEditingTable] = useState<SeatingTable | null>(null);
  const [tableName, setTableName] = useState('');
  const [sizeType, setSizeType] = useState<'medium' | 'large'>('medium');
  const [capacity, setCapacity] = useState(10);

  const [includeCompanions, setIncludeCompanions] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Custom PDF Seating Layout Human Review Modal
  const [pdfDrafts, setPdfDrafts] = useState<PdfTableDraft[] | null>(null);
  const [parsingPdf, setParsingPdf] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirmedGuests = useMemo(
    () => guests.filter((g) => g.rsvpStatus === 'confirmed' && g.guestSegment !== 'despues_de_comer'),
    [guests]
  );

  const summaryStats = useMemo(() => {
    let adultos = 0;
    let adolescentes = 0;
    let menores = 0;
    for (const g of confirmedGuests) {
      if (g.ageGroup === 'menor') menores++;
      else if (g.ageGroup === 'adolescente') adolescentes++;
      else adultos++;
    }
    return {
      total: confirmedGuests.length,
      adultos,
      adolescentes,
      menores,
    };
  }, [confirmedGuests]);

  const matchesGuestFilter = (g: Guest) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const hay = `${g.lastName} ${g.firstName} ${g.familyGroup} ${g.primaryGuestName} ${g.tableName}`.toLowerCase();
    return hay.includes(q);
  };

  const unassignedConfirmed = useMemo(
    () => confirmedGuests.filter((g) => !g.tableId),
    [confirmedGuests]
  );

  const filteredUnassigned = useMemo(
    () => unassignedConfirmed.filter(matchesGuestFilter),
    [unassignedConfirmed, searchQuery]
  );

  const guestsByTable = useMemo(() => {
    const map = new Map<string, Guest[]>();
    for (const t of tables) map.set(t.id, []);
    for (const g of confirmedGuests) {
      if (g.tableId && map.has(g.tableId)) {
        map.get(g.tableId)!.push(g);
      }
    }
    return map;
  }, [tables, confirmedGuests]);

  const openCreateTable = () => {
    if (!canMutate) return;
    setEditingTable(null);
    setTableName(`Mesa ${tables.length + 1}`);
    setSizeType('medium');
    setCapacity(10);
    setError('');
    setShowTableModal(true);
  };

  const openEditTable = (t: SeatingTable) => {
    if (!canMutate) return;
    setEditingTable(t);
    setTableName(t.name);
    setSizeType(t.sizeType);
    setCapacity(t.capacity);
    setError('');
    setShowTableModal(true);
  };

  const handleSaveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    setBusy(true);
    setError('');
    try {
      if (editingTable) {
        await apiFetch(`/api/events/${eventId}/tables/${editingTable.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: tableName,
            sizeType,
            capacity,
            rowVersion: editingTable.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch(`/api/events/${eventId}/tables`, {
          method: 'POST',
          body: JSON.stringify({ name: tableName, sizeType, capacity }),
        });
      }
      setShowTableModal(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la mesa.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTable = async (t: SeatingTable) => {
    if (!canMutate) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/tables/${t.id}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la mesa.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignGuest = async (guestId: string, targetTableId: string | null, withComps = false) => {
    if (!canMutate) return;
    setBusy(true);
    setError('');
    try {
      const guest = guests.find((g) => g.id === guestId);
      await apiFetch(`/api/events/${eventId}/tables/assign`, {
        method: 'POST',
        body: JSON.stringify({
          guestId,
          tableId: targetTableId,
          includeCompanions: withComps,
          rowVersion: guest?.rowVersion,
        }),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ubicar al invitado.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadSeatingPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canMutate) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingPdf(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ rawLinesCount: number; drafts: PdfTableDraft[] }>(
        `/api/events/${eventId}/tables/parse-pdf`,
        {
          method: 'POST',
          body: fd,
        }
      );
      if (!res.drafts || res.drafts.length === 0) {
        setError('No se detectaron nombres ni mesas legibles en el PDF. Verificá que el PDF contenga texto seleccionable.');
      } else {
        setPdfDrafts(res.drafts);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al procesar el PDF.');
    } finally {
      setParsingPdf(false);
      e.target.value = '';
    }
  };

  const handleCommitPdf = async () => {
    if (!canMutate || !pdfDrafts) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/tables/commit-pdf`, {
        method: 'POST',
        body: JSON.stringify({
          tables: pdfDrafts.map((d) => ({
            tableName: d.tableName,
            sizeType: d.suggestedSizeType,
            capacity: d.suggestedCapacity,
            guestIds: d.guests
              .map((g) => g.matchedGuestId)
              .filter((id): id is string => Boolean(id)),
          })),
        }),
      });
      setPdfDrafts(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo confirmar la distribución.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Mesas
        </h2>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <label
              className={`inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-[#111111] transition ${
                canMutate
                  ? 'cursor-pointer hover:bg-[#F4F5F4]'
                  : 'opacity-45 cursor-not-allowed'
              }`}
              aria-disabled={!canMutate}
            >
              <FileUp className="h-3.5 w-3.5 text-[#6F7E60]" />
              <span>{parsingPdf ? 'Leyendo PDF...' : 'Subir PDF de mesas'}</span>
              <input
                type="file"
                accept="application/pdf"
                disabled={!canMutate}
                onChange={handleUploadSeatingPdf}
                className="hidden"
              />
            </label>
            <button
              type="button"
              disabled={!canMutate}
              onClick={openCreateTable}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 sm:px-5 sm:py-2.5 text-[11px] sm:text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-45 disabled:cursor-not-allowed transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nueva mesa</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}

      <div
        className={`space-y-4 sm:space-y-6 ${isCoctel ? 'opacity-50 pointer-events-none select-none' : ''}`}
        aria-disabled={isCoctel}
      >

      {/* Global Breakdown Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <div className="rounded-xl sm:rounded-2xl border border-[#8D987F] bg-[#F1F3EE] px-3 py-2.5 sm:px-4 sm:py-3.5">
          <p className="text-[11px] sm:text-xs text-[#111111]">Confirmados (A comer)</p>
          <p className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-semibold text-[#111111] tabular-nums">{summaryStats.total}</p>
        </div>
        <div className="rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-4 sm:py-3.5">
          <p className="text-[11px] sm:text-xs text-[#525550]">Adultos</p>
          <p className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-semibold text-[#111111] tabular-nums">{summaryStats.adultos}</p>
        </div>
        <div className="rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-4 sm:py-3.5">
          <p className="text-[11px] sm:text-xs text-[#525550]">Adolescentes</p>
          <p className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-semibold text-[#111111] tabular-nums">{summaryStats.adolescentes}</p>
        </div>
        <div className="rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-4 sm:py-3.5">
          <p className="text-[11px] sm:text-xs text-[#525550]">Menores</p>
          <p className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-semibold text-[#111111] tabular-nums">{summaryStats.menores}</p>
        </div>
      </div>

      {/* Standalone Search */}
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#727570]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Buscar invitado a comer o mesa..."
          className="w-full rounded-xl border border-[#D2D6D0] bg-white pl-10 pr-8 py-2.5 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#525550] hover:text-[#111111]"
            aria-label="Limpiar búsqueda"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Pending confirmed guests banner + 1-click inline assignment */}
      <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-[#111111] tabular-nums">
            <Users className="h-4 w-4 text-[#6F7E60]" />
            <span>Pendientes de ubicación ({unassignedConfirmed.length})</span>
          </div>
          {canMutate && unassignedConfirmed.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-[#232323] cursor-pointer">
              <input
                type="checkbox"
                checked={includeCompanions}
                onChange={(e) => setIncludeCompanions(e.target.checked)}
                className="accent-[#6F7E60]"
              />
              <span>Ubicar junto a sus acompañantes</span>
            </label>
          )}
        </div>

        {unassignedConfirmed.length === 0 ? (
          <p className="text-xs text-[#525550]">
            Todos los confirmados a comer ya tienen mesa.
          </p>
        ) : filteredUnassigned.length === 0 ? (
          <p className="text-xs text-[#525550]">
            Sin coincidencias para la búsqueda.
          </p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-[#E4E6E3] rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]">
            {filteredUnassigned.map((g) => (
              <div
                key={g.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-[#111111] truncate">
                    {g.lastName}, {g.firstName}
                    {g.isCompanion && g.primaryGuestName ? (
                      <span className="font-normal text-[#525550]"> · +1 de {g.primaryGuestName}</span>
                    ) : null}
                  </p>
                  <p className="text-[11px] text-[#525550]">
                    A comer
                    {g.ageGroup === 'menor'
                      ? ' · Menor'
                      : g.ageGroup === 'adolescente'
                      ? ' · Adolescente'
                      : ''}
                    {g.diet !== 'none' ? ` · ${g.diet === 'celiac' ? 'Celíaco/a' : g.diet}` : ''}
                  </p>
                </div>

                {!canMutate ? (
                  <span className="text-[11px] text-[#525550] shrink-0">Sin mesa asignada</span>
                ) : tables.length === 0 ? (
                  <span className="text-[11px] text-[#8A6823] shrink-0">
                    Creá una mesa para ubicar
                  </span>
                ) : (
                  <select
                    aria-label={`Ubicar a ${g.lastName}, ${g.firstName}`}
                    value=""
                    disabled={busy}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) handleAssignGuest(g.id, val, includeCompanions);
                    }}
                    className="w-full sm:w-56 rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs text-[#111111] shrink-0 focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">Ubicar en mesa...</option>
                    {tables.map((t) => {
                      const count = (guestsByTable.get(t.id) || []).length;
                      return (
                        <option key={t.id} value={t.id}>
                          {t.name} ({count}/{t.capacity} lugares)
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tables List */}
      {tables.length === 0 ? (
        <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-12 text-center space-y-3">
          <p className="text-sm text-[#525550]">
            Todavía no hay mesas creadas.
          </p>
          {canMutate && (
            <button
              type="button"
              onClick={openCreateTable}
              className="rounded-full bg-[#111111] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#232323] transition"
            >
              Crear primera mesa
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {tables.map((t) => {
            const members = guestsByTable.get(t.id) || [];
            const visibleMembers = members.filter(matchesGuestFilter);
            const overCapacity = members.length > t.capacity;
            const freeSeats = Math.max(0, t.capacity - members.length);
            const tAdultos = members.filter((m) => !m.ageGroup || m.ageGroup === 'adulto').length;
            const tAdol = members.filter((m) => m.ageGroup === 'adolescente').length;
            const tMenores = members.filter((m) => m.ageGroup === 'menor').length;

            if (searchQuery.trim() && visibleMembers.length === 0) {
              const nameMatches = t.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
              if (!nameMatches) return null;
            }

            return (
              <div
                key={t.id}
                className={`rounded-2xl border bg-white p-5 sm:p-6 space-y-4 ${
                  overCapacity ? 'border-[#E5C6C3]' : 'border-[#E4E6E3]'
                }`}
              >
                <div className="flex items-start justify-between gap-3 border-b border-[#E4E6E3] pb-3.5">
                  <div>
                    <h3 className="text-base font-medium text-[#111111]">{t.name}</h3>
                    <p className="mt-0.5 text-xs text-[#525550] tabular-nums">
                      {t.sizeType === 'large' ? 'Mesa grande (10–12)' : 'Mesa mediana (8–10)'} ·{' '}
                      <span className={overCapacity ? 'font-medium text-[#8F3D38]' : 'font-medium text-[#5A684C]'}>
                        {members.length} / {t.capacity} lugares
                      </span>
                      {!overCapacity && (
                        <span className="text-[#525550]"> · {freeSeats} libres</span>
                      )}
                    </p>
                    {members.length > 0 && (
                      <p className="mt-1 text-[11px] text-[#525550] tabular-nums">
                        Adultos: {tAdultos}
                        {tAdol > 0 ? ` · Adol.: ${tAdol}` : ''}
                        {tMenores > 0 ? ` · Menores: ${tMenores}` : ''}
                      </p>
                    )}
                    {overCapacity && (
                      <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#8F3D38]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Capacidad superada
                      </p>
                    )}
                  </div>

                  {canMutate && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditTable(t)}
                        className="rounded-full p-1.5 text-[#232323] hover:bg-[#F4F5F4]"
                        title="Editar mesa"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTable(t)}
                        className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1]"
                        title="Eliminar mesa"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {visibleMembers.length === 0 ? (
                  <p className="text-xs text-[#727570]">Sin personas asignadas.</p>
                ) : (
                  <ul className="divide-y divide-[#E4E6E3]">
                    {visibleMembers.map((m) => (
                      <li key={m.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-[#111111] truncate">
                            {m.lastName}, {m.firstName}
                          </p>
                          <p className="text-[11px] text-[#525550]">
                            A comer
                            {m.ageGroup === 'menor'
                              ? ' · Menor'
                              : m.ageGroup === 'adolescente'
                              ? ' · Adol.'
                              : ''}
                            {m.isCompanion && m.primaryGuestName ? ` · +1 de ${m.primaryGuestName}` : ''}
                            {m.diet !== 'none' ? ` · ${m.diet === 'celiac' ? 'Celíaco/a' : m.diet}` : ''}
                          </p>
                        </div>

                        {canMutate && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <select
                              aria-label={`Mover a ${m.firstName}`}
                              value={m.tableId || ''}
                              onChange={(e) => handleAssignGuest(m.id, e.target.value || null, false)}
                              className="rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] text-[#111111]"
                            >
                              {tables.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleAssignGuest(m.id, null, false)}
                              title="Dejar sin mesa"
                              className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      </div>

      {/* Create/Edit Table Modal */}
      {showTableModal && canMutate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3.5">
              <h3 className="text-lg font-medium text-[#111111]">
                {editingTable ? 'Editar mesa' : 'Nueva mesa'}
              </h3>
              <button
                type="button"
                onClick={() => setShowTableModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTable} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Nombre o número de mesa *
                </label>
                <input
                  type="text"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Tamaño</label>
                  <select
                    value={sizeType}
                    onChange={(e) => {
                      const next = e.target.value as 'medium' | 'large';
                      setSizeType(next);
                      setCapacity(next === 'large' ? 12 : 10);
                    }}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="medium">Mediana (8–10)</option>
                    <option value="large">Grande (10–12)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Capacidad máxima
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTableModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  Guardar mesa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Human Review Modal for Custom Seating PDF */}
      {pdfDrafts && canMutate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between border-b border-[#E4E6E3] pb-4">
              <div>
                <h3 className="text-lg font-medium text-[#111111]">
                  Revisión del PDF de mesas
                </h3>
                <p className="mt-1 text-xs text-[#525550]">
                  Ajustá nombres o capacidades antes de confirmar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPdfDrafts(null)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {pdfDrafts.map((tbl, tIdx) => (
                <div key={tIdx} className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="text"
                      value={tbl.tableName}
                      onChange={(e) =>
                        setPdfDrafts((prev) =>
                          prev
                            ? prev.map((item, i) =>
                                i === tIdx ? { ...item, tableName: e.target.value } : item
                              )
                            : null
                        )
                      }
                      className="rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 py-1.5 text-sm font-medium text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                    <div className="flex items-center gap-2 text-xs">
                      <select
                        value={tbl.suggestedSizeType}
                        onChange={(e) =>
                          setPdfDrafts((prev) =>
                            prev
                              ? prev.map((item, i) =>
                                  i === tIdx
                                    ? {
                                        ...item,
                                        suggestedSizeType: e.target.value as 'medium' | 'large',
                                      }
                                    : item
                                )
                              : null
                          )
                        }
                        className="rounded-xl border border-[#D2D6D0] px-2.5 py-1.5 text-[#111111]"
                      >
                        <option value="medium">Mediana (8–10)</option>
                        <option value="large">Grande (10–12)</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={tbl.suggestedCapacity}
                        onChange={(e) =>
                          setPdfDrafts((prev) =>
                            prev
                              ? prev.map((item, i) =>
                                  i === tIdx
                                    ? { ...item, suggestedCapacity: Number(e.target.value) }
                                    : item
                                )
                              : null
                          )
                        }
                        className="w-16 rounded-xl border border-[#D2D6D0] px-2 py-1.5 text-center tabular-nums text-[#111111]"
                      />
                    </div>
                  </div>

                  <div className="divide-y divide-[#E4E6E3]">
                    {tbl.guests.map((g, gIdx) => (
                      <div
                        key={gIdx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div>
                          <span className="font-medium text-[#111111]">{g.rawName}</span>
                          {g.matchStatus === 'matched' && (
                            <span className="ml-2 text-[#5A684C]">· Coincidencia confirmada</span>
                          )}
                          {g.matchStatus === 'not_confirmed' && (
                            <span className="ml-2 text-[#8A6823]">· No confirmado todavía</span>
                          )}
                          {g.matchStatus === 'ambiguous' && (
                            <span className="ml-2 text-[#8A6823]">· Coincidencia ambigua</span>
                          )}
                          {g.matchStatus === 'unmatched' && (
                            <span className="ml-2 text-[#8F3D38]">· No encontrado en la lista</span>
                          )}
                        </div>
                        <select
                          value={g.matchedGuestId || ''}
                          onChange={(e) => {
                            const selectedId = e.target.value || null;
                            const found = confirmedGuests.find((cg) => cg.id === selectedId);
                            setPdfDrafts((prev) =>
                              prev
                                ? prev.map((item, i) =>
                                    i === tIdx
                                      ? {
                                          ...item,
                                          guests: item.guests.map((gi, j) =>
                                            j === gIdx
                                              ? {
                                                  ...gi,
                                                  matchedGuestId: selectedId,
                                                  matchedGuestName: found
                                                    ? `${found.firstName} ${found.lastName}`
                                                    : null,
                                                  matchStatus: selectedId ? 'matched' : 'unmatched',
                                                }
                                              : gi
                                          ),
                                        }
                                      : item
                                  )
                                : null
                            );
                          }}
                          className="rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#111111]"
                        >
                          <option value="">Omitir / Sin asignar</option>
                          {confirmedGuests.map((cg) => (
                            <option key={cg.id} value={cg.id}>
                              {cg.lastName}, {cg.firstName}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-[#E4E6E3] pt-4">
              <button
                type="button"
                onClick={() => setPdfDrafts(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCommitPdf}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
              >
                {busy ? 'Guardando mesas...' : 'Confirmar y crear mesas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
