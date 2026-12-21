import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';

export interface TimingRowItem {
  id: string;
  eventId: string;
  startTime: string;
  endTime: string;
  title: string;
  responsible: string;
  notes: string;
  rowVersion?: number;
  updatedAt?: string;
}

const AutoGrowTextarea: React.FC<{
  value: string;
  disabled: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  className?: string;
}> = ({ value, disabled, placeholder, onChange, onBlur, className = '' }) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(36, el.scrollHeight)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      className={`resize-none overflow-hidden ${className}`}
    />
  );
};

export const TimingEditor: React.FC<{
  eventId: string;
  canEdit: boolean;
  initialItems: TimingRowItem[];
  onChanged?: () => Promise<void>;
}> = ({ eventId, canEdit, initialItems, onChanged }) => {
  const [rows, setRows] = useState<TimingRowItem[]>(initialItems);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setRows(initialItems);
  }, [initialItems]);

  const flashSaved = (msg = 'Guardado') => {
    setSavedMsg(msg);
    window.setTimeout(() => setSavedMsg(''), 1800);
  };

  const persistRow = useCallback(
    async (item: TimingRowItem) => {
      if (!canEdit) return;
      if (!item.startTime.trim() || !item.title.trim()) {
        setError('Completá el horario y la actividad para guardar la fila.');
        return;
      }
      setSavingId(item.id);
      setError('');
      try {
        const res = await apiFetch<{ ok: boolean; rowVersion?: number }>(
          `/api/events/${eventId}/schedule/${item.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              startTime: item.startTime.trim(),
              endTime: item.endTime || '',
              title: item.title.trim(),
              responsible: item.responsible || '',
              notes: item.notes || '',
              rowVersion: item.rowVersion,
            }),
          }
        );
        setRows((prev) =>
          prev.map((r) =>
            r.id === item.id ? { ...r, rowVersion: res.rowVersion ?? (r.rowVersion || 1) + 1 } : r
          )
        );
        flashSaved();
        if (onChanged) await onChanged();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo guardar la actividad.');
      } finally {
        setSavingId(null);
      }
    },
    [canEdit, eventId, onChanged]
  );

  const handleAddRow = async () => {
    if (!canEdit || adding) return;
    setAdding(true);
    setError('');
    try {
      const created = await apiFetch<{ id: string; rowVersion?: number }>(
        `/api/events/${eventId}/schedule`,
        {
          method: 'POST',
          body: JSON.stringify({
            startTime: '19:00',
            title: 'Nueva actividad',
            notes: '',
          }),
        }
      );
      const nextItem: TimingRowItem = {
        id: created.id,
        eventId,
        startTime: '19:00',
        endTime: '',
        title: 'Nueva actividad',
        responsible: '',
        notes: '',
        rowVersion: created.rowVersion ?? 1,
      };
      const nextRows = [...rows, nextItem];
      setRows(nextRows);
      await apiFetch(`/api/events/${eventId}/schedule/order`, {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: nextRows.map((r) => r.id) }),
      });
      flashSaved('Actividad agregada');
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar la actividad.');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || !window.confirm('¿Querés eliminar esta actividad del timing?')) return;
    setSavingId(id);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/schedule/${id}`, { method: 'DELETE' });
      const nextRows = rows.filter((r) => r.id !== id);
      setRows(nextRows);
      flashSaved('Actividad eliminada');
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la actividad.');
    } finally {
      setSavingId(null);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    if (!canEdit) return;
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const nextRows = [...rows];
    const [moved] = nextRows.splice(index, 1);
    nextRows.splice(target, 0, moved);
    setRows(nextRows);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/schedule/order`, {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: nextRows.map((r) => r.id) }),
      });
      flashSaved('Orden guardado');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el orden.');
      setRows(rows);
    }
  };

  const updateLocal = (id: string, patch: Partial<TimingRowItem>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  return (
    <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] pb-3.5">
        <div>
          <h3 className="text-base font-medium text-[#111111]">Timing del evento</h3>
          <p className="text-xs text-[#525550]">
            Cronograma editable en formato 24 horas. El orden y cada cambio se guardan por evento.
          </p>
        </div>
        {(savingId || savedMsg) && (
          <span className="text-xs font-medium text-[#5A684C]">
            {savingId ? 'Guardando...' : savedMsg}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-[#E4E6E3]">
        <table className="w-full border-collapse text-left text-xs min-w-[640px]">
          <thead>
            <tr className="border-b border-[#E4E6E3] bg-[#F8F9F7] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
              <th className="w-[125px] px-3 py-2.5 border-r border-[#E4E6E3]">Horario</th>
              <th className="w-[220px] px-3 py-2.5 border-r border-[#E4E6E3]">Actividad</th>
              <th className="px-3 py-2.5">Detalle</th>
              {canEdit && <th className="w-[96px] px-2 py-2.5 border-l border-[#E4E6E3] text-center">Orden</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E6E3]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 4 : 3} className="px-4 py-8 text-center text-xs text-[#727570]">
                  Todavía no hay actividades en el cronograma.
                </td>
              </tr>
            ) : (
              rows.map((item, idx) => (
                <tr key={item.id} className="bg-white align-top hover:bg-[#F8F9F7]/50">
                  <td className="border-r border-[#E4E6E3] px-2.5 py-2">
                    <input
                      type="time"
                      disabled={!canEdit}
                      value={item.startTime}
                      onChange={(e) => updateLocal(item.id, { startTime: e.target.value })}
                      onBlur={() => void persistRow(item)}
                      className="h-9 w-full rounded-lg border border-transparent bg-transparent px-2 text-xs font-medium tabular-nums text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-90"
                    />
                  </td>
                  <td className="border-r border-[#E4E6E3] px-2.5 py-2">
                    <AutoGrowTextarea
                      value={item.title}
                      disabled={!canEdit}
                      placeholder="Ej. Recepción"
                      onChange={(v) => updateLocal(item.id, { title: v })}
                      onBlur={() => void persistRow(item)}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-2 text-xs font-medium text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-90"
                    />
                  </td>
                  <td className="px-2.5 py-2">
                    <AutoGrowTextarea
                      value={item.notes}
                      disabled={!canEdit}
                      placeholder="Detalle o indicaciones..."
                      onChange={(v) => updateLocal(item.id, { notes: v })}
                      onBlur={() => void persistRow(item)}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-2 text-xs text-[#232323] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-90"
                    />
                  </td>
                  {canEdit && (
                    <td className="border-l border-[#E4E6E3] px-2 py-2.5">
                      <div className="flex items-center justify-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => void handleMove(idx, -1)}
                          aria-label="Subir actividad"
                          className="rounded p-1 text-[#525550] hover:bg-[#F1F3EE] hover:text-[#111111] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === rows.length - 1}
                          onClick={() => void handleMove(idx, 1)}
                          aria-label="Bajar actividad"
                          className="rounded p-1 text-[#525550] hover:bg-[#F1F3EE] hover:text-[#111111] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          aria-label="Eliminar actividad"
                          className="rounded p-1 text-[#727570] hover:bg-[#FDF2F1] hover:text-[#8F3D38]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <div>
          <button
            type="button"
            disabled={adding}
            onClick={() => void handleAddRow()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:border-[#6F7E60] hover:bg-[#F1F3EE] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-[#5A684C]" />
            <span>{adding ? 'Agregando...' : '+ Agregar actividad'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
