import React, { useEffect, useState } from 'react';
import { Check, Eye, Lock, Plus, Trash2, Wine } from 'lucide-react';
import type { CateringBarOption, CateringSubfolder } from '../../types';

interface BarraSubfolderViewProps {
  enabled: boolean;
  isCouple: boolean;
  canEdit: boolean;
  subfolder: CateringSubfolder | null;
  onSaveExt: (
    eventVendorId: string,
    patch: { barNotes?: string; barOptions?: CateringBarOption[] }
  ) => Promise<void>;
}

export const BarraSubfolderView: React.FC<BarraSubfolderViewProps> = ({
  enabled,
  isCouple,
  canEdit,
  subfolder,
  onSaveExt,
}) => {
  const [notes, setNotes] = useState(subfolder?.barNotes || '');
  const [options, setOptions] = useState<CateringBarOption[]>(subfolder?.barOptions || []);
  const [newLabel, setNewLabel] = useState('');
  const [newQty, setNewQty] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setNotes(subfolder?.barNotes || '');
    setOptions(Array.isArray(subfolder?.barOptions) ? subfolder.barOptions : []);
  }, [subfolder?.eventVendorId, subfolder?.barNotes, subfolder?.barOptions]);

  const handleSave = async (nextNotes: string, nextOptions: CateringBarOption[]) => {
    if (!subfolder || !canEdit) return;
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      await onSaveExt(subfolder.eventVendorId, {
        barNotes: nextNotes,
        barOptions: nextOptions,
      });
      setSavedMsg('Guardado');
      window.setTimeout(() => setSavedMsg(''), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la información de Barra.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim() || !canEdit) return;
    const qtyNum = newQty.trim() ? Number(newQty) : undefined;
    if (qtyNum !== undefined && (!Number.isInteger(qtyNum) || qtyNum < 0)) {
      setError('La cantidad debe ser un número entero mayor o igual a 0.');
      return;
    }
    const next: CateringBarOption[] = [
      ...options,
      {
        id: `bar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: newLabel.trim(),
        ...(qtyNum !== undefined ? { quantity: qtyNum } : {}),
      },
    ];
    setOptions(next);
    setNewLabel('');
    setNewQty('');
    await handleSave(notes, next);
  };

  const handleRemoveOption = async (id: string) => {
    if (!canEdit) return;
    const next = options.filter((o) => o.id !== id);
    setOptions(next);
    await handleSave(notes, next);
  };

  if (!enabled || !subfolder) {
    return (
      <div className="rounded-2xl border border-[#E4E6E3] bg-white p-6 sm:p-8 text-center space-y-2.5">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#F4F5F4] text-[#727570]">
          <Lock className="h-5 w-5" />
        </div>
        <h3 className="text-base font-medium text-[#111111]">Barra inhabilitada</h3>
        <p className="mx-auto max-w-md text-xs text-[#525550] leading-relaxed">
          La subcarpeta de <strong>Barra</strong> (junto con <strong>Menú</strong>) se habilita
          automáticamente al contratar <strong>Madero</strong>, <strong>Meet</strong> o{' '}
          <strong>Pepi</strong>. Si cambiás de catering, los datos cargados previamente se
          conservan sin eliminarse.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-5">
      {/* Header matching Menú subfolder style */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4E6E3] pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-base font-medium text-[#111111]">
              <Wine className="h-4 w-4 text-[#5A684C]" />
              <span>Barra · {subfolder.vendorName}</span>
            </h3>
            {isCouple ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2.5 py-0.5 text-[10.5px] font-medium text-[#5A684C]">
                <Eye className="h-3 w-3" />
                <span>Solo lectura</span>
              </span>
            ) : subfolder.plannerConfirmed ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2.5 py-0.5 text-[10.5px] font-medium text-[#5A684C]">
                <Check className="h-3 w-3" />
                <span>Visible para los novios (solo lectura)</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E6DFC5] bg-[#FDF9EE] px-2.5 py-0.5 text-[10.5px] font-medium text-[#5C4E22]">
                <Lock className="h-3 w-3" />
                <span>Oculta para los novios</span>
              </span>
            )}
          </div>
          <p className="text-xs text-[#525550]">
            {isCouple
              ? 'Propuesta de barra vinculada al catering confirmado para tu evento.'
              : subfolder.plannerConfirmed
              ? 'Contratación confirmada. Los novios pueden consultar esta subcarpeta en modo lectura.'
              : 'Podés preparar notas y opciones ahora. Los novios verán esta información al confirmar la contratación.'}
          </p>
        </div>

        {(saving || savedMsg) && (
          <span className="text-xs font-medium text-[#5A684C]">
            {saving ? 'Guardando...' : savedMsg}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}

      {/* Honest pending content banner (per spec Item 12: never invent drinks/options) */}
      <div className="rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-4 py-3 text-xs text-[#5C4E22] leading-relaxed">
        <strong>Propuesta definitiva pendiente:</strong> el catálogo oficial de tragos y opciones de
        Barra de <strong>{subfolder.vendorName}</strong> se cargará apenas se reciba la propuesta
        definitiva del catering.
      </div>

      {/* Custom options list (starts empty unless planner adds real ones) */}
      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
          Opciones y requerimientos de barra ({options.length})
        </p>

        {options.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D2D6D0] bg-[#F8F9F7] px-4 py-5 text-center text-xs text-[#727570]">
            Todavía no hay opciones cargadas para {subfolder.vendorName}.
          </div>
        ) : (
          <ul className="divide-y divide-[#E4E6E3] overflow-hidden rounded-xl border border-[#E4E6E3]">
            {options.map((opt) => (
              <li
                key={opt.id}
                className="flex items-center justify-between gap-3 bg-white px-4 py-2.5 text-xs"
              >
                <span className="font-medium text-[#111111]">{opt.label}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {typeof opt.quantity === 'number' && (
                    <span className="tabular-nums text-[#525550]">Cant: {opt.quantity}</span>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveOption(opt.id)}
                      aria-label="Eliminar opción"
                      className="rounded-full p-1 text-[#727570] hover:bg-[#FDF2F1] hover:text-[#8F3D38]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <form onSubmit={handleAddOption} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Agregar requerimiento o nota de barra..."
              className="flex-1 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            />
            <input
              type="number"
              min={0}
              step={1}
              value={newQty}
              onChange={(e) => setNewQty(e.target.value)}
              placeholder="Cant. (opc.)"
              className="w-full sm:w-28 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs tabular-nums text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving || !newLabel.trim()}
              className="inline-flex items-center justify-center gap-1 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agregar</span>
            </button>
          </form>
        )}
      </div>

      {/* General notes */}
      <div className="space-y-2 border-t border-[#E4E6E3] pt-4">
        <label className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
          Observaciones de Barra
        </label>
        <textarea
          rows={3}
          disabled={!canEdit}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (canEdit && notes !== (subfolder.barNotes || '')) {
              void handleSave(notes, options);
            }
          }}
          placeholder={
            canEdit
              ? 'Anotaciones de horarios de servicio, logística, cristalería o acuerdos con el catering...'
              : 'Sin observaciones registradas.'
          }
          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2.5 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F8F9F7] disabled:text-[#525550]"
        />
        {canEdit && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(notes, options)}
              className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Guardar Barra'}
            </button>
          </div>
        )}
      </div>

      {subfolder.barUpdatedAt && (
        <p className="text-[10.5px] text-[#727570]">
          Última actualización: {subfolder.barUpdatedByName || 'Equipo'} ·{' '}
          {new Date(subfolder.barUpdatedAt).toLocaleString('es-AR', {
            timeZone: 'America/Argentina/Buenos_Aires',
            dateStyle: 'short',
            timeStyle: 'short',
          })}
        </p>
      )}
    </div>
  );
};
