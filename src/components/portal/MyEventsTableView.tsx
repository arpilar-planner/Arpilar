import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Columns3,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import { apiFetch, formatEventDateTime } from '../../lib/api';
import type { EventSummary, EventType, EventsTableColumnId } from '../../types';

interface ColumnDef {
  id: EventsTableColumnId;
  group: 'Evento' | 'Asistencia' | 'Gastronomía' | 'Proveedores' | 'Seguimiento';
  label: string;
  defaultVisible: boolean;
  sortable?: boolean;
  minWidth?: string;
}

const EVENT_TYPE_LABELS: Record<EventType, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Corporativo',
  xv: '15 años',
  cumpleanos: 'Cumpleaños',
  personalizado: 'Otro',
};

const ALL_COLUMNS: ColumnDef[] = [
  { id: 'name', group: 'Evento', label: 'Nombre del evento', defaultVisible: true, sortable: true, minWidth: 'min-w-[180px]' },
  { id: 'clients', group: 'Evento', label: 'Clientes', defaultVisible: true, sortable: true, minWidth: 'min-w-[150px]' },
  { id: 'date', group: 'Evento', label: 'Fecha', defaultVisible: true, sortable: true, minWidth: 'min-w-[135px]' },
  { id: 'eventType', group: 'Evento', label: 'Tipo', defaultVisible: true, sortable: true, minWidth: 'min-w-[110px]' },
  { id: 'venue', group: 'Evento', label: 'Salón', defaultVisible: true, sortable: true, minWidth: 'min-w-[140px]' },
  { id: 'guests', group: 'Asistencia', label: 'Invitados', defaultVisible: true, sortable: true, minWidth: 'min-w-[90px]' },
  { id: 'catering', group: 'Gastronomía', label: 'Catering', defaultVisible: true, sortable: true, minWidth: 'min-w-[130px]' },
  { id: 'menuType', group: 'Gastronomía', label: 'Tipo de menú', defaultVisible: true, sortable: true, minWidth: 'min-w-[115px]' },
  { id: 'ambientacion', group: 'Proveedores', label: 'Ambientación', defaultVisible: true, sortable: true, minWidth: 'min-w-[135px]' },
  { id: 'dj', group: 'Proveedores', label: 'DJ / música', defaultVisible: true, sortable: true, minWidth: 'min-w-[125px]' },
  { id: 'fotoVideo', group: 'Proveedores', label: 'Foto / video', defaultVisible: true, sortable: true, minWidth: 'min-w-[125px]' },
  { id: 'otros', group: 'Proveedores', label: 'Otros', defaultVisible: false, sortable: true, minWidth: 'min-w-[130px]' },
  { id: 'status', group: 'Seguimiento', label: 'Estado', defaultVisible: true, sortable: true, minWidth: 'min-w-[105px]' },
  { id: 'observations', group: 'Seguimiento', label: 'Observaciones', defaultVisible: false, sortable: false, minWidth: 'min-w-[200px]' },
];

const DEFAULT_VISIBLE: EventsTableColumnId[] = ALL_COLUMNS.filter((c) => c.defaultVisible).map(
  (c) => c.id
);

function getClientsLabel(ev: EventSummary): string {
  const parts = [ev.partner1Name, ev.partner2Name].map((s) => (s || '').trim()).filter(Boolean);
  if (parts.length > 0) return parts.join(' & ');
  if (ev.coupleAccounts && ev.coupleAccounts.length > 0) {
    return ev.coupleAccounts.map((a) => a.displayName || a.username).join(', ');
  }
  return '';
}

function getTypeLabel(ev: EventSummary): string {
  return ev.eventType === 'personalizado' && ev.customEventType?.trim()
    ? ev.customEventType.trim()
    : EVENT_TYPE_LABELS[ev.eventType] || ev.eventType;
}

function getVenueLabel(ev: EventSummary): string {
  const name = (ev.venueName || '').trim();
  const area = (ev.venueArea || '').trim();
  if (!name && !area) return '';
  return area ? `${name} · ${area}` : name;
}

