import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Folder,
  FolderOpen,
  Mail,
  MessageCircle,
  Plus,
  Search,
  Send,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { getEventVenueBadge } from '../../lib/venues';
import type {
  ExecutiveDeal,
  ExecutiveDealStatus,
  ExecutivePipelineStage,
  PlannerUser,
  UserSession,
  Venue,
  VenueVisit,
} from '../../types';

export const PIPELINE_STAGES: {
  id: ExecutivePipelineStage;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'primer_contacto', label: 'Primer contacto', shortLabel: 'Primer contacto' },
  { id: 'reunion_inicial', label: 'Reunión inicial', shortLabel: 'Reunión inicial' },
  { id: 'visita_salon', label: 'Visita al salón', shortLabel: 'Visita al salón' },
  { id: 'propuesta', label: 'Propuesta y presupuestos', shortLabel: 'Propuesta' },
  { id: 'reserva', label: 'Reserva y seña', shortLabel: 'Reserva' },
  { id: 'cierre', label: 'Cierre del evento', shortLabel: 'Cierre' },
];

const STAGE_LABEL_MAP: Record<ExecutivePipelineStage, string> = {
  primer_contacto: 'Primer contacto',
  reunion_inicial: 'Reunión inicial',
  visita_salon: 'Visita al salón',
  propuesta: 'Propuesta y presupuestos',
  reserva: 'Reserva y seña',
  cierre: 'Cierre del evento',
};

const DEAL_STATUS_LABEL: Record<ExecutiveDealStatus, { label: string; textCls: string }> = {
  activo: { label: 'En seguimiento', textCls: 'text-[#5A684C]' },
  cerrado: { label: 'Evento cerrado', textCls: 'text-[#111111]' },
  descartado: { label: 'No avanzó', textCls: 'text-[#525550]' },
};

function formatDateTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16);
  }
}

function buildWhatsAppUrl(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '#';
  const normalized = digits.startsWith('54') || digits.startsWith('44') ? digits : `549${digits}`;
  return `https://wa.me/${normalized}`;
}

interface ExecutiveTimelineSectionProps {
  user: UserSession;
  deals: ExecutiveDeal[];
  visits: VenueVisit[];
  venues: Venue[];
  executives: PlannerUser[];
  loading: boolean;
  initialDealId?: string | null;
  onInitialDealHandled?: () => void;
  onRefreshDeals: () => Promise<void>;
  onInspectVisit: (visit: VenueVisit) => void;
}

