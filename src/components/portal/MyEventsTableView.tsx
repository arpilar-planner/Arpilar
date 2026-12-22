import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Columns3,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { getEventVenueBadge } from '../../lib/venues';
import type { EventSummary, EventType, EventsTableColumnId } from '../../types';

interface ColumnDef {
  id: Exclude<EventsTableColumnId, 'clients'>;
  label: string;
  fullLabel: string;
  defaultVisible: boolean;
  sortable?: boolean;
  align?: 'left' | 'right' | 'center';
  widthClass?: string;
}

const EVENT_TYPE_LABELS: Record<EventType, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Corporativo',
  xv: '15 años',
  cumpleanos: 'Cumpleaños',
  personalizado: 'Otro',
};

const EVENT_TYPE_STYLES: Record<EventType, string> = {
  casamiento: 'bg-[#FAF1F1] text-[#804248] border-[#EED8D8]',
  corporativo: 'bg-[#EFF3F9] text-[#355178] border-[#D5E0EE]',
  xv: 'bg-[#F5EFFA] text-[#64417D] border-[#E3D5EE]',
  cumpleanos: 'bg-[#FCF6EB] text-[#85611D] border-[#EEDDBB]',
  personalizado: 'bg-[#F4F5F4] text-[#525550] border-[#E1E4DF]',
};

const ALL_COLUMNS: ColumnDef[] = [
  { id: 'name', label: 'Evento', fullLabel: 'Evento', defaultVisible: true, sortable: true, widthClass: 'w-[16%]' },
  { id: 'date', label: 'Fecha', fullLabel: 'Fecha', defaultVisible: true, sortable: true, widthClass: 'w-[9%]' },
  { id: 'eventType', label: 'Tipo', fullLabel: 'Tipo', defaultVisible: true, sortable: true, widthClass: 'w-[9%]' },
  { id: 'venue', label: 'Salón', fullLabel: 'Salón', defaultVisible: true, sortable: true, widthClass: 'w-[13%]' },
  { id: 'guests', label: 'Inv.', fullLabel: 'Invitados', defaultVisible: true, sortable: true, align: 'right', widthClass: 'w-[5%]' },
  { id: 'catering', label: 'Catering', fullLabel: 'Catering', defaultVisible: true, sortable: true, widthClass: 'w-[9%]' },
  { id: 'menuType', label: 'Menú', fullLabel: 'Tipo de menú', defaultVisible: true, sortable: true, widthClass: 'w-[7%]' },
  { id: 'ambientacion', label: 'Ambient.', fullLabel: 'Ambientación', defaultVisible: true, sortable: true, widthClass: 'w-[9%]' },
  { id: 'dj', label: 'DJ', fullLabel: 'DJ / música', defaultVisible: true, sortable: true, widthClass: 'w-[7%]' },
  { id: 'fotoVideo', label: 'Foto/Video', fullLabel: 'Foto / video', defaultVisible: true, sortable: true, widthClass: 'w-[8%]' },
  { id: 'otros', label: 'Otros', fullLabel: 'Otros', defaultVisible: false, sortable: true, widthClass: 'w-[8%]' },
  { id: 'status', label: 'Estado', fullLabel: 'Estado', defaultVisible: true, sortable: true, widthClass: 'w-[8%]' },
  { id: 'observations', label: 'Obs.', fullLabel: 'Observaciones', defaultVisible: false, sortable: false, widthClass: 'w-[14%]' },
];

const DEFAULT_VISIBLE: EventsTableColumnId[] = ALL_COLUMNS.filter((c) => c.defaultVisible).map(
  (c) => c.id
);

