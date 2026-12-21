import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  Minus,
  Plus,
  Redo2,
  RotateCw,
  Trash2,
  Undo2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { EventLayoutPlan, LayoutFurnitureCategory, LayoutPlanItem } from '../../types';

interface FurnitureDef {
  id: string;
  category: LayoutFurnitureCategory;
  label: string;
  width: number;
  height: number;
}

const CATEGORY_LABELS: Record<LayoutFurnitureCategory, string> = {
  mesas: 'Mesas',
  sillas: 'Sillas',
  living: 'Living',
  barras: 'Barras',
  pista: 'Pista',
  ceremonia: 'Ceremonia',
  escenario: 'Escenario',
  otros: 'Otros',
};

/** Schematic placeholder library — official real-scale venue drawings pending */
const FURNITURE_LIBRARY: FurnitureDef[] = [
  { id: 'mesa_redonda', category: 'mesas', label: 'Mesa redonda', width: 72, height: 72 },
  { id: 'mesa_rect', category: 'mesas', label: 'Mesa rectangular', width: 110, height: 48 },
  { id: 'mesa_principal', category: 'mesas', label: 'Mesa principal', width: 140, height: 44 },
  { id: 'silla', category: 'sillas', label: 'Silla', width: 24, height: 24 },
  { id: 'living_sillon', category: 'living', label: 'Sillón living', width: 68, height: 34 },
  { id: 'living_mesa', category: 'living', label: 'Mesa baja', width: 46, height: 32 },
  { id: 'barra_rect', category: 'barras', label: 'Barra', width: 120, height: 36 },
  { id: 'pista', category: 'pista', label: 'Pista', width: 180, height: 140 },
  { id: 'altar', category: 'ceremonia', label: 'Altar / arco', width: 90, height: 32 },
  { id: 'escenario', category: 'escenario', label: 'Escenario / DJ', width: 130, height: 52 },
];

const PLACEHOLDER_TEMPLATES = [
  {
    id: 'croquis_pendiente_general',
    name: 'Lienzo general (escala pendiente)',
    subtitle: 'Sin dimensiones reales cargadas todavía',
  },
];