export const ExecutiveTimelineSection: React.FC<ExecutiveTimelineSectionProps> = ({
  user,
  deals,
  visits,
  venues,
  executives,
  loading,
  initialDealId,
  onInitialDealHandled,
  onRefreshDeals,
  onInspectVisit,
}) => {
  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);
  const [focusedStage, setFocusedStage] = useState<ExecutivePipelineStage>('primer_contacto');
  const [showAllStagesLog, setShowAllStagesLog] = useState(false);

  const [stageFilter, setStageFilter] = useState<'all' | ExecutivePipelineStage>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ExecutiveDealStatus>('activo');
  const [search, setSearch] = useState('');

  // New Client Folder Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newClientNames, setNewClientNames] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newVenueId, setNewVenueId] = useState(venues[0]?.id || '');
  const [newVenueArea, setNewVenueArea] = useState('');
  const [newTentativeDate, setNewTentativeDate] = useState('');
  const [newPax, setNewPax] = useState('');
  const [newStage, setNewStage] = useState<ExecutivePipelineStage>('primer_contacto');
  const [newExecId, setNewExecId] = useState(
    user.role === 'executive' ? user.id : executives[0]?.id || ''
  );
  const [newInitialNote, setNewInitialNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  // Edit Client Data (inside open folder)
  const [editingClientData, setEditingClientData] = useState(false);
  const [editForm, setEditForm] = useState({
    clientNames: '',
    phone: '',
    email: '',
    venueId: '',
    venueArea: '',
    tentativeDate: '',
    pax: '',
    assignedExecutiveId: '',
  });
  const [savingClientData, setSavingClientData] = useState(false);
  const [editDataError, setEditDataError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Stage note composer (inside open folder)
  const [stageNoteDraft, setStageNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!initialDealId) return;
    const match = deals.find((d) => d.id === initialDealId);
    if (match) {
      setSelectedDealId(match.id);
      setFocusedStage(match.currentStage);
      setEditingClientData(false);
      setShowAllStagesLog(false);
      onInitialDealHandled?.();
    }
  }, [initialDealId, deals, onInitialDealHandled]);

  const selectedDeal = useMemo(
    () => (selectedDealId ? deals.find((d) => d.id === selectedDealId) || null : null),
    [deals, selectedDealId]
  );

  const openClientFolder = (deal: ExecutiveDeal) => {
    setSelectedDealId(deal.id);
    setFocusedStage(deal.currentStage);
    setEditingClientData(false);
    setEditDataError('');
    setStageError('');
    setConfirmDeleteId(null);
    setStageNoteDraft('');
    setShowAllStagesLog(false);
  };

  const closeClientFolder = () => {
    setSelectedDealId(null);
    setEditingClientData(false);
    setConfirmDeleteId(null);
    setStageNoteDraft('');
  };

  const startEditingClientData = (deal: ExecutiveDeal) => {
    setEditForm({
      clientNames: deal.clientNames,
      phone: deal.phone || '',
      email: deal.email || '',
      venueId: deal.venueId || '',
      venueArea: deal.venueArea || '',
      tentativeDate: deal.tentativeDate || '',
      pax: deal.pax || '',
      assignedExecutiveId: deal.assignedExecutiveId || '',
    });
    setEditDataError('');
    setEditingClientData(true);
  };

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (stageFilter !== 'all' && d.currentStage !== stageFilter) return false;
      if (!q) return true;
      return (
        d.clientNames.toLowerCase().includes(q) ||
        d.venueName.toLowerCase().includes(q) ||
        d.venueArea.toLowerCase().includes(q) ||
        d.assignedExecutiveName.toLowerCase().includes(q) ||
        d.notes.some((n) => n.content.toLowerCase().includes(q))
      );
    });
  }, [deals, statusFilter, stageFilter, search]);

  const selectedNewVenue = useMemo(
    () => venues.find((v) => v.id === newVenueId),
    [venues, newVenueId]
  );

  const selectedEditVenue = useMemo(
    () => venues.find((v) => v.id === editForm.venueId),
    [venues, editForm.venueId]
  );

  const handleCreateDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError('');
    try {
      const execObj = executives.find((ex) => ex.id === newExecId);
      const created = await apiFetch<ExecutiveDeal>('/api/executive-deals', {
        method: 'POST',
        body: JSON.stringify({
          clientNames: newClientNames,
          phone: newPhone,
          email: newEmail,
          venueId: newVenueId,
          venueArea: newVenueArea,
          tentativeDate: newTentativeDate,
          pax: newPax,
          currentStage: newStage,
          assignedExecutiveId: newExecId,
          assignedExecutiveName: execObj?.displayName || user.displayName,
          initialNote: newInitialNote,
        }),
      });
      setShowNewModal(false);
      setNewClientNames('');
      setNewPhone('');
      setNewEmail('');
      setNewVenueArea('');
      setNewTentativeDate('');
      setNewPax('');
      setNewInitialNote('');
      await onRefreshDeals();
      if (created?.id) {
        openClientFolder(created);
      }
      setFeedback('Carpeta del cliente creada.');
      setTimeout(() => setFeedback(''), 3000);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'No se pudo crear la carpeta.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveClientData = async (deal: ExecutiveDeal, e: React.FormEvent) => {
    e.preventDefault();
    setSavingClientData(true);
    setEditDataError('');
    try {
      const execObj = executives.find((ex) => ex.id === editForm.assignedExecutiveId);
      await apiFetch(`/api/executive-deals/${deal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          clientNames: editForm.clientNames,
          phone: editForm.phone,
          email: editForm.email,
          venueId: editForm.venueId,
          venueArea: editForm.venueArea,
          tentativeDate: editForm.tentativeDate,
          pax: editForm.pax,
          assignedExecutiveId: editForm.assignedExecutiveId,
          assignedExecutiveName: execObj?.displayName || deal.assignedExecutiveName,
          rowVersion: deal.rowVersion ?? 1,
        }),
      });
      setEditingClientData(false);
      await onRefreshDeals();
      setFeedback('Datos del cliente actualizados.');
      setTimeout(() => setFeedback(''), 3000);
    } catch (err) {
      setEditDataError(err instanceof Error ? err.message : 'No se pudieron guardar los datos.');
    } finally {
      setSavingClientData(false);
    }
  };

  const [stageError, setStageError] = useState('');

  const handleSetDealStage = async (deal: ExecutiveDeal, nextStage: ExecutivePipelineStage) => {
    setUpdatingStage(true);
    setStageError('');
    try {
      await apiFetch(`/api/executive-deals/${deal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          currentStage: nextStage,
          status:
            nextStage === 'cierre'
              ? 'cerrado'
              : deal.status === 'cerrado'
              ? 'activo'
              : deal.status,
          rowVersion: deal.rowVersion ?? 1,
        }),
      });
      setFocusedStage(nextStage);
      await onRefreshDeals();
    } catch (err) {
      setStageError(err instanceof Error ? err.message : 'No se pudo actualizar la etapa.');
      await onRefreshDeals().catch(() => {});
    } finally {
      setUpdatingStage(false);
    }
  };

  const handleChangeStatus = async (dealId: string, status: ExecutiveDealStatus) => {
    setUpdatingStage(true);
    setStageError('');
    try {
      const targetDeal = deals.find((d) => d.id === dealId);
      await apiFetch(`/api/executive-deals/${dealId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          rowVersion: targetDeal?.rowVersion ?? 1,
        }),
      });
      await onRefreshDeals();
    } catch (err) {
      setStageError(err instanceof Error ? err.message : 'No se pudo actualizar el estado.');
      await onRefreshDeals().catch(() => {});
    } finally {
      setUpdatingStage(false);
    }
  };

  const handleAddNoteToFocusedStage = async (deal: ExecutiveDeal, e: React.FormEvent) => {
    e.preventDefault();
    const content = stageNoteDraft.trim();
    if (!content) return;
    setSavingNote(true);
    try {
      await apiFetch(`/api/executive-deals/${deal.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          stage: focusedStage,
          content,
        }),
      });
      setStageNoteDraft('');
      await onRefreshDeals();
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (dealId: string, noteId: string) => {
    await apiFetch(`/api/executive-deals/${dealId}/notes/${noteId}`, { method: 'DELETE' });
    await onRefreshDeals();
  };

  const handleDeleteDeal = async (dealId: string) => {
    await apiFetch(`/api/executive-deals/${dealId}`, { method: 'DELETE' });
    closeClientFolder();
    await onRefreshDeals();
  };

  // ==========================================================
  // VIEW B: INSIDE A CLIENT FOLDER (DATA + TIMELINE SEPARATED)
  // ==========================================================
  if (selectedDeal) {
    const badge = getEventVenueBadge(
      selectedDeal.venueName,
      selectedDeal.venueArea,
      selectedDeal.venueColor
    );
    const statusInfo = DEAL_STATUS_LABEL[selectedDeal.status] || DEAL_STATUS_LABEL.activo;
    const currentIdx = PIPELINE_STAGES.findIndex((s) => s.id === selectedDeal.currentStage);
    const focusedStageIdx = PIPELINE_STAGES.findIndex((s) => s.id === focusedStage);
    const focusedStageDef = PIPELINE_STAGES[focusedStageIdx] || PIPELINE_STAGES[0];
    const stageNotes = selectedDeal.notes.filter((n) => n.stage === focusedStage);
    const linkedVisit = selectedDeal.linkedVisitId
      ? visits.find((v) => v.id === selectedDeal.linkedVisitId) || null
      : null;

    const edgeOffsetPct = 100 / (PIPELINE_STAGES.length * 2);
    const lineSpanPct = 100 - edgeOffsetPct * 2;
    const progressPct =
      PIPELINE_STAGES.length > 1
        ? Math.round((Math.max(0, currentIdx) / (PIPELINE_STAGES.length - 1)) * 100)
        : 0;

    return (
      <div className="space-y-6">
        {/* Top Breadcrumb + Back Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={closeClientFolder}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Volver a carpetas</span>
            </button>
            <div className="flex items-center gap-2 text-xs text-[#525550]">
              <FolderOpen className="h-4 w-4 text-[#6F7E60]" />
              <span>Clientes</span>
              <span>/</span>
              <span className="font-medium text-[#111111]">{selectedDeal.clientNames}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedDeal.status}
              disabled={updatingStage}
              onChange={(e) =>
                handleChangeStatus(selectedDeal.id, e.target.value as ExecutiveDealStatus)
              }
              aria-label="Estado del seguimiento"
              className="h-9 rounded-full border border-[#D2D6D0] bg-white px-3.5 text-xs font-medium text-[#111111]"
            >
              <option value="activo">En seguimiento</option>
              <option value="cerrado">Evento cerrado</option>
              <option value="descartado">No avanzó</option>
            </select>

            {confirmDeleteId === selectedDeal.id ? (
              <div className="flex items-center gap-1.5 rounded-full border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-1.5 text-xs">
                <span className="text-[#8F3D38]">¿Eliminar carpeta?</span>
                <button
                  type="button"
                  onClick={() => handleDeleteDeal(selectedDeal.id)}
                  className="font-semibold text-[#8F3D38] underline"
                >
                  Sí
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="text-[#232323]"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(selectedDeal.id)}
                className="inline-flex items-center gap-1 rounded-full border border-[#E4E6E3] bg-white px-3.5 py-2 text-xs text-[#8F3D38] hover:border-[#E5C6C3] hover:bg-[#FDF2F1]"
                title="Eliminar carpeta del cliente"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Eliminar</span>
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs text-[#111111]">
            {feedback}
          </div>
        )}
        {stageError && (
          <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
            {stageError}
          </div>
        )}

        {/* SECTION 1: DATOS DEL CLIENTE */}
        <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F4F5F4] pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#525550]">
                {selectedDeal.venueName && (
                  <span
                    className="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white"
                    style={{ backgroundColor: badge.color }}
                  >
                    {badge.code}
                  </span>
                )}
                <span className={`font-medium ${statusInfo.textCls}`}>{statusInfo.label}</span>
                <span aria-hidden="true">·</span>
                <span>{STAGE_LABEL_MAP[selectedDeal.currentStage]}</span>
              </div>
              <h1 className="text-2xl sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
                {selectedDeal.clientNames}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {linkedVisit && (
                <button
                  type="button"
                  onClick={() => onInspectVisit(linkedVisit)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E7D8A8] bg-[#FFFBEB] px-3.5 py-2 text-xs font-medium text-[#6B5318] transition hover:bg-[#FDF4D7]"
                >
                  <StickyNote className="h-3.5 w-3.5" />
                  <span>Visita ({linkedVisit.visitDate.split('-').reverse().join('/')})</span>
                </button>
              )}
              {!editingClientData && (
                <button
                  type="button"
                  onClick={() => startEditingClientData(selectedDeal)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4]"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>Editar datos</span>
                </button>
              )}
            </div>
          </div>

          {editingClientData ? (
            <form
              onSubmit={(e) => handleSaveClientData(selectedDeal, e)}
              className="space-y-4"
            >
              {editDataError && (
                <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2 text-xs text-[#8F3D38]">
                  {editDataError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Novios / Cliente *
                  </label>
                  <input
                    type="text"
                    value={editForm.clientNames}
                    onChange={(e) => setEditForm({ ...editForm, clientNames: e.target.value })}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Teléfono
                  </label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Email
                  </label>
                  <input
                    type="email"
                    value={editForm.email}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Ejecutiva a cargo
                  </label>
                  <select
                    value={editForm.assignedExecutiveId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, assignedExecutiveId: e.target.value })
                    }
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  >
                    <option value="">Sin asignar</option>
                    {executives.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Locación
                  </label>
                  <select
                    value={editForm.venueId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, venueId: e.target.value, venueArea: '' })
                    }
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  >
                    <option value="">A definir</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Salón
                  </label>
                  {selectedEditVenue && selectedEditVenue.areas.length > 0 ? (
                    <select
                      value={editForm.venueArea}
                      onChange={(e) => setEditForm({ ...editForm, venueArea: e.target.value })}
                      className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    >
                      <option value="">A definir</option>
                      {selectedEditVenue.areas.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={editForm.venueArea}
                      onChange={(e) => setEditForm({ ...editForm, venueArea: e.target.value })}
                      placeholder="Opcional"
                      className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Fecha tentativa
                  </label>
                  <input
                    type="text"
                    value={editForm.tentativeDate}
                    onChange={(e) => setEditForm({ ...editForm, tentativeDate: e.target.value })}
                    placeholder="Ej. Noviembre 2027"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    PAX estimado
                  </label>
                  <input
                    type="text"
                    value={editForm.pax}
                    onChange={(e) => setEditForm({ ...editForm, pax: e.target.value })}
                    placeholder="Ej. 160"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingClientData(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingClientData}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                >
                  {savingClientData ? 'Guardando...' : 'Guardar datos'}
                </button>
              </div>
            </form>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              <div>
                <p className="text-xs font-medium text-[#525550]">Locación y salón</p>
                <p className="mt-1 flex items-center gap-1.5 font-medium text-[#111111]">
                  <Building2 className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>{selectedDeal.venueName ? badge.fullLabel : 'A definir'}</span>
                </p>
                {selectedDeal.venueMapsUrl && (
                  <a
                    href={selectedDeal.venueMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 font-medium text-[#5A684C] underline underline-offset-2"
                  >
                    <span>Ver ubicación en Google Maps</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div>
                <p className="text-xs font-medium text-[#525550]">Fecha tentativa y PAX</p>
                <p className="mt-1 flex items-center gap-1.5 text-[#111111]">
                  <CalendarDays className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>{selectedDeal.tentativeDate || 'Fecha a definir'}</span>
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-[#232323] tabular-nums">
                  <Users className="h-3.5 w-3.5 text-[#525550]" />
                  <span>{selectedDeal.pax ? `${selectedDeal.pax} pax` : 'PAX sin definir'}</span>
                </p>
              </div>

              <div>
                <p className="text-xs font-medium text-[#525550]">Ejecutiva y contacto</p>
                <p className="mt-1 font-medium text-[#111111]">
                  {selectedDeal.assignedExecutiveName || 'Sin asignar'}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-3">
                  {selectedDeal.phone ? (
                    <a
                      href={buildWhatsAppUrl(selectedDeal.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#5A684C] hover:underline"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>{selectedDeal.phone}</span>
                    </a>
                  ) : (
                    <span className="text-[#727570]">Sin teléfono</span>
                  )}
                  {selectedDeal.email && (
                    <a
                      href={`mailto:${selectedDeal.email}`}
                      className="inline-flex items-center gap-1 text-[#232323] hover:underline"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      <span>{selectedDeal.email}</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* SECTION 2: LÍNEA DE TIEMPO COMERCIAL */}
        <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-7 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium tracking-[-0.015em] text-[#111111]">
              Línea de tiempo comercial
            </h2>
            <span className="text-xs text-[#525550] tabular-nums">
              {selectedDeal.notes.length}{' '}
              {selectedDeal.notes.length === 1 ? 'anotación' : 'anotaciones'}
            </span>
          </div>

          {/* Connected 6-Step Horizontal Timeline */}
          <div className="overflow-x-auto pb-1">
            <div className="relative pt-2" style={{ minWidth: '640px' }}>
              <div
                className="pointer-events-none absolute top-[19px] h-[1.5px] bg-[#E4E6E3]"
                style={{ left: `${edgeOffsetPct}%`, right: `${edgeOffsetPct}%` }}
              />
              <div
                className="pointer-events-none absolute top-[19px] h-[1.5px] bg-[#6F7E60] transition-all duration-300"
                style={{
                  left: `${edgeOffsetPct}%`,
                  width: `${Math.round((progressPct / 100) * lineSpanPct * 10) / 10}%`,
                }}
              />

              <div className="relative grid grid-cols-6 gap-2">
                {PIPELINE_STAGES.map((st, idx) => {
                  const isCurrent = st.id === selectedDeal.currentStage;
                  const isCompleted =
                    idx < currentIdx ||
                    (selectedDeal.currentStage === 'cierre' && isCurrent);
                  const isFocused = st.id === focusedStage;
                  const count = selectedDeal.notes.filter((n) => n.stage === st.id).length;

                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFocusedStage(st.id)}
                      className="group flex flex-col items-center text-center focus:outline-none px-1"
                    >
                      <span
                        className={`relative z-10 flex h-5 w-5 items-center justify-center rounded-full border transition ${
                          isFocused
                            ? 'border-[#111111] bg-[#111111] text-white ring-4 ring-[#F1F3EE]'
                            : isCurrent || isCompleted
                            ? 'border-[#6F7E60] bg-[#6F7E60] text-white'
                            : 'border-[#C9C7BF] bg-white text-[#525550] group-hover:border-[#6F7E60]'
                        }`}
                      >
                        {isCompleted && !isFocused ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <span className="text-[10px] font-semibold leading-none">{idx + 1}</span>
                        )}
                      </span>
                      <span
                        className={`mt-2.5 text-xs leading-snug transition ${
                          isFocused
                            ? 'font-semibold text-[#111111]'
                            : isCurrent
                            ? 'font-medium text-[#5A684C]'
                            : 'font-normal text-[#232323] group-hover:text-[#111111]'
                        }`}
                      >
                        {st.shortLabel}
                      </span>
                      <span className="mt-0.5 text-[11px] text-[#727570] tabular-nums">
                        {isCurrent ? 'Actual' : count > 0 ? `${count} notas` : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Focused Stage Workspace */}
          <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] bg-[#F4F5F4] px-5 py-3.5">
              <h3 className="text-base font-medium text-[#111111]">{focusedStageDef.label}</h3>
              <div className="flex items-center gap-2">
                {selectedDeal.currentStage === focusedStage ? (
                  <span className="text-xs font-medium text-[#5A684C]">Etapa actual</span>
                ) : (
                  <button
                    type="button"
                    disabled={updatingStage}
                    onClick={() => handleSetDealStage(selectedDeal, focusedStage)}
                    className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                  >
                    {updatingStage ? 'Actualizando...' : `Marcar "${focusedStageDef.shortLabel}" como actual`}
                  </button>
                )}
              </div>
            </div>

            <div className="p-5 space-y-4 bg-white">
              {stageNotes.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#D2D6D0] bg-[#FFFFFF] px-4 py-3.5 text-xs text-[#525550]">
                  Sin anotaciones en esta etapa.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {stageNotes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-4 py-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-medium text-[#111111]">{n.authorName}</span>
                          <span className="text-[#525550] tabular-nums">
                            {formatDateTimeShort(n.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs sm:text-[13px] text-[#111111] whitespace-pre-wrap leading-relaxed">
                          {n.content}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(selectedDeal.id, n.id)}
                        className="rounded-full p-1 text-[#727570] hover:bg-[#FDF2F1] hover:text-[#8F3D38]"
                        title="Eliminar anotación"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <form
                onSubmit={(e) => handleAddNoteToFocusedStage(selectedDeal, e)}
                className="flex flex-col sm:flex-row gap-2 pt-1"
              >
                <input
                  type="text"
                  value={stageNoteDraft}
                  onChange={(e) => setStageNoteDraft(e.target.value)}
                  placeholder={`Anotar en ${focusedStageDef.label}...`}
                  className="h-10 flex-1 rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-4 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingNote || !stageNoteDraft.trim()}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-50 shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{savingNote ? 'Guardando...' : 'Anotar'}</span>
                </button>
              </form>
            </div>
          </div>

          {/* Full Chronological History */}
          {selectedDeal.notes.length > 0 && (
            <div className="border-t border-[#E4E6E3] pt-4">
              <button
                type="button"
                onClick={() => setShowAllStagesLog((prev) => !prev)}
                className="text-xs font-medium text-[#5A684C] hover:underline"
              >
                {showAllStagesLog
                  ? 'Ocultar historial completo'
                  : `Ver historial completo (${selectedDeal.notes.length})`}
              </button>

              {showAllStagesLog && (
                <div className="mt-3 space-y-2 border-l-2 border-[#E4E6E3] pl-3.5">
                  {selectedDeal.notes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-3.5 py-2.5"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#525550]">
                          <span className="font-medium text-[#5A684C]">
                            {STAGE_LABEL_MAP[n.stage] || n.stage}
                          </span>
                          <span>·</span>
                          <span className="font-medium text-[#111111]">{n.authorName}</span>
                          <span>·</span>
                          <span className="tabular-nums">{formatDateTimeShort(n.createdAt)}</span>
                        </div>
                        <p className="text-xs text-[#111111] whitespace-pre-wrap leading-relaxed">
                          {n.content}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ==========================================================
  // VIEW A: TOP-LEVEL PANEL (CARPETAS DE CLIENTES)
  // ==========================================================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E6E3] pb-4">
        <h1 className="text-2xl sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
          Seguimiento de clientes
        </h1>

        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white transition hover:bg-[#232323]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Nuevo cliente</span>
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs text-[#111111]">
          {feedback}
        </div>
      )}

      {/* Search & Clean Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:flex-1 sm:min-w-[240px] sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#727570]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente, salón, ejecutiva o nota..."
            className="h-10 w-full rounded-full border border-[#D2D6D0] bg-white pl-9 pr-4 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
          />
        </div>

        <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
          <select
            value={stageFilter}
            onChange={(e) =>
              setStageFilter(e.target.value as 'all' | ExecutivePipelineStage)
            }
            aria-label="Filtrar por etapa"
            className="h-9 flex-1 sm:flex-initial min-w-0 rounded-full border border-[#D2D6D0] bg-white px-3.5 text-xs text-[#111111]"
          >
            <option value="all">Todas las etapas</option>
            {PIPELINE_STAGES.map((st, idx) => (
              <option key={st.id} value={st.id}>
                {idx + 1}. {st.label}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ExecutiveDealStatus)}
            aria-label="Filtrar por estado"
            className="h-9 flex-1 sm:flex-initial min-w-0 rounded-full border border-[#D2D6D0] bg-white px-3.5 text-xs text-[#111111]"
          >
            <option value="activo">En seguimiento</option>
            <option value="cerrado">Eventos cerrados</option>
            <option value="descartado">No avanzaron</option>
            <option value="all">Todos los estados</option>
          </select>
        </div>
      </div>

      {loading && deals.length === 0 ? (
          <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-10 text-center text-xs text-[#525550]">
            Cargando carpetas de clientes...
          </div>
        ) : filteredDeals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white p-12 text-center space-y-2">
            <Folder className="mx-auto h-8 w-8 text-[#727570] stroke-[1.4]" />
            <p className="text-sm font-medium text-[#111111]">
              No hay carpetas en esta vista
            </p>
            <p className="text-xs text-[#525550]">
              Creá una carpeta o pasá una visita desde el calendario.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredDeals.map((deal) => {
              const badge = getEventVenueBadge(deal.venueName, deal.venueArea, deal.venueColor);
              const statusInfo = DEAL_STATUS_LABEL[deal.status] || DEAL_STATUS_LABEL.activo;
              const stageIdx = Math.max(
                0,
                PIPELINE_STAGES.findIndex((s) => s.id === deal.currentStage)
              );

              return (
                <div
                  key={deal.id}
                  className="group relative flex flex-col pt-3"
                >
                  {/* Folder Top Tab */}
                  <div className="ml-4 flex items-center gap-2 self-start rounded-t-xl border border-b-0 border-[#E4E6E3] bg-[#F4F5F4] px-3 py-1 text-[11px] font-medium text-[#525550] transition-colors group-hover:border-[#6F7E60] group-hover:bg-[#F1F3EE]">
                    <Folder className="h-3 w-3 text-[#6F7E60]" />
                    <span>{deal.venueName ? badge.code : 'Cliente'}</span>
                  </div>

                  {/* Folder Body Card */}
                  <button
                    type="button"
                    onClick={() => openClientFolder(deal)}
                    className="flex flex-1 flex-col justify-between rounded-2xl rounded-tl-none border border-[#E4E6E3] bg-white p-5 text-left transition-colors hover:border-[#6F7E60] hover:bg-[#F4F5F4]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6F7E60]"
                  >
                    <div className="space-y-2.5 w-full min-w-0">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className={`font-medium ${statusInfo.textCls}`}>
                          {statusInfo.label}
                        </span>
                        <span className="text-[#525550] tabular-nums">
                          {deal.notes.length} {deal.notes.length === 1 ? 'nota' : 'notas'}
                        </span>
                      </div>

                      <div>
                        <h3 className="text-lg font-medium text-[#111111] leading-snug group-hover:text-[#232323]">
                          {deal.clientNames}
                        </h3>
                        <p className="mt-0.5 text-xs text-[#525550]">
                          {deal.venueName ? badge.fullLabel : 'Salón a definir'}
                          {deal.pax ? ` · ${deal.pax} pax` : ''}
                        </p>
                      </div>

                      <div className="space-y-0.5 text-[11px] text-[#525550]">
                        {deal.tentativeDate && (
                          <p className="flex items-center gap-1.5">
                            <CalendarDays className="h-3.5 w-3.5 text-[#6F7E60] shrink-0" />
                            <span>{deal.tentativeDate}</span>
                          </p>
                        )}
                        {deal.assignedExecutiveName && (
                          <p className="truncate">Ejecutiva: {deal.assignedExecutiveName}</p>
                        )}
                      </div>
                    </div>

                    {/* Mini Timeline Step Progress inside Folder Card */}
                    <div className="mt-4 w-full space-y-2 border-t border-[#F4F5F4] pt-3">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-[#5A684C]">
                          {stageIdx + 1}. {STAGE_LABEL_MAP[deal.currentStage]}
                        </span>
                        <span className="font-medium text-[#111111]">Abrir →</span>
                      </div>
                      <div className="grid grid-cols-6 gap-1" aria-hidden="true">
                        {PIPELINE_STAGES.map((st, idx) => (
                          <span
                            key={st.id}
                            className={`h-1 rounded-full ${
                              idx <= stageIdx ? 'bg-[#6F7E60]' : 'bg-[#E4E6E3]'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}

      {/* Modal: Nueva carpeta de cliente */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px] overflow-y-auto">
          <div className="w-full max-w-xl rounded-2xl border border-[#E4E6E3] bg-white p-6 sm:p-8 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-4">
              <h3 className="text-xl font-medium text-[#111111]">
                Nueva carpeta de cliente
              </h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

              <form onSubmit={handleCreateDeal} className="mt-5 space-y-4">
              {createError && (
                <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2 text-xs text-[#8F3D38]">
                  {createError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Novios / Cliente *
                  </label>
                  <input
                    type="text"
                    value={newClientNames}
                    onChange={(e) => setNewClientNames(e.target.value)}
                    placeholder="Ej. Martina y Tomás"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Etapa inicial
                  </label>
                  <select
                    value={newStage}
                    onChange={(e) => setNewStage(e.target.value as ExecutivePipelineStage)}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    {PIPELINE_STAGES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">Locación</label>
                  <select
                    value={newVenueId}
                    onChange={(e) => {
                      setNewVenueId(e.target.value);
                      setNewVenueArea('');
                    }}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">A definir</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">Salón</label>
                  {selectedNewVenue && selectedNewVenue.areas.length > 0 ? (
                    <select
                      value={newVenueArea}
                      onChange={(e) => setNewVenueArea(e.target.value)}
                      className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">A definir</option>
                      {selectedNewVenue.areas.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={newVenueArea}
                      onChange={(e) => setNewVenueArea(e.target.value)}
                      placeholder="Opcional"
                      className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">Ejecutiva</label>
                  <select
                    value={newExecId}
                    onChange={(e) => setNewExecId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    {executives.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">Teléfono</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="54 9 11..."
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">Email</label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Opcional"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">
                    Fecha tentativa
                  </label>
                  <input
                    type="text"
                    value={newTentativeDate}
                    onChange={(e) => setNewTentativeDate(e.target.value)}
                    placeholder="Ej. Nov 2027"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#232323]">PAX</label>
                  <input
                    type="text"
                    value={newPax}
                    onChange={(e) => setNewPax(e.target.value)}
                    placeholder="Ej. 160"
                    className="h-10 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#232323]">
                  Primera anotación (opcional)
                </label>
                <textarea
                  rows={2}
                  value={newInitialNote}
                  onChange={(e) => setNewInitialNote(e.target.value)}
                  placeholder="Cómo llegaron, qué buscan, presupuesto estimado..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white p-3 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E4E6E3] pt-4">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                >
                  {creating ? 'Guardando...' : 'Crear carpeta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
