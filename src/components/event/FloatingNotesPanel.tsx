import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  GripHorizontal,
  Maximize2,
  Minimize2,
  Minus,
  StickyNote,
  X,
} from 'lucide-react';
import type { SharedNote, UserRole } from '../../types';
import { NotesTab } from './NotesTasksCalendarTabs';

interface PanelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const STORAGE_KEY = 'arpilar_notes_panel_bounds_v3';
const MIN_WIDTH = 300;
const MIN_HEIGHT = 260;
const EDGE_MARGIN = 12;

function getDefaultBounds(): PanelBounds {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  if (vw < 640) {
    const width = Math.max(280, vw - 24);
    const height = Math.max(340, Math.min(540, vh - 120));
    return {
      x: 12,
      y: Math.max(64, vh - height - 80),
      width,
      height,
    };
  }

  const width = Math.min(410, Math.max(340, Math.round(vw * 0.3)));
  const height = Math.min(600, Math.max(420, vh - 116));
  return {
    x: Math.max(EDGE_MARGIN, vw - width - 20),
    y: 72,
    width,
    height,
  };
}

function getExpandedBounds(): PanelBounds {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  if (vw < 640) {
    return {
      x: 8,
      y: 64,
      width: Math.max(280, vw - 16),
      height: Math.max(360, vh - 80),
    };
  }

  const width = Math.min(680, Math.max(460, Math.round(vw * 0.5)));
  const height = Math.max(420, vh - 96);
  return {
    x: Math.max(EDGE_MARGIN, vw - width - 20),
    y: 68,
    width,
    height,
  };
}

function clampBounds(b: PanelBounds): PanelBounds {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const maxWidth = Math.max(260, vw - EDGE_MARGIN * 2);
  const maxHeight = Math.max(220, vh - 76);

  const width = Math.min(maxWidth, Math.max(Math.min(MIN_WIDTH, maxWidth), b.width));
  const height = Math.min(maxHeight, Math.max(Math.min(MIN_HEIGHT, maxHeight), b.height));

  const x = Math.min(Math.max(EDGE_MARGIN, b.x), Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN));
  const y = Math.min(Math.max(12, b.y), Math.max(12, vh - 56));

  return { x, y, width, height };
}

function loadSavedBounds(): PanelBounds {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelBounds>;
      if (
        typeof parsed.x === 'number' &&
        typeof parsed.y === 'number' &&
        typeof parsed.width === 'number' &&
        typeof parsed.height === 'number'
      ) {
        return clampBounds(parsed as PanelBounds);
      }
    }
  } catch {
    // ignore storage errors
  }
  return clampBounds(getDefaultBounds());
}

interface FloatingNotesPanelProps {
  open: boolean;
  onClose: () => void;
  eventId: string;
  eventName: string;
  userRole: UserRole;
  canEdit: boolean;
  notes: SharedNote[];
  onRefresh: () => Promise<void>;
}