function renderTopDownSvg(furnitureId: string, w: number, h: number, selected = false) {
  const stroke = selected ? '#5A684C' : '#6F7E60';
  const fill = selected ? '#E9EFE2' : '#F8F9F7';

  if (furnitureId === 'mesa_redonda') {
    return (
      <svg viewBox="0 0 80 80" width={w} height={h} className="pointer-events-none block">
        <circle cx="40" cy="40" r="34" fill={fill} stroke={stroke} strokeWidth="2.2" />
        <circle cx="40" cy="40" r="26" fill="none" stroke={stroke} strokeWidth="0.9" strokeDasharray="3 3" />
      </svg>
    );
  }
  if (furnitureId === 'silla') {
    return (
      <svg viewBox="0 0 32 32" width={w} height={h} className="pointer-events-none block">
        <rect x="4" y="4" width="24" height="24" rx="4" fill={fill} stroke={stroke} strokeWidth="2" />
        <line x1="4" y1="10" x2="28" y2="10" stroke={stroke} strokeWidth="2.5" />
      </svg>
    );
  }
  if (furnitureId === 'pista') {
    return (
      <svg viewBox="0 0 180 140" width={w} height={h} className="pointer-events-none block">
        <rect x="2" y="2" width="176" height="136" rx="6" fill="#F4F5F4" stroke={stroke} strokeWidth="2" strokeDasharray="6 4" />
        <line x1="2" y1="70" x2="178" y2="70" stroke="#D2D6D0" strokeWidth="1" />
        <line x1="90" y1="2" x2="90" y2="138" stroke="#D2D6D0" strokeWidth="1" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 50" width={w} height={h} preserveAspectRatio="none" className="pointer-events-none block">
      <rect x="2" y="2" width="116" height="46" rx="5" fill={fill} stroke={stroke} strokeWidth="2.2" />
    </svg>
  );
}

export const LayoutEditor: React.FC<{
  eventId: string;
  venueName: string;
  canEdit: boolean;
}> = ({ eventId, venueName, canEdit }) => {
  const [plan, setPlan] = useState<EventLayoutPlan | null>(null);
  const [items, setItems] = useState<LayoutPlanItem[]>([]);
  const [history, setHistory] = useState<LayoutPlanItem[][]>([]);
  const [future, setFuture] = useState<LayoutPlanItem[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [zoom, setZoom] = useState(0.9);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const canvasRef = useRef<HTMLDivElement>(null);
  const rowVersionRef = useRef(0);
  const draggingRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<EventLayoutPlan>(`/api/events/${eventId}/layout-plan`)
      .then((res) => {
        if (!active) return;
        setPlan(res);
        setItems(Array.isArray(res.items) ? res.items : []);
        rowVersionRef.current = res.rowVersion || 0;
        if (res.templateId) setEditorOpen(true);
      })
      .catch(() => {
        if (active) setError('No se pudo cargar la distribución del salón.');
      });
    return () => {
      active = false;
    };
  }, [eventId]);

  const scheduleAutoSave = useCallback(
    (nextItems: LayoutPlanItem[], templateId = plan?.templateId || PLACEHOLDER_TEMPLATES[0].id, templateName = plan?.templateName || PLACEHOLDER_TEMPLATES[0].name) => {
      if (!canEdit) return;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(async () => {
        setSaving(true);
        setError('');
        try {
          const saved = await apiFetch<EventLayoutPlan>(`/api/events/${eventId}/layout-plan`, {
            method: 'PUT',
            body: JSON.stringify({
              templateId,
              templateName,
              canvasWidth: 1000,
              canvasHeight: 620,
              items: nextItems,
              rowVersion: rowVersionRef.current,
            }),
          });
          rowVersionRef.current = saved.rowVersion;
          setPlan(saved);
          setSavedMsg('Guardado');
          window.setTimeout(() => setSavedMsg(''), 1800);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'No se pudo guardar el layout.');
        } finally {
          setSaving(false);
        }
      }, 350);
    },
    [canEdit, eventId, plan?.templateId, plan?.templateName]
  );

  const commitItems = (next: LayoutPlanItem[], recordHistory = true) => {
    if (recordHistory) {
      setHistory((h) => [...h.slice(-24), items]);
      setFuture([]);
    }
    setItems(next);
    scheduleAutoSave(next);
  };

  const addFurniture = (def: FurnitureDef, dropX?: number, dropY?: number) => {
    if (!canEdit) return;
    const x = dropX !== undefined ? Math.max(0, Math.min(960, dropX - def.width / 2)) : 180 + (items.length % 6) * 26;
    const y = dropY !== undefined ? Math.max(0, Math.min(580, dropY - def.height / 2)) : 140 + (items.length % 5) * 26;
    const newItem: LayoutPlanItem = {
      id: `lp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      furnitureId: def.id,
      category: def.category,
      label: def.label,
      x: Math.round(x),
      y: Math.round(y),
      width: def.width,
      height: def.height,
      rotation: 0,
    };
    const next = [...items, newItem];
    setSelectedId(newItem.id);
    commitItems(next);
  };

  const handleRotateSelected = () => {
    if (!canEdit || !selectedId) return;
    commitItems(
      items.map((it) => (it.id === selectedId ? { ...it, rotation: (it.rotation + 45) % 360 } : it))
    );
  };

  const handleDuplicateSelected = () => {
    if (!canEdit || !selectedId) return;
    const src = items.find((it) => it.id === selectedId);
    if (!src) return;
    const dup: LayoutPlanItem = {
      ...src,
      id: `lp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      x: Math.min(920, src.x + 24),
      y: Math.min(540, src.y + 24),
    };
    setSelectedId(dup.id);
    commitItems([...items, dup]);
  };

  const handleDeleteSelected = () => {
    if (!canEdit || !selectedId) return;
    setSelectedId(null);
    commitItems(items.filter((it) => it.id !== selectedId));
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [items, ...f]);
    setItems(prev);
    scheduleAutoSave(prev);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, items]);
    setItems(next);
    scheduleAutoSave(next);
  };

  const handlePointerDownItem = (e: React.PointerEvent, item: LayoutPlanItem) => {
    if (!canEdit || previewMode) return;
    e.stopPropagation();
    setSelectedId(item.id);
    draggingRef.current = {
      id: item.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: item.x,
      origY: item.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMoveItem = (e: React.PointerEvent) => {
    const drag = draggingRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / zoom;
    const dy = (e.clientY - drag.startY) / zoom;
    setItems((prev) =>
      prev.map((it) =>
        it.id === drag.id
          ? {
              ...it,
              x: Math.round(Math.max(0, Math.min(960, drag.origX + dx))),
              y: Math.round(Math.max(0, Math.min(580, drag.origY + dy))),
            }
          : it
      )
    );
  };

  const handlePointerUpItem = () => {
    if (!draggingRef.current) return;
    draggingRef.current = null;
    commitItems(items, true);
  };

  const handleDropOnCanvas = (e: React.DragEvent) => {
    e.preventDefault();
    if (!canEdit || previewMode) return;
    const fid = e.dataTransfer.getData('text/plain');
    const def = FURNITURE_LIBRARY.find((f) => f.id === fid);
    if (!def || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const dropX = (e.clientX - rect.left) / zoom;
    const dropY = (e.clientY - rect.top) / zoom;
    addFurniture(def, dropX, dropY);
  };

  const groupedLibrary = Object.entries(CATEGORY_LABELS)
    .map(([cat, label]) => ({
      cat: cat as LayoutFurnitureCategory,
      label,
      items: FURNITURE_LIBRARY.filter((f) => f.category === cat),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-4">
      {/* Honest material pending banner (Item 10: never invent real venue floor plans or dimensions) */}
      <div className="rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-4 py-3 text-xs text-[#5C4E22] leading-relaxed">
        <strong>Material pendiente:</strong> todavía faltan los croquis oficiales de{' '}
        <strong>{venueName || 'cada salón'}</strong>, los dibujos definitivos del mobiliario y las
        medidas reales. Este editor 2D ya permite ubicar y guardar piezas esquemáticas; la escala
        real se validará al recibir esos archivos.
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}

      {/* Template Gallery */}
      {!editorOpen && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {PLACEHOLDER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setEditorOpen(true);
                if (canEdit && !plan?.templateId) {
                  scheduleAutoSave(items, tpl.id, tpl.name);
                }
              }}
              className="group overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white text-left transition hover:border-[#6F7E60]"
            >
              <div className="flex h-36 items-center justify-center border-b border-[#E4E6E3] bg-[#F8F9F7]">
                <span className="rounded-full border border-dashed border-[#B8BEB4] bg-white px-3 py-1 text-[11px] font-medium text-[#727570]">
                  Croquis pendiente
                </span>
              </div>
              <div className="p-4 space-y-0.5">
                <p className="text-sm font-medium text-[#111111]">{tpl.name}</p>
                <p className="text-[11px] text-[#727570]">{tpl.subtitle}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 2D Editor */}
      {editorOpen && (
        <div className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)]">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] bg-[#F8F9F7] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  previewMode
                    ? 'border-[#5A684C] bg-[#F1F3EE] text-[#5A684C]'
                    : 'border-[#D2D6D0] bg-white text-[#111111] hover:bg-[#F4F5F4]'
                }`}
              >
                {previewMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{previewMode ? 'Salir de vista previa' : 'Vista previa'}</span>
              </button>

              {!previewMode && canEdit && (
                <>
                  <button
                    type="button"
                    disabled={history.length === 0}
                    onClick={handleUndo}
                    title="Deshacer"
                    className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#232323] hover:bg-[#F4F5F4] disabled:opacity-35"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={future.length === 0}
                    onClick={handleRedo}
                    title="Rehacer"
                    className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#232323] hover:bg-[#F4F5F4] disabled:opacity-35"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                  </button>
                  {selectedId && (
                    <div className="ml-1 flex items-center gap-1 border-l border-[#D2D6D0] pl-2">
                      <button
                        type="button"
                        onClick={handleRotateSelected}
                        title="Rotar 45°"
                        className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#232323] hover:bg-[#F4F5F4]"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleDuplicateSelected}
                        title="Duplicar"
                        className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#232323] hover:bg-[#F4F5F4]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        title="Eliminar pieza"
                        className="rounded-full border border-[#E5C6C3] bg-white p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {(saving || savedMsg) && (
                <span className="text-[11px] font-medium text-[#5A684C]">
                  {saving ? 'Guardando...' : savedMsg}
                </span>
              )}
              <div className="flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-1.5 py-0.5 text-[11px] tabular-nums">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))}
                  aria-label="Alejar"
                  className="p-0.5 hover:text-[#5A684C]"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[36px] text-center">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.1) * 10) / 10))}
                  aria-label="Acercar"
                  className="p-0.5 hover:text-[#5A684C]"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col md:flex-row min-h-[480px]">
            {/* Left Furniture Library */}
            {!previewMode && (
              <aside className="w-full md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-[#E4E6E3] bg-[#F8F9F7] p-3 space-y-3 overflow-y-auto max-h-[260px] md:max-h-[580px]">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#525550]">
                  Mobiliario ({canEdit ? 'arrastrá o clic' : 'solo lectura'})
                </p>
                {groupedLibrary.map((group) => (
                  <div key={group.cat} className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#5A684C]">
                      {group.label}
                    </p>
                    <div className="grid grid-cols-2 md:grid-cols-1 gap-1.5">
                      {group.items.map((def) => (
                        <button
                          key={def.id}
                          type="button"
                          draggable={canEdit}
                          disabled={!canEdit}
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', def.id);
                          }}
                          onClick={() => addFurniture(def)}
                          className="flex items-center gap-2 rounded-xl border border-[#E4E6E3] bg-white px-2.5 py-2 text-left text-[11px] font-medium text-[#111111] transition hover:border-[#6F7E60] disabled:opacity-50"
                        >
                          <div className="flex h-6 w-8 shrink-0 items-center justify-center">
                            {renderTopDownSvg(def.id, Math.min(28, def.width * 0.25), Math.min(22, def.height * 0.25))}
                          </div>
                          <span className="truncate">{def.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </aside>
            )}

            {/* Center/Right 2D Canvas */}
            <div
              className="flex-1 overflow-auto bg-[#F1F3EE]/50 p-4 flex items-start justify-start"
              onClick={() => setSelectedId(null)}
            >
              <div
                ref={canvasRef}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDropOnCanvas}
                style={{
                  width: 1000 * zoom,
                  height: 620 * zoom,
                }}
                className="relative shrink-0 rounded-xl border border-[#D2D6D0] bg-white shadow-sm overflow-hidden"
              >
                <div
                  style={{
                    width: 1000,
                    height: 620,
                    transform: `scale(${zoom})`,
                    transformOrigin: 'top left',
                    backgroundImage:
                      'linear-gradient(to right, #F1F3EE 1px, transparent 1px), linear-gradient(to bottom, #F1F3EE 1px, transparent 1px)',
                    backgroundSize: '40px 40px',
                  }}
                  className="relative"
                >
                  {items.map((item) => {
                    const isSel = !previewMode && selectedId === item.id;
                    return (
                      <div
                        key={item.id}
                        onPointerDown={(e) => handlePointerDownItem(e, item)}
                        onPointerMove={handlePointerMoveItem}
                        onPointerUp={handlePointerUpItem}
                        style={{
                          left: item.x,
                          top: item.y,
                          width: item.width,
                          height: item.height,
                          transform: `rotate(${item.rotation}deg)`,
                        }}
                        className={`absolute flex select-none items-center justify-center ${
                          canEdit && !previewMode ? 'cursor-move' : 'cursor-default'
                        } ${isSel ? 'z-20 ring-2 ring-[#5A684C] ring-offset-2 rounded' : 'z-10'}`}
                      >
                        {renderTopDownSvg(item.furnitureId, item.width, item.height, isSel)}
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center px-1 text-center text-[9px] font-medium text-[#232323] leading-tight">
                          {item.label}
                        </span>
                      </div>
                    );
                  })}

                  {items.length === 0 && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#727570]">
                      {canEdit
                        ? 'Arrastrá o hacé clic en una pieza de la izquierda para empezar a armar el plano.'
                        : 'Todavía no hay mobiliario ubicado en este plano.'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
