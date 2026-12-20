import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  GitMerge,
  Image as ImageIcon,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Share2,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiFetch,
  buildGuestPublicInviteUrl,
  buildWhatsAppLink,
  canUseNativeFileShare,
  copyImageBlobSync,
  copyTextToClipboard,
  downloadAuthedFile,
  fetchInvitationImageAssets,
  formatInvitationMessage,
  getPublicAppOrigin,
  getUseCurrentOriginForPreview,
  isDevPreviewOrigin,
  LINK_ORIGIN_CHANGE_EVENT,
  setUseCurrentOriginForPreview,
  type CachedInvitationImageAsset,
} from '../../lib/api';
import type {
  CeliacMode,
  DietType,
  Guest,
  GuestAgeGroup,
  GuestSegment,
  RsvpStatus,
  UploadedGuestPdf,
  UserRole,
} from '../../types';

interface GuestsTabProps {
  eventId: string;
  eventName: string;
  eventCode: string;
  invitationMessage?: string;
  invitationFileId?: string | null;
  invitationFileMime?: string | null;
  invitationFileName?: string | null;
  invitationAfterFileId?: string | null;
  invitationAfterFileMime?: string | null;
  invitationAfterFileName?: string | null;
  userRole: UserRole;
  guests: Guest[];
  canEdit?: boolean;
  eventFormat?: '' | 'formal' | 'coctel';
  onRefresh: () => Promise<void>;
  onOpenPublicPreview?: (
    code: string,
    inviteToken?: string | null,
    invitePayloadToken?: string | null
  ) => void;
}

interface ImportPreviewItem {
  lastName: string;
  firstName: string;
  familyGroup: string;
  allowedCompanions: number;
  ageGroup: GuestAgeGroup;
  whatsapp: string;
  email: string;
  guestSegment: GuestSegment;
  duplicateWarning: string;
}

const DIET_LABELS: Record<DietType, string> = {
  none: 'Ninguna',
  celiac: 'Celíaco/a',
  vegetarian: 'Vegetariano/a',
  vegan: 'Vegano/a',
  other: 'Otro',
};

const AGE_LABELS: Record<GuestAgeGroup, string> = {
  adulto: 'Adulto',
  adolescente: 'Adolescente',
  menor: 'Menor',
};

