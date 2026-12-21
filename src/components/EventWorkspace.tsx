import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Heart,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  Mail,
  MapPin,
  Menu,
  MessageSquarePlus,
  Settings,
  Sparkles,
  Square,
  StickyNote,
  Store,
  Tag,
  User,
  UserCheck,
  UserPlus,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import {
  apiFetch,
  copyTextToClipboard,
  formatDateWithWeekday,
  formatEventDateTime,
  formatLongDate,
  formatLongEventDateTime,
  formatShortDate,
  generateHalfHourSlots,
  getPublicAppOrigin,
  getWeekdayNameEs,
} from '../lib/api';
import type {
  CalendarEntry,
  EventAssignmentHistory,
  EventPhase,
  EventStatus,
  EventSummary,
  EventTask,
  EventType,
  EventVendor,
  Guest,
  NotificationItem,
  PlannerUser,
  SeatingTable,
  SharedNote,
  SuggestionMessage,
  UserSession,
  Vendor,
  Venue,
} from '../types';
import { ArpilarLogo } from './ArpilarLogo';
import { ProfileSettingsModal } from './ProfileSettingsModal';
import { GuestsTab } from './event/GuestsTab';
import { TablesTab } from './event/TablesTab';
import {
  EventOrganizationTab,
  type FolderTabId,
  VendorsCatalogView,
} from './event/VendorsAndOrgTab';
import { EventCalendarTab, TasksTab } from './event/NotesTasksCalendarTabs';
import { FloatingNotesPanel } from './event/FloatingNotesPanel';
import { SidebarNotesView } from './event/SidebarNotesView';
import {
  DownloadsTab,
  InvitationTab,
  NotificationsTab,
} from './event/InvitationDownloadsNotificationsTabs';
import { SuggestionsChatSection } from './portal/SuggestionsChatSection';
import { AssistantPanel } from './AssistantPanel';

export type EventTabId =
  | 'resumen'
  | 'invitados'
  | 'mesas'
  | 'proveedores'
  | 'organizacion'
  | 'calendario'
  | 'notas'
  | 'tareas'
  | 'notificaciones'
  | 'descargas'
  | 'invitacion'
  | 'sugerencias';

interface EventWorkspaceProps {
  user: UserSession;
  eventId: string;
  initialTab?: EventTabId;
  initialOrgFolder?: FolderTabId;
  initialMenuVendorId?: string | null;
  onTabChange?: (tab: EventTabId, folder?: FolderTabId, mode?: 'push' | 'replace') => void;
  onOrgFolderChange?: (
    folder: FolderTabId,
    menuVendorId?: string | null,
    mode?: 'push' | 'replace'
  ) => void;
  onMenuVendorChange?: (menuVendorId: string | null, mode?: 'push' | 'replace') => void;
  staffEvents?: EventSummary[];
  onSwitchEvent?: (eventId: string, tab?: EventTabId) => void;
  venues: Venue[];
  vendors: Vendor[];
  planners: PlannerUser[];
  notifications: NotificationItem[];
  onRefreshNotifications: () => Promise<void>;
  suggestions?: SuggestionMessage[];
  onSuggestionAdded?: (msg: SuggestionMessage) => void;
  onRefreshSuggestions?: () => Promise<void>;
  onBackToTeamPortal?: () => void;
  onNavigatePortalSection?: (section: string) => void;
  realtimeTick?: number;
  onOpenPublicPreview: (
    code: string,
    inviteToken?: string | null,
    invitePayloadToken?: string | null
  ) => void;
  onUserUpdated?: (updated: UserSession) => void;
  onLogout: () => Promise<void>;
  onEventUpdated?: (ev: EventSummary) => void;
}

const HALF_HOUR_SLOTS = generateHalfHourSlots();

const EVENT_TYPE_LABELS: Record<EventType, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Evento corporativo',
  xv: 'Fiesta de 15',
  cumpleanos: 'Cumpleaños',
  personalizado: 'Personalizado',
};