function normCmp(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function getDistinctClientsSubtitle(ev: EventSummary): string {
  const parts = [ev.partner1Name, ev.partner2Name].map((s) => (s || '').trim()).filter(Boolean);
  if (parts.length === 0) return '';
  const joined = parts.join(' & ');
  const nameNorm = normCmp(ev.name || '');
  const p1 = normCmp(parts[0] || '');
  const p2 = normCmp(parts[1] || '');
  // Omit redundant subtitle when event name already contains both partner names
  if (nameNorm && p1 && nameNorm.includes(p1) && (!p2 || nameNorm.includes(p2))) {
    return '';
  }
  return joined;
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

function formatCompactDate(iso: string): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const [datePart, timeRaw] = iso.split('T');
  const bits = (datePart || '').split('-');
  if (bits.length !== 3) return { date: iso, time: '' };
  const shortYear = bits[0].slice(-2);
  const date = `${bits[2]}/${bits[1]}/${shortYear}`;
  const time = timeRaw ? `${timeRaw.slice(0, 5)} hs` : '';
  return { date, time };
}

function getCellRaw(ev: EventSummary, col: EventsTableColumnId): string {
  switch (col) {
    case 'name':
      return ev.name || '';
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
      return (
        ev.cateringSummary?.menuType ||
        (ev.eventFormat === 'formal' ? 'Formal' : ev.eventFormat === 'coctel' ? 'Cocktail' : '')
      );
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
  statusFilter: 'en_proceso' | 'finalizado';
  onOpenEvent: (eventId: string) => void;
  showObservationsColumn?: boolean;
}> = ({ events, searchQuery, statusFilter, onOpenEvent, showObservationsColumn = true }) => {
  const availableColumns = useMemo(
    () => (showObservationsColumn ? ALL_COLUMNS : ALL_COLUMNS.filter((c) => c.id !== 'observations')),
    [showObservationsColumn]
  );

  const [visibleCols, setVisibleCols] = useState<EventsTableColumnId[]>(DEFAULT_VISIBLE);
  const [colsOpen, setColsOpen] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [sortCol, setSortCol] = useState<EventsTableColumnId>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    apiFetch<{ eventsTableColumns?: EventsTableColumnId[] }>('/api/user/preferences')
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.eventsTableColumns) && res.eventsTableColumns.length > 0) {
          const valid = res.eventsTableColumns.filter(
            (id) => id !== 'clients' && availableColumns.some((c) => c.id === id)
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

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = events.filter((ev) => {
      if (ev.status !== statusFilter) return false;
      if (q) {
        const hay = `${ev.name} ${ev.code} ${ev.partner1Name || ''} ${ev.partner2Name || ''} ${getVenueLabel(ev)} ${ev.cateringSummary?.names || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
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
  }, [events, searchQuery, statusFilter, sortCol, sortDir]);

  const activeColumns = useMemo(
    () => availableColumns.filter((c) => visibleCols.includes(c.id)),
    [availableColumns, visibleCols]
  );

  const handleSort = (colId: EventsTableColumnId) => {
    if (sortCol === colId) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colId);
      setSortDir('asc');
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Slim header strip with count + column picker */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <p className="text-xs text-[#525550] tabular-nums">
          {filteredAndSorted.length}{' '}
          {filteredAndSorted.length === 1 ? 'evento' : 'eventos'}{' '}
          {statusFilter === 'en_proceso' ? 'en proceso' : 'finalizados'}
        </p>

        <div className="relative">
          <button
            type="button"
            onClick={() => setColsOpen((v) => !v)}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-2.5 text-[11px] font-medium text-[#232323] hover:bg-[#F4F5F4] transition-colors"
          >
            <Columns3 className="h-3.5 w-3.5 text-[#6F7E60]" />
            <span>Columnas ({activeColumns.length})</span>
          </button>

          {colsOpen && (
            <div className="absolute right-0 top-8 z-30 w-56 rounded-xl border border-[#D2D6D0] bg-white p-3 shadow-lg">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#525550]">
                  Columnas visibles
                </span>
                {savingPrefs && (
                  <span className="text-[10px] text-[#5A684C]">Guardando...</span>
                )}
              </div>
              <div className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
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
                      <span className="truncate">{col.fullLabel}</span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-2.5 flex items-center justify-between border-t border-[#E4E6E3] pt-2">
                <button
                  type="button"
                  onClick={() =>
                    persistVisibleCols(
                      DEFAULT_VISIBLE.filter((id) => availableColumns.some((c) => c.id === id))
                    )
                  }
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

      {/* Single-header clean table */}
      <div className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_3px_rgba(17,17,17,0.03)]">
        {filteredAndSorted.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-[#525550]">
            {searchQuery.trim()
              ? 'No hay eventos que coincidan con la búsqueda.'
              : statusFilter === 'en_proceso'
                ? 'No tenés eventos en proceso.'
                : 'Todavía no tenés eventos finalizados.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-[11.5px]">
              <thead>
                <tr className="border-b border-[#DFE4DA] bg-[#F2F4EF]">
                  <th className="w-8 px-1.5 py-2.5" aria-label="Detalle desplegable" />
                  {activeColumns.map((col) => {
                    const isSorted = sortCol === col.id;
                    const alignClass =
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    return (
                      <th
                        key={col.id}
                        title={col.fullLabel}
                        className={`px-2 py-2.5 text-[11px] font-semibold tracking-[0.01em] text-[#45503A] whitespace-nowrap ${alignClass} ${col.widthClass || ''}`}
                      >
                        {col.sortable ? (
                          <button
                            type="button"
                            onClick={() => handleSort(col.id)}
                            className={`inline-flex items-center gap-0.5 hover:text-[#111111] transition-colors ${
                              col.align === 'right' ? 'justify-end' : ''
                            }`}
                          >
                            <span>{col.label}</span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-[#5A684C]" />
                              ) : (
                                <ArrowDown className="h-3 w-3 text-[#5A684C]" />
                              )
                            ) : (
                              <ArrowUpDown className="h-2.5 w-2.5 opacity-35" />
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
              <tbody className="divide-y divide-[#ECEEEB]">
                {filteredAndSorted.map((ev, rowIdx) => {
                  const isExpanded = Boolean(expandedIds[ev.id]);
                  const clientsSub = getDistinctClientsSubtitle(ev);
                  const guestsVal = getGuestsValue(ev);
                  const compactDt = formatCompactDate(ev.startAt);
                  const venueBadge = getEventVenueBadge(
                    ev.venueName,
                    ev.venueArea,
                    ev.venueColor
                  );
                  const shortVenueLabel = venueBadge.fullLabel
                    .replace('Espacio Mendoza · ', '')
                    .replace('Finca Madero · ', '')
                    .replace('Posada Espacio Mendoza', 'Posada');
                  const typeStyle =
                    EVENT_TYPE_STYLES[ev.eventType] || EVENT_TYPE_STYLES.personalizado;
                  const menuType =
                    ev.cateringSummary?.menuType ||
                    (ev.eventFormat === 'formal'
                      ? 'Formal'
                      : ev.eventFormat === 'coctel'
                        ? 'Cocktail'
                        : '');

                  return (
                    <React.Fragment key={ev.id}>
                      <tr
                        onClick={() => onOpenEvent(ev.id)}
                        className={`cursor-pointer transition-colors hover:bg-[#EEF2EA]/70 ${
                          rowIdx % 2 === 1 ? 'bg-[#FAFBFA]' : 'bg-white'
                        }`}
                      >
                        <td
                          className="px-1.5 py-2.5 text-center align-middle"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedIds((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }));
                          }}
                        >
                          <button
                            type="button"
                            aria-label={
                              isExpanded
                                ? 'Ocultar proveedores y observaciones'
                                : 'Desplegar proveedores y observaciones'
                            }
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
                              isExpanded
                                ? 'border-[#6F7E60] bg-[#F1F3EE] text-[#45503A]'
                                : 'border-[#E0E4DD] bg-white text-[#646960] hover:border-[#6F7E60] hover:text-[#111111]'
                            }`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>

                        {activeColumns.map((col) => {
                          let content: React.ReactNode = (
                            <span className="text-[#B5BAB2]">—</span>
                          );
                          const alignClass =
                            col.align === 'right'
                              ? 'text-right'
                              : col.align === 'center'
                                ? 'text-center'
                                : 'text-left';

                          switch (col.id) {
                            case 'name':
                              content = (
                                <div className="min-w-0 leading-tight">
                                  <div className="flex items-baseline gap-1.5 flex-wrap">
                                    <span className="font-medium text-[#111111] break-words">
                                      {ev.name || '—'}
                                    </span>
                                    <span className="text-[10px] font-normal text-[#7B8077] tabular-nums shrink-0">
                                      #{ev.code}
                                    </span>
                                  </div>
                                  {clientsSub && (
                                    <p className="mt-0.5 text-[10.5px] text-[#6E736B] truncate max-w-[190px]">
                                      {clientsSub}
                                    </p>
                                  )}
                                </div>
                              );
                              break;
                            case 'date':
                              content = compactDt.date ? (
                                <div className="tabular-nums leading-tight whitespace-nowrap">
                                  <div className="font-medium text-[#1E201C]">{compactDt.date}</div>
                                  {compactDt.time && (
                                    <div className="mt-0.5 text-[10px] text-[#72776E]">
                                      {compactDt.time}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'eventType':
                              content = (
                                <span
                                  className={`inline-block rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${typeStyle}`}
                                >
                                  {getTypeLabel(ev) || '—'}
                                </span>
                              );
                              break;
                            case 'venue':
                              content = ev.venueName || ev.venueArea ? (
                                <div
                                  className="flex items-center gap-1.5 min-w-0"
                                  title={venueBadge.fullLabel}
                                >
                                  <span
                                    className="inline-flex h-5 min-w-[26px] shrink-0 items-center justify-center rounded px-1 text-[9px] font-semibold tracking-[0.02em] text-white shadow-sm"
                                    style={{ backgroundColor: venueBadge.color }}
                                  >
                                    {venueBadge.code}
                                  </span>
                                  <span className="text-[#232622] leading-tight break-words">
                                    {shortVenueLabel}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'guests':
                              content =
                                guestsVal > 0 ? (
                                  <span className="tabular-nums font-semibold text-[#111111]">
                                    {guestsVal}
                                  </span>
                                ) : (
                                  <span className="text-[#B5BAB2]">—</span>
                                );
                              break;
                            case 'catering':
                              content = ev.cateringSummary?.names ? (
                                <span className="text-[#232622] leading-tight break-words">
                                  {ev.cateringSummary.names}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'menuType':
                              content = menuType ? (
                                <span
                                  className={`inline-block rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                                    /cocktail|c[oó]ctel/i.test(menuType)
                                      ? 'border-[#D3E2CD] bg-[#EEF4EC] text-[#415C38]'
                                      : 'border-[#E6DDD0] bg-[#F7F3EC] text-[#665339]'
                                  }`}
                                >
                                  {menuType}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'ambientacion':
                              content = ev.providersSummary?.ambientacion ? (
                                <span className="text-[#232622] leading-tight break-words">
                                  {ev.providersSummary.ambientacion}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'dj':
                              content = ev.providersSummary?.dj ? (
                                <span className="text-[#232622] leading-tight break-words">
                                  {ev.providersSummary.dj}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'fotoVideo':
                              content = ev.providersSummary?.fotoVideo ? (
                                <span className="text-[#232622] leading-tight break-words">
                                  {ev.providersSummary.fotoVideo}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'otros':
                              content = ev.providersSummary?.otros ? (
                                <span className="text-[#232622] leading-tight break-words">
                                  {ev.providersSummary.otros}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                            case 'status':
                              content = (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                                    ev.status === 'finalizado'
                                      ? 'border-[#DCDFE0] bg-[#F4F5F6] text-[#525550]'
                                      : 'border-[#CFD9C5] bg-[#EEF3E8] text-[#455635]'
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      ev.status === 'finalizado' ? 'bg-[#8E9390]' : 'bg-[#6F7E60]'
                                    }`}
                                  />
                                  {ev.status === 'finalizado' ? 'Finalizado' : 'En proceso'}
                                </span>
                              );
                              break;
                            case 'observations':
                              content = ev.observationsSummary ? (
                                <span className="line-clamp-2 max-w-[200px] text-[#232622] leading-snug">
                                  {ev.observationsSummary}
                                </span>
                              ) : (
                                <span className="text-[#B5BAB2]">—</span>
                              );
                              break;
                          }

                          return (
                            <td key={col.id} className={`px-2 py-2.5 align-middle ${alignClass}`}>
                              {content}
                            </td>
                          );
                        })}
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F6F8F4]">
                          <td colSpan={activeColumns.length + 1} className="px-4 py-3.5 sm:px-5">
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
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
                            <div className="mt-3 border-t border-[#E0E5DA] pt-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                              {showObservationsColumn ? (
                                <div className="text-xs">
                                  <span className="font-semibold uppercase tracking-[0.06em] text-[10px] text-[#5A684C] mr-2">
                                    Observaciones:
                                  </span>
                                  <span className="text-[#232323]">
                                    {ev.observationsSummary || '—'}
                                  </span>
                                </div>
                              ) : (
                                <div />
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenEvent(ev.id)}
                                className="inline-flex shrink-0 items-center gap-1 self-start rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F1F3EE]"
                              >
                                <span>Abrir ficha</span>
                                <ExternalLink className="h-3 w-3" />
                              </button>
                            </div>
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