export const GuestsTab: React.FC<GuestsTabProps> = ({
  eventId,
  eventName,
  eventCode,
  invitationMessage,
  invitationFileId,
  invitationFileMime,
  invitationFileName,
  invitationAfterFileId,
  invitationAfterFileMime,
  invitationAfterFileName,
  guests,
  canEdit = true,
  eventFormat = '',
  onRefresh,
  onOpenPublicPreview,
}) => {
  const canModify = canEdit;
  const isCoctel = eventFormat === 'coctel';

  const [search, setSearch] = useState('');
  const [segmentTab, setSegmentTab] = useState<'all' | GuestSegment>('all');
  const [filter, setFilter] = useState<
    'all' | 'confirmed' | 'pending' | 'declined' | 'sent' | 'unsent'
  >('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedMobileGuestIds, setExpandedMobileGuestIds] = useState<Set<string>>(new Set());

  const toggleMobileGuestExpand = (id: string) => {
    setExpandedMobileGuestIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 2 PDF list slots (A comer & Después de comer) in compact top-right popover
  const [guestPdfs, setGuestPdfs] = useState<UploadedGuestPdf[]>([]);
  const [showPdfMenu, setShowPdfMenu] = useState(false);

  // Add/Edit Guest Modal
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [editingGuest, setEditingGuest] = useState<Guest | null>(null);
  const [formLast, setFormLast] = useState('');
  const [formFirst, setFormFirst] = useState('');
  const [formSegment, setFormSegment] = useState<GuestSegment>('a_comer');
  const [formAgeGroup, setFormAgeGroup] = useState<GuestAgeGroup>('adulto');
  const [formAllowedCompanions, setFormAllowedCompanions] = useState(0);
  const [formWhatsapp, setFormWhatsapp] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formGroup, setFormGroup] = useState('');
  const [formStatus, setFormStatus] = useState<RsvpStatus>('pending');
  const [formDiet, setFormDiet] = useState<DietType>('none');
  const [formCeliacMode, setFormCeliacMode] = useState<CeliacMode>('');
  const [formDietOther, setFormDietOther] = useState('');
  const [formComment, setFormComment] = useState('');
  const [formPrimaryId, setFormPrimaryId] = useState<string>('');
  const [formRelation, setFormRelation] = useState('');
  const [formRelationOther, setFormRelationOther] = useState('');

  // Excel/PDF import preview modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    totalRows: number;
    duplicatesCount: number;
    items: ImportPreviewItem[];
  } | null>(null);

  // Bulk send invitations modal
  const [showSendAllModal, setShowSendAllModal] = useState(false);
  const [copiedGuestId, setCopiedGuestId] = useState<string | null>(null);

  // Merge duplicate modal
  const [mergeTarget, setMergeTarget] = useState<Guest | null>(null);
  const [mergePartnerId, setMergePartnerId] = useState<string>('');

  // Confirm delete modals
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [confirmDeleteSingle, setConfirmDeleteSingle] = useState<Guest | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [guestFeedback, setGuestFeedback] = useState('');
  const [recentGuestIds, setRecentGuestIds] = useState<string[]>([]);
  const [aComerAsset, setAComerAsset] = useState<CachedInvitationImageAsset | null>(null);
  const [despuesAsset, setDespuesAsset] = useState<CachedInvitationImageAsset | null>(null);
  const [copiedPhotoSeg, setCopiedPhotoSeg] = useState<GuestSegment | null>(null);
  const [copiedMsgGuestId, setCopiedMsgGuestId] = useState<string | null>(null);
  const isPreviewEnv = isDevPreviewOrigin();
  const [useCurrentPreviewOrigin, setUseCurrentPreviewOrigin] = useState<boolean>(() =>
    getUseCurrentOriginForPreview()
  );

  useEffect(() => {
    const syncOrigin = () => setUseCurrentPreviewOrigin(getUseCurrentOriginForPreview());
    window.addEventListener(LINK_ORIGIN_CHANGE_EVENT, syncOrigin);
    return () => window.removeEventListener(LINK_ORIGIN_CHANGE_EVENT, syncOrigin);
  }, []);

  useEffect(() => {
    let active = true;
    let loadedUrl: string | null = null;
    if (!invitationFileId || !invitationFileMime?.startsWith('image/')) {
      setAComerAsset(null);
      return;
    }
    fetchInvitationImageAssets(invitationFileId, invitationFileName, invitationFileMime)
      .then((asset) => {
        if (!active) {
          if (asset?.previewUrl) URL.revokeObjectURL(asset.previewUrl);
          return;
        }
        loadedUrl = asset?.previewUrl || null;
        setAComerAsset(asset);
      })
      .catch(() => {
        if (active) setAComerAsset(null);
      });
    return () => {
      active = false;
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    };
  }, [invitationFileId, invitationFileMime, invitationFileName]);

  useEffect(() => {
    let active = true;
    let loadedUrl: string | null = null;
    if (!invitationAfterFileId || !invitationAfterFileMime?.startsWith('image/')) {
      setDespuesAsset(null);
      return;
    }
    fetchInvitationImageAssets(invitationAfterFileId, invitationAfterFileName, invitationAfterFileMime)
      .then((asset) => {
        if (!active) {
          if (asset?.previewUrl) URL.revokeObjectURL(asset.previewUrl);
          return;
        }
        loadedUrl = asset?.previewUrl || null;
        setDespuesAsset(asset);
      })
      .catch(() => {
        if (active) setDespuesAsset(null);
      });
    return () => {
      active = false;
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    };
  }, [invitationAfterFileId, invitationAfterFileMime, invitationAfterFileName]);

  const loadGuestPdfs = useCallback(async () => {
    try {
      const list = await apiFetch<UploadedGuestPdf[]>(`/api/events/${eventId}/guest-pdfs`);
      setGuestPdfs(list);
    } catch {
      // Keep UI responsive
    }
  }, [eventId]);

  useEffect(() => {
    loadGuestPdfs();
  }, [loadGuestPdfs]);

  const stats = useMemo(() => {
    let total = 0;
    let aComer = 0;
    let despues = 0;
    let adultos = 0;
    let adolescentes = 0;
    let menores = 0;
    let sent = 0;
    let confirmed = 0;
    let declined = 0;
    for (const g of guests) {
      if (g.rsvpStatus === 'declined') {
        declined++;
        continue;
      }
      total++;
      if (g.guestSegment === 'despues_de_comer') despues++;
      else aComer++;
      if (g.ageGroup === 'menor') menores++;
      else if (g.ageGroup === 'adolescente') adolescentes++;
      else adultos++;
      if (g.invitationSentAt) sent++;
      if (g.rsvpStatus === 'confirmed') confirmed++;
    }
    return {
      total,
      aComer,
      despues,
      adultos,
      adolescentes,
      menores,
      sent,
      confirmed,
      declined,
    };
  }, [guests]);

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = guests.filter((g) => {
      if (filter === 'declined') {
        if (g.rsvpStatus !== 'declined') return false;
      } else {
        if (g.rsvpStatus === 'declined') return false;
        if (filter === 'confirmed' && g.rsvpStatus !== 'confirmed') return false;
        if (filter === 'pending' && g.rsvpStatus !== 'pending') return false;
        if (filter === 'sent' && !g.invitationSentAt) return false;
        if (filter === 'unsent' && Boolean(g.invitationSentAt)) return false;
      }
      if (segmentTab !== 'all' && g.guestSegment !== segmentTab) return false;
      if (q) {
        const full = `${g.lastName} ${g.firstName} ${g.familyGroup} ${g.primaryGuestName} ${g.whatsapp} ${g.email}`.toLowerCase();
        if (!full.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) =>
      `${a.lastName}, ${a.firstName}`.localeCompare(`${b.lastName}, ${b.firstName}`, 'es', {
        sensitivity: 'base',
      })
    );
  }, [guests, search, segmentTab, filter]);

  const buildPersonalizedInviteUrl = (g: Guest): string => {
    void useCurrentPreviewOrigin;
    const origin = getPublicAppOrigin();
    return buildGuestPublicInviteUrl(origin, eventCode, g);
  };

  const buildInviteMessage = (g: Guest): string => {
    const url = buildPersonalizedInviteUrl(g);
    return formatInvitationMessage(invitationMessage, url);
  };

  const buildInviteSendHref = (g: Guest): { href: string; channel: 'whatsapp' | 'email' | 'none' } => {
    const msg = buildInviteMessage(g);
    if (g.whatsapp && g.whatsapp.trim()) {
      return { href: buildWhatsAppLink(g.whatsapp, msg), channel: 'whatsapp' };
    }
    if (g.email && g.email.trim()) {
      const subject = `Invitación · ${eventName}`;
      return {
        href: `mailto:${encodeURIComponent(g.email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(msg)}`,
        channel: 'email',
      };
    }
    return { href: '', channel: 'none' };
  };

  const handleMarkSent = async (guestIds: string[]) => {
    if (guestIds.length === 0) return;
    try {
      const versions: Record<string, number> = {};
      for (const gid of guestIds) {
        const g = guests.find((item) => item.id === gid);
        if (g?.rowVersion !== undefined) versions[gid] = g.rowVersion;
      }
      await apiFetch(`/api/events/${eventId}/guests/mark-sent`, {
        method: 'POST',
        body: JSON.stringify({ guestIds, versions }),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el envío.');
    }
  };

  const handleCopyGuestInvite = async (g: Guest) => {
    setError('');
    const ok = await copyTextToClipboard(buildPersonalizedInviteUrl(g));
    if (ok) {
      setCopiedGuestId(g.id);
      setTimeout(() => setCopiedGuestId(null), 2000);
    } else {
      setError('No se pudo copiar el enlace.');
    }
  };

  const handleCopyGuestMessage = async (g: Guest) => {
    setError('');
    const ok = await copyTextToClipboard(buildInviteMessage(g));
    if (ok) {
      setCopiedMsgGuestId(g.id);
      setTimeout(() => setCopiedMsgGuestId(null), 2000);
    } else {
      setError('No se pudo copiar el mensaje.');
    }
  };

  const getGuestImageAsset = (g: Guest): CachedInvitationImageAsset | null =>
    g.guestSegment === 'despues_de_comer' ? despuesAsset : aComerAsset;

  const handleWhatsAppInviteClick = (g: Guest, channel: 'whatsapp' | 'email' | 'none') => {
    const asset = getGuestImageAsset(g);
    if (channel === 'whatsapp' && asset?.pngBlob) {
      const copied = copyImageBlobSync(asset.pngBlob);
      if (copied) {
        setGuestFeedback(
          'Se copió la imagen de la invitación y se abrió WhatsApp con el texto y el link. Pegá la foto (Ctrl+V / Cmd+V) en el chat para que quede arriba del texto.'
        );
      }
    }
    void handleMarkSent([g.id]);
  };

  const handleSharePhotoAndText = async (g: Guest) => {
    const asset = getGuestImageAsset(g);
    if (!asset || !canUseNativeFileShare(asset.rawFile)) return;
    setError('');
    try {
      await navigator.share({
        files: [asset.rawFile],
        text: buildInviteMessage(g),
      });
      await handleMarkSent([g.id]);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setError('No se pudo abrir el menú de compartir del dispositivo.');
    }
  };

  const handleCopyPhotoBySegment = (seg: GuestSegment) => {
    const asset = seg === 'despues_de_comer' ? despuesAsset : aComerAsset;
    if (!asset?.pngBlob) {
      setError('La imagen todavía se está preparando o tu navegador no permite copiar imágenes.');
      return;
    }
    const ok = copyImageBlobSync(asset.pngBlob);
    if (ok) {
      setCopiedPhotoSeg(seg);
      setTimeout(() => setCopiedPhotoSeg(null), 2200);
    } else {
      setError('Tu navegador bloqueó la copia directa de imagen. Podés descargarla desde el botón Descargar.');
    }
  };

  const allVisibleSelected =
    filteredGuests.length > 0 && filteredGuests.every((g) => selectedIds.has(g.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredGuests.map((g) => g.id)));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddModal = () => {
    setEditingGuest(null);
    setFormLast('');
    setFormFirst('');
    setFormSegment(segmentTab === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer');
    setFormAgeGroup('adulto');
    setFormAllowedCompanions(0);
    setFormWhatsapp('');
    setFormEmail('');
    setFormGroup('');
    setFormStatus('pending');
    setFormDiet('none');
    setFormCeliacMode('');
    setFormDietOther('');
    setFormComment('');
    setFormPrimaryId('');
    setFormRelation('');
    setFormRelationOther('');
    setError('');
    setShowGuestModal(true);
  };

  const openEditModal = (g: Guest) => {
    setEditingGuest(g);
    setFormLast(g.lastName);
    setFormFirst(g.firstName);
    setFormSegment(g.guestSegment === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer');
    setFormAgeGroup(g.ageGroup || 'adulto');
    setFormAllowedCompanions(g.allowedCompanions || 0);
    setFormWhatsapp(g.whatsapp || '');
    setFormEmail(g.email || '');
    setFormGroup(g.familyGroup);
    setFormStatus(g.rsvpStatus);
    setFormDiet(g.diet);
    setFormCeliacMode(g.celiacMode);
    setFormDietOther(g.dietOther);
    setFormComment(g.comment);
    setFormPrimaryId(g.primaryGuestId || '');
    setFormRelation(g.companionRelation || '');
    setFormRelationOther(g.companionRelationOther || '');
    setError('');
    setShowGuestModal(true);
  };

  const handleSaveGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setGuestFeedback('');
    try {
      if (editingGuest) {
        const isAfterDinner = formSegment === 'despues_de_comer';
        await apiFetch(`/api/events/${eventId}/guests/${editingGuest.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            lastName: formLast,
            firstName: formFirst,
            guestSegment: formSegment,
            ageGroup: formAgeGroup,
            allowedCompanions: Number(formAllowedCompanions) || 0,
            whatsapp: formWhatsapp,
            email: formEmail,
            familyGroup: formGroup,
            rsvpStatus: formStatus,
            diet: isAfterDinner ? 'none' : formDiet,
            celiacMode: isAfterDinner ? '' : formCeliacMode,
            dietOther: isAfterDinner ? '' : formDietOther,
            comment: formComment,
            primaryGuestId: formPrimaryId || null,
            companionRelation: formPrimaryId ? formRelation : '',
            companionRelationOther: formPrimaryId && formRelation === 'Otro' ? formRelationOther : '',
            rowVersion: editingGuest.rowVersion ?? 1,
          }),
        });
      } else {
        const isAfterDinner = formSegment === 'despues_de_comer';
        const created = await apiFetch<{ id: string; inviteToken: string }>(
          `/api/events/${eventId}/guests`,
          {
            method: 'POST',
            body: JSON.stringify({
              lastName: formLast,
              firstName: formFirst,
              guestSegment: formSegment,
              ageGroup: formAgeGroup,
              allowedCompanions: Number(formAllowedCompanions) || 0,
              whatsapp: formWhatsapp,
              email: formEmail,
              familyGroup: formGroup,
              rsvpStatus: formStatus,
              diet: isAfterDinner ? 'none' : formDiet,
              celiacMode: isAfterDinner ? '' : formCeliacMode,
              dietOther: isAfterDinner ? '' : formDietOther,
              comment: formComment,
            }),
          }
        );
        if (created?.id) {
          setRecentGuestIds((prev) => [created.id, ...prev.filter((id) => id !== created.id)]);
        }
        if (segmentTab !== 'all' && segmentTab !== formSegment) {
          setSegmentTab(formSegment);
        }
        if (formStatus === 'declined') {
          setFilter('declined');
        } else if (filter === 'declined' || (filter !== 'all' && filter !== formStatus && filter !== 'unsent')) {
          setFilter('all');
        }
        if (search.trim()) {
          setSearch('');
        }
        setGuestFeedback(`Invitado agregado a la lista: ${formLast.trim()}, ${formFirst.trim()}.`);
      }
      setShowGuestModal(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el invitado.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSegmentPdf = async (fileId: string) => {
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/guest-pdfs/${fileId}`, { method: 'DELETE' });
      await loadGuestPdfs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el PDF.');
    }
  };

  const handleImportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    overrideSegment?: GuestSegment
  ) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append(
        'segment',
        overrideSegment || (segmentTab === 'despues_de_comer' ? 'despues_de_comer' : 'a_comer')
      );
      const preview = await apiFetch<{
        totalRows: number;
        duplicatesCount: number;
        items: ImportPreviewItem[];
      }>(`/api/events/${eventId}/guests/import-preview`, {
        method: 'POST',
        body: fd,
      });
      setImportPreview(preview);
      setShowImportModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al leer el archivo.');
    } finally {
      setBusy(false);
      inputEl.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/guests/import-confirm`, {
        method: 'POST',
        body: JSON.stringify({ items: importPreview.items }),
      });
      setShowImportModal(false);
      setImportPreview(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al importar invitados.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/guests/bulk-delete`, {
        method: 'POST',
        body: JSON.stringify({ guestIds: Array.from(selectedIds) }),
      });
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron eliminar los invitados.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSingle = async () => {
    if (!confirmDeleteSingle) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/events/${eventId}/guests/${confirmDeleteSingle.id}`, {
        method: 'DELETE',
      });
      setConfirmDeleteSingle(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async () => {
    if (!mergeTarget || !mergePartnerId) return;
    setBusy(true);
    setError('');
    try {
      const partnerGuest = guests.find((item) => item.id === mergePartnerId);
      await apiFetch(`/api/events/${eventId}/guests/merge`, {
        method: 'POST',
        body: JSON.stringify({
          keepId: mergeTarget.id,
          removeId: mergePartnerId,
          keepRowVersion: mergeTarget.rowVersion ?? 1,
          removeRowVersion: partnerGuest?.rowVersion ?? 1,
        }),
      });
      setMergeTarget(null);
      setMergePartnerId('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo combinar los registros.');
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = (status: RsvpStatus) => {
    if (status === 'confirmed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A684C]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#6F7E60]" />
          Confirmado
        </span>
      );
    }
    if (status === 'declined') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8F3D38]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#8F3D38]" />
          No asiste
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8A6823]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#C29B2B]" />
        Pendiente
      </span>
    );
  };

  const dietDisplay = (g: Guest) => {
    if (
      g.rsvpStatus === 'declined' ||
      g.guestSegment === 'despues_de_comer' ||
      g.diet === 'none'
    ) {
      return '';
    }
    if (g.diet === 'celiac') {
      return g.celiacMode === 'sealed'
        ? 'Celíaco/a (sellado)'
        : g.celiacMode === 'adapted'
        ? 'Celíaco/a (adaptado)'
        : 'Celíaco/a';
    }
    if (g.diet === 'other') return g.dietOther ? g.dietOther : 'Otro menú';
    return DIET_LABELS[g.diet];
  };

  // Guests eligible for "Enviar a todos" (non-companions, non-declined in current segment view)
  const bulkSendScopeGuests = useMemo(() => {
    const base = guests.filter((g) => !g.isCompanion && g.rsvpStatus !== 'declined');
    return segmentTab === 'all' ? base : base.filter((g) => g.guestSegment === segmentTab);
  }, [guests, segmentTab]);

  const unsentWithContact = useMemo(
    () =>
      bulkSendScopeGuests.filter(
        (g) => !g.invitationSentAt && (Boolean(g.whatsapp?.trim()) || Boolean(g.email?.trim()))
      ),
    [bulkSendScopeGuests]
  );

  const unsentWithoutContact = useMemo(
    () =>
      bulkSendScopeGuests.filter(
        (g) => !g.invitationSentAt && !g.whatsapp?.trim() && !g.email?.trim()
      ),
    [bulkSendScopeGuests]
  );

  const aComerPdfs = guestPdfs.filter((p) => p.segment === 'a_comer');
  const despuesPdfs = guestPdfs.filter((p) => p.segment === 'despues_de_comer');

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-4 border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Lista de invitados
        </h2>

        {(canModify || guestPdfs.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {canModify && (
              <>
              <button
                type="button"
                onClick={() =>
                  downloadAuthedFile(
                    `/api/events/${eventId}/guests/template`,
                    'plantilla_invitados_arpilar.xlsx'
                  ).catch((err) =>
                    setError(
                      err instanceof Error ? err.message : 'No se pudo descargar la plantilla.'
                    )
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 sm:px-3.5 sm:py-2 text-[11px] sm:text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
              >
                <Download className="h-3.5 w-3.5 text-[#6F7E60]" />
                <span>Plantilla</span>
                <span className="hidden sm:inline">Excel</span>
              </button>
              </>
            )}

            {/* Compact PDF / Excel Lists Trigger + Popover (top right) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowPdfMenu((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 sm:px-3.5 sm:py-2 text-[11px] sm:text-xs font-medium transition ${
                  showPdfMenu || guestPdfs.length > 0
                    ? 'border-[#8D987F] bg-[#F1F3EE] text-[#111111] hover:bg-[#E5EAE0]'
                    : 'border-[#D2D6D0] bg-white text-[#111111] hover:bg-[#F4F5F4]'
                }`}
                title="Subir o ver listas de invitados en PDF o Excel (.xlsx / .csv)"
              >
                <FileText className="h-3.5 w-3.5 text-[#5A684C]" />
                <span>Listas PDF / Excel</span>
                {guestPdfs.length > 0 && (
                  <span className="rounded-full bg-[#111111] px-1.5 py-0.2 text-[10px] font-semibold text-white tabular-nums">
                    {guestPdfs.length}
                  </span>
                )}
                <ChevronDown
                  className={`h-3 w-3 text-[#525550] transition-transform ${
                    showPdfMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showPdfMenu && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setShowPdfMenu(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-full mt-2 z-30 w-[calc(100vw-2rem)] max-w-[330px] sm:w-80 rounded-2xl border border-[#E4E6E3] bg-white p-3.5 shadow-xl space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-[#E4E6E3] pb-2">
                      <div>
                        <span className="block text-xs font-semibold text-[#111111]">
                          Listas (PDF / Excel)
                        </span>
                        <span className="block text-[10px] text-[#525550]">
                          Subí archivos .xlsx, .csv o .pdf para importar invitados.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPdfMenu(false)}
                        className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
                        aria-label="Cerrar"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {(
                      [
                        {
                          segment: 'a_comer' as GuestSegment,
                          title: 'A comer',
                          files: aComerPdfs,
                        },
                        {
                          segment: 'despues_de_comer' as GuestSegment,
                          title: 'Después de comer',
                          files: despuesPdfs,
                        },
                      ] as const
                    ).map((slot, idx) => (
                      <div
                        key={slot.segment}
                        className={`space-y-1.5 ${idx > 0 ? 'border-t border-[#E4E6E3] pt-2.5' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#111111]">{slot.title}</span>
                          {canModify && (
                            <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#E5EAE0] transition">
                              <Upload className="h-3 w-3 text-[#5A684C]" />
                              <span>Subir PDF / Excel</span>
                              <input
                                type="file"
                                accept=".xlsx,.csv,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                                onChange={(e) => {
                                  handleImportFileChange(e, slot.segment);
                                  setShowPdfMenu(false);
                                }}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>

                        {slot.files.length === 0 ? (
                          <p className="text-[11px] text-[#727570]">Sin archivos cargados</p>
                        ) : (
                          <ul className="divide-y divide-[#E4E6E3] rounded-xl border border-[#E4E6E3] bg-[#F8F9F7]">
                            {slot.files.map((pdf) => (
                              <li
                                key={pdf.id}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-[#111111]">
                                    {pdf.originalName}
                                  </p>
                                  <p className="text-[10px] text-[#525550] tabular-nums">
                                    {Math.max(1, Math.round(pdf.sizeBytes / 1024))} KB
                                  </p>
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      downloadAuthedFile(
                                        `/api/files/${pdf.id}`,
                                        pdf.originalName
                                      ).catch((err) =>
                                        setError(
                                          err instanceof Error
                                            ? err.message
                                            : 'No se pudo descargar.'
                                        )
                                      )
                                    }
                                    className="rounded-full p-1 text-[#5A684C] hover:bg-white"
                                    title="Descargar"
                                  >
                                    <Download className="h-3 w-3" />
                                  </button>
                                  {canModify && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSegmentPdf(pdf.id)}
                                      className="rounded-full p-1 text-[#8F3D38] hover:bg-white"
                                      title="Eliminar"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {canModify && (
              <>
                <button
                  type="button"
                  onClick={() => setShowSendAllModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-[#111111] hover:bg-[#E5EAE0] transition"
                >
                  <Send className="h-3.5 w-3.5 text-[#5A684C]" />
                  <span>Enviar a todos</span>
                </button>
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white hover:bg-[#232323] transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Agregar</span>
                  <span className="hidden sm:inline">invitado</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs text-[#8F3D38]">
          {error}
        </div>
      )}
      {guestFeedback && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs text-[#111111]">
          <span>{guestFeedback}</span>
          <button
            type="button"
            onClick={() => setGuestFeedback('')}
            className="text-[#232323] hover:text-[#111111]"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Segment Switcher + Search & Status Filters */}
      <div className="space-y-2.5 sm:space-y-3 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
          {/* Two Lists Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: 'all', label: `Todos (${stats.total})` },
              { id: 'a_comer', label: `A comer (${stats.aComer})` },
              { id: 'despues_de_comer', label: `Desp. comer (${stats.despues})`, fullLabel: `Después de comer (${stats.despues})` },
            ].map((seg) => (
              <button
                key={seg.id}
                type="button"
                onClick={() => setSegmentTab(seg.id as 'all' | GuestSegment)}
                className={`rounded-full px-3 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-medium transition whitespace-nowrap shrink-0 tabular-nums ${
                  segmentTab === seg.id
                    ? 'bg-[#111111] text-white'
                    : 'bg-[#F4F5F4] text-[#232323] hover:bg-[#E4E6E3]'
                }`}
              >
                {'fullLabel' in seg ? (
                  <>
                    <span className="sm:hidden">{seg.label}</span>
                    <span className="hidden sm:inline">{seg.fullLabel}</span>
                  </>
                ) : (
                  seg.label
                )}
              </button>
            ))}
          </div>

          {/* Search + Mobile Status Select */}
          <div className="flex items-center gap-2 w-full lg:max-w-xs min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#727570]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar invitado..."
                className="w-full min-w-0 rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] pl-9 pr-3 py-1.5 sm:py-2 text-xs sm:text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as typeof filter)}
              aria-label="Filtrar por estado"
              className="md:hidden h-[34px] shrink-0 max-w-[140px] rounded-xl border border-[#D2D6D0] bg-white px-2.5 text-[11px] font-medium text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            >
              <option value="all">Todos</option>
              <option value="confirmed">Confirmados</option>
              <option value="pending">Pendientes</option>
              <option value="declined">No asisten ({stats.declined})</option>
              <option value="unsent">Sin enviar</option>
              <option value="sent">Enviadas</option>
            </select>
          </div>
        </div>

        <div className="hidden md:flex flex-wrap items-center gap-1.5 border-t border-[#E4E6E3] pt-3">
          {[
            { id: 'all', label: 'Todos los estados', activeClass: 'bg-[#111111] text-white' },
            { id: 'confirmed', label: 'Confirmados', activeClass: 'bg-[#232323] text-white ring-1 ring-[#6F7E60]' },
            { id: 'pending', label: 'Pendientes RSVP', activeClass: 'bg-[#8A6823] text-white' },
            { id: 'declined', label: `No asisten (${stats.declined})`, activeClass: 'bg-[#8F3D38] text-white' },
            { id: 'unsent', label: 'Sin enviar invitación', activeClass: 'bg-[#111111] text-white' },
            { id: 'sent', label: 'Invitación enviada', activeClass: 'bg-[#232323] text-white ring-1 ring-[#6F7E60]' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id as typeof filter)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition whitespace-nowrap tabular-nums ${
                filter === f.id
                  ? f.activeClass
                  : 'bg-[#F4F5F4] text-[#111111] hover:bg-[#E4E6E3]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bulk action bar */}
      {canModify && selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs">
          <span className="font-medium text-[#111111] tabular-nums">
            {selectedIds.size}{' '}
            {selectedIds.size === 1 ? 'invitado seleccionado' : 'invitados seleccionados'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleMarkSent(Array.from(selectedIds))}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#6F7E60] bg-white px-3 py-1.5 font-medium text-[#111111] hover:bg-[#F4F5F4]"
            >
              <Check className="h-3.5 w-3.5 text-[#5A684C]" />
              <span>Marcar enviadas</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-full px-3 py-1.5 font-medium text-[#232323] hover:bg-white/70"
            >
              Deseleccionar
            </button>
            <button
              type="button"
              onClick={() => setConfirmBulkDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#8F3D38] px-3.5 py-1.5 font-medium text-white hover:bg-[#732E2A]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Borrar seleccionados</span>
            </button>
          </div>
        </div>
      )}

      {/* Guests List: Mobile Cards (< md) + App Format Table (md+) */}
      <div className="overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white">
        {filteredGuests.length === 0 ? (
          <div className="p-12 text-center text-sm text-[#525550]">
            No hay invitados que coincidan con el filtro seleccionado.
          </div>
        ) : (
          <>
            {/* Mobile compact rows with expandable ··· drawer */}
            <div className="divide-y divide-[#E4E6E3] md:hidden">
              {filteredGuests.map((g) => {
                const sendTarget = buildInviteSendHref(g);
                const dietTxt = dietDisplay(g);
                const isRecent = recentGuestIds.includes(g.id);
                const isExpanded = expandedMobileGuestIds.has(g.id);
                return (
                  <div
                    key={g.id}
                    className={`px-3 py-2.5 text-xs ${isRecent ? 'bg-[#F1F3EE]/60' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {canModify && (
                          <button
                            type="button"
                            onClick={() => toggleSelectRow(g.id)}
                            className="text-[#5A684C] shrink-0"
                            aria-label="Seleccionar invitado"
                          >
                            {selectedIds.has(g.id) ? (
                              <CheckSquare className="h-4 w-4" />
                            ) : (
                              <Square className="h-4 w-4 text-[#C6C2B8]" />
                            )}
                          </button>
                        )}
                        <div
                          className="min-w-0 flex-1 cursor-pointer"
                          onClick={() => toggleMobileGuestExpand(g.id)}
                        >
                          <p className="text-[13px] font-medium text-[#111111] truncate">
                            {g.lastName}, {g.firstName}
                          </p>
                          <p className="text-[11px] text-[#525550] truncate">
                            {g.guestSegment === 'despues_de_comer'
                              ? 'Después de comer'
                              : 'A comer'}
                            {!isCoctel && g.guestSegment !== 'despues_de_comer' && g.tableName
                              ? ` · ${g.tableName}`
                              : ''}
                            {g.allowedCompanions > 0 ? ` · +${g.allowedCompanions}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {statusBadge(g.rsvpStatus)}
                        <button
                          type="button"
                          onClick={() => toggleMobileGuestExpand(g.id)}
                          aria-expanded={isExpanded}
                          aria-label="Ver detalles del invitado"
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-full border transition ${
                            isExpanded
                              ? 'border-[#111111] bg-[#111111] text-white'
                              : 'border-[#E4E6E3] bg-[#F8F9F7] text-[#232323] hover:bg-[#F4F5F4]'
                          }`}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-2 ml-6 rounded-xl border border-[#E4E6E3] bg-[#F8F9F7] p-2.5 space-y-2 text-[11px] text-[#232323]">
                        <div className="space-y-0.5">
                          <p className="text-[#525550]">
                            {AGE_LABELS[g.ageGroup || 'adulto']}
                            {g.allowedCompanions > 0
                              ? ` · +${g.allowedCompanions} acomp.`
                              : ''}
                            {' · '}
                            {g.invitationSentAt ? 'Invitación enviada' : 'Sin enviar invitación'}
                          </p>
                          {g.whatsapp && <p className="tabular-nums">WhatsApp: {g.whatsapp}</p>}
                          {g.email && <p className="truncate">Mail: {g.email}</p>}
                          {g.guestSegment !== 'despues_de_comer' && (
                            <>
                              {isCoctel ? (
                                <p>Mesa: —</p>
                              ) : (
                                g.tableName && <p>Mesa: {g.tableName}</p>
                              )}
                              <p>
                                Menú:{' '}
                                <span
                                  className={
                                    dietTxt ? 'font-medium text-[#5A684C]' : 'text-[#525550]'
                                  }
                                >
                                  {dietTxt ||
                                    (g.rsvpStatus === 'declined' ? '—' : 'Sin restricción')}
                                </span>
                              </p>
                            </>
                          )}
                          {g.comment && <p className="italic text-[#525550]">“{g.comment}”</p>}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E6E3] pt-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canModify && sendTarget.channel !== 'none' ? (
                              <>
                                {(() => {
                                  const asset = getGuestImageAsset(g);
                                  return sendTarget.channel === 'whatsapp' &&
                                    asset &&
                                    canUseNativeFileShare(asset.rawFile) ? (
                                    <button
                                      type="button"
                                      onClick={() => handleSharePhotoAndText(g)}
                                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                        g.invitationSentAt
                                          ? 'border border-[#8D987F] bg-white text-[#111111]'
                                          : 'bg-[#111111] text-white'
                                      }`}
                                    >
                                      <Share2 className="h-3 w-3" />
                                      <span>{g.invitationSentAt ? 'Reenviar foto' : 'Foto + texto'}</span>
                                    </button>
                                  ) : null;
                                })()}
                                <a
                                  href={sendTarget.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => handleWhatsAppInviteClick(g, sendTarget.channel)}
                                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                    g.invitationSentAt
                                      ? 'border border-[#8D987F] bg-white text-[#111111]'
                                      : 'bg-[#111111] text-white'
                                  }`}
                                >
                                  {sendTarget.channel === 'whatsapp' ? (
                                    <MessageCircle className="h-3 w-3" />
                                  ) : (
                                    <Mail className="h-3 w-3" />
                                  )}
                                  <span>{g.invitationSentAt ? 'Reenviar' : 'Enviar'}</span>
                                </a>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCopyGuestMessage(g)}
                                className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#232323]"
                              >
                                <Copy className="h-3 w-3" />
                                <span>{copiedMsgGuestId === g.id ? 'Copiado' : 'Copiar mensaje'}</span>
                              </button>
                            )}
                            {onOpenPublicPreview && !g.isCompanion && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPublicPreview(eventCode, g.inviteToken, g.invitePayloadToken)
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#232323]"
                                title="Probar invitación personalizada"
                              >
                                <ExternalLink className="h-3 w-3 text-[#6F7E60]" />
                                <span>Probar</span>
                              </button>
                            )}
                          </div>

                          {canModify && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(g)}
                                className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#232323]"
                                title="Editar"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSingle(g)}
                                className="rounded-full border border-[#E5C6C3] bg-white p-1.5 text-[#8F3D38]"
                                title="Eliminar"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop App Format Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E6E3] bg-[#F4F5F4] text-xs font-medium text-[#525550] divide-x divide-[#E4E6E3]">
                    {canModify && (
                      <th className="py-3 pl-4 pr-2 w-9">
                        <button
                          type="button"
                          onClick={toggleSelectAll}
                          title="Seleccionar todos"
                          className="flex items-center justify-center text-[#5A684C]"
                        >
                          {allVisibleSelected ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4 text-[#727570]" />
                          )}
                        </button>
                      </th>
                    )}
                    <th className="py-3 px-3">Apellido y nombre</th>
                    <th className="py-3 px-2.5 text-center">+1</th>
                    <th className="py-3 px-2.5">Edad</th>
                    <th className="py-3 px-3">Contacto</th>
                    <th className="py-3 px-2.5">Lista</th>
                    <th className="py-3 px-3">Invitación</th>
                    <th className="py-3 px-2.5">Asistencia</th>
                    {segmentTab !== 'despues_de_comer' && (
                      <>
                        <th className="py-3 px-2.5">Menú</th>
                        <th className="py-3 px-2.5">Mesa</th>
                      </>
                    )}
                    {canModify && <th className="py-3 px-4 text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E3] text-xs">
                  {filteredGuests.map((g) => {
                    const sendTarget = buildInviteSendHref(g);
                    const dietTxt = dietDisplay(g);
                    const isRecent = recentGuestIds.includes(g.id);

                    return (
                      <tr
                        key={g.id}
                        className={`divide-x divide-[#E4E6E3] hover:bg-[#F4F5F4]/50 transition-colors ${
                          isRecent ? 'bg-[#F1F3EE]/60' : ''
                        }`}
                      >
                        {canModify && (
                          <td className="py-3 pl-4 pr-2">
                            <button
                              type="button"
                              onClick={() => toggleSelectRow(g.id)}
                              className="flex items-center justify-center text-[#5A684C]"
                            >
                              {selectedIds.has(g.id) ? (
                                <CheckSquare className="h-4 w-4" />
                              ) : (
                                <Square className="h-4 w-4 text-[#C6C2B8]" />
                              )}
                            </button>
                          </td>
                        )}

                        <td className="py-3 px-3">
                          <p className="font-medium text-[#111111]">
                            {g.lastName}, {g.firstName}
                          </p>
                        </td>

                        <td className="py-3 px-2.5 text-center tabular-nums text-[#111111]">
                          {g.isCompanion ? '—' : g.allowedCompanions > 0 ? `+${g.allowedCompanions}` : '0'}
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap">
                          <span
                            className={`text-[11px] ${
                              g.ageGroup === 'menor'
                                ? 'font-medium text-[#8A6823]'
                                : g.ageGroup === 'adolescente'
                                ? 'font-medium text-[#5A684C]'
                                : 'text-[#232323]'
                            }`}
                          >
                            {AGE_LABELS[g.ageGroup || 'adulto']}
                          </span>
                        </td>

                        <td className="py-3 px-3 max-w-[200px]">
                          <div className="space-y-0.5 text-[11px] text-[#232323]">
                            {g.whatsapp && <p className="tabular-nums truncate">{g.whatsapp}</p>}
                            {g.email && <p className="truncate text-[#525550]">{g.email}</p>}
                            {!g.whatsapp && !g.email && (
                              <span className="text-[#727570]">Sin contacto</span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap text-[11px] text-[#232323]">
                          {g.guestSegment === 'despues_de_comer' ? 'Después de comer' : 'A comer'}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {canModify && sendTarget.channel !== 'none' ? (
                              <>
                                <a
                                  href={sendTarget.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => handleWhatsAppInviteClick(g, sendTarget.channel)}
                                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                                    g.invitationSentAt
                                      ? 'border border-[#8D987F] bg-[#F1F3EE] text-[#111111] hover:bg-[#E5EAE0]'
                                      : 'bg-[#111111] text-white hover:bg-[#232323]'
                                  }`}
                                  title={
                                    sendTarget.channel === 'whatsapp'
                                      ? getGuestImageAsset(g)
                                        ? 'Copiar foto + abrir WhatsApp con texto y link'
                                        : 'Enviar invitación por WhatsApp'
                                      : 'Enviar invitación por Mail'
                                  }
                                >
                                  {sendTarget.channel === 'whatsapp' ? (
                                    <MessageCircle className="h-3 w-3" />
                                  ) : (
                                    <Mail className="h-3 w-3" />
                                  )}
                                  <span>{g.invitationSentAt ? 'Enviada' : 'Enviar'}</span>
                                </a>
                                {(() => {
                                  const asset = getGuestImageAsset(g);
                                  return sendTarget.channel === 'whatsapp' &&
                                    asset &&
                                    canUseNativeFileShare(asset.rawFile) ? (
                                    <button
                                      type="button"
                                      onClick={() => handleSharePhotoAndText(g)}
                                      className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#5A684C] hover:bg-[#F4F5F4]"
                                      title="Compartir foto + texto en un paso"
                                      aria-label="Compartir foto + texto en un paso"
                                    >
                                      <Share2 className="h-3 w-3" />
                                    </button>
                                  ) : null;
                                })()}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCopyGuestInvite(g)}
                                className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#232323] hover:bg-[#F4F5F4]"
                                title="Copiar enlace personalizado"
                              >
                                <Copy className="h-3 w-3" />
                                <span>{copiedGuestId === g.id ? 'Copiado' : 'Link'}</span>
                              </button>
                            )}
                            {onOpenPublicPreview && !g.isCompanion && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPublicPreview(
                                    eventCode,
                                    g.inviteToken,
                                    g.invitePayloadToken
                                  )
                                }
                                className="rounded-full border border-[#D2D6D0] bg-white p-1.5 text-[#6F7E60] hover:bg-[#F4F5F4]"
                                title="Probar enlace RSVP personalizado"
                                aria-label="Probar enlace RSVP personalizado"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap">{statusBadge(g.rsvpStatus)}</td>

                        {segmentTab !== 'despues_de_comer' && (
                          <>
                            <td className="py-3 px-2.5 text-[11px] whitespace-nowrap">
                              {g.guestSegment === 'despues_de_comer' ||
                              g.rsvpStatus === 'declined' ? (
                                <span className="text-[#727570]">—</span>
                              ) : dietTxt ? (
                                <span className="font-medium text-[#5A684C]">{dietTxt}</span>
                              ) : (
                                <span className="text-[#727570]">Sin restricción</span>
                              )}
                            </td>

                            <td className="py-3 px-2.5 text-[11px] text-[#232323] whitespace-nowrap">
                              {isCoctel ||
                              g.guestSegment === 'despues_de_comer' ||
                              g.rsvpStatus === 'declined' ? (
                                <span className="text-[#727570]">—</span>
                              ) : (
                                g.tableName || <span className="text-[#727570]">Sin mesa</span>
                              )}
                            </td>
                          </>
                        )}

                        {canModify && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {g.possibleDuplicate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMergeTarget(g);
                                    setMergePartnerId('');
                                  }}
                                  className="rounded-full p-1.5 text-[#8A6823] hover:bg-[#FEF9E3]"
                                  title="Posible duplicado · Combinar"
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(g)}
                                className="rounded-full p-1.5 text-[#232323] hover:bg-[#F4F5F4]"
                                title="Ver / editar"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSingle(g)}
                                className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1]"
                                title="Eliminar"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Compact single-row summary below the guest list */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-5 py-3 text-xs text-[#232323] tabular-nums">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span>
            Total: <strong className="font-semibold text-[#111111]">{stats.total}</strong>
          </span>
          <span>
            A comer: <strong className="font-semibold text-[#5A684C]">{stats.aComer}</strong>
          </span>
          <span>
            Después: <strong className="font-semibold text-[#111111]">{stats.despues}</strong>
          </span>
          <span className="hidden sm:inline text-[#E4E6E3]">|</span>
          <span>
            Adultos: <strong className="font-semibold text-[#111111]">{stats.adultos}</strong>
          </span>
          <span>
            Adolescentes: <strong className="font-semibold text-[#111111]">{stats.adolescentes}</strong>
          </span>
          <span>
            Menores: <strong className="font-semibold text-[#111111]">{stats.menores}</strong>
          </span>
        </div>
        <span>
          Enviadas / Conf.:{' '}
          <strong className="font-semibold text-[#111111]">
            {stats.sent} / {stats.confirmed}
          </strong>
        </span>
      </div>

      {isPreviewEnv && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-4 py-2.5 text-xs text-[#525550]">
          <span>
            Los enlaces apuntan a{' '}
            <strong className="font-medium text-[#111111]">
              {useCurrentPreviewOrigin ? 'este entorno de prueba' : 'la app publicada'}
            </strong>
            .
          </span>
          <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer font-medium text-[#111111]">
            <input
              type="checkbox"
              checked={useCurrentPreviewOrigin}
              onChange={(e) => setUseCurrentOriginForPreview(e.target.checked)}
              className="accent-[#6F7E60]"
            />
            <span>Usar vista previa actual</span>
          </label>
        </div>
      )}

      {/* Bulk Send Invitations Modal ("Enviar a todos") */}
      {showSendAllModal && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between border-b border-[#E4E6E3] pb-3.5">
              <div>
                <h3 className="text-lg font-medium text-[#111111]">
                  Enviar invitaciones personalizadas
                </h3>
                <p className="mt-1 text-xs text-[#525550] tabular-nums">
                  {bulkSendScopeGuests.filter((g) => Boolean(g.invitationSentAt)).length} /{' '}
                  {bulkSendScopeGuests.length} enviadas
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSendAllModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isPreviewEnv && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-white px-4 py-2.5 text-xs text-[#525550]">
                <span>
                  Destino:{' '}
                  <strong className="font-medium text-[#111111]">
                    {useCurrentPreviewOrigin ? 'Vista previa actual' : 'App publicada'}
                  </strong>
                </span>
                <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer font-medium text-[#111111]">
                  <input
                    type="checkbox"
                    checked={useCurrentPreviewOrigin}
                    onChange={(e) => setUseCurrentOriginForPreview(e.target.checked)}
                    className="accent-[#6F7E60]"
                  />
                  <span>Usar vista previa actual</span>
                </label>
              </div>
            )}

            {(aComerAsset || despuesAsset) && (
              <div className="rounded-2xl border border-[#8D987F]/60 bg-[#F8F9F7] p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-[#232323]">
                  <ImageIcon className="h-4 w-4 shrink-0 text-[#5A684C] mt-0.5" />
                  <p className="leading-snug">
                    <strong className="font-medium text-[#111111]">Foto arriba + texto y link debajo:</strong>{' '}
                    al tocar <em>Enviar por WhatsApp</em> se copia la imagen al portapapeles y se abre el chat con el texto y link; pegá la foto (<span className="font-mono">Ctrl+V / Cmd+V</span>) en el chat antes de enviar. En celulares compatibles también podés usar <em>Foto + texto</em>.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {aComerAsset && (
                    <div className="flex items-center gap-2 rounded-xl border border-[#E4E6E3] bg-white px-2.5 py-1.5">
                      <img
                        src={aComerAsset.previewUrl}
                        alt="Invitación A comer"
                        className="h-9 w-9 rounded object-cover border border-[#E4E6E3]"
                      />
                      <span className="text-[11px] font-medium text-[#111111]">A comer</span>
                      <button
                        type="button"
                        onClick={() => handleCopyPhotoBySegment('a_comer')}
                        className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                      >
                        <Copy className="h-3 w-3 text-[#5A684C]" />
                        <span>{copiedPhotoSeg === 'a_comer' ? 'Foto copiada' : 'Copiar foto'}</span>
                      </button>
                      {invitationFileId && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthedFile(
                              `/api/files/${invitationFileId}`,
                              invitationFileName || 'invitacion_a_comer.png'
                            ).catch(() => {})
                          }
                          className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
                          title="Descargar imagen"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                  {despuesAsset && (
                    <div className="flex items-center gap-2 rounded-xl border border-[#E4E6E3] bg-white px-2.5 py-1.5">
                      <img
                        src={despuesAsset.previewUrl}
                        alt="Invitación Después de comer"
                        className="h-9 w-9 rounded object-cover border border-[#E4E6E3]"
                      />
                      <span className="text-[11px] font-medium text-[#111111]">Después</span>
                      <button
                        type="button"
                        onClick={() => handleCopyPhotoBySegment('despues_de_comer')}
                        className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                      >
                        <Copy className="h-3 w-3 text-[#5A684C]" />
                        <span>
                          {copiedPhotoSeg === 'despues_de_comer' ? 'Foto copiada' : 'Copiar foto'}
                        </span>
                      </button>
                      {invitationAfterFileId && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthedFile(
                              `/api/files/${invitationAfterFileId}`,
                              invitationAfterFileName || 'invitacion_despues.png'
                            ).catch(() => {})
                          }
                          className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
                          title="Descargar imagen"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {unsentWithContact.length === 0 && unsentWithoutContact.length === 0 ? (
              <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] p-6 text-center text-xs font-medium text-[#111111]">
                Todas las invitaciones de esta lista ya fueron marcadas como enviadas.
              </div>
            ) : (
              <>
                {unsentWithContact.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-medium text-[#111111] tabular-nums">
                        Pendientes con contacto ({unsentWithContact.length})
                      </p>
                      <button
                        type="button"
                        onClick={() => handleMarkSent(unsentWithContact.map((g) => g.id))}
                        className="text-xs font-medium text-[#5A684C] hover:underline"
                      >
                        Marcar todas como enviadas
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-[#E4E6E3] rounded-2xl border border-[#E4E6E3] bg-white">
                      {unsentWithContact.map((g) => {
                        const target = buildInviteSendHref(g);
                        const asset = getGuestImageAsset(g);
                        const canShareThis =
                          target.channel === 'whatsapp' && asset && canUseNativeFileShare(asset.rawFile);
                        return (
                          <div
                            key={g.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-[#111111] truncate">
                                {g.lastName}, {g.firstName}
                              </p>
                              <p className="text-[11px] text-[#525550] truncate">
                                {g.whatsapp || g.email} ·{' '}
                                {g.guestSegment === 'despues_de_comer'
                                  ? 'Después de comer'
                                  : 'A comer'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {canShareThis && (
                                <button
                                  type="button"
                                  onClick={() => handleSharePhotoAndText(g)}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-3 py-1.5 text-[11px] font-medium text-[#111111] hover:bg-[#E5EAE0] transition"
                                >
                                  <Share2 className="h-3.5 w-3.5 text-[#5A684C]" />
                                  <span>Foto + texto</span>
                                </button>
                              )}
                              <a
                                href={target.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => handleWhatsAppInviteClick(g, target.channel)}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#232323] transition"
                              >
                                {target.channel === 'whatsapp' ? (
                                  <MessageCircle className="h-3.5 w-3.5" />
                                ) : (
                                  <Mail className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {target.channel === 'whatsapp'
                                    ? 'Enviar por WhatsApp'
                                    : 'Enviar por Mail'}
                                </span>
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {unsentWithoutContact.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#8A6823] tabular-nums">
                      Sin contacto ({unsentWithoutContact.length})
                    </p>
                    <div className="max-h-40 overflow-y-auto divide-y divide-[#E4E6E3] rounded-2xl border border-[#E4E6E3] bg-white">
                      {unsentWithoutContact.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-2 px-4 py-2 text-xs"
                        >
                          <span className="font-medium text-[#111111] truncate">
                            {g.lastName}, {g.firstName}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                handleCopyGuestMessage(g);
                                handleMarkSent([g.id]);
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{copiedMsgGuestId === g.id ? 'Copiado' : 'Copiar texto + link'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowSendAllModal(false);
                                openEditModal(g);
                              }}
                              className="text-[11px] font-medium text-[#5A684C] hover:underline"
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end pt-2 border-t border-[#E4E6E3]">
              <button
                type="button"
                onClick={() => setShowSendAllModal(false)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Guest Modal */}
      {showGuestModal && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3.5">
              <h3 className="text-lg font-medium tracking-[-0.015em] text-[#111111]">
                {editingGuest ? 'Editar invitado' : 'Agregar invitado'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuestModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGuest} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Apellido *
                  </label>
                  <input
                    type="text"
                    value={formLast}
                    onChange={(e) => setFormLast(e.target.value)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Nombre *
                  </label>
                  <input
                    type="text"
                    value={formFirst}
                    onChange={(e) => setFormFirst(e.target.value)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Lista *</label>
                  <select
                    value={formSegment}
                    onChange={(e) => setFormSegment(e.target.value as GuestSegment)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="a_comer">A comer</option>
                    <option value="despues_de_comer">Después de comer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Acompañantes (+1)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={formAllowedCompanions}
                    onChange={(e) => setFormAllowedCompanions(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Edad</label>
                  <select
                    value={formAgeGroup}
                    onChange={(e) => setFormAgeGroup(e.target.value as GuestAgeGroup)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="adulto">Adulto</option>
                    <option value="adolescente">Adolescente</option>
                    <option value="menor">Menor</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    WhatsApp (opcional)
                  </label>
                  <input
                    type="text"
                    value={formWhatsapp}
                    onChange={(e) => setFormWhatsapp(e.target.value)}
                    placeholder="+54 9 11 ..."
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Mail (opcional)
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="nombre@ejemplo.com"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Grupo o familia (opcional)
                  </label>
                  <input
                    type="text"
                    value={formGroup}
                    onChange={(e) => setFormGroup(e.target.value)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Asistencia
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as RsvpStatus)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="pending">Pendiente</option>
                    <option value="confirmed">Confirmado</option>
                    <option value="declined">No asiste</option>
                  </select>
                </div>
              </div>

              {formSegment !== 'despues_de_comer' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Restricción alimentaria
                    </label>
                    <select
                      value={formDiet}
                      onChange={(e) => setFormDiet(e.target.value as DietType)}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="none">Ninguna</option>
                      <option value="celiac">Celíaco/a</option>
                      <option value="vegetarian">Vegetariano/a</option>
                      <option value="vegan">Vegano/a</option>
                      <option value="other">Otro</option>
                    </select>
                  </div>

                  {formDiet === 'celiac' && (
                    <div className="space-y-1.5 rounded-xl border border-[#8D987F] bg-[#F1F3EE] p-3 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={formCeliacMode === 'sealed'}
                          onChange={() => setFormCeliacMode('sealed')}
                          className="accent-[#6F7E60]"
                        />
                        <span>Menú sellado (100% libre de gluten)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={formCeliacMode === 'adapted'}
                          onChange={() => setFormCeliacMode('adapted')}
                          className="accent-[#6F7E60]"
                        />
                        <span>Menú adaptado (sin garantía de contaminación cruzada)</span>
                      </label>
                    </div>
                  )}

                  {formDiet === 'other' && (
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Detalle de restricción
                      </label>
                      <input
                        type="text"
                        value={formDietOther}
                        onChange={(e) => setFormDietOther(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                  )}
                </>
              )}

              {editingGuest && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      ¿Acompaña a alguien?
                    </label>
                    <select
                      value={formPrimaryId}
                      onChange={(e) => setFormPrimaryId(e.target.value)}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">No (Invitado principal)</option>
                      {guests
                        .filter((other) => other.id !== editingGuest.id)
                        .map((other) => (
                          <option key={other.id} value={other.id}>
                            {other.lastName}, {other.firstName}
                          </option>
                        ))}
                    </select>
                  </div>
                  {formPrimaryId && (
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Vínculo
                      </label>
                      <select
                        value={formRelation}
                        onChange={(e) => setFormRelation(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      >
                        <option value="">Seleccionar...</option>
                        <option value="Pareja">Pareja</option>
                        <option value="Familiar">Familiar</option>
                        <option value="Hijo/hija">Hijo/hija</option>
                        <option value="Otro">Otro</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Comentario</label>
                <textarea
                  rows={2}
                  value={formComment}
                  onChange={(e) => setFormComment(e.target.value)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E6E3]">
                <button
                  type="button"
                  onClick={() => setShowGuestModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  {busy ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel / PDF Import Review Modal */}
      {showImportModal && importPreview && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between border-b border-[#E4E6E3] pb-3.5">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[#111111]">
                  Confirmar importación ({importPreview.items.length})
                </h3>
                {importPreview.duplicatesCount > 0 && (
                  <p className="mt-1 text-xs text-[#8A6823] tabular-nums">
                    {importPreview.duplicatesCount} posibles repeticiones detectadas
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-96 overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] divide-y divide-[#E4E6E3]">
              {importPreview.items.map((item, idx) => (
                <div
                  key={idx}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-[#111111]">
                      {item.lastName}, {item.firstName}
                    </span>
                    {(item.whatsapp || item.email) && (
                      <span className="ml-2 text-[#525550]">
                        · {item.whatsapp || item.email}
                      </span>
                    )}
                    {item.duplicateWarning && (
                      <span className="ml-2 font-medium text-[#8A6823]">
                        ({item.duplicateWarning})
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <select
                      value={item.guestSegment}
                      onChange={(e) => {
                        const val = e.target.value as GuestSegment;
                        setImportPreview((prev) =>
                          prev
                            ? {
                                ...prev,
                                items: prev.items.map((it, i) =>
                                  i === idx ? { ...it, guestSegment: val } : it
                                ),
                              }
                            : null
                        );
                      }}
                      className="rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-2 py-1 text-[11px]"
                    >
                      <option value="a_comer">A comer</option>
                      <option value="despues_de_comer">Después</option>
                    </select>
                    <select
                      value={item.ageGroup}
                      onChange={(e) => {
                        const val = e.target.value as GuestAgeGroup;
                        setImportPreview((prev) =>
                          prev
                            ? {
                                ...prev,
                                items: prev.items.map((it, i) =>
                                  i === idx ? { ...it, ageGroup: val } : it
                                ),
                              }
                            : null
                        );
                      }}
                      className="rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-2 py-1 text-[11px]"
                    >
                      <option value="adulto">Adulto</option>
                      <option value="adolescente">Adolescente</option>
                      <option value="menor">Menor</option>
                    </select>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      title="Acompañantes (+1)"
                      value={item.allowedCompanions}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setImportPreview((prev) =>
                          prev
                            ? {
                                ...prev,
                                items: prev.items.map((it, i) =>
                                  i === idx ? { ...it, allowedCompanions: val } : it
                                ),
                              }
                            : null
                        );
                      }}
                      className="w-12 rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-1.5 py-1 text-center text-[11px] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setImportPreview((prev) =>
                          prev
                            ? {
                                ...prev,
                                totalRows: prev.items.length - 1,
                                items: prev.items.filter((_, i) => i !== idx),
                              }
                            : null
                        )
                      }
                      className="text-[#8F3D38] hover:underline ml-1"
                    >
                      Quitar
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy || importPreview.items.length === 0}
                onClick={handleConfirmImport}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
              >
                {busy ? 'Importando...' : `Confirmar (${importPreview.items.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Merge Duplicates Modal */}
      {mergeTarget && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium text-[#111111] flex items-center gap-2">
              <GitMerge className="h-4 w-4 text-[#6F7E60]" />
              Combinar posible duplicado
            </h3>
            <p className="mt-2 text-xs text-[#525550]">
              Conservaremos a{' '}
              <strong className="text-[#111111]">
                {mergeTarget.lastName}, {mergeTarget.firstName}
              </strong>{' '}
              y unificaremos con el registro elegido.
            </p>
            <select
              value={mergePartnerId}
              onChange={(e) => setMergePartnerId(e.target.value)}
              className="mt-4 w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2.5 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
            >
              <option value="">Elegir registro a combinar...</option>
              {guests
                .filter((g) => g.id !== mergeTarget.id)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.lastName}, {g.firstName} (
                    {g.rsvpStatus === 'confirmed'
                      ? 'Confirmado'
                      : g.rsvpStatus === 'declined'
                      ? 'No asiste'
                      : 'Pendiente'}
                    )
                  </option>
                ))}
            </select>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMergeTarget(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!mergePartnerId || busy}
                onClick={handleMerge}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white disabled:opacity-50 hover:bg-[#232323]"
              >
                Combinar registros
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Bulk Delete */}
      {confirmBulkDelete && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium text-[#111111]">Confirmar eliminación</h3>
            <p className="mt-2 text-xs text-[#525550]">
              ¿Eliminar {selectedIds.size} invitado(s) seleccionado(s)?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(false)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={busy}
                className="rounded-full bg-[#8F3D38] px-4 py-2 text-xs font-medium text-white hover:bg-[#732E2A]"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Single Delete */}
      {confirmDeleteSingle && canModify && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium text-[#111111]">Eliminar invitado</h3>
            <p className="mt-2 text-xs text-[#525550]">
              ¿Confirmás eliminar a{' '}
              <strong className="text-[#111111]">
                {confirmDeleteSingle.lastName}, {confirmDeleteSingle.firstName}
              </strong>
              ?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSingle(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleDeleteSingle}
                disabled={busy}
                className="rounded-full bg-[#8F3D38] px-4 py-2 text-xs font-medium text-white hover:bg-[#732E2A]"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