export const EventWorkspace: React.FC<EventWorkspaceProps> = ({
  user,
  eventId,
  initialTab = 'resumen',
  initialOrgFolder = 'datos_generales',
  initialMenuVendorId = null,
  onTabChange,
  onOrgFolderChange,
  onMenuVendorChange,
  staffEvents,
  onSwitchEvent,
  venues,
  vendors,
  planners,
  notifications,
  onRefreshNotifications,
  suggestions = [],
  onSuggestionAdded,
  onRefreshSuggestions,
  onBackToTeamPortal,
  onNavigatePortalSection,
  realtimeTick = 0,
  onOpenPublicPreview,
  onUserUpdated,
  onLogout,
  onEventUpdated,
}) => {
  const isCouple = user.role === 'couple';
  const isPlannerManager = Boolean(user.isPlannerManager);
  const isAdmin = user.role === 'admin' || user.role === 'executive';
  const canManageOwnership = isAdmin || isPlannerManager;

  const [activeTab, setActiveTabState] = useState<EventTabId>(initialTab);
  const [activeOrgFolder, setActiveOrgFolderState] = useState<FolderTabId>(initialOrgFolder);

  const setActiveTab = useCallback(
    (nextTab: EventTabId, nextFolder?: FolderTabId) => {
      setActiveTabState(nextTab);
      if (nextFolder) {
        setActiveOrgFolderState(nextFolder);
      }
      onTabChange?.(nextTab, nextFolder, 'push');
    },
    [onTabChange]
  );

  const handleOrgFolderChange = useCallback(
    (folder: FolderTabId, menuVendorId: string | null = null, mode: 'push' | 'replace' = 'push') => {
      setActiveOrgFolderState(folder);
      onOrgFolderChange?.(folder, menuVendorId, mode);
    },
    [onOrgFolderChange]
  );
  const [orgMenuExpanded, setOrgMenuExpanded] = useState(true);
  const [guestsMenuExpanded, setGuestsMenuExpanded] = useState(true);
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [event, setEvent] = useState<EventSummary | null>(null);
  const [assignments, setAssignments] = useState<EventAssignmentHistory[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [tables, setTables] = useState<SeatingTable[]>([]);
  const [eventVendors, setEventVendors] = useState<EventVendor[]>([]);
  const [notes, setNotes] = useState<SharedNote[]>([]);
  const [tasks, setTasks] = useState<EventTask[]>([]);
  const [phases, setPhases] = useState<EventPhase[]>([]);
  const [calendarEntries, setCalendarEntries] = useState<CalendarEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');


  // Datos y accesos Modal (Staff only)
  const [showDataModal, setShowDataModal] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    partner1Name: '',
    partner2Name: '',
    eventType: 'casamiento' as EventType,
    customEventType: '',
    date: '',
    startTime: '19:00',
    endDate: '',
    endTime: '03:00',
    venueId: '',
    venueArea: '',
    expectedGuests: 0,
    eventFormat: '' as '' | 'formal' | 'coctel',
    plannerId: 'unassigned',
    salesExecutive: '',
    closingDate: '',
    status: 'en_proceso' as EventStatus,
  });
  const [savingData, setSavingData] = useState(false);
  const [dataError, setDataError] = useState('');
  const [coupleFeedback, setCoupleFeedback] = useState('');
  const [generatedLink, setGeneratedLink] = useState<{ username: string; url: string } | null>(null);
  const [newCoupleUser, setNewCoupleUser] = useState('');
  const [newCouplePassword, setNewCouplePassword] = useState('');
  const [showCouplePassword, setShowCouplePassword] = useState(false);
  const [newCoupleDisplay, setNewCoupleDisplay] = useState('');
  const [creatingCouple, setCreatingCouple] = useState(false);
  const [editingCouplePwdId, setEditingCouplePwdId] = useState<string | null>(null);
  const [editingCouplePwdVal, setEditingCouplePwdVal] = useState('');
  const [showEditCouplePwd, setShowEditCouplePwd] = useState(false);
  const [savingCouplePwd, setSavingCouplePwd] = useState(false);

  // Datos del perfil modal
  const [showProfileModal, setShowProfileModal] = useState(false);

  // 6-phase timeline & checklist state (collapsed by default)
  const [selectedPhase, setSelectedPhase] = useState<number | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const onEventUpdatedRef = useRef(onEventUpdated);
  useEffect(() => {
    onEventUpdatedRef.current = onEventUpdated;
  }, [onEventUpdated]);

  const loadWorkspace = useCallback(
    async (_silent = false) => {
      setLoadError('');
      try {
        const [
          detailRes,
          guestsRes,
          tablesRes,
          evVendorsRes,
          notesRes,
          tasksRes,
          phasesRes,
          calRes,
        ] = await Promise.all([
          apiFetch<{ event: EventSummary; assignments: EventAssignmentHistory[] }>(
            `/api/events/${eventId}`
          ),
          apiFetch<Guest[]>(`/api/events/${eventId}/guests`),
          apiFetch<SeatingTable[]>(`/api/events/${eventId}/tables`),
          apiFetch<EventVendor[]>(`/api/events/${eventId}/vendors`),
          apiFetch<SharedNote[]>(`/api/events/${eventId}/notes`),
          apiFetch<EventTask[]>(`/api/events/${eventId}/tasks`),
          apiFetch<EventPhase[]>(`/api/events/${eventId}/phases`),
          apiFetch<CalendarEntry[]>(`/api/events/${eventId}/calendar`),
        ]);

        setEvent(detailRes.event);
        setAssignments(detailRes.assignments);
        setGuests(guestsRes);
        setTables(tablesRes);
        setEventVendors(evVendorsRes);
        setNotes(notesRes);
        setTasks(tasksRes);
        setPhases(phasesRes);
        setCalendarEntries(calRes);
        if (onEventUpdatedRef.current) {
          onEventUpdatedRef.current(detailRes.event);
        }
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'No se pudieron cargar los datos del evento.'
        );
      } finally {
        setLoading(false);
      }
    },
    [eventId, isCouple]
  );

  useEffect(() => {
    setLoading(true);
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadWorkspace(true);
    }
  }, [realtimeTick, loadWorkspace]);

  useEffect(() => {
    if (initialTab) {
      setActiveTabState(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    setActiveOrgFolderState(initialOrgFolder);
  }, [initialOrgFolder]);

  const canEditEvent = isCouple ? true : Boolean(event?.canEdit);

  const unreadEventNotifs = useMemo(
    () => notifications.filter((n) => n.eventId === eventId && !n.readAt).length,
    [notifications, eventId]
  );

  const unreadSuggestionsCount = useMemo(
    () => notifications.filter((n) => !n.readAt && n.targetSection === 'sugerencias').length,
    [notifications]
  );

  const accessibleStaffEvents = useMemo(
    () => (staffEvents || []).filter((e) => e.canAccessDetail),
    [staffEvents]
  );

  const orgSubItems = useMemo(
    () => [
      {
        id: 'datos_generales' as FolderTabId,
        label: 'Datos Generales',
        icon: <FileText className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
      {
        id: 'ceremonia' as FolderTabId,
        label: 'Ceremonia',
        icon: <Sparkles className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
      {
        id: 'proveedores' as FolderTabId,
        label: 'Proveedores',
        icon: <Store className="h-3.5 w-3.5 stroke-[1.5]" />,
        count: eventVendors.length,
      },
      {
        id: 'salon' as FolderTabId,
        label: 'Salón',
        icon: <Building2 className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
      {
        id: 'timing' as FolderTabId,
        label: 'Timing',
        icon: <Clock className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
      {
        id: 'layout' as FolderTabId,
        label: 'Layout',
        icon: <LayoutDashboard className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
    ],
    [eventVendors.length]
  );

  const guestSubItems = useMemo(
    () => [
      {
        id: 'invitados' as EventTabId,
        label: 'Invitados',
        icon: <Users className="h-3.5 w-3.5 stroke-[1.5]" />,
        count: guests.length,
      },
      {
        id: 'mesas' as EventTabId,
        label: 'Armado de mesas',
        icon: <Utensils className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
      {
        id: 'invitacion' as EventTabId,
        label: 'Invitación',
        icon: <Mail className="h-3.5 w-3.5 stroke-[1.5]" />,
      },
    ],
    [guests.length]
  );

  const bottomNavItems = useMemo(() => {
    const items: {
      id: EventTabId;
      label: string;
      icon: React.ReactNode;
      count?: number;
      indented?: boolean;
    }[] = [
      { id: 'proveedores', label: 'Catálogo de proveedores', icon: <Store className="h-4 w-4 stroke-[1.5]" /> },
      { id: 'calendario', label: 'Calendario', icon: <CalendarDays className="h-4 w-4 stroke-[1.5]" /> },
      {
        id: 'tareas',
        label: 'Tareas',
        icon: <CheckSquare className="h-4 w-4 stroke-[1.5]" />,
        indented: true,
      },
      {
        id: 'notas',
        label: 'Notas',
        icon: <StickyNote className="h-4 w-4 stroke-[1.5]" />,
        count: notes.length > 0 ? notes.length : undefined,
      },
      {
        id: 'notificaciones',
        label: 'Notificaciones',
        icon: <Bell className="h-4 w-4 stroke-[1.5]" />,
        count: unreadEventNotifs > 0 ? unreadEventNotifs : undefined,
      },
      { id: 'descargas', label: 'Descargas', icon: <Download className="h-4 w-4 stroke-[1.5]" /> },
    ];
    if (!isCouple) {
      items.push({
        id: 'sugerencias',
        label: 'Sugerencias de mejoras',
        icon: <MessageSquarePlus className="h-4 w-4 stroke-[1.5]" />,
        count: unreadSuggestionsCount > 0 ? unreadSuggestionsCount : undefined,
      });
    }
    return items;
  }, [notes.length, unreadEventNotifs, unreadSuggestionsCount, isCouple]);

  const openDataModal = () => {
    if (!event) return;
    const [sDate = '', sTimeRaw = '19:00'] = event.startAt.split('T');
    const [eDate = sDate, eTimeRaw = '03:00'] = (event.endAt || event.startAt).split('T');
    setEditForm({
      name: event.name,
      partner1Name: event.partner1Name,
      partner2Name: event.partner2Name,
      eventType: event.eventType,
      customEventType: event.customEventType,
      date: sDate,
      startTime: sTimeRaw.slice(0, 5) || '19:00',
      endDate: eDate,
      endTime: eTimeRaw.slice(0, 5) || '03:00',
      venueId: event.venueId,
      venueArea: event.venueArea,
      expectedGuests: event.expectedGuests,
      eventFormat: (event.eventFormat || '') as '' | 'formal' | 'coctel',
      plannerId: event.plannerId || 'unassigned',
      salesExecutive: event.salesExecutive,
      closingDate: event.closingDate || '',
      status: event.status,
    });
    setDataError('');
    setCoupleFeedback('');
    setGeneratedLink(null);
    setNewCoupleUser('');
    setNewCouplePassword('');
    setShowCouplePassword(false);
    setNewCoupleDisplay('');
    setEditingCouplePwdId(null);
    setEditingCouplePwdVal('');
    setShowEditCouplePwd(false);
    setShowDataModal(true);
  };

  const handleSaveEventData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || !canEditEvent) return;
    setSavingData(true);
    setDataError('');
    try {
      const startAt = `${editForm.date}T${editForm.startTime}`;
      const endAt = editForm.endDate ? `${editForm.endDate}T${editForm.endTime}` : '';
      await apiFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          partner1Name: editForm.partner1Name,
          partner2Name: editForm.partner2Name,
          eventType: editForm.eventType,
          customEventType: editForm.customEventType,
          startAt,
          endAt,
          venueId: editForm.venueId,
          venueArea: editForm.venueArea,
          expectedGuests: Number(editForm.expectedGuests) || 0,
          eventFormat: editForm.eventFormat,
          plannerId: canManageOwnership ? editForm.plannerId : undefined,
          salesExecutive: editForm.salesExecutive,
          closingDate: editForm.closingDate,
          status: canManageOwnership ? editForm.status : undefined,
          revision: event.revision,
          rowVersion: event.rowVersion ?? event.revision ?? 1,
        }),
      });
      setShowDataModal(false);
      await loadWorkspace(true);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudieron guardar los cambios.');
    } finally {
      setSavingData(false);
    }
  };

  const handleGenerateCoupleResetLink = async (userId: string, uname: string) => {
    if (!event) return;
    setDataError('');
    try {
      const res = await apiFetch<{ activationToken: string }>(
        `/api/events/${event.id}/couple-access`,
        {
          method: 'POST',
          body: JSON.stringify({ userId }),
        }
      );
      const url = `${getPublicAppOrigin()}/?activar=${encodeURIComponent(res.activationToken)}`;
      setGeneratedLink({ username: uname, url });
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo generar el enlace.');
    }
  };

  const handleCreateExtraCouple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event) return;
    const trimmedUser = newCoupleUser.trim();
    if (!trimmedUser) {
      setDataError('Escribí un nombre de usuario para el cliente.');
      return;
    }
    if (newCouplePassword.length < 6) {
      setDataError('La contraseña del cliente debe tener al menos 6 caracteres.');
      return;
    }
    setCreatingCouple(true);
    setDataError('');
    setCoupleFeedback('');
    try {
      const res = await apiFetch<{ userId: string; username: string; active: boolean }>(
        `/api/events/${event.id}/couple-access`,
        {
          method: 'POST',
          body: JSON.stringify({
            createNew: true,
            username: trimmedUser,
            password: newCouplePassword,
            displayName: newCoupleDisplay.trim() || event.name,
          }),
        }
      );
      setNewCoupleUser('');
      setNewCouplePassword('');
      setShowCouplePassword(false);
      setNewCoupleDisplay('');
      setCoupleFeedback(
        `Cuenta creada para @${res.username}. El cliente ya puede ingresar con su usuario y contraseña.`
      );
      await loadWorkspace(true);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo crear el acceso.');
    } finally {
      setCreatingCouple(false);
    }
  };

  const handleUpdateCouplePassword = async (userId: string) => {
    if (!event) return;
    if (editingCouplePwdVal.length < 6) {
      setDataError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    setSavingCouplePwd(true);
    setDataError('');
    setCoupleFeedback('');
    try {
      await apiFetch<{ ok: boolean }>(`/api/events/${event.id}/couple-access`, {
        method: 'POST',
        body: JSON.stringify({
          userId,
          newPassword: editingCouplePwdVal,
        }),
      });
      setEditingCouplePwdId(null);
      setEditingCouplePwdVal('');
      setShowEditCouplePwd(false);
      setCoupleFeedback('Contraseña del cliente actualizada correctamente.');
      await loadWorkspace(true);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setSavingCouplePwd(false);
    }
  };

  const handleTogglePhaseTask = async (task: EventTask) => {
    if (!event) return;
    setUpdatingTaskId(task.id);
    try {
      await apiFetch(`/api/events/${event.id}/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          completed: !task.completed,
          rowVersion: task.rowVersion ?? 1,
        }),
      });
      await loadWorkspace(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handlePhaseTaskDueDate = async (task: EventTask, dueDate: string) => {
    if (!event) return;
    setUpdatingTaskId(task.id);
    try {
      await apiFetch(`/api/events/${event.id}/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          dueDate,
          rowVersion: task.rowVersion ?? 1,
        }),
      });
      await loadWorkspace(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'No se pudo actualizar la fecha de la tarea.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const selectedVenue = useMemo(
    () => venues.find((v) => v.id === editForm.venueId),
    [venues, editForm.venueId]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-sm text-[#525550]">
        Cargando espacio del evento...
      </div>
    );
  }

  if (loadError || !event) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-white p-6 text-center">
        <div className="max-w-md rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-7 space-y-4">
          <p className="text-sm font-medium text-[#8F3D38]">
            {loadError || 'Evento no disponible.'}
          </p>
          <div className="flex justify-center gap-3">
            {onBackToTeamPortal && (
              <button
                type="button"
                onClick={onBackToTeamPortal}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
              >
                Volver al panel
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="rounded-full border border-[#D2D6D0] bg-white px-5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex h-full flex-col justify-between bg-white px-4 py-6 text-[#111111]">
      <div className="space-y-6">
        {/* Brand Logo */}
        <div className="flex items-center justify-between px-2">
          {!isCouple && (onNavigatePortalSection || onBackToTeamPortal) ? (
            <button
              type="button"
              onClick={() => {
                if (onNavigatePortalSection) onNavigatePortalSection('administracion');
                else if (onBackToTeamPortal) onBackToTeamPortal();
                if (isMobile) setMobileMenuOpen(false);
              }}
              className="rounded-lg text-left transition hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D41]/40 cursor-pointer"
              title="Volver al inicio"
              aria-label="Volver al panel principal"
            >
              <ArpilarLogo />
            </button>
          ) : (
            <ArpilarLogo />
          )}
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
              aria-label="Cerrar menú"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Workspace Context Selector Card */}
        <div className="space-y-2 px-1">
          {!isCouple && accessibleStaffEvents.length > 1 && onSwitchEvent ? (
            <div className="relative">
              <Heart className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6F7E60] stroke-[1.6]" />
              <select
                value={event.id}
                onChange={(e) => {
                  onSwitchEvent(e.target.value, activeTab);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                aria-label="Cambiar evento"
                className="w-full appearance-none rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] py-2.5 pl-10 pr-9 text-xs font-medium text-[#111111] transition hover:border-[#D2D6D0] focus:border-[#6F7E60] focus:bg-white focus:outline-none truncate"
              >
                {accessibleStaffEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#525550]" />
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Heart className="h-4 w-4 shrink-0 text-[#6F7E60] stroke-[1.6]" />
                <span className="truncate text-xs font-medium text-[#111111]">{event.name}</span>
              </div>
              {!isCouple && (
                <span className="shrink-0 text-[10px] font-medium text-[#525550] tabular-nums">
                  ID {event.code}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Navigation Links with Clean Hierarchy & Vertical Connector */}
        <nav className="space-y-1">
          {/* 1. Resumen */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('resumen');
              if (isMobile) setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] transition ${
              activeTab === 'resumen'
                ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                : 'border border-transparent text-[#111111] hover:bg-[#F4F5F4]'
            }`}
          >
            <span className="flex items-center gap-3 truncate">
              <span className={activeTab === 'resumen' ? 'text-[#5A684C]' : 'text-[#525550]'}>
                <LayoutDashboard className="h-4 w-4 stroke-[1.5]" />
              </span>
              <span className="truncate">Resumen</span>
            </span>
          </button>

          {/* 2. Carpeta de organización + 4 Subsections */}
          <div className="space-y-0.5">
            <div
              className={`flex w-full items-center justify-between gap-1 rounded-xl border transition ${
                activeTab === 'organizacion'
                  ? 'border-[#D2D6D0] bg-[#F4F5F4] font-medium text-[#111111]'
                  : 'border-transparent text-[#111111] hover:bg-[#F4F5F4]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveTab('organizacion');
                  setOrgMenuExpanded(true);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className="flex flex-1 items-center gap-3 px-3.5 py-2.5 text-left text-[13px] min-w-0"
              >
                <span className={activeTab === 'organizacion' ? 'text-[#5A684C]' : 'text-[#525550]'}>
                  <ClipboardList className="h-4 w-4 stroke-[1.5]" />
                </span>
                <span className="truncate">Carpeta de organización</span>
              </button>
              <button
                type="button"
                onClick={() => setOrgMenuExpanded((prev) => !prev)}
                aria-label={
                  orgMenuExpanded
                    ? 'Contraer carpeta de organización'
                    : 'Expandir carpeta de organización'
                }
                className="mr-1.5 rounded-lg p-1.5 text-[#525550] hover:bg-[#E4E6E3]/60 hover:text-[#111111] transition"
              >
                {orgMenuExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {orgMenuExpanded && (
              <div className="ml-4 border-l border-[#E4E6E3] pl-3 py-0.5 space-y-0.5">
                {orgSubItems.map((sub) => {
                  const active = activeTab === 'organizacion' && activeOrgFolder === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setActiveTab('organizacion', sub.id);
                        if (isMobile) setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] transition ${
                        active
                          ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                          : 'border border-transparent text-[#232323] hover:bg-[#F4F5F4]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <span className={active ? 'text-[#5A684C]' : 'text-[#525550]'}>
                          {sub.icon}
                        </span>
                        <span className="truncate">{sub.label}</span>
                      </span>
                      {typeof sub.count === 'number' && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                            active ? 'bg-[#111111] text-white' : 'bg-[#F4F5F4] text-[#525550]'
                          }`}
                        >
                          {sub.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Invitados + Subsections (Invitados, Armado de mesas, Invitación) */}
          <div className="space-y-0.5">
            <div
              className={`flex w-full items-center justify-between gap-1 rounded-xl border transition ${
                activeTab === 'invitados' || activeTab === 'mesas' || activeTab === 'invitacion'
                  ? 'border-[#D2D6D0] bg-[#F4F5F4] font-medium text-[#111111]'
                  : 'border-transparent text-[#111111] hover:bg-[#F4F5F4]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveTab('invitados');
                  setGuestsMenuExpanded(true);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className="flex flex-1 items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[13px] min-w-0"
              >
                <span className="flex items-center gap-3 truncate">
                  <span
                    className={
                      activeTab === 'invitados' ||
                      activeTab === 'mesas' ||
                      activeTab === 'invitacion'
                        ? 'text-[#5A684C]'
                        : 'text-[#525550]'
                    }
                  >
                    <Users className="h-4 w-4 stroke-[1.5]" />
                  </span>
                  <span className="truncate">Invitados</span>
                </span>
                <span className="rounded-full bg-[#F4F5F4] border border-[#E4E6E3] px-2 py-0.5 text-[10px] font-medium text-[#111111] tabular-nums">
                  {guests.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setGuestsMenuExpanded((prev) => !prev)}
                aria-label={
                  guestsMenuExpanded ? 'Contraer sección invitados' : 'Expandir sección invitados'
                }
                className="mr-1.5 rounded-lg p-1.5 text-[#525550] hover:bg-[#E4E6E3]/60 hover:text-[#111111] transition"
              >
                {guestsMenuExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {guestsMenuExpanded && (
              <div className="ml-4 border-l border-[#E4E6E3] pl-3 py-0.5 space-y-0.5">
                {guestSubItems.map((sub) => {
                  const active = activeTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(sub.id);
                        if (isMobile) setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] transition ${
                        active
                          ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                          : 'border border-transparent text-[#232323] hover:bg-[#F4F5F4]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <span className={active ? 'text-[#5A684C]' : 'text-[#525550]'}>
                          {sub.icon}
                        </span>
                        <span className="truncate">{sub.label}</span>
                      </span>
                      {typeof sub.count === 'number' && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                            active ? 'bg-[#111111] text-white' : 'bg-[#F4F5F4] text-[#111111]'
                          }`}
                        >
                          {sub.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Remaining Sections Below */}
          {bottomNavItems.map((item) => {
            const active = activeTab === item.id;
            if (item.indented) {
              return (
                <div key={item.id} className="ml-4 border-l border-[#E4E6E3] pl-3 py-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      if (isMobile) setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                      active
                        ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                        : 'border border-transparent text-[#111111] hover:bg-[#F4F5F4]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span className={active ? 'text-[#5A684C]' : 'text-[#525550]'}>{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                          active ? 'bg-[#111111] text-white' : 'bg-[#F4F5F4] text-[#111111]'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                </div>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] transition ${
                  active
                    ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                    : 'border border-transparent text-[#111111] hover:bg-[#F4F5F4]'
                }`}
              >
                <span className="flex items-center gap-3 truncate">
                  <span className={active ? 'text-[#5A684C]' : 'text-[#525550]'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                      active ? 'bg-[#111111] text-white' : 'bg-[#F4F5F4] text-[#111111]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Tools + Datos del perfil al final de todo (todos los usuarios) */}
      <div className="mt-6 space-y-2 border-t border-[#E4E6E3] pt-4">
        {!isCouple && (
          <button
            type="button"
            onClick={() => {
              openDataModal();
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[13px] text-[#111111] transition hover:bg-[#F4F5F4]"
          >
            <Settings className="h-4 w-4 stroke-[1.5] text-[#525550]" />
            <span>Datos y accesos</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setShowProfileModal(true);
            if (isMobile) setMobileMenuOpen(false);
          }}
          className="flex w-full items-center gap-3 rounded-xl border border-[#E4E6E3] bg-[#F7F8F5]/70 px-3.5 py-2.5 text-left transition hover:border-[#8D987F] hover:bg-[#F1F3EE]"
        >
          <User className="h-4 w-4 shrink-0 stroke-[1.5] text-[#5A684C]" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-[#111111] truncate">
              Datos del perfil
            </span>
            <span className="block text-[11px] text-[#525550] truncate">
              {user.displayName}
            </span>
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-white text-[#111111] flex">
      {/* Desktop Full-Height White Sidebar */}
      <aside className="no-print hidden w-[264px] shrink-0 border-r border-[#E4E6E3] bg-white lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 bg-[#111111]/35 backdrop-blur-[1px] lg:hidden">
          <div className="h-full w-72 max-w-[85vw] overflow-y-auto border-r border-[#E4E6E3] bg-white shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* Minimal Top Utility Bar */}
        <header className="no-print sticky top-0 z-30 border-b border-[#E4E6E3] bg-white/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-8">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-full border border-[#D2D6D0] bg-white p-2 text-[#111111] hover:bg-[#F4F5F4] lg:hidden shrink-0"
                aria-label="Menú del evento"
              >
                <Menu className="h-4 w-4" />
              </button>

              {isCouple && (
                <span className="text-[11px] sm:text-xs font-medium text-[#525550] truncate">
                  <span className="hidden sm:inline">Panel de los novios</span>
                  <span className="sm:hidden">Mi evento</span>
                </span>
              )}
            </div>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('notificaciones')}
                className="relative rounded-full p-1.5 text-[#111111] transition hover:bg-[#F4F5F4] hover:text-[#5A684C]"
                title="Notificaciones del evento"
                aria-label="Notificaciones del evento"
              >
                <Bell className="h-4 w-4 stroke-[1.6]" />
                {unreadEventNotifs > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#111111] px-1 text-[9px] font-semibold text-white tabular-nums">
                    {unreadEventNotifs}
                  </span>
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Active Tab Content */}
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-3 py-5 sm:px-8 sm:py-8">
          {!isCouple && !canEditEvent && (
            <div className="no-print mb-6 flex items-center gap-3 rounded-2xl border border-[#E4E6E3] bg-white px-4 py-3 text-xs text-[#111111]">
              <Eye className="h-4 w-4 shrink-0 text-[#6F7E60]" />
              <span>
                <strong className="text-[#111111]">Modo solo lectura:</strong> este evento está asignado a{' '}
                <strong className="text-[#111111]">{event.plannerName || 'otra planner'}</strong>. Podés consultar toda la información, pero no modificarla.
              </span>
            </div>
          )}

          {activeTab === 'resumen' && (
            <div className="space-y-6 sm:space-y-7">
              {/* Editorial Vertical Header: Title -> Primary Subtitle -> Secondary -> Bottom Staff Meta */}
              {(() => {
                const startTimePart = event.startAt?.includes('T')
                  ? event.startAt.split('T')[1].slice(0, 5)
                  : '';
                const endTimePart = event.endAt?.includes('T')
                  ? event.endAt.split('T')[1].slice(0, 5)
                  : '';
                const eventTypeLabel =
                  event.eventType === 'personalizado' && event.customEventType?.trim()
                    ? event.customEventType.trim()
                    : `${EVENT_TYPE_LABELS[event.eventType] || event.eventType}${
                        event.customEventType?.trim() ? ` (${event.customEventType.trim()})` : ''
                      }`;
                const guestsLabel =
                  event.expectedGuests > 0 ? `${event.expectedGuests} personas` : 'A definir';
                const dateLabel = event.startAt ? formatDateWithWeekday(event.startAt) : 'Sin fecha';
                const closingDateLabel = event.closingDate
                  ? formatShortDate(event.closingDate)
                  : 'Sin especificar';
                const scheduleLabel =
                  startTimePart && endTimePart
                    ? `${startTimePart} a ${endTimePart} hs`
                    : startTimePart
                      ? `${startTimePart} hs`
                      : 'A definir';
                const formatLabel =
                  event.eventFormat === 'formal'
                    ? 'Formal'
                    : event.eventFormat === 'coctel'
                      ? 'Cocktail'
                      : 'Por definir';
                const venueLabel = `${event.venueName || 'Salón a definir'}${
                  event.venueArea ? ` · ${event.venueArea}` : ''
                }`;

                return (
                  <header className="border-b border-[#E4E6E3] pb-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#6F7E60] tabular-nums">
                          <span>ID {event.code}</span>
                          <span className="mx-2 text-[#C8CCC4]" aria-hidden="true">
                            ·
                          </span>
                          <span>{eventTypeLabel}</span>
                        </p>

                        <h1 className="mt-1 font-serif text-[28px] sm:text-[38px] font-medium leading-[1.08] tracking-[-0.015em] text-[#111111] break-words">
                          {event.name}
                        </h1>

                        <p className="mt-2 text-[15px] sm:text-[16px] font-medium text-[#3A3E38] tabular-nums">
                          {dateLabel}
                        </p>

                        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[13.5px] sm:text-[14px] text-[#666A63]">
                          <span>{venueLabel}</span>
                          {event.venueMapsUrl && (
                            <a
                              href={event.venueMapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-medium text-[#6F7E60] underline underline-offset-2 hover:text-[#111111]"
                            >
                              Ver mapa
                            </a>
                          )}
                        </p>

                        <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[#7E827B] tabular-nums">
                          <span>{guestsLabel}</span>
                          <span className="text-[#C8CCC4]" aria-hidden="true">
                            ·
                          </span>
                          <span>{scheduleLabel}</span>
                          <span className="text-[#C8CCC4]" aria-hidden="true">
                            ·
                          </span>
                          <span>{formatLabel}</span>
                        </p>
                      </div>

                      {!isCouple && (
                        <div className="shrink-0 sm:pt-1">
                          <button
                            type="button"
                            onClick={openDataModal}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1.5 text-[11px] sm:text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4]"
                          >
                            <Settings className="h-3.5 w-3.5 text-[#6F7E60]" />
                            <span>Datos y accesos</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-[#ECEEEB] pt-2.5 text-[11px] leading-none">
                      <span className="inline-flex items-baseline gap-1.5">
                        <span className="text-[#969A93]">Cierre</span>
                        <span className="text-[#525550] tabular-nums">{closingDateLabel}</span>
                      </span>
                      <span className="inline-flex items-baseline gap-1.5">
                        <span className="text-[#969A93]">Ejecutiva</span>
                        <span className="text-[#525550]">
                          {event.salesExecutive || 'Sin asignar'}
                        </span>
                      </span>
                      <span className="inline-flex items-baseline gap-1.5">
                        <span className="text-[#969A93]">Planner</span>
                        <span className="text-[#525550]">
                          {event.plannerName || 'Sin asignar'}
                        </span>
                      </span>
                    </div>
                  </header>
                );
              })()}

              {/* 2. Minimalist Dynamic-Phase Timeline */}
              {(() => {
                const phaseNumberSet = new Set(phases.map((p) => p.phaseNumber));
                const phaseTasks = tasks.filter((t) => phaseNumberSet.has(t.phase || 0));
                const totalPhaseCount = phaseTasks.length;
                const donePhaseCount = phaseTasks.filter((t) => t.completed).length;
                const pct =
                  totalPhaseCount > 0 ? Math.round((donePhaseCount / totalPhaseCount) * 100) : 0;
                const activePhaseDef =
                  selectedPhase !== null
                    ? phases.find((p) => p.phaseNumber === selectedPhase) || null
                    : null;
                const activePhaseTasks = activePhaseDef
                  ? tasks.filter((t) => t.phase === activePhaseDef.phaseNumber)
                  : [];
                const activePhaseDone = activePhaseTasks.filter((t) => t.completed).length;
                const edgeOffsetPct = phases.length > 0 ? 50 / phases.length : 8;
                const lineSpanPct = Math.max(0, 100 - edgeOffsetPct * 2);

                return (
                  <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3.5 sm:p-6 space-y-3 sm:space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-sm sm:text-lg font-medium tracking-[-0.02em] text-[#111111]">
                          Línea de tiempo
                        </h2>
                        <span className="text-[11px] sm:text-xs text-[#525550] tabular-nums">
                          {donePhaseCount}/{totalPhaseCount} listas · {pct}%
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('tareas')}
                        className="text-[11px] sm:text-xs font-medium text-[#5A684C] hover:underline"
                      >
                        Ir a Tareas
                      </button>
                    </div>

                    {phases.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#D2D6D0] bg-[#F4F5F4] px-4 py-5 text-center text-xs text-[#525550]">
                        {isCouple ? (
                          'Tu planner todavía no configuró las fases del evento.'
                        ) : (
                          <>
                            Sin fases configuradas. Crealas desde{' '}
                            <button
                              type="button"
                              onClick={() => setActiveTab('tareas')}
                              className="font-medium text-[#5A684C] underline"
                            >
                              Tareas
                            </button>
                            .
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto pb-1">
                        <div
                          className="relative pt-2"
                          style={{ minWidth: `${Math.max(540, phases.length * 105)}px` }}
                        >
                          {phases.length > 1 && (
                            <>
                              <div
                                className="pointer-events-none absolute top-[19px] h-[1.5px] bg-[#E4E6E3]"
                                style={{
                                  left: `${edgeOffsetPct}%`,
                                  right: `${edgeOffsetPct}%`,
                                }}
                              />
                              <div
                                className="pointer-events-none absolute top-[19px] h-[1.5px] bg-[#6F7E60] transition-all duration-300"
                                style={{
                                  left: `${edgeOffsetPct}%`,
                                  width: `${Math.round((pct / 100) * lineSpanPct * 10) / 10}%`,
                                }}
                              />
                            </>
                          )}

                          <div
                            className="relative grid gap-2"
                            style={{
                              gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))`,
                            }}
                          >
                            {phases.map((p) => {
                              const list = tasks.filter((t) => t.phase === p.phaseNumber);
                              const done = list.filter((t) => t.completed).length;
                              const total = list.length;
                              const complete = total > 0 && done === total;
                              const isOpen = selectedPhase === p.phaseNumber;

                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => setSelectedPhase(isOpen ? null : p.phaseNumber)}
                                  className="group flex flex-col items-center text-center focus:outline-none px-1"
                                >
                                  <span
                                    className={`relative z-10 flex h-5 w-5 items-center justify-center rounded-full border transition ${
                                      isOpen
                                        ? 'border-[#6F7E60] bg-[#111111] text-white ring-4 ring-[#8D987F]/35'
                                        : complete
                                        ? 'border-[#6F7E60] bg-[#111111] text-white'
                                        : 'border-[#D2D6D0] bg-white text-[#525550] group-hover:border-[#6F7E60]'
                                    }`}
                                  >
                                    {complete ? (
                                      <CheckCircle2 className="h-3 w-3" />
                                    ) : (
                                      <span
                                        className={`h-1.5 w-1.5 rounded-full ${
                                          isOpen ? 'bg-white' : 'bg-[#727570] group-hover:bg-[#6F7E60]'
                                        }`}
                                      />
                                    )}
                                  </span>
                                  <span
                                    className={`mt-2.5 text-xs leading-snug transition ${
                                      isOpen
                                        ? 'font-medium text-[#111111]'
                                        : 'font-normal text-[#232323] group-hover:text-[#111111]'
                                    }`}
                                  >
                                    {p.shortTitle}
                                  </span>
                                  <span className="mt-0.5 text-[10px] text-[#727570] tabular-nums">
                                    {done}/{total}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Expanded Phase Checklist (opens only when a phase title is clicked) */}
                    {activePhaseDef && (
                      <div className="rounded-2xl border border-[#E4E6E3] bg-[#F4F5F4] overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] bg-[#F4F5F4] px-4 py-3">
                          <div>
                            <h3 className="text-sm font-medium text-[#111111]">
                              {activePhaseDef.title}
                            </h3>
                            <p className="text-[11px] text-[#525550]">{activePhaseDef.subtitle}</p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-medium text-[#5A684C] tabular-nums">
                              {activePhaseDone} / {activePhaseTasks.length} listas
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedPhase(null)}
                              className="rounded-full p-1 text-[#525550] hover:bg-[#E4E6E3] hover:text-[#111111]"
                              aria-label="Cerrar fase"
                              title="Cerrar fase"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {activePhaseTasks.length === 0 ? (
                          <div className="px-4 py-4 text-xs text-[#525550]">
                            {isCouple
                              ? 'Tu planner todavía no cargó tareas en esta fase.'
                              : 'Sin ítems en esta fase todavía. Podés crearlos desde Tareas.'}
                          </div>
                        ) : (
                          <ul className="divide-y divide-[#E4E6E3] bg-white">
                            {activePhaseTasks.map((t) => {
                              const canModifyPhaseTask =
                                canEditEvent && (!isCouple || t.createdByRole === 'couple');
                              return (
                                <li
                                  key={t.id}
                                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 transition ${
                                    t.completed ? 'bg-[#FFFFFF] opacity-75' : ''
                                  }`}
                                >
                                  <div className="flex items-start gap-3 min-w-0">
                                    {canModifyPhaseTask ? (
                                      <button
                                        type="button"
                                        disabled={updatingTaskId === t.id}
                                        onClick={() => handleTogglePhaseTask(t)}
                                        className="mt-0.5 shrink-0 text-[#6F7E60] disabled:opacity-50"
                                        aria-label={
                                          t.completed ? 'Marcar pendiente' : 'Marcar completada'
                                        }
                                      >
                                        {t.completed ? (
                                          <CheckSquare className="h-4 w-4" />
                                        ) : (
                                          <Square className="h-4 w-4 text-[#727570]" />
                                        )}
                                      </button>
                                    ) : (
                                      <span
                                        className="mt-0.5 shrink-0 text-[#6F7E60]"
                                        aria-label={t.completed ? 'Completada' : 'Pendiente'}
                                      >
                                        {t.completed ? (
                                          <CheckCircle2 className="h-4 w-4" />
                                        ) : (
                                          <span className="mt-0.5 block h-3.5 w-3.5 rounded-full border border-[#D2D6D0]" />
                                        )}
                                      </span>
                                    )}
                                    <div className="min-w-0">
                                      <p
                                        className={`text-xs sm:text-sm font-medium ${
                                          t.completed
                                            ? 'line-through text-[#525550]'
                                            : 'text-[#111111]'
                                        }`}
                                      >
                                        {t.title}
                                      </p>
                                      {t.description && (
                                        <p className="mt-0.5 text-[11px] text-[#525550]">
                                          {t.description}
                                        </p>
                                      )}
                                      <p className="mt-0.5 text-[11px] text-[#525550]">
                                        A cargo de: {t.assignee === 'planner' ? 'Planner' : 'Novios'}
                                        {t.invitedPeople ? ` · Invitados: ${t.invitedPeople}` : ''}
                                      </p>
                                    </div>
                                  </div>

                                  {canModifyPhaseTask ? (
                                    <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                                      <label className="text-[11px] text-[#525550] whitespace-nowrap">
                                        Fecha límite:
                                      </label>
                                      <input
                                        type="date"
                                        value={t.dueDate}
                                        disabled={updatingTaskId === t.id}
                                        onChange={(e) => handlePhaseTaskDueDate(t, e.target.value)}
                                        className="rounded-xl border border-[#D2D6D0] bg-[#F4F5F4] px-2.5 py-1 text-xs text-[#111111] tabular-nums focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                                      />
                                    </div>
                                  ) : t.dueDate ? (
                                    <span className="shrink-0 pl-7 sm:pl-0 text-[11px] text-[#525550] tabular-nums">
                                      Fecha: {t.dueDate.split('-').reverse().join('/')}
                                    </span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    )}
                  </section>
                );
              })()}
            </div>
          )}

          {activeTab === 'invitados' && (
            <GuestsTab
              eventId={event.id}
              eventName={event.name}
              eventCode={event.code}
              invitationMessage={event.invitationMessage}
              invitationFileId={event.invitationFileId}
              invitationFileMime={event.invitationFileMime}
              invitationFileName={event.invitationFileName}
              invitationAfterFileId={event.invitationAfterFileId}
              invitationAfterFileMime={event.invitationAfterFileMime}
              invitationAfterFileName={event.invitationAfterFileName}
              userRole={user.role}
              canEdit={canEditEvent}
              eventFormat={event.eventFormat}
              guests={guests}
              onRefresh={() => loadWorkspace(true)}
              onOpenPublicPreview={onOpenPublicPreview}
            />
          )}

          {activeTab === 'mesas' && (
            <TablesTab
              eventId={event.id}
              eventName={event.name}
              canEdit={canEditEvent}
              eventFormat={event.eventFormat}
              guests={guests}
              tables={tables}
              onRefresh={() => loadWorkspace(true)}
            />
          )}

          {activeTab === 'proveedores' && (
            <VendorsCatalogView
              eventId={event.id}
              eventName={event.name}
              userRole={user.role}
              canEdit={canEditEvent}
              vendors={vendors}
              onAddedToEvent={() => loadWorkspace(true)}
            />
          )}

          {activeTab === 'organizacion' && (
            <EventOrganizationTab
              event={event}
              eventId={event.id}
              eventName={event.name}
              userRole={user.role}
              canEdit={canEditEvent}
              eventVendors={eventVendors}
              catalogVendors={vendors}
              guests={guests}
              tables={tables}
              activeFolder={activeOrgFolder}
              onFolderChange={handleOrgFolderChange}
              activeMenuVendorId={initialMenuVendorId}
              onMenuVendorChange={onMenuVendorChange}
              onEventPatched={(updatedEv) => {
                setEvent(updatedEv);
                onEventUpdatedRef.current?.(updatedEv);
              }}
              onOpenTab={(tab) => setActiveTab(tab)}
              onRefresh={() => loadWorkspace(true)}
            />
          )}

          {activeTab === 'calendario' && (
            <EventCalendarTab
              event={event}
              userRole={user.role}
              canEdit={canEditEvent}
              entries={calendarEntries}
              tasks={tasks}
              phases={phases}
              onRefresh={() => loadWorkspace(true)}
            />
          )}

          {activeTab === 'tareas' && (
            <TasksTab
              eventId={event.id}
              eventName={event.name}
              userRole={user.role}
              canEdit={canEditEvent}
              tasks={tasks}
              phases={phases}
              onRefresh={() => loadWorkspace(true)}
            />
          )}

          {activeTab === 'notas' && (
            <SidebarNotesView
              activeEventId={event.id}
              activeEventName={event.name}
              userRole={user.role}
              canEditActiveEvent={canEditEvent}
              activeEventNotes={notes}
              onRefreshActiveEvent={() => loadWorkspace(true)}
              onSwitchEvent={onSwitchEvent}
            />
          )}

          {activeTab === 'notificaciones' && (
            <NotificationsTab
              eventId={event.id}
              eventName={event.name}
              notifications={notifications}
              onRefresh={onRefreshNotifications}
              onNavigateSection={(evId, sec) => {
                if (!evId && sec === 'sugerencias' && !isCouple) {
                  setActiveTab('sugerencias');
                  return;
                }
                if (!evId && onNavigatePortalSection) {
                  onNavigatePortalSection(sec);
                  return;
                }
                if (sec === 'notas') {
                  setActiveTab('notas');
                  return;
                }
                const validTabs: EventTabId[] = [
                  'resumen',
                  'invitados',
                  'mesas',
                  'proveedores',
                  'organizacion',
                  'calendario',
                  'notas',
                  'tareas',
                  'notificaciones',
                  'descargas',
                  'invitacion',
                  'sugerencias',
                ];
                if (validTabs.includes(sec as EventTabId)) {
                  setActiveTab(sec as EventTabId);
                }
              }}
            />
          )}

          {activeTab === 'descargas' && <DownloadsTab event={event} guests={guests} tables={tables} />}

          {activeTab === 'invitacion' && (
            <InvitationTab
              event={event}
              canEdit={canEditEvent}
              onRefresh={() => loadWorkspace(true)}
            />
          )}

          {!isCouple && activeTab === 'sugerencias' && (
            <SuggestionsChatSection
              user={user}
              messages={suggestions}
              onMessageAdded={(msg) => onSuggestionAdded?.(msg)}
              onRefresh={onRefreshSuggestions || (async () => {})}
            />
          )}

        </main>
      </div>

      {/* Floating Action Button (FAB) for Notas — always visible while scrolling */}
      {!notesDrawerOpen && (
        <button
          type="button"
          onClick={() => setNotesDrawerOpen(true)}
          aria-label="Abrir notas"
          title="Notas"
          className="no-print fixed bottom-5 right-5 z-40 flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-full border border-[#6F7E60]/60 bg-[#111111] text-white shadow-[0_12px_30px_rgba(17,17,17,0.22)] transition hover:scale-105 hover:bg-[#232323] active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#6F7E60] focus:ring-offset-2"
        >
          <StickyNote className="h-5 w-5 stroke-[1.7] text-[#D7DEC9]" />
          <span className="text-[9px] font-medium leading-none tracking-[0.02em]">Notas</span>
          {notes.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-white bg-[#6F7E60] px-1 text-[10px] font-semibold text-white tabular-nums leading-none">
              {notes.length}
            </span>
          )}
        </button>
      )}

      {/* Draggable, Resizable, Minimizable & Expandable Floating Notes Panel */}
      <FloatingNotesPanel
        open={notesDrawerOpen}
        onClose={() => setNotesDrawerOpen(false)}
        eventId={event.id}
        eventName={event.name}
        userRole={user.role}
        canEdit={canEditEvent}
        notes={notes}
        onRefresh={() => loadWorkspace(true)}
      />

      {/* Asistente Arpilar (read-only AI help, separated cleanly above Notas FAB) */}
      <AssistantPanel
        aboveNotesFab
        screenId={activeTab === 'organizacion' ? `organizacion_${activeOrgFolder}` : activeTab}
        screenLabel={
          activeTab === 'resumen'
            ? 'Resumen del evento'
            : activeTab === 'invitados'
            ? 'Lista de invitados'
            : activeTab === 'mesas'
            ? 'Armado de mesas'
            : activeTab === 'invitacion'
            ? 'Invitación'
            : activeTab === 'proveedores'
            ? 'Catálogo de proveedores'
            : activeTab === 'organizacion'
            ? activeOrgFolder === 'timing'
              ? 'Organización · Timing'
              : activeOrgFolder === 'layout'
              ? 'Organización · Layout'
              : activeOrgFolder === 'proveedores'
              ? 'Organización · Proveedores'
              : activeOrgFolder === 'salon'
              ? 'Organización · Salón'
              : activeOrgFolder === 'ceremonia'
              ? 'Organización · Ceremonia'
              : 'Organización · Datos Generales'
            : activeTab === 'calendario'
            ? 'Calendario'
            : activeTab === 'tareas'
            ? 'Tareas'
            : activeTab === 'notas'
            ? 'Notas'
            : activeTab === 'notificaciones'
            ? 'Notificaciones'
            : activeTab === 'descargas'
            ? 'Descargas'
            : 'Sugerencias de mejoras'
        }
        userRole={user.role}
        isPlannerManager={isPlannerManager}
      />

      {/* Staff Modal: Datos generales, Reasignación y Accesos de Novios */}
      {showDataModal && !isCouple && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px] overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-[#E4E6E3] bg-white p-6 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-4">
              <h3 className="text-xl font-medium tracking-[-0.02em] text-[#111111]">
                Datos y accesos del evento
              </h3>
              <button
                type="button"
                onClick={() => setShowDataModal(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!canEditEvent && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#D2D6D0] bg-[#F4F5F4] px-4 py-2.5 text-xs text-[#232323]">
                <Eye className="h-3.5 w-3.5 shrink-0 text-[#6F7E60]" />
                <span>Este evento está en modo solo lectura para tu usuario.</span>
              </div>
            )}

            {dataError && (
              <div className="mt-4 rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
                {dataError}
              </div>
            )}

            <form onSubmit={handleSaveEventData} className="mt-5 space-y-4">
              <fieldset disabled={!canEditEvent} className="space-y-4">
              <div className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[#232323]">
                  <Lock className="h-3.5 w-3.5 text-[#525550]" />
                  <span className="font-medium text-[#232323]">
                    ID del evento
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <input
                    type="text"
                    value={event.code}
                    readOnly
                    disabled
                    aria-label="ID del evento"
                    className="w-24 rounded-xl border border-[#D2D6D0] bg-white px-3 py-1 text-center text-sm font-medium text-[#111111] tabular-nums cursor-not-allowed"
                  />
                  <span className="text-[11px] text-[#525550]">Fijo</span>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Nombre del evento
                  </label>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Tipo de evento
                  </label>
                  <select
                    value={editForm.eventType}
                    onChange={(e) =>
                      setEditForm({ ...editForm, eventType: e.target.value as EventType })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="casamiento">Casamiento</option>
                    <option value="corporativo">Corporativo</option>
                    <option value="xv">Fiesta de 15</option>
                    <option value="cumpleanos">Cumpleaños</option>
                    <option value="personalizado">Personalizado</option>
                  </select>
                </div>
              </div>

              {editForm.eventType === 'casamiento' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Novia / Novio 1
                    </label>
                    <input
                      type="text"
                      value={editForm.partner1Name}
                      onChange={(e) =>
                        setEditForm({ ...editForm, partner1Name: e.target.value })
                      }
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Novia / Novio 2
                    </label>
                    <input
                      type="text"
                      value={editForm.partner2Name}
                      onChange={(e) =>
                        setEditForm({ ...editForm, partner2Name: e.target.value })
                      }
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Fecha inicio
                  </label>
                  <input
                    type="date"
                    value={editForm.date}
                    onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Inicio</label>
                  <select
                    value={editForm.startTime}
                    onChange={(e) => setEditForm({ ...editForm, startTime: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    {HALF_HOUR_SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {s} hs
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Fecha fin
                  </label>
                  <input
                    type="date"
                    value={editForm.endDate}
                    onChange={(e) => setEditForm({ ...editForm, endDate: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Fin</label>
                  <select
                    value={editForm.endTime}
                    onChange={(e) => setEditForm({ ...editForm, endTime: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    {HALF_HOUR_SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {s} hs
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Locación</label>
                  <select
                    value={editForm.venueId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, venueId: e.target.value, venueArea: '' })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">Seleccionar locación</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Salón</label>
                  {selectedVenue && selectedVenue.areas.length > 0 ? (
                    <select
                      value={editForm.venueArea}
                      onChange={(e) => setEditForm({ ...editForm, venueArea: e.target.value })}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">General</option>
                      {selectedVenue.areas.map((a) => (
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
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Invitados estimados
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editForm.expectedGuests}
                    onChange={(e) =>
                      setEditForm({ ...editForm, expectedGuests: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Formato del evento
                  </label>
                  <select
                    value={editForm.eventFormat}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        eventFormat: e.target.value as '' | 'formal' | 'coctel',
                      })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">Por definir</option>
                    <option value="formal">Formal</option>
                    <option value="coctel">Cocktail</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Ejecutiva de ventas
                  </label>
                  <input
                    type="text"
                    value={editForm.salesExecutive}
                    onChange={(e) =>
                      setEditForm({ ...editForm, salesExecutive: e.target.value })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Fecha de cierre
                  </label>
                  <input
                    type="date"
                    value={editForm.closingDate}
                    onChange={(e) =>
                      setEditForm({ ...editForm, closingDate: e.target.value })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Planner asignada
                  </label>
                  <select
                    value={editForm.plannerId}
                    disabled={!canManageOwnership || !canEditEvent}
                    onChange={(e) => setEditForm({ ...editForm, plannerId: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:opacity-60"
                  >
                    <option value="unassigned">Sin asignar</option>
                    {planners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Estado</label>
                  <select
                    value={editForm.status}
                    disabled={!canManageOwnership || !canEditEvent}
                    onChange={(e) =>
                      setEditForm({ ...editForm, status: e.target.value as EventStatus })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:opacity-60"
                  >
                    <option value="en_proceso">En proceso</option>
                    <option value="finalizado">Finalizado</option>
                  </select>
                </div>
              </div>
              </fieldset>

              {canEditEvent && (
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingData}
                    className="rounded-full bg-[#111111] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                  >
                    {savingData ? 'Guardando...' : 'Guardar datos del evento'}
                  </button>
                </div>
              )}
            </form>

            {/* Client / Couple Access Accounts */}
            <div className="mt-6 border-t border-[#E4E6E3] pt-5 space-y-3">
              <div>
                <h4 className="text-sm font-medium text-[#111111]">Accesos del cliente</h4>
                <p className="mt-0.5 text-xs text-[#525550]">
                  Creá la cuenta del cliente definiendo usuario y contraseña.
                </p>
              </div>

              {coupleFeedback && (
                <div className="rounded-2xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs text-[#111111]">
                  {coupleFeedback}
                </div>
              )}

              <div className="space-y-2">
                {event.coupleAccounts.length === 0 ? (
                  <p className="text-xs text-[#525550]">No hay cuentas de clientes vinculadas.</p>
                ) : (
                  event.coupleAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-4 py-3 text-xs space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium text-[#111111]">{acc.displayName}</p>
                          <p className="text-[#525550]">
                            Usuario: <strong className="text-[#111111]">{acc.username}</strong> ·{' '}
                            {acc.active ? 'Activo' : 'Pendiente de activación'}
                          </p>
                        </div>
                        {canEditEvent && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (editingCouplePwdId === acc.id) {
                                  setEditingCouplePwdId(null);
                                  setEditingCouplePwdVal('');
                                } else {
                                  setEditingCouplePwdId(acc.id);
                                  setEditingCouplePwdVal('');
                                  setShowEditCouplePwd(false);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                            >
                              <KeyRound className="h-3.5 w-3.5 text-[#6F7E60]" />
                              <span>Cambiar contraseña</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleGenerateCoupleResetLink(acc.id, acc.username)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                            >
                              <Link2 className="h-3.5 w-3.5 text-[#6F7E60]" />
                              <span>Enlace (7 días)</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {canEditEvent && editingCouplePwdId === acc.id && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-[#E4E6E3] pt-2.5">
                          <div className="relative flex-1 min-w-[180px]">
                            <input
                              type={showEditCouplePwd ? 'text' : 'password'}
                              value={editingCouplePwdVal}
                              onChange={(e) => setEditingCouplePwdVal(e.target.value)}
                              placeholder="Nueva contraseña (mín. 6 caracteres)"
                              className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 pr-8 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowEditCouplePwd((prev) => !prev)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#525550] hover:text-[#111111]"
                              aria-label="Mostrar u ocultar contraseña"
                            >
                              {showEditCouplePwd ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={savingCouplePwd || editingCouplePwdVal.length < 6}
                            onClick={() => handleUpdateCouplePassword(acc.id)}
                            className="rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-50"
                          >
                            {savingCouplePwd ? 'Guardando...' : 'Guardar contraseña'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {generatedLink && (
                <div className="rounded-2xl border border-[#8D987F] bg-[#F1F3EE] p-3.5 space-y-2">
                  <p className="text-xs font-medium text-[#111111]">
                    Enlace de un solo uso para {generatedLink.username} (vigencia 7 días):
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={generatedLink.url}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 rounded-xl border border-[#8D987F] bg-white px-3 py-1.5 text-xs text-[#111111]"
                    />
                    <button
                      type="button"
                      onClick={() => copyTextToClipboard(generatedLink.url)}
                      className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323]"
                    >
                      Copiar
                    </button>
                  </div>
                </div>
              )}

              {canEditEvent && (
                <form
                  onSubmit={handleCreateExtraCouple}
                  className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 space-y-3"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#232323] mb-1">
                        ID del evento (fijo)
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={event.code}
                          readOnly
                          disabled
                          aria-label="ID del evento fijo"
                          className="w-full rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-3 py-2 pr-8 text-xs font-medium text-[#232323] tabular-nums cursor-not-allowed"
                        />
                        <Lock className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#727570]" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#232323] mb-1">
                        Nombre visible (opcional)
                      </label>
                      <input
                        type="text"
                        value={newCoupleDisplay}
                        onChange={(e) => setNewCoupleDisplay(e.target.value)}
                        placeholder={event.name}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#232323] mb-1">
                        Nombre de usuario
                      </label>
                      <input
                        type="text"
                        value={newCoupleUser}
                        onChange={(e) => setNewCoupleUser(e.target.value)}
                        placeholder="Ej. martina.bautista"
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#232323] mb-1">
                        Contraseña (mín. 6 caracteres)
                      </label>
                      <div className="relative">
                        <input
                          type={showCouplePassword ? 'text' : 'password'}
                          minLength={6}
                          value={newCouplePassword}
                          onChange={(e) => setNewCouplePassword(e.target.value)}
                          placeholder="Escribí una contraseña"
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 pr-9 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowCouplePassword((prev) => !prev)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#525550] hover:text-[#111111]"
                          aria-label="Mostrar u ocultar contraseña"
                        >
                          {showCouplePassword ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={
                        creatingCouple || !newCoupleUser.trim() || newCouplePassword.length < 6
                      }
                      className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#232323] disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>{creatingCouple ? 'Creando cuenta...' : 'Crear cuenta del cliente'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Assignment History */}
            {assignments.length > 0 && (
              <div className="mt-6 border-t border-[#E4E6E3] pt-5 space-y-2">
                <h4 className="text-sm font-medium text-[#111111]">
                  Historial de reasignaciones
                </h4>
                <div className="space-y-1.5">
                  {assignments.map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2 text-xs text-[#232323]"
                    >
                      <span>
                        De <strong className="text-[#111111]">{a.previousPlannerName}</strong> a{' '}
                        <strong className="text-[#111111]">{a.newPlannerName}</strong>
                      </span>
                      <span className="text-[#525550]">
                        Por {a.changedByName} · {formatEventDateTime(a.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Datos del perfil Modal */}
      {showProfileModal && (
        <ProfileSettingsModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUserUpdated={onUserUpdated}
          onLogout={onLogout}
        />
      )}
    </div>
  );
};