export const FloatingNotesPanel: React.FC<FloatingNotesPanelProps> = ({
  open,
  onClose,
  eventId,
  eventName,
  userRole,
  canEdit,
  notes,
  onRefresh,
}) => {
  const [bounds, setBounds] = useState<PanelBounds>(() => loadSavedBounds());
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);

  const prevBoundsRef = useRef<PanelBounds | null>(null);
  const interactionRef = useRef<{
    type: 'drag' | 'resize';
    dir?: ResizeDir;
    startPointerX: number;
    startPointerY: number;
    startBounds: PanelBounds;
  } | null>(null);

  const persistBounds = useCallback((b: PanelBounds) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(b));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Re-clamp on window resize so the panel never goes off-screen
  useEffect(() => {
    const handleResize = () => {
      setBounds((prev) => (expanded ? getExpandedBounds() : clampBounds(prev)));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [expanded]);

  // Global pointer drag & resize handlers
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const state = interactionRef.current;
      if (!state) return;

      const dx = e.clientX - state.startPointerX;
      const dy = e.clientY - state.startPointerY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (state.type === 'drag') {
        const nextX = Math.min(
          Math.max(EDGE_MARGIN, state.startBounds.x + dx),
          Math.max(EDGE_MARGIN, vw - state.startBounds.width - EDGE_MARGIN)
        );
        const nextY = Math.min(
          Math.max(12, state.startBounds.y + dy),
          Math.max(12, vh - 56)
        );
        setBounds({ ...state.startBounds, x: nextX, y: nextY });
        return;
      }

      if (state.type === 'resize' && state.dir) {
        let { x, y, width, height } = state.startBounds;
        const dir = state.dir;
        const maxW = Math.max(260, vw - EDGE_MARGIN * 2);
        const minW = Math.min(MIN_WIDTH, maxW);
        const maxH = Math.max(220, vh - 24);
        const minH = Math.min(MIN_HEIGHT, maxH);

        if (dir.includes('e')) {
          width = Math.min(vw - x - EDGE_MARGIN, Math.max(minW, width + dx));
        }
        if (dir.includes('s')) {
          height = Math.min(vh - y - EDGE_MARGIN, Math.max(minH, height + dy));
        }
        if (dir.includes('w')) {
          const proposedW = width - dx;
          const clampedW = Math.min(state.startBounds.x + state.startBounds.width - EDGE_MARGIN, Math.max(minW, proposedW));
          x = state.startBounds.x + (state.startBounds.width - clampedW);
          width = clampedW;
        }
        if (dir.includes('n')) {
          const proposedH = height - dy;
          const clampedH = Math.min(state.startBounds.y + state.startBounds.height - 12, Math.max(minH, proposedH));
          y = state.startBounds.y + (state.startBounds.height - clampedH);
          height = clampedH;
        }

        setBounds({ x, y, width, height });
      }
    };

    const handlePointerUp = () => {
      if (!interactionRef.current) return;
      interactionRef.current = null;
      setIsInteracting(false);
      document.body.style.userSelect = '';
      setBounds((latest) => {
        if (!expanded) {
          persistBounds(latest);
        }
        return latest;
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [expanded, persistBounds]);

  // Keep minimized reset tidy only if closed explicitly
  useEffect(() => {
    if (!open) {
      setMinimized(false);
    }
  }, [open]);

  if (!open) return null;

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    if (expanded) {
      setExpanded(false);
    }
    interactionRef.current = {
      type: 'drag',
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startBounds: bounds,
    };
    setIsInteracting(true);
    document.body.style.userSelect = 'none';
  };

  const startResize = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    setExpanded(false);
    interactionRef.current = {
      type: 'resize',
      dir,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startBounds: bounds,
    };
    setIsInteracting(true);
    document.body.style.userSelect = 'none';
  };

  const handleToggleExpand = () => {
    setMinimized(false);
    if (expanded) {
      const restored = clampBounds(prevBoundsRef.current || getDefaultBounds());
      setBounds(restored);
      setExpanded(false);
    } else {
      prevBoundsRef.current = bounds;
      setBounds(getExpandedBounds());
      setExpanded(true);
    }
  };

  const handleResetDock = () => {
    setExpanded(false);
    setMinimized(false);
    const next = clampBounds(getDefaultBounds());
    setBounds(next);
    persistBounds(next);
  };

  return (
    <>
      {minimized && (
        <div
          role="dialog"
          aria-label="Notas minimizadas"
          className="no-print fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full border border-[#6F7E60]/60 bg-[#111111] pl-3.5 pr-1.5 py-1.5 text-white shadow-[0_12px_32px_rgba(17,17,17,0.24)]"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex items-center gap-2 text-xs font-medium hover:text-[#D9E0D2] transition"
            title="Restaurar notas"
          >
            <StickyNote className="h-3.5 w-3.5 text-[#B8C4A8]" />
            <span>Notas</span>
            {notes.length > 0 && (
              <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] tabular-nums leading-none">
                {notes.length}
              </span>
            )}
          </button>
          <div className="h-3.5 w-px bg-white/20" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="rounded-full p-1 text-white/80 hover:bg-white/10 hover:text-white transition"
            title="Expandir"
            aria-label="Restaurar panel de notas"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-white/80 hover:bg-white/10 hover:text-white transition"
            title="Cerrar"
            aria-label="Cerrar notas"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <aside
        role="dialog"
        aria-label="Panel flotante de notas"
        aria-hidden={minimized}
        style={{
          left: `${bounds.x}px`,
          top: `${bounds.y}px`,
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
        }}
        className={`no-print fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-[#D2D6D0] bg-white shadow-[0_18px_48px_rgba(17,17,17,0.16)] ${
          minimized ? 'hidden' : ''
        } ${isInteracting ? 'ring-2 ring-[#6F7E60]/35' : ''}`}
      >
        {/* Draggable Title Bar */}
        <div
          onPointerDown={startDrag}
          onDoubleClick={handleResetDock}
          title="Arrastrá para mover · Doble clic para restablecer posición"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E4E6E3] bg-[#F8F9F7] px-3.5 py-2.5 cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <GripHorizontal className="h-4 w-4 shrink-0 text-[#969A93]" />
            <StickyNote className="h-4 w-4 shrink-0 text-[#6F7E60]" />
            <span className="text-sm font-medium tracking-[-0.01em] text-[#111111] truncate">
              Notas
            </span>
            {notes.length > 0 && (
              <span className="rounded-full bg-[#ECEEEB] px-1.5 py-0.5 text-[10px] font-medium text-[#525550] tabular-nums leading-none">
                {notes.length}
              </span>
            )}
          </div>

          <div
            className="flex items-center gap-1 shrink-0"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="rounded-lg p-1.5 text-[#525550] hover:bg-[#E4E6E3]/80 hover:text-[#111111] transition"
              title="Minimizar"
              aria-label="Minimizar notas"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleExpand}
              className="rounded-lg p-1.5 text-[#525550] hover:bg-[#E4E6E3]/80 hover:text-[#111111] transition"
              title={expanded ? 'Restaurar tamaño' : 'Expandir'}
              aria-label={expanded ? 'Restaurar tamaño de notas' : 'Expandir notas'}
            >
              {expanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#525550] hover:bg-[#E4E6E3]/80 hover:text-[#111111] transition"
              title="Cerrar"
              aria-label="Cerrar panel de notas"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Split Full-Height Notes Content */}
        <div className="flex-1 min-h-0 overflow-hidden">
          <NotesTab
            eventId={eventId}
            eventName={eventName}
            userRole={userRole}
            canEdit={canEdit}
            notes={notes}
            isDrawer
            hideHeader
            onCloseDrawer={onClose}
            onRefresh={onRefresh}
          />
        </div>

        {/* Subtle bottom resize grip indicator */}
        <div
          onPointerDown={startResize('se')}
          aria-label="Redimensionar desde esquina inferior derecha"
          className="absolute bottom-0 right-0 z-20 h-4 w-4 cursor-nwse-resize touch-none flex items-end justify-end p-0.5 text-[#B4B8B0] hover:text-[#6F7E60]"
        >
          <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" aria-hidden="true">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
          </svg>
        </div>

        {/* Interactive Edge & Corner Resize Handles */}
        <div
          onPointerDown={startResize('n')}
          className="absolute top-0 left-3 right-3 h-1.5 cursor-ns-resize touch-none z-10"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('s')}
          className="absolute bottom-0 left-3 right-4 h-1.5 cursor-ns-resize touch-none z-10"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('w')}
          className="absolute top-3 bottom-3 left-0 w-1.5 cursor-ew-resize touch-none z-10"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('e')}
          className="absolute top-3 bottom-4 right-0 w-1.5 cursor-ew-resize touch-none z-10"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('nw')}
          className="absolute top-0 left-0 h-3 w-3 cursor-nwse-resize touch-none z-20"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('ne')}
          className="absolute top-0 right-0 h-3 w-3 cursor-nesw-resize touch-none z-20"
          aria-hidden="true"
        />
        <div
          onPointerDown={startResize('sw')}
          className="absolute bottom-0 left-0 h-3 w-3 cursor-nesw-resize touch-none z-20"
          aria-hidden="true"
        />
      </aside>
    </>
  );
};