function getGuestsValue(ev: EventSummary): number {
  return ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount || 0;
}

function getCellRaw(ev: EventSummary, col: EventsTableColumnId): string {
  switch (col) {
    case 'name':
      return ev.name || '';
    case 'clients':
      return getClientsLabel(ev);
    case 'date':
      return ev.startAt || '';
    case 'eventType':
      return getTypeLabel(ev);
    case 'venue':
      return getVenueLabel(ev);
    case 'guests':
      return String(getGuestsValue(ev));
    case 'catering':
      return ev.cateringSummary?.names || '';
    case 'menuType':
      return ev.cateringSummary?.menuType || (ev.eventFormat === 'formal' ? 'Formal' : ev.eventFormat === 'coctel' ? 'Cocktail' : '');
    case 'ambientacion':
      return ev.providersSummary?.ambientacion || '';
    case 'dj':
      return ev.providersSummary?.dj || '';
    case 'fotoVideo':
      return ev.providersSummary?.fotoVideo || '';
    case 'otros':
      return ev.providersSummary?.otros || '';
    case 'status':
      return ev.status === 'finalizado' ? 'Finalizado' : 'En proceso';
    case 'observations':
      return ev.observationsSummary || '';
    default:
      return '';
  }
}

export const MyEventsTableView: React.FC<{
  events: EventSummary[];
  searchQuery: string;
  onOpenEvent: (eventId: string) => void;
  showObservationsColumn?: boolean;
}> = ({ events, searchQuery, onOpenEvent, showObservationsColumn = true }) => {
  const availableColumns = useMemo(
    () => (showObservationsColumn ? ALL_COLUMNS : ALL_COLUMNS.filter((c) => c.id !== 'observations')),
    [showObservationsColumn]
  );

  const [visibleCols, setVisibleCols] = useState<EventsTableColumnId[]>(DEFAULT_VISIBLE);
  const [colsOpen, setColsOpen] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterCatering, setFilterCatering] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'en_proceso' | 'finalizado'>('all');

  const [sortCol, setSortCol] = useState<EventsTableColumnId>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    apiFetch<{ eventsTableColumns?: EventsTableColumnId[] }>('/api/user/preferences')
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.eventsTableColumns) && res.eventsTableColumns.length > 0) {
          const valid = res.eventsTableColumns.filter((id) =>
            availableColumns.some((c) => c.id === id)
          );
          if (valid.length > 0) setVisibleCols(valid);
        }
      })
      .catch(() => {
        // Keep defaults if preferences fail to load
      });
    return () => {
      active = false;
    };
  }, [availableColumns]);

  const persistVisibleCols = async (next: EventsTableColumnId[]) => {
    setVisibleCols(next);
    setSavingPrefs(true);
    try {
      await apiFetch('/api/user/preferences', {
        method: 'PUT',
        body: JSON.stringify({ eventsTableColumns: next }),
      });
    } catch {
      // Non-fatal UI preference warning handled silently
    } finally {
      setSavingPrefs(false);
    }
  };

  const toggleColumn = (id: EventsTableColumnId) => {
    const exists = visibleCols.includes(id);
    if (exists && visibleCols.length <= 1) return;
    const next = exists ? visibleCols.filter((c) => c !== id) : [...visibleCols, id];
    const ordered = availableColumns.map((c) => c.id).filter((cId) => next.includes(cId));
    persistVisibleCols(ordered);
  };

  const cateringOptions = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      const raw = (ev.cateringSummary?.names || '').split(',').map((s) => s.trim()).filter(Boolean);
      raw.forEach((name) => set.add(name));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [events]);

  const typeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      set.add(getTypeLabel(ev));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [events]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = events.filter((ev) => {
      if (q) {
        const hay = `${ev.name} ${ev.code} ${getClientsLabel(ev)} ${getVenueLabel(ev)} ${ev.cateringSummary?.names || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterStatus !== 'all' && ev.status !== filterStatus) return false;
      if (filterType && getTypeLabel(ev) !== filterType) return false;
      if (filterCatering) {
        if (filterCatering === '__none__') {
          if ((ev.cateringSummary?.names || '').trim()) return false;
        } else if (!(ev.cateringSummary?.names || '').toLowerCase().includes(filterCatering.toLowerCase())) {
          return false;
        }
      }
      const evDate = (ev.startAt || '').slice(0, 10);
      if (filterDateFrom && (!evDate || evDate < filterDateFrom)) return false;
      if (filterDateTo && (!evDate || evDate > filterDateTo)) return false;
      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortCol === 'guests') {
        return (getGuestsValue(a) - getGuestsValue(b)) * mult;
      }
      const va = getCellRaw(a, sortCol);
      const vb = getCellRaw(b, sortCol);
      if (!va && !vb) return 0;
      if (!va) return 1;
      if (!vb) return -1;
      return va.localeCompare(vb, 'es', { numeric: true }) * mult;
    });
  }, [events, searchQuery, filterStatus, filterType, filterCatering, filterDateFrom, filterDateTo, sortCol, sortDir]);

  const activeColumns = useMemo(
    () => availableColumns.filter((c) => visibleCols.includes(c.id)),
    [availableColumns, visibleCols]
  );

  const groupedHeaders = useMemo(() => {
    const groups: { name: string; count: number }[] = [];
    for (const col of activeColumns) {
      const last = groups[groups.length - 1];
      if (last && last.name === col.group) {
        last.count += 1;
      } else {
        groups.push({ name: col.group, count: 1 });
      }
    }
    return groups;
  }, [activeColumns]);

  const handleSort = (colId: EventsTableColumnId) => {
    if (sortCol === colId) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colId);
      setSortDir('asc');
    }
  };

  const hasFilters = Boolean(
    filterDateFrom || filterDateTo || filterType || filterCatering || filterStatus !== 'all'
  );

  const resetFilters = () => {
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterType('');
    setFilterCatering('');
    setFilterStatus('all');
  };

  return (
    <div className="space-y-3">
      {/* Combinable filters + column picker */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E4E6E3] bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={filterDateFrom}
            onChange={(e) => setFilterDateFrom(e.target.value)}
            aria-label="Fecha desde"
            title="Fecha desde"
            className="h-8 rounded-lg border border-[#D2D6D0] bg-white px-2 text-[11px] text-[#111111] focus:border-[#6F7E60] focus:outline-none"
          />
          <span className="text-[11px] text-[#727570]">a</span>
          <input
            type="date"
            value={filterDateTo}
            onChange={(e) => setFilterDateTo(e.target.value)}
            aria-label="Fecha hasta"
            title="Fecha hasta"
            className="h-8 rounded-lg border border-[#D2D6D0] bg-white px-2 text-[11px] text-[#111111] focus:border-[#6F7E60] focus:outline-none"
          />

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            aria-label="Filtrar por tipo de evento"
            className="h-8 rounded-lg border border-[#D2D6D0] bg-white px-2.5 text-[11px] text-[#111111] focus:border-[#6F7E60] focus:outline-none"
          >
            <option value="">Todos los tipos</option>
            {typeOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={filterCatering}
            onChange={(e) => setFilterCatering(e.target.value)}
            aria-label="Filtrar por catering"
            className="h-8 rounded-lg border border-[#D2D6D0] bg-white px-2.5 text-[11px] text-[#111111] focus:border-[#6F7E60] focus:outline-none"
          >
            <option value="">Todos los caterings</option>
            <option value="__none__">Sin catering</option>
            {cateringOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as 'all' | 'en_proceso' | 'finalizado')}
            aria-label="Filtrar por estado"
            className="h-8 rounded-lg border border-[#D2D6D0] bg-white px-2.5 text-[11px] text-[#111111] focus:border-[#6F7E60] focus:outline-none"
          >
            <option value="all">Todos los estados</option>
            <option value="en_proceso">En proceso</option>
            <option value="finalizado">Finalizado</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D2D6D0] bg-[#F4F5F4] px-2.5 text-[11px] font-medium text-[#232323] hover:text-[#111111]"
            >
              <RotateCcw className="h-3 w-3" />
              Limpiar
            </button>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setColsOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D2D6D0] bg-white px-2.5 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
          >
            <Columns3 className="h-3.5 w-3.5 text-[#6F7E60]" />
            <span>Columnas ({activeColumns.length})</span>
          </button>

          {colsOpen && (
            <div className="absolute right-0 top-9 z-30 w-60 rounded-xl border border-[#D2D6D0] bg-white p-3 shadow-lg">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#525550]">
                  Mostrar columnas
                </span>
                {savingPrefs && (
                  <span className="text-[10px] text-[#5A684C]">Guardando...</span>
                )}
              </div>
              <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
                {availableColumns.map((col) => {
                  const checked = visibleCols.includes(col.id);
                  return (
                    <label
                      key={col.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-[#111111] hover:bg-[#F4F5F4]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={checked && visibleCols.length <= 1}
                        onChange={() => toggleColumn(col.id)}
                        className="h-3.5 w-3.5 rounded border-[#D2D6D0] accent-[#6F7E60]"
                      />
                      <span className="truncate">{col.label}</span>
                      <span className="ml-auto text-[9.5px] text-[#727570]">{col.group}</span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-2.5 flex items-center justify-between border-t border-[#E4E6E3] pt-2">
                <button
                  type="button"
                  onClick={() => persistVisibleCols(DEFAULT_VISIBLE.filter((id) => availableColumns.some((c) => c.id === id)))}
                  className="text-[11px] font-medium text-[#5A684C] hover:underline"
                >
                  Restablecer
                </button>
                <button
                  type="button"
                  onClick={() => setColsOpen(false)}
                  className="rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white"
                >
                  Listo
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Table wrapper with horizontal scroll */}
      <div className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)]">
        {filteredAndSorted.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-[#525550]">
            No hay eventos que coincidan con los filtros seleccionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E6E3] bg-[#F8F9F7]">
                  <th className="w-9 px-2 py-1.5" aria-label="Detalle desplegable" />
                  {groupedHeaders.map((g, idx) => (
                    <th
                      key={`${g.name}-${idx}`}
                      colSpan={g.count}
                      className="border-l border-[#E4E6E3] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#5A684C]"
                    >
                      {g.name}
                    </th>
                  ))}
                </tr>
                <tr className="border-b border-[#E4E6E3] bg-white">
                  <th className="w-9 px-2 py-2.5" />
                  {activeColumns.map((col) => {
                    const isSorted = sortCol === col.id;
                    return (
                      <th
                        key={col.id}
                        className={`border-l border-[#F1F3EE] px-3 py-2.5 font-medium text-[#525550] whitespace-nowrap ${col.minWidth || ''}`}
                      >
                        {col.sortable ? (
                          <button
                            type="button"
                            onClick={() => handleSort(col.id)}
                            className="inline-flex items-center gap-1 hover:text-[#111111]"
                          >
                            <span>{col.label}</span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-[#6F7E60]" />
                              ) : (
                                <ArrowDown className="h-3 w-3 text-[#6F7E60]" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-40" />
                            )}
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E6E3]">
                {filteredAndSorted.map((ev) => {
                  const isExpanded = Boolean(expandedIds[ev.id]);
                  const clients = getClientsLabel(ev);
                  const guestsVal = getGuestsValue(ev);
                  const menuType =
                    ev.cateringSummary?.menuType ||
                    (ev.eventFormat === 'formal' ? 'Formal' : ev.eventFormat === 'coctel' ? 'Cocktail' : '');

                  return (
                    <React.Fragment key={ev.id}>
                      <tr
                        onClick={() => onOpenEvent(ev.id)}
                        className="cursor-pointer transition-colors hover:bg-[#F4F5F4]/60"
                      >
                        <td
                          className="px-2 py-3 text-center"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedIds((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }));
                          }}
                        >
                          <button
                            type="button"
                            aria-label={isExpanded ? 'Ocultar proveedores y observaciones' : 'Desplegar proveedores y observaciones'}
                            className="rounded p-0.5 text-[#525550] hover:bg-[#E4E6E3] hover:text-[#111111]"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>

                        {activeColumns.map((col) => {
                          let content: React.ReactNode = '—';
                          switch (col.id) {
                            case 'name':
                              content = (
                                <div className="flex items-center gap-1.5 font-medium text-[#111111]">
                                  <span className="truncate max-w-[200px]">{ev.name || '—'}</span>
                                  <span className="text-[10px] font-normal text-[#727570] tabular-nums shrink-0">
                                    #{ev.code}
                                  </span>
                                </div>
                              );
                              break;
                            case 'clients':
                              content = clients ? <span className="text-[#232323]">{clients}</span> : '—';
                              break;
                            case 'date':
                              content = ev.startAt ? (
                                <span className="tabular-nums text-[#232323] whitespace-nowrap">
                                  {formatEventDateTime(ev.startAt)}
                                </span>
                              ) : (
                                '—'
                              );
                              break;
                            case 'eventType':
                              content = getTypeLabel(ev) || '—';
                              break;
                            case 'venue':
                              content = getVenueLabel(ev) || '—';
                              break;
                            case 'guests':
                              content = guestsVal > 0 ? (
                                <span className="tabular-nums font-medium text-[#111111]">{guestsVal}</span>
                              ) : (
                                '—'
                              );
                              break;
                            case 'catering':
                              content = ev.cateringSummary?.names || '—';
                              break;
                            case 'menuType':
                              content = menuType || '—';
                              break;
                            case 'ambientacion':
                              content = ev.providersSummary?.ambientacion || '—';
                              break;
                            case 'dj':
                              content = ev.providersSummary?.dj || '—';
                              break;
                            case 'fotoVideo':
                              content = ev.providersSummary?.fotoVideo || '—';
                              break;
                            case 'otros':
                              content = ev.providersSummary?.otros || '—';
                              break;
                            case 'status':
                              content = (
                                <span
                                  className={`font-medium whitespace-nowrap ${
                                    ev.status === 'finalizado' ? 'text-[#525550]' : 'text-[#5A684C]'
                                  }`}
                                >
                                  {ev.status === 'finalizado' ? 'Finalizado' : 'En proceso'}
                                </span>
                              );
                              break;
                            case 'observations':
                              content = ev.observationsSummary ? (
                                <span className="line-clamp-2 max-w-[260px] text-[#232323]">
                                  {ev.observationsSummary}
                                </span>
                              ) : (
                                '—'
                              );
                              break;
                          }
                          return (
                            <td
                              key={col.id}
                              className="border-l border-[#F4F5F4] px-3 py-3 text-[#232323] align-middle"
                            >
                              {content}
                            </td>
                          );
                        })}
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F8F9F7]">
                          <td colSpan={activeColumns.length + 1} className="px-4 py-3.5 sm:px-6">
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                                  Ambientación
                                </p>
                                <p className="mt-0.5 text-[#111111]">
                                  {ev.providersSummary?.ambientacion || '—'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                                  DJ / Música
                                </p>
                                <p className="mt-0.5 text-[#111111]">
                                  {ev.providersSummary?.dj || '—'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                                  Foto / Video
                                </p>
                                <p className="mt-0.5 text-[#111111]">
                                  {ev.providersSummary?.fotoVideo || '—'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                                  Otros proveedores
                                </p>
                                <p className="mt-0.5 text-[#111111]">
                                  {ev.providersSummary?.otros || '—'}
                                </p>
                              </div>
                            </div>
                            {showObservationsColumn && (
                              <div className="mt-3 border-t border-[#E4E6E3] pt-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                <div className="text-xs">
                                  <span className="font-semibold uppercase tracking-[0.06em] text-[10px] text-[#5A684C] mr-2">
                                    Observaciones:
                                  </span>
                                  <span className="text-[#232323]">
                                    {ev.observationsSummary || '—'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onOpenEvent(ev.id)}
                                  className="inline-flex shrink-0 items-center gap-1 self-start rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F1F3EE]"
                                >
                                  <span>Abrir ficha</span>
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
