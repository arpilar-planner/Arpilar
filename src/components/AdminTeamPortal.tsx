import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  ArrowUpRight,
  Bell,
  Building2,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  KeyRound,
  LayoutGrid,
  LayoutList,
  Link2,
  Lock,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquarePlus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  StickyNote,
  Store,
  Trash2,
  TrendingUp,
  User,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import {
  apiFetch,
  buildWhatsAppLink,
  copyTextToClipboard,
  downloadAuthedFile,
  formatEventDateTime,
  generateHalfHourSlots,
  getPublicAppOrigin,
  getWeekdayNameEs,
} from '../lib/api';
import { VENUE_INITIAL_BADGES, getEventVenueBadge } from '../lib/venues';
import {
  fetchFirestoreCollectionCounts,
  syncCatalogSnapshotToFirestore,
  syncEventToFirestore,
  syncVendorToFirestore,
  syncVenueToFirestore,
} from '../services/firestoreSync';
import type {
  EventStatus,
  EventSummary,
  EventType,
  ExecutiveDeal,
  ExtraSubcategory,
  NotificationItem,
  PersonalCalendarTask,
  PlannerUser,
  SuggestionMessage,
  UserSession,
  Vendor,
  VendorCategory,
  Venue,
  VenueVisit,
  VisitConfirmationStatus,
} from '../types';
import { ArpilarLogo } from './ArpilarLogo';
import { ProfileSettingsModal } from './ProfileSettingsModal';
import { VendorsCatalogView } from './event/VendorsAndOrgTab';
import { NotificationsTab } from './event/InvitationDownloadsNotificationsTabs';
import { ExecutiveTimelineSection } from './portal/ExecutiveTimelineSection';
import { SuggestionsChatSection } from './portal/SuggestionsChatSection';
import { MyEventsTableView } from './portal/MyEventsTableView';
import { AssistantPanel } from './AssistantPanel';
import {
  CalendarPrintModal,
  type CalendarPrintMode,
  MyCalendarSectionView,
  PersonalTasksSectionView,
  VisitDetailModal,
  VisitFormModal,
  VISIT_STATUS_OPTIONS,
} from './portal/VisitsAndPrintModals';
import type { EventTabId } from './EventWorkspace';

function getLocalTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export type PortalSectionId =
  | 'administracion'
  | 'mis_eventos'
  | 'calendario'
  | 'mi_calendario'
  | 'tareas'
  | 'ejecutivas'
  | 'equipo'
  | 'salones'
  | 'proveedores'
  | 'sugerencias'
  | 'notificaciones';

interface GlobalAppointment {
  id: string;
  eventId: string;
  eventName: string;
  eventCode: string;
  venueColor: string;
  entryType: string;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  meetingUrl: string;
  locationText: string;
  participants: string;
  invitedPeople?: string;
}

interface CalEventPreview {
  id: string;
  kind: 'event';
  title: string;
  typeLabel: string;
  venueCode: string;
  venueLabel: string;
  plannerLabel: string;
  executiveLabel: string;
  guestsCount: number;
  guestsLabel: string;
  startTime: string;
  endTime: string;
  timeLabel: string;
  timeRangeLabel: string;
  color: string;
  eventId: string;
  canOpen: boolean;
}

interface AdminTeamPortalProps {
  user: UserSession;
  events: EventSummary[];
  venues: Venue[];
  vendors: Vendor[];
  planners: PlannerUser[];
  notifications: NotificationItem[];
  suggestions?: SuggestionMessage[];
  onSuggestionAdded?: (msg: SuggestionMessage) => void;
  onRefreshSuggestions?: () => Promise<void>;
  realtimeTick?: number;
  activeSection?: PortalSectionId;
  onSectionChange?: (section: PortalSectionId, mode?: 'push' | 'replace') => void;
  externalSection?: string | null;
  onExternalSectionHandled?: () => void;
  onRefreshAll: () => Promise<void>;
  onOpenEvent: (eventId: string, tab?: EventTabId) => void;
  onUserUpdated?: (updated: UserSession) => void;
  onLogout: () => Promise<void>;
  maintenanceMode?: boolean;
  togglingMaintenance?: boolean;
  onToggleMaintenance?: (enabled: boolean) => Promise<void>;
  onViewAsPlanner?: (plannerId: string, openEventId?: string | null) => Promise<void>;
  switchingViewAs?: boolean;
}

const HALF_HOURS = generateHalfHourSlots();

const EVENT_TYPE_OPTIONS: { value: EventType; label: string }[] = [
  { value: 'casamiento', label: 'Casamiento' },
  { value: 'corporativo', label: 'Evento corporativo' },
  { value: 'xv', label: 'Fiesta de 15' },
  { value: 'cumpleanos', label: 'Cumpleaños' },
  { value: 'personalizado', label: 'Personalizado' },
];

const EVENT_TYPE_LABEL_MAP: Record<EventType, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Corporativo',
  xv: 'Fiesta de 15',
  cumpleanos: 'Cumpleaños',
  personalizado: 'Personalizado',
};

function hexTint(hex: string, alphaHex = '14'): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? `${hex}${alphaHex}` : '#F3F4F1';
}

function getVisitStatusPillClass(status: VenueVisit['confirmationStatus']): string {
  if (status === 'confirmada') {
    return 'bg-[#E7EFE4] text-[#3B4B33]';
  }
  if (status === 'pendiente') {
    return 'bg-[#F5EFE2] text-[#8B6017]';
  }
  if (status === 'reprogramada') {
    return 'bg-[#E6EEF5] text-[#355375]';
  }
  return 'bg-[#F9EAEA] text-[#8F3D38]';
}

const EXTRA_SUBCATS: ExtraSubcategory[] = [
  'Cabina de fotos',
  'Cotillón',
  'Juegos',
  'Traslados',
  'Maquillaje y Peinado',
  'Vestidos',
  'Zapatos',
  'Trajes y etiqueta',
];

export const AdminTeamPortal: React.FC<AdminTeamPortalProps> = ({
  user,
  events,
  venues,
  vendors,
  planners,
  notifications,
  suggestions = [],
  onSuggestionAdded,
  onRefreshSuggestions,
  realtimeTick = 0,
  activeSection,
  onSectionChange,
  externalSection,
  onExternalSectionHandled,
  onRefreshAll,
  onOpenEvent,
  onUserUpdated,
  onLogout,
  maintenanceMode = false,
  togglingMaintenance = false,
  onToggleMaintenance,
  onViewAsPlanner,
  switchingViewAs = false,
}) => {
  const isStrictAdmin = user.role === 'admin';
  const isExecutive = user.role === 'executive';
  const isManagement = isStrictAdmin || isExecutive;
  const [internalSection, setInternalSection] = useState<PortalSectionId>(
    activeSection || 'administracion'
  );
  const section = activeSection ?? internalSection;
  const setSection = useCallback(
    (next: PortalSectionId) => {
      setInternalSection(next);
      onSectionChange?.(next, 'push');
    },
    [onSectionChange]
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Filters for Administración / Paneo general
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EventStatus>('all');
  const [yearFilter, setYearFilter] = useState('all');
  const [venueFilter, setVenueFilter] = useState('all');
  const [plannerFilter, setPlannerFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | EventType>('all');
  const [mobileShowEventFilters, setMobileShowEventFilters] = useState(false);

  // Filters for Mis eventos (Planner)
  const [myEventsSearch, setMyEventsSearch] = useState('');
  const [myEventsStatus, setMyEventsStatus] = useState<'en_proceso' | 'finalizado'>('en_proceso');
  const [myEventsViewMode, setMyEventsViewMode] = useState<'cards' | 'table'>('cards');

  // Team search & filter
  const [teamSearch, setTeamSearch] = useState('');
  const [teamStatusFilter, setTeamStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [teamAllUsers, setTeamAllUsers] = useState<PlannerUser[]>(planners);
  const [executivesList, setExecutivesList] = useState<PlannerUser[]>([]);
  const [demoPlannerStatus, setDemoPlannerStatus] = useState<{
    exists: boolean;
    planner: {
      id: string;
      username: string;
      displayName: string;
      phone: string;
      email: string;
      plannerColor: string;
      active: boolean;
    } | null;
    event: {
      id: string;
      code: string;
      name: string;
      startAt: string;
      venueName: string;
      venueArea: string;
    } | null;
  } | null>(null);
  const [demoCredentials, setDemoCredentials] = useState<{ username: string; password: string } | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoFeedback, setDemoFeedback] = useState('');

  // Create Event Modal (Staff)
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [newEventType, setNewEventType] = useState<EventType>('casamiento');
  const [newCustomType, setNewCustomType] = useState('');
  const [newEventName, setNewEventName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [venueId, setVenueId] = useState('');
  const [venueArea, setVenueArea] = useState('');
  const [expectedGuests, setExpectedGuests] = useState('');
  const [newEventFormat, setNewEventFormat] = useState<'' | 'formal' | 'coctel'>('');
  const [plannerId, setPlannerId] = useState(user.role === 'planner' ? user.id : 'unassigned');
  const [salesExecutive, setSalesExecutive] = useState('');
  const [closingDate, setClosingDate] = useState('');
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [createEventError, setCreateEventError] = useState('');
  const [createdResult, setCreatedResult] = useState<{
    event: EventSummary;
    coupleUsername: string | null;
    activationUrl: string | null;
  } | null>(null);

  // Global Calendar state
  const [calKindFilter, setCalKindFilter] = useState<'all' | 'events' | 'visits'>('all');
  const [calMode, setCalMode] = useState<'month' | 'week' | 'year'>('month');
  const [calCursor, setCalCursor] = useState(() => new Date());
  const [calDateJump, setCalDateJump] = useState(() => getLocalTodayIso());
  const [calVenueFilter, setCalVenueFilter] = useState('all');
  const [calTypeFilter, setCalTypeFilter] = useState<'all' | EventType>('all');
  const [mobileShowVenues, setMobileShowVenues] = useState(false);
  const [mobileShowCalFilters, setMobileShowCalFilters] = useState(false);
  const [appointments, setAppointments] = useState<GlobalAppointment[]>([]);
  const [visits, setVisits] = useState<VenueVisit[]>([]);
  const [personalTasks, setPersonalTasks] = useState<PersonalCalendarTask[]>([]);
  const [executiveDeals, setExecutiveDeals] = useState<ExecutiveDeal[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);
  const [openExecutiveDealId, setOpenExecutiveDealId] = useState<string | null>(null);

  // Visit Modal, Event Preview Popover & Print Modal
  const [showVisitModal, setShowVisitModal] = useState(false);
  const [editingVisit, setEditingVisit] = useState<VenueVisit | null>(null);
  const [inspectingVisit, setInspectingVisit] = useState<VenueVisit | null>(null);
  const [inspectingCalEvent, setInspectingCalEvent] = useState<{
    event: CalEventPreview;
    top: number;
    left: number;
    width: number;
    side: 'left' | 'right' | 'center';
    arrowTop: number;
  } | null>(null);
  const [visitDefaultDate, setVisitDefaultDate] = useState(() => getLocalTodayIso());
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printInitialMode, setPrintInitialMode] = useState<CalendarPrintMode>('planilla_dia');
  const [printInitialDate, setPrintInitialDate] = useState(() => getLocalTodayIso());

  const openCalEventPopover = useCallback((el: HTMLElement, ev: CalEventPreview) => {
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 640;
    const width = isMobile ? Math.min(310, vw - 24) : Math.min(280, vw - 24);
    const estHeight = 258;
    const gap = 10;

    let side: 'left' | 'right' | 'center' = 'left';
    let left = Math.max(12, Math.round((vw - width) / 2));

    if (isMobile) {
      side = 'center';
      left = Math.max(12, Math.round((vw - width) / 2));
    } else if (rect.left >= width + gap + 8 && rect.left <= vw) {
      side = 'left';
      left = rect.left - width - gap;
    } else if (vw - rect.right >= width + gap + 8 && rect.right >= 0) {
      side = 'right';
      left = rect.right + gap;
    } else {
      side = 'center';
      left = Math.max(12, Math.round((vw - width) / 2));
    }

    left = Math.max(12, Math.min(vw - width - 12, left));
    const rawTop = rect.top - 4;
    const top = Math.max(12, Math.min(vh - estHeight - 12, rawTop));
    const targetY = rect.top + Math.min(rect.height / 2, 24);
    const arrowTop = Math.max(16, Math.min(estHeight - 32, targetY - top - 6));

    setInspectingCalEvent({ event: ev, top, left, width, side, arrowTop });
  }, []);

  useEffect(() => {
    if (!inspectingCalEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectingCalEvent(null);
    };
    const onScroll = () => setInspectingCalEvent(null);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [inspectingCalEvent]);

  // Planners / Executives team management (Admin only)
  const [showPlannerModal, setShowPlannerModal] = useState(false);
  const [editingPlanner, setEditingPlanner] = useState<PlannerUser | null>(null);
  const [plannerForm, setPlannerForm] = useState({
    role: 'planner' as 'planner' | 'executive',
    isPlannerManager: false,
    displayName: '',
    username: '',
    phone: '',
    email: '',
    plannerColor: '#6F7E60',
  });
  const [plannerLink, setPlannerLink] = useState<{ name: string; url: string } | null>(null);
  const [plannerError, setPlannerError] = useState('');
  const [savingPlanner, setSavingPlanner] = useState(false);

  // Venues editor (Admin)
  const [editingVenue, setEditingVenue] = useState<Venue | null>(null);
  const [venueForm, setVenueForm] = useState({
    locationText: '',
    mapsUrl: '',
    color: '#6F7E60',
    areasText: '',
  });
  const [venueError, setVenueError] = useState('');
  const [savingVenue, setSavingVenue] = useState(false);

  // Vendor CRUD (Staff)
  const [showVendorModal, setShowVendorModal] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState({
    name: '',
    category: 'catering' as VendorCategory,
    subcategory: '',
    description: '',
    websiteUrl: '',
    instagramHandle: '',
    phone: '',
    email: '',
    imageUrl: '',
  });
  const [vendorError, setVendorError] = useState('');
  const [savingVendor, setSavingVendor] = useState(false);

  // Datos del perfil modal
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Firebase Cloud Sync modal/panel
  const [showCloudModal, setShowCloudModal] = useState(false);
  const [fbUserEmail, setFbUserEmail] = useState<string | null>(
    () => auth.currentUser?.email || null
  );
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudStatus, setCloudStatus] = useState('');
  const [cloudCounts, setCloudCounts] = useState<{
    venues: number;
    vendors: number;
    events: number;
  } | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  useEffect(() => {
    const unsub = auth.onAuthStateChanged((u) => {
      setFbUserEmail(u?.email || null);
    });
    return unsub;
  }, []);

  const loadCalendarAndProposals = useCallback(async () => {
    try {
      const [calRes, execRes, myTasksRes, allTeamRes, dealsRes, demoRes] = await Promise.all([
        apiFetch<{ events: EventSummary[]; appointments: GlobalAppointment[]; visits: VenueVisit[] }>(
          '/api/calendar/global'
        ),
        apiFetch<PlannerUser[]>('/api/team/executives'),
        apiFetch<PersonalCalendarTask[]>('/api/my-calendar/tasks'),
        isStrictAdmin
          ? apiFetch<PlannerUser[]>('/api/team/planners?includeAll=1')
          : Promise.resolve(planners),
        isManagement
          ? apiFetch<ExecutiveDeal[]>('/api/executive-deals')
          : Promise.resolve([] as ExecutiveDeal[]),
        isStrictAdmin
          ? apiFetch<{
              exists: boolean;
              planner: {
                id: string;
                username: string;
                displayName: string;
                phone: string;
                email: string;
                plannerColor: string;
                active: boolean;
              } | null;
              event: {
                id: string;
                code: string;
                name: string;
                startAt: string;
                venueName: string;
                venueArea: string;
              } | null;
            }>('/api/admin/demo-planner').catch(() => null)
          : Promise.resolve(null),
      ]);
      setAppointments(calRes.appointments);
      setVisits(calRes.visits || []);
      setExecutivesList(execRes);
      setPersonalTasks(myTasksRes);
      setTeamAllUsers(allTeamRes);
      setExecutiveDeals(dealsRes);
      if (isStrictAdmin && demoRes) {
        setDemoPlannerStatus(demoRes);
      }
    } catch {
      // keep resilient
    }
  }, [isStrictAdmin, isManagement, planners]);

  useEffect(() => {
    loadCalendarAndProposals();
  }, [loadCalendarAndProposals, events]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadCalendarAndProposals();
    }
  }, [realtimeTick, loadCalendarAndProposals]);

  useEffect(() => {
    setInspectingVisit((curr) => (curr ? visits.find((v) => v.id === curr.id) || curr : null));
  }, [visits]);

  // Guard blocked sections for current role without creating extra history entries
  useEffect(() => {
    const blockedForRole =
      (section === 'ejecutivas' && !isManagement) ||
      ((section === 'equipo' || section === 'salones') && !isStrictAdmin) ||
      (section === 'mis_eventos' && isManagement);
    if (blockedForRole) {
      setInternalSection('administracion');
      onSectionChange?.('administracion', 'replace');
    }
  }, [section, isManagement, isStrictAdmin, onSectionChange]);

  useEffect(() => {
    if (!externalSection) return;
    const validSections: PortalSectionId[] = [
      'administracion',
      'mis_eventos',
      'calendario',
      'mi_calendario',
      'tareas',
      'ejecutivas',
      'equipo',
      'salones',
      'proveedores',
      'sugerencias',
      'notificaciones',
    ];
    if (validSections.includes(externalSection as PortalSectionId)) {
      const blockedForRole =
        (externalSection === 'ejecutivas' && !isManagement) ||
        ((externalSection === 'equipo' || externalSection === 'salones') && !isStrictAdmin) ||
        (externalSection === 'mis_eventos' && isManagement);
      if (!blockedForRole) {
        setInternalSection(externalSection as PortalSectionId);
        onSectionChange?.(externalSection as PortalSectionId, 'replace');
      }
    }
    onExternalSectionHandled?.();
  }, [externalSection, isManagement, isStrictAdmin, onExternalSectionHandled, onSectionChange]);

  const refreshPersonalTasksOnly = useCallback(async () => {
    const tasks = await apiFetch<PersonalCalendarTask[]>('/api/my-calendar/tasks');
    setPersonalTasks(tasks);
  }, []);

  const handleRefreshDealsOnly = useCallback(async () => {
    if (!isManagement) return;
    setLoadingDeals(true);
    try {
      const dealsRes = await apiFetch<ExecutiveDeal[]>('/api/executive-deals');
      setExecutiveDeals(dealsRes);
    } catch {
      // keep resilient
    } finally {
      setLoadingDeals(false);
    }
  }, [isManagement]);

  const handleQuickVisitStatus = async (visitId: string, confirmationStatus: VisitConfirmationStatus) => {
    try {
      const targetVisit = visits.find((v) => v.id === visitId);
      await apiFetch(`/api/visits/${visitId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          confirmationStatus,
          rowVersion: targetVisit?.rowVersion ?? 1,
        }),
      });
      await loadCalendarAndProposals();
    } catch (err) {
      await loadCalendarAndProposals().catch(() => {});
      throw err;
    }
  };

  const handleQuickVisitNotes = async (
    visitId: string,
    payload: { comments?: string; meetingNotes?: string; visitNotes?: string }
  ) => {
    try {
      const targetVisit = visits.find((v) => v.id === visitId);
      await apiFetch(`/api/visits/${visitId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...payload,
          rowVersion: targetVisit?.rowVersion ?? 1,
        }),
      });
      await loadCalendarAndProposals();
    } catch (err) {
      await loadCalendarAndProposals().catch(() => {});
      throw err;
    }
  };

  const handleMoveVisitToTimeline = async (v: VenueVisit) => {
    if (!isManagement) return;
    const noteParts = [
      v.visitNotes?.trim() ? `Notas de visita: ${v.visitNotes.trim()}` : '',
      v.meetingNotes?.trim() ? `Reunión previa: ${v.meetingNotes.trim()}` : '',
      v.comments?.trim() ? `Comentarios: ${v.comments.trim()}` : '',
    ].filter(Boolean);
    const created = await apiFetch<ExecutiveDeal>('/api/executive-deals', {
      method: 'POST',
      body: JSON.stringify({
        clientNames: v.clientNames,
        venueId: v.venueId || '',
        venueArea: v.venueArea || '',
        assignedExecutiveId: v.executiveUserId || '',
        assignedExecutiveName: v.executiveName || '',
        pax: v.pax || '',
        tentativeDate: v.tentativeEventDate || '',
        phone: v.phone || '',
        currentStage: 'visita_salon',
        linkedVisitId: v.id,
        initialNote: noteParts.join(' · '),
      }),
    });
    setInspectingVisit(null);
    setOpenExecutiveDealId(created.id);
    await handleRefreshDealsOnly();
    setSection('ejecutivas');
  };

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readAt).length,
    [notifications]
  );

  const myAssignedEvents = useMemo(() => {
    return events
      .filter((ev) => ev.plannerId === user.id)
      .sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'en_proceso' ? -1 : 1;
        }
        return (a.startAt || '').localeCompare(b.startAt || '');
      });
  }, [events, user.id]);

  const myActiveEventsCount = useMemo(
    () => myAssignedEvents.filter((ev) => ev.status === 'en_proceso').length,
    [myAssignedEvents]
  );

  const myFinishedEventsCount = useMemo(
    () => myAssignedEvents.filter((ev) => ev.status === 'finalizado').length,
    [myAssignedEvents]
  );

  const filteredMyEvents = useMemo(() => {
    const q = myEventsSearch.trim().toLowerCase();
    return myAssignedEvents.filter((ev) => {
      if (ev.status !== myEventsStatus) return false;
      if (q) {
        const hay = `${ev.code} ${ev.name} ${ev.venueName} ${ev.venueArea} ${ev.salesExecutive}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [myAssignedEvents, myEventsSearch, myEventsStatus]);

  const eventYearOptions = useMemo(() => {
    const years = new Set<string>();
    const currentYear = String(new Date().getFullYear());
    years.add(currentYear);
    for (const ev of events) {
      const y = (ev.startAt || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const normArea = (val: string) => {
      const clean = (val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
      return clean === 'bodega' ? 'bosque' : clean;
    };
    return events.filter((ev) => {
      if (statusFilter !== 'all' && ev.status !== statusFilter) return false;
      if (yearFilter !== 'all' && (ev.startAt || '').slice(0, 4) !== yearFilter) return false;
      if (venueFilter !== 'all') {
        if (venueFilter.includes('::')) {
          const [targetVenueId, targetArea] = venueFilter.split('::');
          if (ev.venueId !== targetVenueId) return false;
          if (normArea(ev.venueArea || '') !== normArea(targetArea || '')) return false;
        } else if (ev.venueId !== venueFilter) {
          return false;
        }
      }
      if (plannerFilter === 'unassigned' && ev.plannerId) return false;
      if (plannerFilter !== 'all' && plannerFilter !== 'unassigned' && ev.plannerId !== plannerFilter)
        return false;
      if (typeFilter !== 'all' && ev.eventType !== typeFilter) return false;
      if (q) {
        const hay = `${ev.code} ${ev.name} ${ev.venueName} ${ev.venueArea || ''} ${ev.plannerName} ${ev.salesExecutive}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, statusFilter, yearFilter, venueFilter, plannerFilter, typeFilter]);

  const plannerStats = useMemo(() => {
    const active = teamAllUsers.filter((p) => p.active).length;
    const pending = teamAllUsers.length - active;
    return { total: teamAllUsers.length, active, pending };
  }, [teamAllUsers]);

  const filteredPlanners = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    return teamAllUsers.filter((p) => {
      if (teamStatusFilter === 'active' && !p.active) return false;
      if (teamStatusFilter === 'inactive' && p.active) return false;
      if (q) {
        const hay = `${p.displayName} ${p.username} ${p.email} ${p.phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [teamAllUsers, teamSearch, teamStatusFilter]);

  const selectedCreateVenue = useMemo(
    () => venues.find((v) => v.id === venueId),
    [venues, venueId]
  );

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingEvent(true);
    setCreateEventError('');
    try {
      const startAt = startTime ? `${startDate}T${startTime}` : startDate;
      let endAt = '';
      if (endTime) {
        let computedEndDate = startDate;
        if (startTime && endTime < startTime) {
          const [y, m, d] = startDate.split('-').map(Number);
          const next = new Date(Date.UTC(y, m - 1, d + 1));
          computedEndDate = next.toISOString().slice(0, 10);
        }
        endAt = `${computedEndDate}T${endTime}`;
      }

      const trimmedName = newEventName.trim();
      let partner1Name = '';
      let partner2Name = '';
      if (newEventType === 'casamiento' && trimmedName) {
        const cleaned = trimmedName.replace(/^casamiento\s+/i, '').trim();
        const parts = cleaned
          .split(/\s+(?:y|&|e)\s+|\s*[&/]\s*/i)
          .map((s) => s.trim())
          .filter(Boolean);
        partner1Name = parts[0] || '';
        partner2Name = parts[1] || '';
      }

      const res = await apiFetch<{
        event: EventSummary;
        coupleUsername: string | null;
        coupleActivationToken: string | null;
      }>('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          name: trimmedName,
          partner1Name,
          partner2Name,
          eventType: newEventType,
          customEventType: newCustomType,
          startAt,
          endAt,
          venueId: venueId || undefined,
          venueArea,
          expectedGuests: expectedGuests.trim() === '' ? 0 : Math.max(0, Number(expectedGuests) || 0),
          eventFormat: newEventFormat,
          plannerId: plannerId === 'unassigned' ? null : plannerId,
          salesExecutive,
          closingDate,
          createCoupleAccount: false,
        }),
      });
      if (auth.currentUser) {
        syncEventToFirestore(res.event).catch(() => {});
      }
      const activationUrl = res.coupleActivationToken
        ? `${getPublicAppOrigin()}/?activar=${encodeURIComponent(res.coupleActivationToken)}`
        : null;
      setCreatedResult({
        event: res.event,
        coupleUsername: res.coupleUsername,
        activationUrl,
      });
      await onRefreshAll();
    } catch (err) {
      setCreateEventError(err instanceof Error ? err.message : 'No se pudo crear el evento.');
    } finally {
      setCreatingEvent(false);
    }
  };

  const resetCreateForm = () => {
    setCreatedResult(null);
    setCreateEventError('');
    setNewEventType('casamiento');
    setNewCustomType('');
    setNewEventName('');
    setStartDate('');
    setStartTime('');
    setEndTime('');
    setVenueId('');
    setVenueArea('');
    setExpectedGuests('');
    setNewEventFormat('');
    setPlannerId(user.role === 'planner' ? user.id : 'unassigned');
    setSalesExecutive('');
    setClosingDate('');
    setShowCreateEvent(true);
  };

  // Calendar grid helpers
  const todayIso = getLocalTodayIso();
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  const monthLabel = calCursor.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOffset = (new Date(year, month, 1).getDay() + 6) % 7; // Mon=0
  const trailingDaysCount = (7 - ((firstDayOffset + daysInMonth) % 7)) % 7;

  const matchesCalVenueFilter = useCallback(
    (evVenueId: string | null | undefined, evVenueName: string, evVenueArea: string) => {
      if (calVenueFilter === 'all') return true;
      if (calVenueFilter.startsWith('code:')) {
        const targetCode = calVenueFilter.slice(5);
        return getEventVenueBadge(evVenueName, evVenueArea).code === targetCode;
      }
      return (evVenueId || '') === calVenueFilter;
    },
    [calVenueFilter]
  );

  const calendarItemsByDate = useMemo(() => {
    type CalGridItem =
      | CalEventPreview
      | {
          id: string;
          kind: 'appointment';
          title: string;
          typeLabel: string;
          venueCode: string;
          venueLabel: string;
          plannerLabel: string;
          guestsLabel: string;
          timeLabel: string;
          color: string;
          eventId: string;
          canOpen: boolean;
        }
      | {
          id: string;
          kind: 'visit';
          title: string;
          venueCode: string;
          venueLabel: string;
          executiveLabel: string;
          paxLabel: string;
          timeLabel: string;
          statusLabel: string;
          color: string;
          visit: VenueVisit;
        };

    const map = new Map<string, CalGridItem[]>();
    const push = (day: string, item: CalGridItem) => {
      if (!day) return;
      const arr = map.get(day) || [];
      arr.push(item);
      map.set(day, arr);
    };

    if (calKindFilter === 'all' || calKindFilter === 'events') {
      for (const ev of events) {
        if (!matchesCalVenueFilter(ev.venueId, ev.venueName, ev.venueArea)) continue;
        if (calTypeFilter !== 'all' && ev.eventType !== calTypeFilter) continue;
        const day = ev.startAt.slice(0, 10);
        const calPeople = ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
        const badge = getEventVenueBadge(ev.venueName, ev.venueArea, ev.venueColor);
        const startTime = ev.startAt.length >= 16 ? ev.startAt.slice(11, 16) : '';
        const endTime = ev.endAt && ev.endAt.length >= 16 ? ev.endAt.slice(11, 16) : '';
        const timeRangeLabel =
          startTime && endTime
            ? `${startTime} - ${endTime}`
            : startTime
              ? `${startTime} hs`
              : 'Todo el día';
        const resolvedTypeLabel =
          ev.eventType === 'personalizado' && ev.customEventType?.trim()
            ? ev.customEventType.trim()
            : EVENT_TYPE_LABEL_MAP[ev.eventType] || 'Evento';
        push(day, {
          id: ev.id,
          kind: 'event',
          title: ev.name,
          typeLabel: resolvedTypeLabel,
          venueCode: badge.code,
          venueLabel: badge.fullLabel,
          plannerLabel: ev.plannerName || 'Sin asignar',
          executiveLabel: ev.salesExecutive || ev.plannerName || 'Sin asignar',
          guestsCount: calPeople,
          guestsLabel: calPeople > 0 ? `${calPeople} personas` : 'Personas por definir',
          startTime,
          endTime,
          timeLabel: startTime || 'Todo el día',
          timeRangeLabel,
          color: badge.color,
          eventId: ev.id,
          canOpen: ev.canAccessDetail,
        });
      }

      for (const ap of appointments) {
        const ev = events.find((e) => e.id === ap.eventId);
        if (ev && !matchesCalVenueFilter(ev.venueId, ev.venueName, ev.venueArea)) continue;
        if (!ev && calVenueFilter !== 'all') continue;
        if (calTypeFilter !== 'all' && ev?.eventType !== calTypeFilter) continue;
        const day = ap.startAt.slice(0, 10);
        const badge = ev ? getEventVenueBadge(ev.venueName, ev.venueArea, ev.venueColor) : null;
        push(day, {
          id: ap.id,
          kind: 'appointment',
          title: ap.title,
          typeLabel: ap.entryType === 'reunion' ? 'Reunión' : 'Agenda',
          venueCode: badge?.code || '',
          venueLabel: ap.eventName || `#${ap.eventCode}`,
          plannerLabel: ap.participants || '',
          guestsLabel: ap.locationText || '',
          timeLabel: ap.allDay ? 'Todo el día' : ap.startAt.slice(11, 16),
          color: badge?.color || ap.venueColor || '#6F7E60',
          eventId: ap.eventId,
          canOpen: ev ? ev.canAccessDetail : true,
        });
      }
    }

    if (calKindFilter === 'all' || calKindFilter === 'visits') {
      for (const v of visits) {
        if (!matchesCalVenueFilter(v.venueId, v.venueName, v.venueArea)) continue;
        const badge = getEventVenueBadge(v.venueName, v.venueArea, v.venueColor);
        const statusOpt = VISIT_STATUS_OPTIONS.find((o) => o.value === v.confirmationStatus);
        push(v.visitDate, {
          id: v.id,
          kind: 'visit',
          title: v.clientNames,
          venueCode: badge.code,
          venueLabel: badge.fullLabel,
          executiveLabel: v.executiveName || v.venueHostExecutive || 'Ejecutiva',
          paxLabel: v.pax ? `${v.pax} pax` : '',
          timeLabel: v.visitTime,
          statusLabel: statusOpt?.label || v.confirmationStatus,
          color: badge.color,
          visit: v,
        });
      }
    }
    for (const [dayKey, items] of map.entries()) {
      items.sort((a, b) => {
        const ta = a.timeLabel === 'Todo el día' ? '00:00' : a.timeLabel;
        const tb = b.timeLabel === 'Todo el día' ? '00:00' : b.timeLabel;
        return ta.localeCompare(tb);
      });
      map.set(dayKey, items);
    }
    return map;
  }, [events, appointments, visits, calKindFilter, calVenueFilter, calTypeFilter, matchesCalVenueFilter]);

  const weekDays = useMemo(() => {
    const base = new Date(calCursor);
    const dayIdx = (base.getDay() + 6) % 7;
    base.setDate(base.getDate() - dayIdx);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      return {
        iso,
        label: d.toLocaleDateString('es-AR', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }),
      };
    });
  }, [calCursor]);

  const periodRange = useMemo(() => {
    if (calMode === 'year') {
      return {
        start: `${year}-01-01`,
        end: `${year}-12-31`,
        label: String(year),
      };
    }
    if (calMode === 'month') {
      const start = `${year}-${String(month + 1).padStart(2, '0')}-01`;
      const end = `${year}-${String(month + 1).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
      return { start, end, label: monthLabel };
    }
    const start = weekDays[0]?.iso || calDateJump;
    const end = weekDays[6]?.iso || calDateJump;
    return { start, end, label: `Semana del ${start.split('-').reverse().join('/')}` };
  }, [calMode, year, month, daysInMonth, monthLabel, weekDays, calDateJump]);

  const periodEventsCount = useMemo(() => {
    if (calKindFilter === 'visits') return 0;
    return events.filter((ev) => {
      if (!matchesCalVenueFilter(ev.venueId, ev.venueName, ev.venueArea)) return false;
      if (calTypeFilter !== 'all' && ev.eventType !== calTypeFilter) return false;
      const d = ev.startAt.slice(0, 10);
      return d >= periodRange.start && d <= periodRange.end;
    }).length;
  }, [calKindFilter, events, periodRange, calTypeFilter, matchesCalVenueFilter]);

  const periodVisitsCount = useMemo(() => {
    if (calKindFilter === 'events') return 0;
    return visits.filter((v) => {
      if (!matchesCalVenueFilter(v.venueId, v.venueName, v.venueArea)) return false;
      return v.visitDate >= periodRange.start && v.visitDate <= periodRange.end;
    }).length;
  }, [calKindFilter, visits, periodRange, matchesCalVenueFilter]);

  const handleSavePlanner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlanner(true);
    setPlannerError('');
    try {
      const normalizedManager =
        plannerForm.role === 'planner' ? Boolean(plannerForm.isPlannerManager) : false;
      if (editingPlanner) {
        await apiFetch(`/api/team/planners/${editingPlanner.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            role: plannerForm.role,
            isPlannerManager: normalizedManager,
            displayName: plannerForm.displayName,
            phone: plannerForm.phone,
            email: plannerForm.email,
            plannerColor: plannerForm.plannerColor,
          }),
        });
      } else {
        const res = await apiFetch<{ planner: PlannerUser; activationToken: string }>(
          '/api/team/planners',
          {
            method: 'POST',
            body: JSON.stringify({
              ...plannerForm,
              isPlannerManager: normalizedManager,
            }),
          }
        );
        setPlannerLink({
          name: res.planner.displayName,
          url: `${getPublicAppOrigin()}/?activar=${encodeURIComponent(res.activationToken)}`,
        });
      }
      setShowPlannerModal(false);
      await Promise.all([onRefreshAll(), loadCalendarAndProposals()]);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'No se pudo guardar la integrante.');
    } finally {
      setSavingPlanner(false);
    }
  };

  const handleResetPlannerLink = async (p: PlannerUser) => {
    setPlannerError('');
    try {
      const res = await apiFetch<{ activationToken: string }>(
        `/api/team/planners/${p.id}/reset-link`,
        { method: 'POST' }
      );
      setPlannerLink({
        name: p.displayName,
        url: `${getPublicAppOrigin()}/?activar=${encodeURIComponent(res.activationToken)}`,
      });
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'No se pudo regenerar el enlace.');
    }
  };

  const handleTogglePlannerActive = async (p: PlannerUser) => {
    setPlannerError('');
    try {
      await apiFetch(`/api/team/planners/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !p.active }),
      });
      await onRefreshAll();
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'No se pudo actualizar el estado de la planner.');
    }
  };

  const handleCreateOrRefreshDemoPlanner = async () => {
    setDemoBusy(true);
    setDemoFeedback('');
    setPlannerError('');
    try {
      const res = await apiFetch<{
        exists: boolean;
        planner: NonNullable<typeof demoPlannerStatus>['planner'];
        event: NonNullable<typeof demoPlannerStatus>['event'];
        credentials: { username: string; password: string };
      }>('/api/admin/demo-planner', { method: 'POST' });
      setDemoPlannerStatus({
        exists: res.exists,
        planner: res.planner,
        event: res.event,
      });
      setDemoCredentials(res.credentials);
      setDemoFeedback('Perfil de planner de prueba y evento ficticio creados.');
      await Promise.all([onRefreshAll(), loadCalendarAndProposals()]);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'No se pudo crear la planner de prueba.');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleDeleteDemoPlanner = async () => {
    setDemoBusy(true);
    setDemoFeedback('');
    setPlannerError('');
    try {
      await apiFetch('/api/admin/demo-planner', { method: 'DELETE' });
      setDemoPlannerStatus({ exists: false, planner: null, event: null });
      setDemoCredentials(null);
      setDemoFeedback('Datos de prueba eliminados correctamente.');
      await Promise.all([onRefreshAll(), loadCalendarAndProposals()]);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'No se pudieron eliminar los datos de prueba.');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleSaveVenue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVenue) return;
    setSavingVenue(true);
    setVenueError('');
    try {
      const areas = venueForm.areasText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const cleanMapsUrl = venueForm.mapsUrl.trim();
      await apiFetch(`/api/venues/${editingVenue.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          locationText: venueForm.locationText,
          mapsUrl: cleanMapsUrl,
          color: venueForm.color,
          areas,
        }),
      });
      if (auth.currentUser) {
        syncVenueToFirestore({
          ...editingVenue,
          locationText: venueForm.locationText,
          mapsUrl: cleanMapsUrl,
          color: venueForm.color,
          areas,
        }).catch(() => {});
      }
      setEditingVenue(null);
      await onRefreshAll();
    } catch (err) {
      setVenueError(err instanceof Error ? err.message : 'No se pudo actualizar el salón.');
    } finally {
      setSavingVenue(false);
    }
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVendor(true);
    setVendorError('');
    try {
      if (editingVendor) {
        await apiFetch(`/api/vendors/${editingVendor.id}`, {
          method: 'PATCH',
          body: JSON.stringify(vendorForm),
        });
        if (auth.currentUser) {
          syncVendorToFirestore({ ...editingVendor, ...vendorForm }).catch(() => {});
        }
      } else {
        const res = await apiFetch<{ id: string }>('/api/vendors', {
          method: 'POST',
          body: JSON.stringify(vendorForm),
        });
        if (auth.currentUser) {
          syncVendorToFirestore({ id: res.id, ...vendorForm, active: true }).catch(() => {});
        }
      }
      setShowVendorModal(false);
      await onRefreshAll();
    } catch (err) {
      setVendorError(err instanceof Error ? err.message : 'Error al guardar el proveedor.');
    } finally {
      setSavingVendor(false);
    }
  };

  const handleDeleteVendor = async (v: Vendor) => {
    setVendorError('');
    try {
      await apiFetch(`/api/vendors/${v.id}`, { method: 'DELETE' });
      await onRefreshAll();
    } catch (err) {
      setVendorError(err instanceof Error ? err.message : 'No se pudo eliminar el proveedor.');
    }
  };

  const handleConnectGoogleFirebase = async () => {
    setCloudBusy(true);
    setCloudStatus('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setFbUserEmail(cred.user.email || 'Conectado');
      const counts = await fetchFirestoreCollectionCounts();
      setCloudCounts(counts);
      setCloudStatus('Sesión de Google vinculada con Firebase Firestore.');
    } catch (err) {
      setCloudStatus(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google en Firebase.'
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDownloadProjectZip = async () => {
    if (!isStrictAdmin || exportingZip) return;
    setExportingZip(true);
    try {
      await downloadAuthedFile('/api/admin/export-project-zip', 'arpilar-planner-proyecto.zip');
    } catch {
      // handled silently or via browser download UI
    } finally {
      setExportingZip(false);
    }
  };

  const handleDownloadDbBackup = async () => {
    if (!isStrictAdmin || cloudBusy) return;
    setCloudBusy(true);
    setCloudStatus('');
    try {
      const today = new Date().toISOString().slice(0, 10);
      await downloadAuthedFile('/api/admin/backup', `arpilar-respaldo-${today}.json`);
      setCloudStatus('Respaldo descargado con usuarios, eventos y datos.');
    } catch (err) {
      setCloudStatus(err instanceof Error ? err.message : 'No se pudo descargar el respaldo.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleRestoreDbBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isStrictAdmin) return;
    setCloudBusy(true);
    setCloudStatus('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiFetch<{ ok: boolean; restoredUsers: number; restoredEvents: number }>(
        '/api/admin/restore-backup',
        { method: 'POST', body: JSON.stringify(parsed) }
      );
      await onRefreshAll();
      setCloudStatus(
        `Respaldo restaurado: ${res.restoredUsers} usuarios y ${res.restoredEvents} eventos.`
      );
    } catch (err) {
      setCloudStatus(err instanceof Error ? err.message : 'Archivo de respaldo inválido.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleSyncFirestore = async () => {
    setCloudBusy(true);
    setCloudStatus('');
    try {
      const res = await syncCatalogSnapshotToFirestore(venues, vendors, events);
      const counts = await fetchFirestoreCollectionCounts();
      setCloudCounts(counts);
      setCloudStatus(`Sincronizados ${res.syncedCount} documentos en Cloud Firestore.`);
    } catch (err) {
      setCloudStatus(
        err instanceof Error ? err.message : 'Error al sincronizar con Firestore.'
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const unreadSuggestionsCount = useMemo(
    () => notifications.filter((n) => !n.readAt && n.targetSection === 'sugerencias').length,
    [notifications]
  );

  const navItems: {
    id: PortalSectionId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    isSubItem?: boolean;
  }[] = [
    {
      id: 'administracion',
      label: isManagement ? 'Panel general de eventos' : 'Eventos',
      icon: <LayoutList className="h-4 w-4 stroke-[1.5]" />,
    },
    ...(!isManagement
      ? [
          {
            id: 'mis_eventos' as PortalSectionId,
            label: 'Mis eventos',
            icon: <LayoutGrid className="h-3.5 w-3.5 stroke-[1.5]" />,
            badge: myActiveEventsCount > 0 ? myActiveEventsCount : undefined,
            isSubItem: true,
          },
        ]
      : []),
    {
      id: 'calendario',
      label: 'Calendario',
      icon: <CalendarDays className="h-4 w-4 stroke-[1.5]" />,
    },
    {
      id: 'mi_calendario',
      label: 'Mi calendario',
      icon: <UserCheck className="h-3.5 w-3.5 stroke-[1.5]" />,
      isSubItem: true,
    },
    {
      id: 'tareas',
      label: 'Tareas',
      icon: <CheckSquare className="h-3.5 w-3.5 stroke-[1.5]" />,
      badge:
        personalTasks.filter((t) => !t.completed).length > 0
          ? personalTasks.filter((t) => !t.completed).length
          : undefined,
      isSubItem: true,
    },
    ...(isManagement
      ? [
          {
            id: 'ejecutivas' as PortalSectionId,
            label: 'Seguimiento de clientes',
            icon: <TrendingUp className="h-4 w-4 stroke-[1.5]" />,
          },
        ]
      : []),
    ...(isStrictAdmin
      ? [
          {
            id: 'equipo' as PortalSectionId,
            label: 'Equipo Arpilar',
            icon: <Users className="h-4 w-4 stroke-[1.5]" />,
          },
          {
            id: 'salones' as PortalSectionId,
            label: 'Salones',
            icon: <Building2 className="h-4 w-4 stroke-[1.5]" />,
          },
        ]
      : []),
    {
      id: 'proveedores',
      label: 'Proveedores',
      icon: <Store className="h-4 w-4 stroke-[1.5]" />,
    },
    {
      id: 'sugerencias',
      label: 'Sugerencias de mejoras',
      icon: <MessageSquarePlus className="h-4 w-4 stroke-[1.5]" />,
      badge: unreadSuggestionsCount > 0 ? unreadSuggestionsCount : undefined,
    },
    {
      id: 'notificaciones',
      label: 'Notificaciones',
      icon: <Bell className="h-4 w-4 stroke-[1.5]" />,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
  ];

  const renderSidebar = (isMobile = false) => (
    <div className="flex h-full flex-col justify-between bg-white px-4 py-6 text-[#111111]">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <button
            type="button"
            onClick={() => {
              setSection('administracion');
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="rounded-lg text-left transition hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D41]/40 cursor-pointer"
            title="Volver al inicio"
            aria-label="Volver al panel principal"
          >
            <ArpilarLogo />
          </button>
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

        <div className="px-2">
          <p className="text-xs font-medium text-[#111111]">
            {isStrictAdmin
              ? 'Administración'
              : isExecutive
              ? 'Ejecutiva'
              : user.isPlannerManager
              ? 'Manager de planificación'
              : 'Planner'}{' '}
            · <span className="font-normal text-[#525550]">{user.displayName}</span>
          </p>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl text-left transition ${
                  item.isSubItem
                    ? 'pl-9 pr-3.5 py-2 text-[12.5px]'
                    : 'px-3.5 py-2.5 text-[13px]'
                } ${
                  active
                    ? 'bg-[#8D987F]/22 border border-[#6F7E60]/60 font-medium text-[#111111]'
                    : 'border border-transparent text-[#111111] hover:bg-[#F4F5F4]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className={active ? 'text-[#5A684C]' : 'text-[#525550]'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums shrink-0 ${
                      active
                        ? 'bg-[#111111] text-white'
                        : 'bg-[#F4F5F4] text-[#111111]'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="mt-6 space-y-2 border-t border-[#E4E6E3] pt-4">
        {isStrictAdmin && onToggleMaintenance && (
          <button
            type="button"
            disabled={togglingMaintenance}
            onClick={() => {
              onToggleMaintenance(!maintenanceMode);
              if (isMobile) setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center justify-between gap-2 rounded-full border px-4 py-2.5 text-left text-[13px] font-medium transition disabled:opacity-60 ${
              maintenanceMode
                ? 'border-[#D8C59B] bg-[#FBF6E9] text-[#6B4E16] hover:bg-[#F5ECD5]'
                : 'border-[#D2D6D0] bg-white text-[#111111] hover:bg-[#F4F5F4]'
            }`}
          >
            <span className="flex items-center gap-3">
              <Wrench
                className={`h-4 w-4 stroke-[1.5] ${
                  maintenanceMode ? 'text-[#8A6823]' : 'text-[#6F7E60]'
                }`}
              />
              <span>Modo mantenimiento</span>
            </span>
            <span className="text-[11px] font-semibold">
              {togglingMaintenance ? '...' : maintenanceMode ? 'Activo' : 'Off'}
            </span>
          </button>
        )}
        {isStrictAdmin && (
          <button
            type="button"
            disabled={exportingZip}
            onClick={() => {
              handleDownloadProjectZip();
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-full border border-[#D2D6D0] bg-white px-4 py-2.5 text-left text-[13px] font-medium text-[#111111] transition hover:bg-[#F4F5F4] disabled:opacity-60"
          >
            <span className="flex items-center gap-3">
              <Download className="h-4 w-4 stroke-[1.5] text-[#6F7E60]" />
              <span>{exportingZip ? 'Armando ZIP...' : 'Descargar código (.zip)'}</span>
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setShowCloudModal(true);
            if (isMobile) setMobileMenuOpen(false);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] text-[#111111] transition hover:bg-[#F4F5F4]"
        >
          <span className="flex items-center gap-3">
            <Cloud
              className={`h-4 w-4 stroke-[1.5] ${
                fbUserEmail ? 'text-[#6F7E60]' : 'text-[#525550]'
              }`}
            />
            <span>Nube Firebase</span>
          </span>
          {fbUserEmail && <span className="text-[11px] font-medium text-[#5A684C]">Activa</span>}
        </button>

        {/* Datos del perfil al final de todo (todos los usuarios) */}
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
    <>
    <div className={`min-h-screen bg-white text-[#111111] flex ${showPrintModal ? 'no-print' : ''}`}>
      {/* Desktop Full-Height White Sidebar */}
      <aside className="hidden w-[260px] shrink-0 border-r border-[#E4E6E3] bg-white lg:block no-print">
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 bg-[#111111]/35 backdrop-blur-[1px] lg:hidden no-print">
          <div className="h-full w-72 max-w-[85vw] overflow-y-auto border-r border-[#E4E6E3] bg-white shadow-2xl">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* Right Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* Minimal Top Bar */}
        <header className="sticky top-0 z-30 border-b border-[#E4E6E3] bg-white/95 backdrop-blur-sm no-print">
          <div
            className={`mx-auto flex h-14 items-center justify-between gap-2 px-3 sm:px-8 ${
              section === 'calendario' ? 'max-w-[1520px]' : 'max-w-6xl'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-full border border-[#E4E6E3] bg-white p-2 text-[#111111] hover:bg-[#F4F5F4] lg:hidden shrink-0"
                aria-label="Menú"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="text-xs font-medium text-[#525550] truncate">Panel del equipo</span>
            </div>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setSection('notificaciones')}
                className="relative rounded-full p-1.5 text-[#111111] transition hover:bg-[#F4F5F4] hover:text-[#5A684C]"
                title="Notificaciones"
                aria-label="Notificaciones"
              >
                <Bell className="h-4 w-4 stroke-[1.6]" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#111111] px-1 text-[9px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main
          className={`mx-auto w-full min-w-0 flex-1 px-3 py-5 sm:px-8 sm:py-8 pb-16 ${
            section === 'calendario' ? 'max-w-[1520px]' : 'max-w-6xl'
          }`}
        >
          {/* ADMINISTRACIÓN / PANEO GENERAL */}
          {section === 'administracion' && (
            <div className="space-y-3.5 sm:space-y-6">
              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-xl sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111] truncate">
                  {isManagement ? 'Panel general de eventos' : 'Eventos y agenda'}
                </h1>
                <button
                  type="button"
                  onClick={resetCreateForm}
                  className="inline-flex shrink-0 items-center gap-1 sm:gap-1.5 rounded-full bg-[#111111] px-2.5 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white transition hover:bg-[#232323] whitespace-nowrap"
                >
                  <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  <span>Nuevo evento</span>
                </button>
              </div>

              {/* Main Events Container */}
              <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3 sm:p-6 space-y-3.5 sm:space-y-5">
                {/* Search & Combinable Filters */}
                {(() => {
                  const activeFilterCount =
                    (statusFilter !== 'all' ? 1 : 0) +
                    (yearFilter !== 'all' ? 1 : 0) +
                    (venueFilter !== 'all' ? 1 : 0) +
                    (plannerFilter !== 'all' ? 1 : 0) +
                    (typeFilter !== 'all' ? 1 : 0);

                  const formatVenueAreaLabel = (venueName: string, area: string) => {
                    const vn = venueName
                      .normalize('NFD')
                      .replace(/[\u0300-\u036f]/g, '')
                      .toLowerCase();
                    const ar = area
                      .normalize('NFD')
                      .replace(/[\u0300-\u036f]/g, '')
                      .toLowerCase();
                    if (vn.includes('espacio mendoza') && ar === 'posada') {
                      return 'Posada Espacio Mendoza';
                    }
                    return `${venueName} · ${area}`;
                  };

                  return (
                    <div className="space-y-2 sm:space-y-0 sm:grid sm:gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
                      <div className="flex items-center gap-1.5 sm:col-span-2 lg:col-span-2">
                        <div className="relative flex-1 min-w-0">
                          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#727570]" />
                          <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Buscar evento, ID, salón o planner..."
                            className="h-9 sm:h-10 w-full rounded-xl border border-[#D2D6D0] bg-white pl-8 sm:pl-10 pr-2.5 text-[11px] sm:text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setMobileShowEventFilters((v) => !v)}
                          className={`sm:hidden inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-medium transition ${
                            mobileShowEventFilters || activeFilterCount > 0
                              ? 'border-[#111111] bg-[#F4F5F4] text-[#111111]'
                              : 'border-[#D2D6D0] bg-white text-[#232323]'
                          }`}
                        >
                          <SlidersHorizontal className="h-3 w-3 text-[#6F7E60]" />
                          <span>Filtros{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
                          {mobileShowEventFilters ? (
                            <ChevronUp className="h-3 w-3 text-[#525550]" />
                          ) : (
                            <ChevronDown className="h-3 w-3 text-[#525550]" />
                          )}
                        </button>
                      </div>

                      <div
                        className={`${
                          mobileShowEventFilters ? 'grid' : 'hidden'
                        } grid-cols-2 gap-1.5 sm:contents`}
                      >
                        <select
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value as 'all' | EventStatus)}
                          aria-label="Filtrar por estado"
                          className="h-8 sm:h-10 w-full min-w-0 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        >
                          <option value="all">Todos los estados</option>
                          <option value="en_proceso">En proceso</option>
                          <option value="finalizado">Finalizados</option>
                        </select>
                        <select
                          value={yearFilter}
                          onChange={(e) => setYearFilter(e.target.value)}
                          aria-label="Filtrar por año"
                          className="h-8 sm:h-10 w-full min-w-0 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        >
                          <option value="all">Todos los años</option>
                          {eventYearOptions.map((year) => (
                            <option key={year} value={year}>
                              {year}
                            </option>
                          ))}
                        </select>
                        <select
                          value={venueFilter}
                          onChange={(e) => setVenueFilter(e.target.value)}
                          aria-label="Filtrar por salón"
                          className="h-8 sm:h-10 w-full min-w-0 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        >
                          <option value="all">Todos los salones</option>
                          {venues.map((v) =>
                            v.areas && v.areas.length > 0 ? (
                              <optgroup key={v.id} label={v.name}>
                                <option value={v.id}>{v.name} (todos)</option>
                                {v.areas.map((area) => (
                                  <option key={`${v.id}::${area}`} value={`${v.id}::${area}`}>
                                    {formatVenueAreaLabel(v.name, area)}
                                  </option>
                                ))}
                              </optgroup>
                            ) : (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            )
                          )}
                        </select>
                        <select
                          value={plannerFilter}
                          onChange={(e) => setPlannerFilter(e.target.value)}
                          aria-label="Filtrar por planner"
                          className="h-8 sm:h-10 w-full min-w-0 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        >
                          <option value="all">Todas las planners</option>
                          <option value="unassigned">Sin asignar</option>
                          {planners.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.displayName}
                            </option>
                          ))}
                        </select>
                        <select
                          value={typeFilter}
                          onChange={(e) => setTypeFilter(e.target.value as 'all' | EventType)}
                          aria-label="Filtrar por tipo de evento"
                          className="h-8 sm:h-10 w-full min-w-0 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        >
                          <option value="all">Todos los tipos</option>
                          {EVENT_TYPE_OPTIONS.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>

                        {activeFilterCount > 0 && (
                          <div className="col-span-2 flex justify-end sm:hidden">
                            <button
                              type="button"
                              onClick={() => {
                                setStatusFilter('all');
                                setYearFilter('all');
                                setVenueFilter('all');
                                setPlannerFilter('all');
                                setTypeFilter('all');
                              }}
                              className="text-[11px] font-medium text-[#5A684C] hover:text-[#111111]"
                            >
                              Limpiar filtros
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Events Table (Desktop) + Clean Cards (Mobile) — Auto-split En proceso vs Finalizados */}
                {filteredEvents.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#D2D6D0] py-12 text-center">
                    <p className="text-sm font-medium text-[#111111]">
                      No hay eventos con esos filtros
                    </p>
                  </div>
                ) : (
                  (() => {
                    const activeRows = filteredEvents.filter((ev) => ev.status === 'en_proceso');
                    const finishedRows = filteredEvents.filter((ev) => ev.status === 'finalizado');
                    const groups =
                      statusFilter === 'all'
                        ? [
                            { key: 'en_proceso', title: 'Eventos en proceso', rows: activeRows },
                            { key: 'finalizado', title: 'Eventos finalizados', rows: finishedRows },
                          ].filter((g) => g.rows.length > 0)
                        : [{ key: statusFilter, title: '', rows: filteredEvents }];

                    const renderEventGroup = (
                      groupKey: string,
                      groupTitle: string,
                      rows: EventSummary[]
                    ) => (
                      <div key={groupKey} className="space-y-3">
                        {groupTitle && (
                          <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-2 pt-1">
                            <h2 className="text-sm font-medium text-[#111111]">
                              {groupTitle}
                            </h2>
                            <span className="text-xs text-[#525550] tabular-nums">
                              {rows.length} {rows.length === 1 ? 'evento' : 'eventos'}
                            </span>
                          </div>
                        )}

                        <div className="hidden md:block overflow-x-auto rounded-2xl border border-[#E4E6E3]">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-[#F4F5F4] text-xs font-medium text-[#525550]">
                                <th className="py-3 px-4">Evento</th>
                                <th className="py-3 px-4">Fecha y salón</th>
                                <th className="py-3 px-4">Responsable</th>
                                <th className="py-3 px-4 text-right">Personas</th>
                                <th className="py-3 px-4 text-right">Acceso</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E6E3] text-xs">
                              {rows.map((ev) => {
                                const badge = getEventVenueBadge(
                                  ev.venueName,
                                  ev.venueArea,
                                  ev.venueColor
                                );
                                const people =
                                  ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
                                return (
                                  <tr
                                    key={ev.id}
                                    onClick={() => {
                                      if (ev.canAccessDetail) onOpenEvent(ev.id);
                                    }}
                                    className={`transition ${
                                      ev.canAccessDetail
                                        ? 'cursor-pointer hover:bg-[#F4F5F4]/50'
                                        : 'opacity-80'
                                    } ${ev.status === 'finalizado' ? 'bg-[#F4F5F4]/70' : ''}`}
                                  >
                                    <td className="py-3.5 px-4">
                                      <div className="min-w-0">
                                        <p className="font-medium text-sm text-[#111111] truncate">
                                          {ev.name}
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-[#525550]">
                                          <span className="font-medium text-[#232323] tabular-nums">
                                            ID {ev.code}
                                          </span>{' '}
                                          · {EVENT_TYPE_LABEL_MAP[ev.eventType]}
                                        </p>
                                      </div>
                                    </td>
                                    <td className="py-3.5 px-4 text-[#232323]">
                                      <p className="font-medium text-[#111111] tabular-nums">
                                        {formatEventDateTime(ev.startAt)}
                                      </p>
                                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#525550]">
                                        <span className="inline-flex items-center gap-1.5">
                                          <span
                                            className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-white shrink-0"
                                            style={{ backgroundColor: badge.color }}
                                          >
                                            {badge.code}
                                          </span>
                                          <span>{badge.fullLabel}</span>
                                        </span>
                                        {ev.venueMapsUrl && (
                                          <a
                                            href={ev.venueMapsUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="inline-flex items-center gap-0.5 font-medium text-[#5A684C] hover:underline"
                                          >
                                            <span>Maps</span>
                                            <ExternalLink className="h-2.5 w-2.5" />
                                          </a>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-3.5 px-4 text-[#232323]">
                                      {ev.plannerName || 'Sin asignar'}
                                    </td>
                                    <td className="py-3.5 px-4 text-right tabular-nums">
                                      {people > 0 ? (
                                        <>
                                          <span className="font-semibold text-[#111111]">
                                            {people}
                                          </span>
                                          <span className="text-[#525550]"> pers.</span>
                                        </>
                                      ) : (
                                        <span className="text-[#727570]">Por definir</span>
                                      )}
                                    </td>
                                    <td className="py-3.5 px-4 text-right">
                                      {ev.canAccessDetail ? (
                                        ev.canEdit ? (
                                          <span className="inline-flex items-center gap-1 font-medium text-[#5A684C]">
                                            Abrir →
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5A684C]">
                                            <Eye className="h-3 w-3" />
                                            Solo lectura →
                                          </span>
                                        )
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-[11px] text-[#727570]">
                                          <Lock className="h-3 w-3" />
                                          Resumen
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="space-y-2 md:hidden">
                          {rows.map((ev) => {
                            const badge = getEventVenueBadge(
                              ev.venueName,
                              ev.venueArea,
                              ev.venueColor
                            );
                            const people =
                              ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
                            return (
                              <div
                                key={ev.id}
                                onClick={() => {
                                  if (ev.canAccessDetail) onOpenEvent(ev.id);
                                }}
                                className={`rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] p-3 space-y-1.5 ${
                                  ev.canAccessDetail ? 'cursor-pointer' : 'opacity-80'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0"
                                      style={{ backgroundColor: badge.color }}
                                    >
                                      {badge.code}
                                    </span>
                                    <span className="text-xs font-semibold text-[#5A684C] tabular-nums shrink-0">
                                      ID {ev.code}
                                    </span>
                                    <h3 className="text-sm font-medium text-[#111111] truncate">
                                      {ev.name}
                                    </h3>
                                  </div>
                                </div>
                                <div className="text-xs text-[#525550] space-y-0.5">
                                  <p className="tabular-nums">{formatEventDateTime(ev.startAt)}</p>
                                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span>
                                      {badge.fullLabel} · {ev.plannerName || 'Sin asignar'}
                                    </span>
                                    {ev.venueMapsUrl && (
                                      <a
                                        href={ev.venueMapsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        className="inline-flex items-center gap-0.5 font-medium text-[#5A684C] hover:underline"
                                      >
                                        <span>Maps</span>
                                        <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                    )}
                                  </p>
                                </div>
                                <div className="flex items-center justify-between border-t border-[#E4E6E3] pt-2 text-xs">
                                  <span className="tabular-nums text-[#232323]">
                                    <strong>{people > 0 ? `${people} personas` : 'Por definir'}</strong>
                                  </span>
                                  {ev.canAccessDetail ? (
                                    ev.canEdit ? (
                                      <span className="font-medium text-[#5A684C]">Abrir →</span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 font-medium text-[#5A684C]">
                                        <Eye className="h-3 w-3" />
                                        Solo lectura →
                                      </span>
                                    )
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[#727570]">
                                      <Lock className="h-3 w-3" />
                                      Resumen
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );

                    return (
                      <div className="space-y-6">
                        {groups.map((g) => renderEventGroup(g.key, g.title, g.rows))}
                      </div>
                    );
                  })()
                )}
              </div>
            </div>
          )}

          {/* MIS EVENTOS (SUBSECCIÓN PLANNER) */}
          {section === 'mis_eventos' && !isManagement && (
            <div className="space-y-3.5 sm:space-y-6">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-xl sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111] truncate">
                  Mis eventos
                </h1>
                <button
                  type="button"
                  onClick={resetCreateForm}
                  className="inline-flex shrink-0 items-center gap-1 sm:gap-1.5 rounded-full bg-[#111111] px-2.5 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white transition hover:bg-[#232323] whitespace-nowrap"
                >
                  <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  <span>Nuevo evento</span>
                </button>
              </div>

              {/* Filter Toolbar */}
              <div className="flex flex-col gap-2 sm:gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:w-80">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#727570]" />
                  <input
                    type="text"
                    value={myEventsSearch}
                    onChange={(e) => setMyEventsSearch(e.target.value)}
                    placeholder="Buscar en mis eventos..."
                    className="h-9 sm:h-10 w-full rounded-xl border border-[#D2D6D0] bg-white pl-8 sm:pl-10 pr-3 text-[11px] sm:text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <div className="flex items-center gap-0.5 rounded-full border border-[#D2D6D0] bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => setMyEventsViewMode('cards')}
                      aria-label="Vista de tarjetas"
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        myEventsViewMode === 'cards'
                          ? 'bg-[#F1F3EE] text-[#5A684C]'
                          : 'text-[#525550] hover:text-[#111111]'
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                      <span>Tarjetas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMyEventsViewMode('table')}
                      aria-label="Vista de tabla completa"
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        myEventsViewMode === 'table'
                          ? 'bg-[#F1F3EE] text-[#5A684C]'
                          : 'text-[#525550] hover:text-[#111111]'
                      }`}
                    >
                      <LayoutList className="h-3.5 w-3.5" />
                      <span>Tabla</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1 rounded-full bg-[#F4F5F4] p-1">
                    {(
                      [
                        { id: 'en_proceso', label: `En proceso (${myActiveEventsCount})` },
                        { id: 'finalizado', label: `Finalizados (${myFinishedEventsCount})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMyEventsStatus(opt.id)}
                        className={`rounded-full px-3 py-1 sm:px-3.5 sm:py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          myEventsStatus === opt.id
                            ? 'bg-[#111111] text-white'
                            : 'text-[#232323] hover:text-[#111111]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Table View or Square Event Cards Grid */}
              {myEventsViewMode === 'table' ? (
                <MyEventsTableView
                  events={myAssignedEvents}
                  searchQuery={myEventsSearch}
                  statusFilter={myEventsStatus}
                  onOpenEvent={onOpenEvent}
                  showObservationsColumn
                />
              ) : filteredMyEvents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white px-6 py-14 text-center space-y-3">
                  <p className="text-sm font-medium text-[#111111]">
                    {myAssignedEvents.length === 0
                      ? 'Todavía no tenés eventos asignados'
                      : myEventsSearch.trim()
                        ? 'No hay eventos que coincidan con la búsqueda'
                        : myEventsStatus === 'en_proceso'
                          ? 'No tenés eventos en proceso'
                          : 'Todavía no tenés eventos finalizados'}
                  </p>
                  <div className="pt-1">
                    {myAssignedEvents.length === 0 ? (
                      <button
                        type="button"
                        onClick={resetCreateForm}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Crear primer evento</span>
                      </button>
                    ) : myEventsSearch.trim() ? (
                      <button
                        type="button"
                        onClick={() => setMyEventsSearch('')}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                      >
                        Limpiar búsqueda
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setMyEventsStatus(
                            myEventsStatus === 'en_proceso' ? 'finalizado' : 'en_proceso'
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                      >
                        {myEventsStatus === 'en_proceso'
                          ? 'Ver finalizados'
                          : 'Volver a en proceso'}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                  {filteredMyEvents.map((ev) => {
                    const people = ev.expectedGuests > 0 ? ev.expectedGuests : ev.registeredCount;
                    const typeLabel =
                      ev.eventType === 'personalizado' && ev.customEventType
                        ? ev.customEventType
                        : EVENT_TYPE_LABEL_MAP[ev.eventType];
                    const badge = getEventVenueBadge(ev.venueName, ev.venueArea, ev.venueColor);

                    return (
                      <div
                        key={ev.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenEvent(ev.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenEvent(ev.id);
                          }
                        }}
                        className="group flex cursor-pointer flex-col justify-between text-left rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 min-h-[168px] sm:min-h-[220px] sm:aspect-square transition-colors duration-150 hover:border-[#6F7E60] hover:bg-[#F4F5F4]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6F7E60]"
                      >
                        <div className="space-y-2.5 sm:space-y-3.5 w-full min-w-0">
                          <div className="flex items-center justify-between gap-3 text-[11px]">
                            <span className="font-medium text-[#525550] tabular-nums truncate">
                              ID {ev.code} · {typeLabel}
                            </span>
                            <span
                              className={`font-medium whitespace-nowrap shrink-0 ${
                                ev.status === 'finalizado' ? 'text-[#525550]' : 'text-[#5A684C]'
                              }`}
                            >
                              {ev.status === 'finalizado' ? 'Finalizado' : 'En proceso'}
                            </span>
                          </div>

                          <div>
                            <h3 className="text-lg sm:text-xl font-medium tracking-[-0.015em] text-[#111111] leading-snug line-clamp-2 group-hover:text-[#111111] transition-colors">
                              {ev.name}
                            </h3>
                            {ev.salesExecutive && (
                              <p className="mt-1 text-xs text-[#525550] truncate">
                                Com. {ev.salesExecutive}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="w-full space-y-3.5">
                          <div className="space-y-2 text-xs text-[#232323]">
                            <p className="flex items-center gap-2 tabular-nums">
                              <Clock className="h-3.5 w-3.5 shrink-0 text-[#6F7E60]" />
                              <span className="truncate font-medium text-[#111111]">
                                {formatEventDateTime(ev.startAt)}
                              </span>
                            </p>
                            <div className="flex items-center justify-between gap-2">
                              <p className="flex items-center gap-2 min-w-0">
                                <span
                                  className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0"
                                  style={{ backgroundColor: badge.color }}
                                  aria-hidden="true"
                                >
                                  {badge.code}
                                </span>
                                <span className="truncate">{badge.fullLabel}</span>
                              </p>
                              {ev.venueMapsUrl && (
                                <a
                                  href={ev.venueMapsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#5A684C] hover:underline shrink-0"
                                >
                                  <span>Maps</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                            <p className="flex items-center gap-2 tabular-nums">
                              <Users className="h-3.5 w-3.5 shrink-0 text-[#727570]" />
                              <span className="truncate">
                                {people > 0 ? `${people} personas` : 'Cantidad por definir'}
                              </span>
                            </p>
                          </div>

                          <div className="flex items-center justify-between border-t border-[#E4E6E3] pt-3 text-xs font-medium text-[#5A684C]">
                            <span>Abrir evento</span>
                            <ArrowUpRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* CALENDARIO GLOBAL + VISITAS + MI CALENDARIO */}
          {section === 'calendario' && (
            <div className="space-y-4 sm:space-y-5">
              {/* Title + Primary Actions */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between no-print">
                <h1 className="text-xl sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
                  Calendario de eventos y visitas
                </h1>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 self-start">
                  <button
                    type="button"
                    onClick={() => {
                      setPrintInitialMode(isManagement ? 'planilla_dia' : 'periodo');
                      setPrintInitialDate(calDateJump || getLocalTodayIso());
                      setShowPrintModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#D9DBD6] bg-white px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-medium text-[#111111] transition hover:bg-[#F7F8F5] whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#4A5D41]" />
                    <span>Imprimir / PDF</span>
                  </button>
                  {isManagement && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVisit(null);
                        setVisitDefaultDate(calDateJump || getLocalTodayIso());
                        setShowVisitModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#C5CEBE] bg-[#EEF2EA] px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-medium text-[#2F3D28] transition hover:bg-[#E2E9DC] whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Agregar visita</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetCreateForm}
                    className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full bg-[#4A5D41] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white transition hover:bg-[#3D4E35] whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                    <span>Nuevo evento</span>
                  </button>
                </div>
              </div>

              {/* Mobile Compact Venue Legend Collapsible (< sm) */}
              <div className="sm:hidden no-print space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMobileShowVenues((v) => !v)}
                    className={`flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs transition ${
                      calVenueFilter !== 'all'
                        ? 'border-[#4A5D41] bg-[#F2F5F0] font-semibold text-[#111111]'
                        : 'border-[#E4E6E2] bg-white text-[#232323]'
                    }`}
                  >
                    <span className="truncate font-medium">
                      {calVenueFilter.startsWith('code:')
                        ? `Salón: ${calVenueFilter.slice(5)}`
                        : calVenueFilter !== 'all'
                          ? 'Salón filtrado'
                          : 'Salones'}
                    </span>
                    {mobileShowVenues ? (
                      <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#525550]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#525550]" />
                    )}
                  </button>

                  {calVenueFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setCalVenueFilter('all')}
                      className="shrink-0 rounded-xl border border-[#D9DBD6] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#525550]"
                    >
                      Limpiar
                    </button>
                  )}
                </div>

                {mobileShowVenues && (
                  <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#E4E6E2] bg-white p-2">
                    {VENUE_INITIAL_BADGES.map((b) => {
                      const filterKey = `code:${b.code}`;
                      const selected = calVenueFilter === filterKey;
                      const shortName = b.fullLabel
                        .replace('Espacio Mendoza · ', '')
                        .replace('Finca Madero · ', '')
                        .replace('Posada Espacio Mendoza', 'Posada EM')
                        .replace('Quinta El Tata', 'El Tata')
                        .replace('Las Cortaderas', 'Cortaderas');
                      return (
                        <button
                          key={b.code}
                          type="button"
                          onClick={() => setCalVenueFilter(selected ? 'all' : filterKey)}
                          style={
                            selected
                              ? { backgroundColor: hexTint(b.color, '16'), borderColor: b.color }
                              : undefined
                          }
                          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[10.5px] transition min-w-0 ${
                            selected
                              ? 'font-semibold text-[#111111]'
                              : 'border-[#E6E8E4] bg-white text-[#232323]'
                          }`}
                        >
                          <span
                            className="inline-block rounded px-1 py-0.5 text-[9px] font-bold text-white shrink-0"
                            style={{ backgroundColor: b.color }}
                          >
                            {b.code}
                          </span>
                          <span className="truncate">{shortName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Desktop Venue Initials & Soft-Tinted Color Legend (sm+) */}
              <div className="hidden sm:flex flex-wrap items-center gap-1.5 text-xs no-print">
                {VENUE_INITIAL_BADGES.map((b) => {
                  const filterKey = `code:${b.code}`;
                  const selected = calVenueFilter === filterKey;
                  return (
                    <button
                      key={b.code}
                      type="button"
                      onClick={() => setCalVenueFilter(selected ? 'all' : filterKey)}
                      style={
                        selected
                          ? { backgroundColor: hexTint(b.color, '14'), borderColor: b.color }
                          : undefined
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition ${
                        selected
                          ? 'font-semibold text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                          : 'border-[#E4E6E2] bg-white text-[#343732] hover:border-[#C2C9BC] hover:bg-[#FAFBF9]'
                      }`}
                    >
                      <span
                        className="inline-block rounded-[5px] px-1.5 py-[2px] text-[9.5px] font-bold tracking-wider text-white shrink-0"
                        style={{ backgroundColor: b.color }}
                      >
                        {b.code}
                      </span>
                      <span className="whitespace-nowrap">{b.fullLabel}</span>
                    </button>
                  );
                })}
                {calVenueFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setCalVenueFilter('all')}
                    className="inline-flex items-center gap-1 rounded-full border border-[#D9DBD6] bg-[#F3F4F1] px-2.5 py-1 text-[11px] font-medium text-[#4A4E48] hover:text-[#111111] transition"
                  >
                    <X className="h-3 w-3" />
                    Ver todos
                  </button>
                )}
              </div>

              {/* Unboxed Calendar Controls + Grid */}
              <div className="min-w-0 space-y-3 sm:space-y-4">
                {/* Month Nav + Segmented Filter & Mode Controls */}
                <div className="flex flex-col gap-2.5 sm:gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date(calCursor);
                          if (calMode === 'year') d.setFullYear(d.getFullYear() - 1);
                          else if (calMode === 'month') d.setMonth(d.getMonth() - 1);
                          else d.setDate(d.getDate() - 7);
                          setCalCursor(d);
                        }}
                        className="rounded-full border border-transparent p-1.5 text-[#343732] transition hover:border-[#E4E6E2] hover:bg-[#F7F8F5] hover:text-[#111111] no-print shrink-0"
                        aria-label="Período anterior"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <h2 className="text-base sm:text-[22px] font-medium capitalize tracking-[-0.02em] text-[#111111] tabular-nums truncate">
                        {calMode === 'year' ? year : monthLabel}
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date(calCursor);
                          if (calMode === 'year') d.setFullYear(d.getFullYear() + 1);
                          else if (calMode === 'month') d.setMonth(d.getMonth() + 1);
                          else d.setDate(d.getDate() + 7);
                          setCalCursor(d);
                        }}
                        className="rounded-full border border-transparent p-1.5 text-[#343732] transition hover:border-[#E4E6E2] hover:bg-[#F7F8F5] hover:text-[#111111] no-print shrink-0"
                        aria-label="Período siguiente"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const now = new Date();
                          setCalCursor(now);
                          setCalDateJump(getLocalTodayIso());
                        }}
                        className="ml-1 hidden sm:inline-flex rounded-full border border-[#D9DBD6] bg-white px-3 py-1 text-xs font-medium text-[#232323] transition hover:bg-[#F7F8F5] no-print"
                      >
                        Hoy
                      </button>
                    </div>

                    {/* Mobile Filters Toggle */}
                    <button
                      type="button"
                      onClick={() => setMobileShowCalFilters((v) => !v)}
                      className={`sm:hidden no-print inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition shrink-0 ${
                        mobileShowCalFilters || calVenueFilter !== 'all' || calTypeFilter !== 'all'
                          ? 'border-[#4A5D41] bg-[#4A5D41] text-white'
                          : 'border-[#D9DBD6] bg-white text-[#111111]'
                      }`}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Filtros</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 no-print">
                    {/* Segmented filter: Todos | Eventos | Visitas */}
                    <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1">
                      {(
                        [
                          { id: 'all', label: 'Todos' },
                          { id: 'events', label: 'Eventos' },
                          { id: 'visits', label: 'Visitas' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCalKindFilter(opt.id)}
                          className={`rounded-full px-3 py-1 text-[11px] sm:text-xs font-medium transition whitespace-nowrap shrink-0 ${
                            calKindFilter === opt.id
                              ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                              : 'text-[#525550] hover:text-[#111111]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const now = new Date();
                        setCalCursor(now);
                        setCalDateJump(getLocalTodayIso());
                      }}
                      className="sm:hidden rounded-full border border-[#D9DBD6] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111] transition hover:bg-[#F7F8F5]"
                    >
                      Hoy
                    </button>

                    {/* Segmented view mode: Mes | Semana | Año */}
                    <div className="inline-flex items-center gap-0.5 rounded-full border border-[#E6E8E4] bg-[#F3F4F1] p-1">
                      {(
                        [
                          { id: 'month', label: 'Mes' },
                          { id: 'week', label: 'Semana' },
                          { id: 'year', label: 'Año' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setCalMode(mode.id)}
                          className={`rounded-full px-3 sm:px-3.5 py-1 text-[11px] sm:text-xs font-medium transition ${
                            calMode === mode.id
                              ? 'bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]'
                              : 'text-[#525550] hover:text-[#111111]'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Subtle Filter Bar + Summary Strip */}
                <div className="rounded-xl border border-[#E4E6E2] bg-white px-2.5 py-2 sm:px-4 sm:py-2.5 space-y-2.5 no-print">
                  <div
                    className={`${
                      mobileShowCalFilters ? 'grid' : 'hidden sm:grid'
                    } grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-3`}
                  >
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      <label className="mb-1 block text-[10.5px] sm:text-[11px] font-medium text-[#525550]">
                        Ir a fecha
                      </label>
                      <input
                        type="date"
                        value={calDateJump}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCalDateJump(val);
                          if (val) {
                            const parsed = new Date(`${val}T12:00:00`);
                            if (!Number.isNaN(parsed.getTime())) setCalCursor(parsed);
                          }
                        }}
                        className="block h-8 sm:h-9 w-full min-w-0 max-w-full box-border appearance-none rounded-lg border border-[#D9DBD6] bg-white px-2.5 sm:px-3 text-[11px] sm:text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="mb-1 block text-[10.5px] sm:text-[11px] font-medium text-[#525550]">
                        Salón
                      </label>
                      <select
                        value={calVenueFilter}
                        onChange={(e) => setCalVenueFilter(e.target.value)}
                        className="block h-8 sm:h-9 w-full min-w-0 max-w-full box-border rounded-lg border border-[#D9DBD6] bg-white px-2 sm:px-3 text-[11px] sm:text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none"
                      >
                        <option value="all">Todos los salones</option>
                        <optgroup label="Salones">
                          {VENUE_INITIAL_BADGES.map((b) => (
                            <option key={b.code} value={`code:${b.code}`}>
                              {b.code} · {b.fullLabel}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="Locaciones">
                          {venues.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className="mb-1 block text-[10.5px] sm:text-[11px] font-medium text-[#525550]">
                        Tipo de evento
                      </label>
                      <select
                        value={calTypeFilter}
                        onChange={(e) => setCalTypeFilter(e.target.value as 'all' | EventType)}
                        disabled={calKindFilter === 'visits'}
                        className="block h-8 sm:h-9 w-full min-w-0 max-w-full box-border rounded-lg border border-[#D9DBD6] bg-white px-2 sm:px-3 text-[11px] sm:text-xs text-[#111111] focus:border-[#4A5D41] focus:outline-none disabled:opacity-50"
                      >
                        <option value="all">Todos los tipos</option>
                        {EVENT_TYPE_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 sm:border-t sm:border-[#EAECE7] sm:pt-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7EFE4] px-2.5 py-0.5 font-medium text-[#3B4B33]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#4A5D41]" />
                        {periodEventsCount} {periodEventsCount === 1 ? 'evento' : 'eventos'}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5EFE2] px-2.5 py-0.5 font-medium text-[#7D5A1F]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#B08338]" />
                        {periodVisitsCount} {periodVisitsCount === 1 ? 'visita' : 'visitas'}
                      </span>
                    </div>
                    {isManagement && calDateJump && (
                      <button
                        type="button"
                        onClick={() => {
                          setPrintInitialMode('planilla_dia');
                          setPrintInitialDate(calDateJump);
                          setShowPrintModal(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE0D8] px-2.5 py-0.5 text-[11px] sm:text-xs font-medium text-[#4A5D41] hover:border-[#4A5D41] hover:text-[#2F3D28] transition"
                      >
                        Planilla del {calDateJump.split('-').reverse().join('/')} →
                      </button>
                    )}
                  </div>
                </div>

                {/* Grid View */}
                {calMode === 'month' ? (
                  <>
                    {/* Mobile Full-Width 7-Column Month Grid + Prominent Agenda Cards (< md) */}
                    <div className="md:hidden space-y-3.5">
                      <div className="overflow-hidden rounded-xl border border-[#E4E6E2] bg-white">
                        <div className="grid grid-cols-7 border-b border-[#E4E6E2] bg-[#F7F8F5]">
                          {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => (
                            <div
                              key={i}
                              className="py-1.5 text-center text-[10.5px] font-medium text-[#4A4E48]"
                            >
                              {d}
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-7 divide-x divide-y divide-[#EAECE8]">
                          {Array.from({ length: firstDayOffset }).map((_, idx) => {
                            const prevDate = new Date(year, month, idx - firstDayOffset + 1);
                            const prevIso = `${prevDate.getFullYear()}-${String(
                              prevDate.getMonth() + 1
                            ).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;
                            return (
                              <button
                                key={`m_prev_${idx}`}
                                type="button"
                                onClick={() => {
                                  setCalCursor(prevDate);
                                  setCalDateJump(prevIso);
                                }}
                                className="min-h-[76px] min-w-0 bg-[#FAFBF9] p-1 text-left align-top text-[10px] text-[#A4A8A2] tabular-nums"
                              >
                                {prevDate.getDate()}
                              </button>
                            );
                          })}

                          {Array.from({ length: daysInMonth }, (_, idx) => {
                            const dayNum = idx + 1;
                            const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(
                              dayNum
                            ).padStart(2, '0')}`;
                            const dayItems = calendarItemsByDate.get(iso) || [];
                            const isToday = iso === todayIso;
                            const isSelected = iso === (calDateJump || todayIso);
                            return (
                              <button
                                key={`m_${iso}`}
                                type="button"
                                onClick={() => setCalDateJump(iso)}
                                className={`flex min-h-[76px] min-w-0 flex-col items-stretch p-1 text-left transition ${
                                  isToday
                                    ? 'bg-[#F2F5F0]'
                                    : isSelected
                                      ? 'bg-[#F7F9F5] ring-1 ring-inset ring-[#8D987F]/70'
                                      : 'bg-white'
                                }`}
                              >
                                <span
                                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10.5px] tabular-nums ${
                                    isToday
                                      ? 'bg-[#4A5D41] font-semibold text-white'
                                      : isSelected
                                        ? 'bg-[#111111] font-semibold text-white'
                                        : 'font-medium text-[#111111]'
                                  }`}
                                >
                                  {dayNum}
                                </span>
                                {dayItems.length > 0 && (
                                  <div className="mt-1 space-y-1 min-w-0">
                                    {dayItems.slice(0, 2).map((it) => {
                                      if (it.kind === 'event') {
                                        return (
                                          <div
                                            key={it.id}
                                            className="rounded-[5px] border-l-[3px] px-1 py-0.5 text-left min-w-0"
                                            style={{
                                              borderLeftColor: it.color,
                                              backgroundColor: hexTint(it.color, '14'),
                                            }}
                                          >
                                            <span className="block truncate text-[9px] font-semibold leading-tight text-[#111111]">
                                              {it.title}
                                            </span>
                                            <span className="block truncate text-[8px] font-medium leading-tight text-[#525550] tabular-nums">
                                              {it.guestsCount > 0 ? `${it.guestsCount}p · ` : ''}
                                              {it.venueCode}
                                            </span>
                                          </div>
                                        );
                                      }
                                      if (it.kind === 'visit') {
                                        return (
                                          <div
                                            key={it.id}
                                            className="flex items-center gap-0.5 truncate rounded-[4px] border-l-[2.5px] bg-[#FAF7F0] px-1 py-0.5 text-[8.5px] font-medium leading-tight text-[#4D3B18] tabular-nums"
                                            style={{ borderLeftColor: it.color }}
                                          >
                                            <span className="truncate">{it.timeLabel}</span>
                                          </div>
                                        );
                                      }
                                      return (
                                        <div
                                          key={it.id}
                                          className="truncate rounded-[4px] border-l-[2.5px] border-l-[#4A5D41] bg-[#F1F5EE] px-1 py-0.5 text-[8.5px] font-medium leading-tight text-[#2F3D28]"
                                        >
                                          {it.timeLabel}
                                        </div>
                                      );
                                    })}
                                    {dayItems.length > 2 && (
                                      <p className="text-center text-[9px] font-semibold text-[#4A5D41] leading-none">
                                        +{dayItems.length - 2} más
                                      </p>
                                    )}
                                  </div>
                                )}
                              </button>
                            );
                          })}

                          {Array.from({ length: trailingDaysCount }).map((_, idx) => {
                            const nextDate = new Date(year, month + 1, idx + 1);
                            const nextIso = `${nextDate.getFullYear()}-${String(
                              nextDate.getMonth() + 1
                            ).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`;
                            return (
                              <button
                                key={`m_next_${idx}`}
                                type="button"
                                onClick={() => {
                                  setCalCursor(nextDate);
                                  setCalDateJump(nextIso);
                                }}
                                className="min-h-[76px] min-w-0 bg-[#FAFBF9] p-1 text-left align-top text-[10px] text-[#A4A8A2] tabular-nums"
                              >
                                {idx + 1}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Selected Day Agenda + Month Events Cards Below Mobile Month Grid */}
                      {(() => {
                        const activeDayIso = calDateJump || todayIso;
                        const activeDayItems = calendarItemsByDate.get(activeDayIso) || [];
                        const activeDayLabel = new Date(
                          `${activeDayIso}T12:00:00`
                        ).toLocaleDateString('es-AR', {
                          weekday: 'long',
                          day: 'numeric',
                          month: 'short',
                        });

                        const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
                        const monthEvents = Array.from(calendarItemsByDate.entries())
                          .filter(([iso]) => iso.startsWith(monthPrefix) && iso !== activeDayIso)
                          .sort(([a], [b]) => a.localeCompare(b))
                          .flatMap(([iso, items]) =>
                            items
                              .filter(
                                (it): it is Extract<typeof it, { kind: 'event' }> =>
                                  it.kind === 'event'
                              )
                              .map((ev) => ({ iso, ev }))
                          );

                        return (
                          <div className="space-y-3">
                            <div className="rounded-xl border border-[#E4E6E2] bg-[#F8F9F7] p-3 space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold capitalize text-[#111111] truncate">
                                    {activeDayLabel}
                                  </p>
                                  <p className="text-[11px] text-[#525550] tabular-nums">
                                    {activeDayItems.length === 0
                                      ? 'Sin actividad'
                                      : `${activeDayItems.length} ${
                                          activeDayItems.length === 1 ? 'actividad' : 'actividades'
                                        }`}
                                  </p>
                                </div>
                                {isManagement && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingVisit(null);
                                      setVisitDefaultDate(activeDayIso);
                                      setShowVisitModal(true);
                                    }}
                                    className="no-print inline-flex items-center gap-1 rounded-full border border-[#D9DBD6] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111]"
                                  >
                                    <Plus className="h-3 w-3 text-[#4A5D41]" />
                                    <span>Visita</span>
                                  </button>
                                )}
                              </div>

                              {activeDayItems.length > 0 && (
                                <div className="space-y-2">
                                  {activeDayItems.map((it) => {
                                    if (it.kind === 'event') {
                                      return (
                                        <button
                                          key={`m_ag_${it.id}`}
                                          type="button"
                                          onClick={(e) => openCalEventPopover(e.currentTarget, it)}
                                          className="block w-full rounded-xl border border-[#E4E6E2] border-l-[4px] bg-white p-3 text-left shadow-[0_1px_2px_rgba(17,17,17,0.03)] transition hover:bg-[#FAFBF9]"
                                          style={{ borderLeftColor: it.color }}
                                        >
                                          <div className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className="inline-flex items-center gap-1.5 font-medium text-[#4A4E48] min-w-0">
                                              <span
                                                className="inline-block rounded px-1.5 py-[1px] text-[9.5px] font-bold text-white shrink-0"
                                                style={{ backgroundColor: it.color }}
                                              >
                                                {it.venueCode}
                                              </span>
                                              <span className="truncate">
                                                {it.typeLabel} · {it.timeRangeLabel}
                                              </span>
                                            </span>
                                            <span className="rounded-full bg-[#F3F4F1] px-2 py-0.5 text-[10.5px] font-semibold text-[#111111] tabular-nums shrink-0">
                                              {it.guestsCount > 0 ? `Q: ${it.guestsCount}` : 'Q: —'}
                                            </span>
                                          </div>
                                          <p className="mt-1.5 text-[15px] font-semibold leading-snug text-[#111111]">
                                            {it.title}
                                          </p>
                                          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#525550]">
                                            <span className="truncate">
                                              {it.venueLabel} · {it.plannerLabel}
                                            </span>
                                            <span className="shrink-0 text-[11px] font-semibold text-[#4A5D41]">
                                              Ver →
                                            </span>
                                          </div>
                                        </button>
                                      );
                                    }
                                    if (it.kind === 'visit') {
                                      return (
                                        <button
                                          key={`m_ag_${it.id}`}
                                          type="button"
                                          onClick={() => setInspectingVisit(it.visit)}
                                          className="block w-full rounded-xl border border-[#E4E6E2] border-l-[4px] bg-white p-3 text-left text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.03)]"
                                          style={{ borderLeftColor: it.color }}
                                        >
                                          <div className="flex items-center justify-between gap-2 text-xs">
                                            <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
                                              {it.timeLabel}
                                              <span className="rounded-full bg-[#F5EFE2] px-1.5 py-[1px] text-[9.5px] font-medium text-[#7D5A1F]">
                                                Visita
                                              </span>
                                            </span>
                                            <span
                                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${getVisitStatusPillClass(
                                                it.visit.confirmationStatus
                                              )}`}
                                            >
                                              {it.statusLabel}
                                            </span>
                                          </div>
                                          <p className="mt-1 text-sm font-semibold text-[#111111]">
                                            {it.title}
                                          </p>
                                          <p className="text-xs text-[#525550] truncate">
                                            {it.venueLabel} · {it.executiveLabel}
                                            {it.paxLabel ? ` · ${it.paxLabel}` : ''}
                                          </p>
                                          {it.visit.visitNotes.trim() && (
                                            <p className="mt-1.5 rounded-lg border border-[#EBE0BE] bg-[#FBF8EE] px-2 py-1 text-[10.5px] text-[#6E5619] line-clamp-2">
                                              {it.visit.visitNotes}
                                            </p>
                                          )}
                                        </button>
                                      );
                                    }
                                    return (
                                      <button
                                        key={`m_ag_${it.id}`}
                                        type="button"
                                        disabled={!it.canOpen}
                                        onClick={() => {
                                          if (it.canOpen) onOpenEvent(it.eventId, 'calendario');
                                        }}
                                        className="block w-full rounded-xl border border-[#DCE3D7] border-l-[4px] border-l-[#4A5D41] bg-[#F2F6F0] p-3 text-left text-xs text-[#111111]"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-xs">
                                          <span className="font-semibold tabular-nums">
                                            {it.timeLabel}
                                          </span>
                                          <span className="font-medium text-[#4A5D41]">
                                            {it.typeLabel}
                                          </span>
                                        </div>
                                        <p className="mt-1 text-sm font-medium">{it.title}</p>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {monthEvents.length > 0 && (
                              <div className="space-y-2">
                                <div className="flex items-center justify-between px-0.5">
                                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#525550]">
                                    Eventos de {monthLabel}
                                  </h3>
                                  <span className="rounded-full bg-[#E7EFE4] px-2 py-0.5 text-[11px] font-semibold text-[#3B4B33] tabular-nums">
                                    {monthEvents.length}
                                  </span>
                                </div>
                                <div className="space-y-2">
                                  {monthEvents.map(({ iso, ev }) => {
                                    const d = new Date(`${iso}T12:00:00`);
                                    const dayShort = d.toLocaleDateString('es-AR', {
                                      weekday: 'short',
                                    });
                                    const dayNum = d.getDate();
                                    return (
                                      <button
                                        key={`m_list_${iso}_${ev.id}`}
                                        type="button"
                                        onClick={(e) => {
                                          setCalDateJump(iso);
                                          openCalEventPopover(e.currentTarget, ev);
                                        }}
                                        className="flex w-full items-stretch gap-3 rounded-xl border border-[#E4E6E2] border-l-[4px] bg-white p-3 text-left shadow-[0_1px_2px_rgba(17,17,17,0.03)] transition hover:bg-[#FAFBF9]"
                                        style={{ borderLeftColor: ev.color }}
                                      >
                                        <div
                                          className="flex w-11 shrink-0 flex-col items-center justify-center rounded-lg px-1.5 py-2 text-center"
                                          style={{ backgroundColor: hexTint(ev.color, '14') }}
                                        >
                                          <span className="text-[10px] font-semibold uppercase leading-none text-[#4A4E48]">
                                            {dayShort.replace('.', '')}
                                          </span>
                                          <span className="mt-1 text-lg font-bold leading-none text-[#111111] tabular-nums">
                                            {dayNum}
                                          </span>
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-1">
                                          <div className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className="inline-flex items-center gap-1.5 min-w-0 font-medium text-[#4A4E48]">
                                              <span
                                                className="rounded px-1.5 py-[1px] text-[9.5px] font-bold text-white shrink-0"
                                                style={{ backgroundColor: ev.color }}
                                              >
                                                {ev.venueCode}
                                              </span>
                                              <span className="truncate">
                                                {ev.typeLabel} · {ev.timeRangeLabel}
                                              </span>
                                            </span>
                                            <span className="rounded-full bg-[#F3F4F1] px-2 py-0.5 text-[10.5px] font-semibold text-[#111111] tabular-nums shrink-0">
                                              {ev.guestsCount > 0 ? `Q: ${ev.guestsCount}` : 'Q: —'}
                                            </span>
                                          </div>
                                          <p className="text-[15px] font-semibold leading-snug text-[#111111]">
                                            {ev.title}
                                          </p>
                                          <p className="truncate text-xs text-[#525550]">
                                            {ev.venueLabel} · {ev.plannerLabel}
                                          </p>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Desktop Full Grid (md+) */}
                    <div className="hidden md:block overflow-x-auto">
                      <div className="min-w-[880px] w-full overflow-hidden rounded-2xl border border-[#E4E6E2] bg-white shadow-[0_1px_3px_rgba(17,17,17,0.03)]">
                        {/* Weekday Header */}
                        <div className="grid grid-cols-7 border-b border-[#E4E6E2] bg-[#F7F8F5]">
                          {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
                            <div
                              key={d}
                              className="py-2.5 text-center text-xs font-medium text-[#4A4E48]"
                            >
                              {d}
                            </div>
                          ))}
                        </div>

                        {/* Calendar Cells */}
                        <div className="grid grid-cols-7 divide-x divide-y divide-[#EAECE8]">
                          {Array.from({ length: firstDayOffset }).map((_, idx) => {
                            const prevDate = new Date(year, month, idx - firstDayOffset + 1);
                            const prevIso = `${prevDate.getFullYear()}-${String(
                              prevDate.getMonth() + 1
                            ).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;
                            const isPrevToday = prevIso === todayIso;
                            return (
                              <div
                                key={`prev_${idx}`}
                                onClick={() => {
                                  setCalCursor(prevDate);
                                  setCalDateJump(prevIso);
                                }}
                                className={`min-h-[148px] min-w-0 cursor-pointer p-2.5 text-xs tabular-nums transition ${
                                  isPrevToday
                                    ? 'bg-[#F2F5F0] text-[#4A5D41]'
                                    : 'bg-[#FAFBF9] text-[#A4A8A2] hover:bg-[#F3F4F1]'
                                }`}
                              >
                                {prevDate.getDate()}
                              </div>
                            );
                          })}

                          {Array.from({ length: daysInMonth }, (_, idx) => {
                            const dayNum = idx + 1;
                            const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(
                              dayNum
                            ).padStart(2, '0')}`;
                            const dayItems = calendarItemsByDate.get(iso) || [];
                            const isToday = iso === todayIso;
                            const isSelected = iso === calDateJump;
                            return (
                              <div
                                key={iso}
                                onClick={() => setCalDateJump(iso)}
                                className={`group min-h-[148px] min-w-0 cursor-pointer p-2.5 transition ${
                                  isToday
                                    ? 'bg-[#F2F5F0]'
                                    : isSelected
                                      ? 'bg-[#F8FAF6] ring-1 ring-inset ring-[#8D987F]/60'
                                      : 'bg-white hover:bg-[#FAFBF9]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums transition ${
                                      isToday
                                        ? 'bg-[#4A5D41] font-semibold text-white'
                                        : isSelected
                                          ? 'bg-[#111111] font-semibold text-white'
                                          : 'font-medium text-[#111111]'
                                    }`}
                                  >
                                    {dayNum}
                                  </span>
                                  {isManagement && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setCalDateJump(iso);
                                        setEditingVisit(null);
                                        setVisitDefaultDate(iso);
                                        setShowVisitModal(true);
                                      }}
                                      className="no-print rounded-full p-1 text-[#727570] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-[#E7EBE3] hover:text-[#111111] transition"
                                      title={`Agregar visita el ${iso}`}
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                                <div className="mt-2 space-y-1.5">
                                  {dayItems.map((it) => {
                                    if (it.kind === 'event') {
                                      return (
                                        <button
                                          key={it.id}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            openCalEventPopover(e.currentTarget, it);
                                          }}
                                          className="block w-full overflow-hidden rounded-lg border border-l-[3.5px] px-2 py-1.5 text-left transition hover:shadow-[0_2px_6px_rgba(17,17,17,0.07)]"
                                          style={{
                                            backgroundColor: hexTint(it.color, '10'),
                                            borderColor: hexTint(it.color, '30'),
                                            borderLeftColor: it.color,
                                          }}
                                        >
                                          <div className="flex items-center justify-between gap-1">
                                            <span
                                              className="inline-block rounded-[4px] px-1.5 py-[1px] text-[9px] font-bold tracking-wide text-white shrink-0"
                                              style={{ backgroundColor: it.color }}
                                            >
                                              {it.venueCode}
                                            </span>
                                            <span className="rounded-full bg-white/85 px-1.5 py-[1px] text-[9.5px] font-semibold text-[#232323] tabular-nums shrink-0">
                                              {it.guestsCount > 0 ? `Q: ${it.guestsCount}` : 'Q: —'}
                                            </span>
                                          </div>
                                          <p className="mt-1 text-[10px] font-medium leading-tight text-[#4A4E48]">
                                            {it.typeLabel}
                                          </p>
                                          <p className="mt-0.5 text-[11.5px] font-semibold leading-snug text-[#111111] break-words">
                                            {it.title}
                                          </p>
                                          <p className="mt-1 flex items-center gap-1 text-[10px] leading-tight text-[#525550] tabular-nums">
                                            <Clock className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                                            <span>{it.timeRangeLabel}</span>
                                          </p>
                                        </button>
                                      );
                                    }
                                    if (it.kind === 'visit') {
                                      return (
                                        <button
                                          key={it.id}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setInspectingVisit(it.visit);
                                          }}
                                          className="block w-full overflow-hidden rounded-lg border border-[#E4E6E2] border-l-[3px] bg-white p-2 text-left text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.02)] transition hover:border-[#B5C1AD] hover:bg-[#FCFDFB]"
                                          style={{ borderLeftColor: it.color }}
                                        >
                                          <div className="flex items-center justify-between gap-1.5">
                                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#111111] tabular-nums whitespace-nowrap">
                                              {it.timeLabel}
                                            </span>
                                            <span className="shrink-0 rounded-full bg-[#F5EFE2] px-1.5 py-[1px] text-[9px] font-medium text-[#7D5A1F] whitespace-nowrap">
                                              Visita
                                            </span>
                                          </div>
                                          <p className="mt-1 text-[11.5px] font-semibold leading-snug text-[#111111] break-words">
                                            {it.title}
                                          </p>
                                          <p className="mt-0.5 text-[10.5px] font-medium leading-snug text-[#4A5D41] break-words">
                                            {it.venueLabel}
                                          </p>
                                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 border-t border-[#ECEEE9] pt-1.5 text-[10px] leading-tight">
                                            <span className="text-[#525550] tabular-nums">
                                              {it.executiveLabel}
                                              {it.paxLabel ? ` · ${it.paxLabel}` : ''}
                                            </span>
                                            <span
                                              className={`rounded-full px-1.5 py-[1px] text-[9.5px] font-medium whitespace-nowrap ${getVisitStatusPillClass(
                                                it.visit.confirmationStatus
                                              )}`}
                                            >
                                              {it.statusLabel}
                                            </span>
                                          </div>
                                          {it.visit.visitNotes.trim() && (
                                            <div className="mt-1.5 rounded-md border border-[#EBE0BE] bg-[#FBF8EE] px-1.5 py-1 text-[9.5px] leading-snug text-[#6E5619]">
                                              <span className="inline-flex items-center gap-1 font-semibold">
                                                <StickyNote className="h-2.5 w-2.5 shrink-0" />
                                                Notas:
                                              </span>{' '}
                                              <span className="line-clamp-2">{it.visit.visitNotes}</span>
                                            </div>
                                          )}
                                        </button>
                                      );
                                    }
                                    return (
                                      <button
                                        key={it.id}
                                        type="button"
                                        disabled={!it.canOpen}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (it.canOpen) onOpenEvent(it.eventId, 'calendario');
                                        }}
                                        className="block w-full overflow-hidden rounded-lg border border-[#DCE3D7] border-l-[3px] border-l-[#4A5D41] bg-[#F2F6F0] p-2 text-left text-[10.5px] text-[#111111] transition hover:border-[#A7B59E] hover:bg-[#E9EFE5]"
                                      >
                                        <div className="flex items-center justify-between gap-1.5 text-[10px] tabular-nums">
                                          <span className="font-semibold text-[#111111] whitespace-nowrap">
                                            {it.timeLabel}
                                          </span>
                                          <span className="truncate text-[9.5px] font-medium text-[#4A5D41]">
                                            {it.venueCode ? `${it.venueCode} · ` : ''}
                                            {it.typeLabel}
                                          </span>
                                        </div>
                                        <p className="mt-0.5 font-medium leading-snug text-[#111111] break-words">
                                          {it.title}
                                        </p>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}

                          {Array.from({ length: trailingDaysCount }).map((_, idx) => {
                            const nextDate = new Date(year, month + 1, idx + 1);
                            const nextIso = `${nextDate.getFullYear()}-${String(
                              nextDate.getMonth() + 1
                            ).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`;
                            const isNextToday = nextIso === todayIso;
                            return (
                              <div
                                key={`next_${idx}`}
                                onClick={() => {
                                  setCalCursor(nextDate);
                                  setCalDateJump(nextIso);
                                }}
                                className={`min-h-[148px] min-w-0 cursor-pointer p-2.5 text-xs tabular-nums transition ${
                                  isNextToday
                                    ? 'bg-[#F2F5F0] text-[#4A5D41]'
                                    : 'bg-[#FAFBF9] text-[#A4A8A2] hover:bg-[#F3F4F1]'
                                }`}
                              >
                                {idx + 1}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </>
                ) : calMode === 'week' ? (
                  <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
                    {weekDays.map((wd) => {
                      const dayItems = calendarItemsByDate.get(wd.iso) || [];
                      const isToday = wd.iso === todayIso;
                      const isSelected = wd.iso === calDateJump;
                      return (
                        <div
                          key={wd.iso}
                          onClick={() => setCalDateJump(wd.iso)}
                          className={`min-w-0 cursor-pointer overflow-hidden rounded-xl border transition ${
                            isToday
                              ? 'border-[#B8C4B0] bg-[#F5F8F3]'
                              : isSelected
                                ? 'border-[#8D987F] bg-[#FAFBF9]'
                                : 'border-[#E4E6E2] bg-white hover:border-[#CFD4CB]'
                          }`}
                        >
                          <div
                            className={`flex items-center justify-between gap-1 px-3 py-2 ${
                              isToday ? 'bg-[#E7EFE4]' : 'bg-[#F7F8F5]'
                            } ${
                              dayItems.length > 0
                                ? 'border-b border-[#E4E6E2]'
                                : 'sm:border-b sm:border-[#E4E6E2]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isSelected && !isToday && (
                                <span
                                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#111111]"
                                  title="Día seleccionado"
                                />
                              )}
                              <p
                                className={`truncate text-xs capitalize ${
                                  isToday
                                    ? 'font-semibold text-[#2F3D28]'
                                    : isSelected
                                      ? 'font-semibold text-[#111111]'
                                      : 'font-medium text-[#232323]'
                                }`}
                              >
                                {wd.label}
                              </p>
                              {dayItems.length === 0 && (
                                <span className="sm:hidden text-[11px] text-[#7A7E78]">
                                  · Sin actividad
                                </span>
                              )}
                            </div>
                            {isManagement && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCalDateJump(wd.iso);
                                  setEditingVisit(null);
                                  setVisitDefaultDate(wd.iso);
                                  setShowVisitModal(true);
                                }}
                                className="no-print rounded-full p-1 text-[#525550] hover:bg-white/80 hover:text-[#111111]"
                                title={`Agregar visita el ${wd.iso}`}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <div
                            className={`${
                              dayItems.length === 0 ? 'hidden sm:block p-3' : 'p-2.5 space-y-2'
                            }`}
                          >
                            {dayItems.length === 0 ? (
                              <p className="text-[11px] text-[#8A8E88]">Sin actividad</p>
                            ) : (
                              dayItems.map((it) => {
                                if (it.kind === 'event') {
                                  return (
                                    <button
                                      key={it.id}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openCalEventPopover(e.currentTarget, it);
                                      }}
                                      className="block w-full overflow-hidden rounded-lg border border-l-[3.5px] px-2.5 py-2 text-left transition hover:shadow-[0_2px_6px_rgba(17,17,17,0.07)]"
                                      style={{
                                        backgroundColor: hexTint(it.color, '10'),
                                        borderColor: hexTint(it.color, '30'),
                                        borderLeftColor: it.color,
                                      }}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span
                                          className="inline-block rounded-[4px] px-1.5 py-[1px] text-[9px] font-bold tracking-wide text-white shrink-0"
                                          style={{ backgroundColor: it.color }}
                                        >
                                          {it.venueCode}
                                        </span>
                                        <span className="rounded-full bg-white/85 px-1.5 py-[1px] text-[9.5px] font-semibold text-[#232323] tabular-nums shrink-0">
                                          {it.guestsCount > 0 ? `Q: ${it.guestsCount}` : 'Q: —'}
                                        </span>
                                      </div>
                                      <p className="mt-1 text-[10.5px] font-medium leading-tight text-[#4A4E48]">
                                        {it.typeLabel}
                                      </p>
                                      <p className="mt-0.5 text-[12px] font-semibold leading-snug text-[#111111] break-words">
                                        {it.title}
                                      </p>
                                      <p className="mt-1 flex items-center gap-1 text-[10px] leading-tight text-[#525550] tabular-nums">
                                        <Clock className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                                        <span>{it.timeRangeLabel}</span>
                                        <span className="md:hidden"> · {it.venueLabel}</span>
                                      </p>
                                    </button>
                                  );
                                }
                                if (it.kind === 'visit') {
                                  return (
                                    <button
                                      key={it.id}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setInspectingVisit(it.visit);
                                      }}
                                      className="block w-full overflow-hidden rounded-lg border border-[#E4E6E2] border-l-[3px] bg-white p-2.5 text-left text-[#111111] transition hover:border-[#B5C1AD] hover:bg-[#FCFDFB]"
                                      style={{ borderLeftColor: it.color }}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10.5px] font-semibold text-[#111111] tabular-nums whitespace-nowrap">
                                          {it.timeLabel}
                                        </span>
                                        <span className="shrink-0 rounded-full bg-[#F5EFE2] px-1.5 py-[1px] text-[9px] font-medium text-[#7D5A1F] whitespace-nowrap">
                                          Visita
                                        </span>
                                      </div>
                                      <p className="mt-1 text-[12px] font-semibold leading-snug text-[#111111] break-words">
                                        {it.title}
                                      </p>
                                      <p className="mt-0.5 text-[10.5px] font-medium leading-snug text-[#4A5D41] break-words">
                                        {it.venueLabel}
                                      </p>
                                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 border-t border-[#ECEEE9] pt-1.5 text-[10px] leading-tight">
                                        <span className="text-[#525550] tabular-nums">
                                          {it.executiveLabel}
                                          {it.paxLabel ? ` · ${it.paxLabel}` : ''}
                                        </span>
                                        <span
                                          className={`rounded-full px-1.5 py-[1px] text-[9.5px] font-medium whitespace-nowrap ${getVisitStatusPillClass(
                                            it.visit.confirmationStatus
                                          )}`}
                                        >
                                          {it.statusLabel}
                                        </span>
                                      </div>
                                      {it.visit.visitNotes.trim() && (
                                        <div className="mt-1.5 rounded-md border border-[#EBE0BE] bg-[#FBF8EE] px-2 py-1 text-[9.5px] leading-snug text-[#6E5619]">
                                          <span className="inline-flex items-center gap-1 font-semibold">
                                            <StickyNote className="h-2.5 w-2.5 shrink-0" />
                                            Notas:
                                          </span>{' '}
                                          <span className="line-clamp-2">{it.visit.visitNotes}</span>
                                        </div>
                                      )}
                                    </button>
                                  );
                                }
                                return (
                                  <button
                                    key={it.id}
                                    type="button"
                                    disabled={!it.canOpen}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (it.canOpen) onOpenEvent(it.eventId, 'calendario');
                                    }}
                                    className="block w-full overflow-hidden rounded-lg border border-[#DCE3D7] border-l-[3px] border-l-[#4A5D41] bg-[#F2F6F0] p-2.5 text-left text-[11px] transition hover:border-[#A7B59E] hover:bg-[#E9EFE5]"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                                      <span className="font-semibold text-[#111111] whitespace-nowrap">
                                        {it.timeLabel}
                                      </span>
                                      <span className="truncate text-[10px] font-medium text-[#4A5D41]">
                                        {it.typeLabel}
                                      </span>
                                    </div>
                                    <p className="mt-1 font-medium leading-snug text-[#111111] break-words">
                                      {it.title}
                                    </p>
                                    <p className="mt-0.5 text-[10px] text-[#525550] break-words">
                                      {it.venueLabel}
                                    </p>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {Array.from({ length: 12 }, (_, mIdx) => {
                      const mTitle = new Date(year, mIdx, 1).toLocaleDateString('es-AR', {
                        month: 'long',
                      });
                      const mDays = new Date(year, mIdx + 1, 0).getDate();
                      const mOffset = (new Date(year, mIdx, 1).getDay() + 6) % 7;
                      const mTrailing = (7 - ((mOffset + mDays) % 7)) % 7;
                      return (
                        <div
                          key={mIdx}
                          className="min-w-0 rounded-2xl border border-[#E4E6E2] bg-[#FCFDFB] p-2.5 space-y-2"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setCalCursor(new Date(year, mIdx, 1));
                              setCalMode('month');
                            }}
                            className="w-full text-center text-sm font-semibold capitalize text-[#111111] hover:text-[#4A5D41] transition"
                          >
                            {mTitle}
                          </button>
                          <div className="overflow-hidden rounded-xl border border-[#E4E6E2] bg-white">
                            <div className="grid grid-cols-7 border-b border-[#E4E6E2] bg-[#F7F8F5]">
                              {[
                                { short: 'L', full: 'lun.' },
                                { short: 'M', full: 'mar.' },
                                { short: 'M', full: 'mié.' },
                                { short: 'J', full: 'jue.' },
                                { short: 'V', full: 'vie.' },
                                { short: 'S', full: 'sáb.' },
                                { short: 'D', full: 'dom.' },
                              ].map((wd, wIdx) => (
                                <div
                                  key={wIdx}
                                  className="min-w-0 py-1 text-center text-[10px] font-medium text-[#4A4E48]"
                                >
                                  <span className="sm:hidden">{wd.short}</span>
                                  <span className="hidden sm:inline">{wd.full}</span>
                                </div>
                              ))}
                            </div>
                            <div className="grid grid-cols-7 divide-x divide-y divide-[#EAECE8]">
                              {Array.from({ length: mOffset }).map((_, i) => {
                                const pDate = new Date(year, mIdx, i - mOffset + 1);
                                return (
                                  <div
                                    key={`yp_${mIdx}_${i}`}
                                    className="min-h-[42px] sm:min-h-[46px] min-w-0 overflow-hidden bg-[#FAFBF9] p-0.5 sm:p-1 text-right text-[10px] text-[#A4A8A2] tabular-nums"
                                  >
                                    {pDate.getDate()}
                                  </div>
                                );
                              })}
                              {Array.from({ length: mDays }, (_, dIdx) => {
                                const dNum = dIdx + 1;
                                const dIso = `${year}-${String(mIdx + 1).padStart(2, '0')}-${String(
                                  dNum
                                ).padStart(2, '0')}`;
                                const dItems = calendarItemsByDate.get(dIso) || [];
                                const isDayToday = dIso === todayIso;
                                return (
                                  <div
                                    key={dIso}
                                    onClick={() => {
                                      setCalCursor(new Date(year, mIdx, dNum));
                                      setCalDateJump(dIso);
                                      setCalMode('month');
                                    }}
                                    className={`min-h-[42px] sm:min-h-[46px] min-w-0 overflow-hidden cursor-pointer p-0.5 sm:p-1 transition ${
                                      isDayToday
                                        ? 'bg-[#F2F5F0]'
                                        : 'bg-white hover:bg-[#FAFBF9]'
                                    }`}
                                  >
                                    <p
                                      className={`text-right text-[10px] leading-none tabular-nums ${
                                        isDayToday
                                          ? 'font-bold text-[#4A5D41]'
                                          : 'font-medium text-[#232323]'
                                      }`}
                                    >
                                      {dNum}
                                    </p>
                                    {dItems.length > 0 && (
                                      <div className="mt-1 space-y-0.5">
                                        {dItems.map((it) => {
                                          if (it.kind === 'event') {
                                            return (
                                              <button
                                                key={it.id}
                                                type="button"
                                                title={`${it.venueLabel} · ${it.typeLabel} · ${it.title}`}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openCalEventPopover(e.currentTarget, it);
                                                }}
                                                className="block w-full truncate rounded-[4px] border-l-[2.5px] px-0.5 sm:px-1 py-0.5 text-center text-[9px] sm:text-[9.5px] font-semibold leading-tight text-[#111111] tabular-nums transition hover:brightness-95"
                                                style={{
                                                  borderLeftColor: it.color,
                                                  backgroundColor: hexTint(it.color, '18'),
                                                }}
                                              >
                                                {it.guestsCount > 0 ? it.guestsCount : it.venueCode}
                                              </button>
                                            );
                                          }
                                          if (it.kind === 'visit') {
                                            return (
                                              <button
                                                key={it.id}
                                                type="button"
                                                title={`Visita ${it.timeLabel} · ${it.title} (${it.venueLabel})`}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setInspectingVisit(it.visit);
                                                }}
                                                className="flex w-full items-center justify-center gap-0.5 overflow-hidden rounded-[4px] border border-[#E4E6E2] bg-[#FAF7F0] px-0.5 py-0.5 text-[8.5px] sm:text-[9px] font-medium leading-tight text-[#4D3B18] tabular-nums hover:border-[#B08338]"
                                              >
                                                <span
                                                  className="hidden sm:inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                                                  style={{ backgroundColor: it.color }}
                                                />
                                                <span className="truncate">{it.timeLabel}</span>
                                              </button>
                                            );
                                          }
                                          return null;
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              {Array.from({ length: mTrailing }).map((_, i) => (
                                <div
                                  key={`yn_${mIdx}_${i}`}
                                  className="min-h-[42px] sm:min-h-[46px] min-w-0 bg-[#FAFBF9] p-0.5 sm:p-1 text-right text-[10px] text-[#A4A8A2] tabular-nums"
                                >
                                  {i + 1}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MI CALENDARIO (SUBSECCIÓN DE CALENDARIO) */}
          {section === 'mi_calendario' && (
            <MyCalendarSectionView
              user={user}
              events={events}
              visits={visits}
              personalTasks={personalTasks}
              canManageVisits={isManagement}
              onCreateVisit={(defaultDate) => {
                setEditingVisit(null);
                setVisitDefaultDate(defaultDate || new Date().toISOString().slice(0, 10));
                setShowVisitModal(true);
              }}
              onEditVisit={(v) => {
                setEditingVisit(v);
                setShowVisitModal(true);
              }}
              onInspectVisit={(v) => setInspectingVisit(v)}
              onQuickStatusChange={handleQuickVisitStatus}
              onQuickUpdateNotes={handleQuickVisitNotes}
              onOpenEvent={(eventId) => onOpenEvent(eventId)}
              onGoToTasks={() => setSection('tareas')}
              onOpenPrint={(m, d) => {
                setPrintInitialMode(m);
                if (d) setPrintInitialDate(d);
                setShowPrintModal(true);
              }}
            />
          )}

          {/* TAREAS / COSAS POR HACER (SUBSECCIÓN DE CALENDARIO) */}
          {section === 'tareas' && (
            <PersonalTasksSectionView
              user={user}
              personalTasks={personalTasks}
              onRefreshPersonalTasks={refreshPersonalTasksOnly}
            />
          )}

          {/* EQUIPO ARPILAR (Strict Admin only) */}
          {section === 'equipo' && isStrictAdmin && (
            <div className="space-y-4 sm:space-y-6">
              <h1 className="text-lg sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
                Equipo Arpilar
              </h1>

              {/* 3 KPI Summary Cards */}
              <div className="grid grid-cols-3 gap-2 sm:gap-4">
                <div className="flex items-center gap-2 sm:gap-4 rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-5 sm:py-4">
                  <Users className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[#727570] stroke-[1.5]" />
                  <div>
                    <p className="text-lg sm:text-[28px] font-semibold tracking-[-0.02em] text-[#111111] tabular-nums leading-none">
                      {plannerStats.total}
                    </p>
                    <p className="mt-1 sm:mt-1.5 text-[10.5px] sm:text-xs text-[#525550]">Registradas</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-4 rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-5 sm:py-4">
                  <UserCheck className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[#6F7E60] stroke-[1.5]" />
                  <div>
                    <p className="text-lg sm:text-[28px] font-semibold tracking-[-0.02em] text-[#111111] tabular-nums leading-none">
                      {plannerStats.active}
                    </p>
                    <p className="mt-1 sm:mt-1.5 text-[10.5px] sm:text-xs text-[#525550]">Activas</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-4 rounded-xl sm:rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] px-3 py-2.5 sm:px-5 sm:py-4">
                  <KeyRound className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[#727570] stroke-[1.5]" />
                  <div>
                    <p className="text-lg sm:text-[28px] font-semibold tracking-[-0.02em] text-[#111111] tabular-nums leading-none">
                      {plannerStats.pending}
                    </p>
                    <p className="mt-1 sm:mt-1.5 text-[10.5px] sm:text-xs text-[#525550]">Por activar</p>
                  </div>
                </div>
              </div>

              {plannerLink && (
                <div className="rounded-2xl border border-[#8D987F] bg-[#F1F3EE] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-[#111111]">
                      Enlace de activación para {plannerLink.name} (7 días):
                    </p>
                    <button
                      type="button"
                      onClick={() => setPlannerLink(null)}
                      className="rounded-full p-1 text-[#232323] hover:bg-[#E5EAE0] hover:text-[#111111]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      readOnly
                      value={plannerLink.url}
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-w-0 flex-1 rounded-xl border border-[#8D987F] bg-white px-3 py-2 text-xs text-[#111111]"
                    />
                    <button
                      type="button"
                      onClick={() => copyTextToClipboard(plannerLink.url)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] shrink-0"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copiar</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Fictitious Demo Planner Card (Admin Only) */}
              <div className="rounded-2xl border border-[#D2D6D0] bg-[#FAFBF9] p-4 sm:p-5 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2 w-2 rounded-full bg-[#6F7E60]" />
                      <h2 className="text-sm sm:text-base font-medium text-[#111111]">
                        Perfil de planner de prueba (datos ficticios)
                      </h2>
                    </div>
                    <p className="text-xs text-[#525550] max-w-2xl">
                      Generá una cuenta de planner ficticia con un casamiento completo (invitados, mesas,
                      cronograma, proveedores, tareas y calendario) para probar la vista de planner sin tocar datos reales.
                    </p>
                  </div>
                  {!demoPlannerStatus?.exists && (
                    <button
                      type="button"
                      disabled={demoBusy}
                      onClick={handleCreateOrRefreshDemoPlanner}
                      className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-[#6F7E60] px-4 py-2 text-xs font-medium text-white hover:bg-[#5A684C] disabled:opacity-60 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{demoBusy ? 'Creando...' : 'Crear planner de prueba'}</span>
                    </button>
                  )}
                </div>

                {demoFeedback && (
                  <p className="text-xs font-medium text-[#5A684C]">{demoFeedback}</p>
                )}

                {demoPlannerStatus?.exists && demoPlannerStatus.planner && (
                  <div className="space-y-3 border-t border-[#E4E6E3] pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-[#E4E6E3] bg-white px-3.5 py-2.5 text-xs">
                        <p className="text-[10px] uppercase tracking-wider text-[#727570]">Planner ficticia</p>
                        <p className="mt-0.5 font-medium text-[#111111]">
                          {demoPlannerStatus.planner.displayName}
                        </p>
                        <p className="text-[#525550]">Usuario: @{demoPlannerStatus.planner.username}</p>
                      </div>
                      <div className="rounded-xl border border-[#E4E6E3] bg-white px-3.5 py-2.5 text-xs">
                        <p className="text-[10px] uppercase tracking-wider text-[#727570]">Evento asignado</p>
                        {demoPlannerStatus.event ? (
                          <>
                            <p className="mt-0.5 font-medium text-[#111111]">
                              #{demoPlannerStatus.event.code} · {demoPlannerStatus.event.name}
                            </p>
                            <p className="text-[#525550]">
                              {demoPlannerStatus.event.venueName}
                              {demoPlannerStatus.event.venueArea ? ` · ${demoPlannerStatus.event.venueArea}` : ''}
                            </p>
                          </>
                        ) : (
                          <p className="mt-0.5 text-[#525550]">Sin evento generado</p>
                        )}
                      </div>
                    </div>

                    {demoCredentials && (
                      <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="font-medium text-[#111111]">Credenciales para iniciar sesión directo:</p>
                          <p className="text-[#232323]">
                            Usuario: <strong>{demoCredentials.username}</strong> · Contraseña:{' '}
                            <strong>{demoCredentials.password}</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            copyTextToClipboard(
                              `Usuario: ${demoCredentials.username}\nContraseña: ${demoCredentials.password}`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-white px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#FAFBF9]"
                        >
                          <Copy className="h-3 w-3" />
                          <span>Copiar clave</span>
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {onViewAsPlanner && (
                        <>
                          <button
                            type="button"
                            disabled={switchingViewAs || demoBusy}
                            onClick={() => onViewAsPlanner(demoPlannerStatus.planner!.id)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Ver panel de esta planner</span>
                          </button>
                          {demoPlannerStatus.event && (
                            <button
                              type="button"
                              disabled={switchingViewAs || demoBusy}
                              onClick={() =>
                                onViewAsPlanner(demoPlannerStatus.planner!.id, demoPlannerStatus.event!.id)
                              }
                              className="inline-flex items-center gap-1.5 rounded-full border border-[#111111] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              <span>Abrir evento como planner</span>
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        disabled={demoBusy}
                        onClick={handleCreateOrRefreshDemoPlanner}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#232323] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Regenerar datos</span>
                      </button>
                      <button
                        type="button"
                        disabled={demoBusy}
                        onClick={handleDeleteDemoPlanner}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#E5C6C3] bg-white px-3.5 py-2 text-xs font-medium text-[#8F3D38] hover:bg-[#FDF2F1] disabled:opacity-60 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Eliminar prueba</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Main White Table Card */}
              <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-lg font-medium tracking-[-0.02em] text-[#111111]">
                    Usuarios internos
                  </h2>
                  {isStrictAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPlanner(null);
                        setPlannerForm({
                          role: 'planner',
                          isPlannerManager: false,
                          displayName: '',
                          username: '',
                          phone: '',
                          email: '',
                          plannerColor: '#6F7E60',
                        });
                        setPlannerError('');
                        setShowPlannerModal(true);
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-[#111111] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white transition hover:bg-[#232323]"
                    >
                      <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                      <span>Crear usuario</span>
                    </button>
                  )}
                </div>

                {/* Search + Filter */}
                <div className="flex flex-col gap-2 sm:gap-3 sm:flex-row sm:items-center">
                  <div className="relative flex-1 min-w-0">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#727570]" />
                    <input
                      type="text"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Buscar por nombre, usuario o contacto..."
                      className="h-9 sm:h-10 w-full rounded-xl border border-[#D2D6D0] bg-white pl-8 sm:pl-10 pr-3 text-[11px] sm:text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                  <select
                    value={teamStatusFilter}
                    onChange={(e) =>
                      setTeamStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                    }
                    className="h-8 sm:h-10 rounded-lg sm:rounded-xl border border-[#D2D6D0] bg-white px-2.5 sm:px-3.5 text-[11px] sm:text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="all">Todos los estados</option>
                    <option value="active">Activos</option>
                    <option value="inactive">Por activar / Inactivos</option>
                  </select>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-2xl border border-[#E4E6E3]">
                  <table className="w-full min-w-[600px] text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F4F5F4] text-xs font-medium text-[#525550]">
                        <th className="py-3 px-4">Persona</th>
                        <th className="py-3 px-4">Contacto</th>
                        <th className="py-3 px-4">Rol</th>
                        <th className="py-3 px-4">Estado</th>
                        {isStrictAdmin && <th className="py-3 px-4 text-right">Acciones</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E6E3] text-xs">
                      {filteredPlanners.map((p) => (
                        <tr key={p.id} className="hover:bg-[#F4F5F4]/40">
                          <td className="py-4 px-4">
                            <div>
                              <p className="font-medium text-sm text-[#111111]">
                                {p.displayName}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#525550]">@{p.username}</p>
                            </div>
                          </td>
                          <td className="py-4 px-4 text-[#232323]">
                            <div className="space-y-1">
                              {p.phone ? (
                                <a
                                  href={buildWhatsAppLink(p.phone)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 font-medium text-[#5A684C] hover:text-[#111111] hover:underline"
                                >
                                  <MessageCircle className="h-3.5 w-3.5 text-[#6F7E60]" />
                                  <span>{p.phone}</span>
                                </a>
                              ) : (
                                <span className="text-[#727570]">—</span>
                              )}
                              {p.email && <p className="text-[11px] text-[#525550]">{p.email}</p>}
                            </div>
                          </td>
                          <td className="py-4 px-4 text-[#232323]">
                            {p.role === 'executive'
                              ? 'Ejecutiva'
                              : p.isPlannerManager
                              ? 'Manager de planificación'
                              : 'Planner'}
                          </td>
                          <td className="py-4 px-4">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                p.active ? 'text-[#5A684C]' : 'text-[#525550]'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  p.active ? 'bg-[#6F7E60]' : 'bg-[#A6A89E]'
                                }`}
                              />
                              <span>{p.active ? 'Activo' : 'Pendiente'}</span>
                            </span>
                          </td>
                          {isStrictAdmin && (
                            <td className="py-4 px-4 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-3 text-xs text-[#232323]">
                                {onViewAsPlanner && p.role !== 'executive' && p.active && (
                                  <button
                                    type="button"
                                    disabled={switchingViewAs}
                                    onClick={() => onViewAsPlanner(p.id)}
                                    className="inline-flex items-center gap-1 font-medium text-[#5A684C] hover:text-[#111111]"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    <span>Ver panel</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPlanner(p);
                                    setPlannerForm({
                                      role: p.role === 'executive' ? 'executive' : 'planner',
                                      isPlannerManager: Boolean(p.isPlannerManager),
                                      displayName: p.displayName,
                                      username: p.username,
                                      phone: p.phone,
                                      email: p.email,
                                      plannerColor: p.plannerColor,
                                    });
                                    setPlannerError('');
                                    setShowPlannerModal(true);
                                  }}
                                  className="inline-flex items-center gap-1 hover:text-[#111111]"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  <span>Editar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResetPlannerLink(p)}
                                  className="inline-flex items-center gap-1 hover:text-[#111111]"
                                >
                                  <Link2 className="h-3.5 w-3.5 text-[#6F7E60]" />
                                  <span>Restablecer</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePlannerActive(p)}
                                  className="inline-flex items-center gap-1 hover:text-[#111111]"
                                >
                                  <UserCheck className="h-3.5 w-3.5" />
                                  <span>{p.active ? 'Desactivar' : 'Activar'}</span>
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SALONES (SOLO ADMINISTRACIÓN) */}
          {section === 'salones' && isStrictAdmin && (
            <div className="space-y-6">
              <h1 className="text-lg sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
                Salones
              </h1>
              <div className="grid gap-4 md:grid-cols-2">
                {venues.map((v) => {
                  const matchedBadges = VENUE_INITIAL_BADGES.filter(
                    (b) => b.venueName.toLowerCase() === v.name.toLowerCase()
                  );
                  return (
                    <div
                      key={v.id}
                      className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-5 sm:p-6 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="h-3.5 w-3.5 rounded-full shrink-0"
                            style={{ backgroundColor: v.color }}
                          />
                          <h3 className="text-lg font-medium tracking-[-0.015em] text-[#111111] truncate">{v.name}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setVenueError('');
                            setEditingVenue(v);
                            setVenueForm({
                              locationText: v.locationText,
                              mapsUrl: v.mapsUrl || '',
                              color: v.color,
                              areasText: v.areas.join(', '),
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] shrink-0"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Editar</span>
                        </button>
                      </div>
                      <div className="space-y-1">
                        {v.locationText ? (
                          <p className="text-xs text-[#232323]">{v.locationText}</p>
                        ) : !v.mapsUrl ? (
                          <p className="text-xs text-[#525550]">Sin ubicación cargada</p>
                        ) : null}
                        {v.mapsUrl && (
                          <a
                            href={v.mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#5A684C] underline underline-offset-2 hover:text-[#111111]"
                          >
                            <MapPin className="h-3 w-3 shrink-0" />
                            <span>Ver ubicación en Google Maps</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        )}
                      </div>
                      {matchedBadges.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {matchedBadges.map((b) => (
                            <span
                              key={b.code}
                              className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-bold text-white"
                              style={{ backgroundColor: b.color }}
                            >
                              {b.code}
                              {b.areaName ? ` · ${b.areaName}` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      {v.areas.length > 0 && (
                        <p className="text-xs text-[#525550]">
                          Salones: {v.areas.join(' · ')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PROVEEDORES CATÁLOGO GLOBAL */}
          {section === 'proveedores' && (
            <div className="space-y-6">
              <VendorsCatalogView
                userRole={user.role}
                vendors={vendors}
                headerAction={
                  <button
                    type="button"
                    onClick={() => {
                      setEditingVendor(null);
                      setVendorForm({
                        name: '',
                        category: 'catering',
                        subcategory: '',
                        description: '',
                        websiteUrl: '',
                        instagramHandle: '',
                        phone: '',
                        email: '',
                        imageUrl: '',
                      });
                      setVendorError('');
                      setShowVendorModal(true);
                    }}
                    className="inline-flex items-center gap-2 self-start sm:self-auto rounded-full bg-[#111111] px-5 py-2.5 text-xs font-medium text-white transition hover:bg-[#232323] whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Agregar proveedor</span>
                  </button>
                }
              />

              {isStrictAdmin && (
                <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
                  <h3 className="text-base font-medium text-[#111111]">
                    Edición rápida del catálogo ({vendors.length})
                  </h3>
                  <div className="divide-y divide-[#E4E6E3]">
                    {vendors.map((v) => (
                      <div
                        key={v.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-[#111111]">{v.name}</span>
                          <span className="ml-2 text-[#525550]">
                            {v.category}
                            {v.subcategory ? ` · ${v.subcategory}` : ''}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVendor(v);
                              setVendorForm({
                                name: v.name,
                                category: v.category,
                                subcategory: v.subcategory,
                                description: v.description,
                                websiteUrl: v.websiteUrl,
                                instagramHandle: v.instagramHandle,
                                phone: v.phone,
                                email: v.email || '',
                                imageUrl: v.imageUrl,
                              });
                              setVendorError('');
                              setShowVendorModal(true);
                            }}
                            className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1 text-[#111111] hover:bg-[#F4F5F4]"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteVendor(v)}
                            className="rounded-full border border-[#E5C6C3] bg-[#FDF2F1] px-3 py-1 text-[#8F3D38] hover:bg-[#F9E3E1]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PANEL DE EJECUTIVAS */}
          {section === 'ejecutivas' && isManagement && (
            <ExecutiveTimelineSection
              user={user}
              deals={executiveDeals}
              visits={visits}
              venues={venues}
              executives={executivesList}
              loading={loadingDeals}
              initialDealId={openExecutiveDealId}
              onInitialDealHandled={() => setOpenExecutiveDealId(null)}
              onRefreshDeals={handleRefreshDealsOnly}
              onInspectVisit={(v) => setInspectingVisit(v)}
            />
          )}

          {/* SUGERENCIAS DE MEJORAS (CHAT INTERNO DE STAFF) */}
          {section === 'sugerencias' && (
            <SuggestionsChatSection
              user={user}
              messages={suggestions}
              onMessageAdded={(msg) => onSuggestionAdded?.(msg)}
              onRefresh={onRefreshSuggestions || (async () => {})}
            />
          )}

          {/* NOTIFICACIONES GLOBALES */}
          {section === 'notificaciones' && (
            <NotificationsTab
              notifications={notifications}
              onRefresh={onRefreshAll}
              onNavigateSection={(evId, sec, linkId) => {
                if (!evId) {
                  if (sec === 'sugerencias') {
                    setSection('sugerencias');
                    return;
                  }
                  if (sec === 'ejecutivas' && isManagement) {
                    setSection('ejecutivas');
                    handleRefreshDealsOnly();
                    return;
                  }
                  if (sec === 'calendario') {
                    const matchedVisit = linkId ? visits.find((v) => v.id === linkId) : undefined;
                    if (matchedVisit) {
                      setCalDateJump(matchedVisit.visitDate);
                      setCalCursor(new Date(`${matchedVisit.visitDate}T12:00:00`));
                      setInspectingVisit(matchedVisit);
                    }
                    setSection('calendario');
                    return;
                  }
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
                ];
                const nextTab = validTabs.includes(sec as EventTabId)
                  ? (sec as EventTabId)
                  : 'resumen';
                onOpenEvent(evId, nextTab);
              }}
            />
          )}
        </main>
      </div>

      {/* CREATE EVENT MODAL (Admin & Planners) */}
      {showCreateEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-3 sm:p-4 backdrop-blur-[2px] overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-[#E4E6E3] bg-white p-5 sm:p-8 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[#111111]">
                  {createdResult ? 'Evento creado' : 'Nuevo evento'}
                </h3>
                {!createdResult && (
                  <p className="mt-1 text-xs text-[#525550]">
                    Cargar los datos de la propuesta del evento de la plataforma Events IP
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowCreateEvent(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createdResult ? (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-[#8D987F] bg-[#F1F3EE] p-4 space-y-2">
                  <p className="text-xs font-medium text-[#5A684C] tabular-nums">
                    ID {createdResult.event.code}
                  </p>
                  <h4 className="text-lg font-medium text-[#111111]">
                    {createdResult.event.name}
                  </h4>
                  {createdResult.coupleUsername ? (
                    <p className="text-xs text-[#232323]">
                      Usuario para el cliente:{' '}
                      <strong className="text-[#111111]">{createdResult.coupleUsername}</strong>
                    </p>
                  ) : (
                    <p className="text-xs text-[#232323]">
                      Creá los accesos del cliente desde{' '}
                      <strong className="text-[#111111]">Datos y accesos</strong> dentro del evento.
                    </p>
                  )}
                </div>

                {createdResult.activationUrl && (
                  <div className="space-y-2 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4">
                    <p className="text-xs font-medium text-[#111111]">
                      Enlace de activación (7 días):
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={createdResult.activationUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        className="flex-1 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111]"
                      />
                      <button
                        type="button"
                        onClick={() => copyTextToClipboard(createdResult.activationUrl || '')}
                        className="rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                      >
                        Copiar
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateEvent(false)}
                    className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                  >
                    Cerrar
                  </button>
                  {createdResult.event.canAccessDetail && (
                    <button
                      type="button"
                      onClick={() => {
                        const id = createdResult.event.id;
                        setShowCreateEvent(false);
                        onOpenEvent(id);
                      }}
                      className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                    >
                      Abrir evento
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateEvent} className="mt-5 space-y-4">
                {createEventError && (
                  <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
                    {createEventError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Tipo de evento
                  </label>
                  <select
                    value={newEventType}
                    onChange={(e) => setNewEventType(e.target.value as EventType)}
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    {EVENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {newEventType === 'personalizado' && (
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1.5">
                      Especificar tipo
                    </label>
                    <input
                      type="text"
                      value={newCustomType}
                      onChange={(e) => setNewCustomType(e.target.value)}
                      placeholder="Ej. Aniversario, Bautismo..."
                      className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                      required
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Nombre del evento
                  </label>
                  <input
                    type="text"
                    value={newEventName}
                    onChange={(e) => setNewEventName(e.target.value)}
                    placeholder="Ej. Delfina y Nicolás"
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Cerrado por ejecutiva
                  </label>
                  <input
                    type="text"
                    value={salesExecutive}
                    onChange={(e) => setSalesExecutive(e.target.value)}
                    placeholder="Nombre de la ejecutiva"
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Fecha de cierre
                  </label>
                  <input
                    type="date"
                    value={closingDate}
                    onChange={(e) => setClosingDate(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">Locación</label>
                  <select
                    value={venueId}
                    onChange={(e) => {
                      setVenueId(e.target.value);
                      setVenueArea('');
                    }}
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">Elegir locación</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedCreateVenue && selectedCreateVenue.areas.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1.5">
                      Salón
                    </label>
                    <select
                      value={venueArea}
                      onChange={(e) => setVenueArea(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">General</option>
                      {selectedCreateVenue.areas.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-medium text-[#232323]">Fecha</label>
                    {startDate && getWeekdayNameEs(startDate) && (
                      <span className="text-xs font-medium text-[#5A684C] capitalize">
                        Día: {getWeekdayNameEs(startDate)}
                      </span>
                    )}
                  </div>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1.5">
                      Inicio
                    </label>
                    <select
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">Elegir horario</option>
                      {HALF_HOURS.map((s) => (
                        <option key={s} value={s}>
                          {s} hs
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1.5">
                      Fin
                    </label>
                    <select
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">Elegir horario</option>
                      {HALF_HOURS.map((s) => (
                        <option key={s} value={s}>
                          {s} hs
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Evento a cargo de
                  </label>
                  <select
                    value={plannerId}
                    onChange={(e) => setPlannerId(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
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
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Cantidad de invitados según propuesta
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={expectedGuests}
                    onChange={(e) => setExpectedGuests(e.target.value)}
                    placeholder="Por definir"
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Formato del evento
                  </label>
                  <select
                    value={newEventFormat}
                    onChange={(e) =>
                      setNewEventFormat(e.target.value as '' | 'formal' | 'coctel')
                    }
                    className="h-11 w-full rounded-xl border border-[#D2D6D0] bg-white px-4 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="">Por definir</option>
                    <option value="formal">Formal</option>
                    <option value="coctel">Cocktail</option>
                  </select>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={creatingEvent}
                    className="w-full rounded-full bg-[#111111] py-3 text-sm font-medium text-white transition hover:bg-[#232323] disabled:opacity-60"
                  >
                    {creatingEvent ? 'Guardando...' : 'Guardar'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* PLANNER / EJECUTIVA MODAL */}
      {showPlannerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#E4E6E3]">
              <h3 className="text-lg font-medium tracking-[-0.02em] text-[#111111]">
                {editingPlanner ? 'Editar integrante' : 'Nuevo usuario interno'}
              </h3>
              <button
                type="button"
                onClick={() => setShowPlannerModal(false)}
                className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSavePlanner} className="mt-4 space-y-3">
              {plannerError && (
                <div className="rounded-xl bg-[#FDF2F1] border border-[#E5C6C3] px-3 py-2 text-xs text-[#8F3D38]">
                  {plannerError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Rol *</label>
                <select
                  value={plannerForm.role}
                  onChange={(e) =>
                    setPlannerForm({
                      ...plannerForm,
                      role: e.target.value as 'planner' | 'executive',
                      isPlannerManager:
                        e.target.value === 'planner' ? plannerForm.isPlannerManager : false,
                    })
                  }
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                >
                  <option value="planner">Planner</option>
                  <option value="executive">Ejecutiva</option>
                </select>
              </div>
              {plannerForm.role === 'planner' && (
                <label className="flex items-start gap-2.5 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2.5 text-xs text-[#111111] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={plannerForm.isPlannerManager}
                    onChange={(e) =>
                      setPlannerForm({ ...plannerForm, isPlannerManager: e.target.checked })
                    }
                    className="mt-0.5 rounded border-[#D2D6D0] accent-[#6F7E60] focus:ring-[#6F7E60]"
                  />
                  <span>
                    <strong className="font-medium">Manager de planificación</strong>
                    <span className="block text-[11px] text-[#525550]">
                      Puede visualizar y editar todos los eventos del equipo.
                    </span>
                  </span>
                </label>
              )}
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Nombre y apellido *</label>
                <input
                  type="text"
                  value={plannerForm.displayName}
                  onChange={(e) => setPlannerForm({ ...plannerForm, displayName: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  required
                />
              </div>
              {!editingPlanner && (
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Usuario *</label>
                  <input
                    type="text"
                    value={plannerForm.username}
                    onChange={(e) => setPlannerForm({ ...plannerForm, username: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Teléfono WhatsApp</label>
                  <input
                    type="text"
                    value={plannerForm.phone}
                    onChange={(e) => setPlannerForm({ ...plannerForm, phone: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Color identificador</label>
                  <input
                    type="color"
                    value={plannerForm.plannerColor}
                    onChange={(e) =>
                      setPlannerForm({ ...plannerForm, plannerColor: e.target.value })
                    }
                    className="h-9 w-full rounded-xl border border-[#D2D6D0] bg-white px-1"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Email</label>
                <input
                  type="email"
                  value={plannerForm.email}
                  onChange={(e) => setPlannerForm({ ...plannerForm, email: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPlannerModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPlanner}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  {savingPlanner ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VENUE MODAL */}
      {editingVenue && isStrictAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium tracking-[-0.02em] text-[#111111]">{editingVenue.name}</h3>
            <form onSubmit={handleSaveVenue} className="mt-4 space-y-3">
              {venueError && (
                <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3 py-2 text-xs text-[#8F3D38]">
                  {venueError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Ubicación</label>
                <input
                  type="text"
                  value={venueForm.locationText}
                  onChange={(e) => setVenueForm({ ...venueForm, locationText: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Link de Google Maps</label>
                <input
                  type="url"
                  value={venueForm.mapsUrl}
                  onChange={(e) => setVenueForm({ ...venueForm, mapsUrl: e.target.value })}
                  placeholder="https://maps.google.com/?q=..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Salones (separados por coma)
                </label>
                <input
                  type="text"
                  value={venueForm.areasText}
                  onChange={(e) => setVenueForm({ ...venueForm, areasText: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Color en calendario</label>
                <input
                  type="color"
                  value={venueForm.color}
                  onChange={(e) => setVenueForm({ ...venueForm, color: e.target.value })}
                  className="h-9 w-full rounded-xl border border-[#D2D6D0] bg-white px-1"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingVenue(null)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingVenue}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  {savingVenue ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VENDOR MODAL */}
      {showVendorModal && (!editingVendor || isStrictAdmin) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px] overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-medium tracking-[-0.02em] text-[#111111]">
              {editingVendor ? 'Editar proveedor' : 'Nuevo proveedor'}
            </h3>
            <form onSubmit={handleSaveVendor} className="mt-4 space-y-3">
              {vendorError && (
                <div className="rounded-xl bg-[#FDF2F1] border border-[#E5C6C3] px-3 py-2 text-xs text-[#8F3D38]">
                  {vendorError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Nombre *</label>
                <input
                  type="text"
                  value={vendorForm.name}
                  onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Rubro *</label>
                  <select
                    value={vendorForm.category}
                    onChange={(e) =>
                      setVendorForm({
                        ...vendorForm,
                        category: e.target.value as VendorCategory,
                        subcategory: '',
                      })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  >
                    <option value="catering">Catering</option>
                    <option value="barra">Barras exclusivas</option>
                    <option value="djs">DJs</option>
                    <option value="foto_video">Foto &amp; Video</option>
                    <option value="ambientadoras">Ambientaciones</option>
                    <option value="extras">Extras</option>
                  </select>
                </div>
                {vendorForm.category === 'extras' ? (
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Subcategoría</label>
                    <select
                      value={vendorForm.subcategory}
                      onChange={(e) =>
                        setVendorForm({ ...vendorForm, subcategory: e.target.value })
                      }
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    >
                      <option value="">Seleccionar...</option>
                      {EXTRA_SUBCATS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">Subrubro (opcional)</label>
                    <input
                      type="text"
                      value={vendorForm.subcategory}
                      onChange={(e) =>
                        setVendorForm({ ...vendorForm, subcategory: e.target.value })
                      }
                      placeholder="Ej. Video, Catering Casher..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Descripción breve</label>
                <textarea
                  rows={2}
                  value={vendorForm.description}
                  onChange={(e) => setVendorForm({ ...vendorForm, description: e.target.value })}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">WhatsApp / Teléfono</label>
                  <input
                    type="text"
                    value={vendorForm.phone}
                    onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Email</label>
                  <input
                    type="email"
                    value={vendorForm.email}
                    onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Instagram (@...)</label>
                  <input
                    type="text"
                    value={vendorForm.instagramHandle}
                    onChange={(e) =>
                      setVendorForm({ ...vendorForm, instagramHandle: e.target.value })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Sitio web (https://...)</label>
                  <input
                    type="url"
                    value={vendorForm.websiteUrl}
                    onChange={(e) => setVendorForm({ ...vendorForm, websiteUrl: e.target.value })}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Logo (URL o ruta)</label>
                <input
                  type="text"
                  value={vendorForm.imageUrl}
                  onChange={(e) => setVendorForm({ ...vendorForm, imageUrl: e.target.value })}
                  placeholder="/vendors/logos/..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowVendorModal(false)}
                  className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingVendor}
                  className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  {savingVendor ? 'Guardando...' : 'Guardar proveedor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CLOUD FIRESTORE SYNC MODAL */}
      {showCloudModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-3">
              <h3 className="text-lg font-medium tracking-[-0.02em] text-[#111111]">Nube Firebase</h3>
              <button
                type="button"
                onClick={() => setShowCloudModal(false)}
                className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {cloudStatus && (
              <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-3 py-2 text-xs text-[#111111]">
                {cloudStatus}
              </div>
            )}
            {fbUserEmail ? (
              <div className="space-y-3 rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 text-xs">
                <p>
                  Conectado como <strong>{fbUserEmail}</strong>
                </p>
                {cloudCounts && (
                  <p className="text-[#525550] tabular-nums">
                    {cloudCounts.events} eventos · {cloudCounts.venues} salones ·{' '}
                    {cloudCounts.vendors} proveedores
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleSyncFirestore}
                    disabled={cloudBusy}
                    className="rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323]"
                  >
                    {cloudBusy ? 'Sincronizando...' : 'Sincronizar ahora'}
                  </button>
                  <button
                    type="button"
                    onClick={() => signOut(auth)}
                    className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                  >
                    Desconectar
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleConnectGoogleFirebase}
                disabled={cloudBusy}
                className="w-full rounded-full bg-[#111111] py-2.5 text-xs font-medium text-white hover:bg-[#232323]"
              >
                {cloudBusy ? 'Conectando...' : 'Conectar cuenta Google'}
              </button>
            )}
            {isStrictAdmin && (
              <div className="space-y-2.5 border-t border-[#E4E6E3] pt-3">
                <div>
                  <p className="text-xs font-medium text-[#111111]">Respaldo completo de datos</p>
                  <p className="text-[11px] text-[#525550]">
                    Guardá o restaurá usuarios, contraseñas activadas, eventos, invitados y notas.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadDbBackup}
                    disabled={cloudBusy}
                    className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60"
                  >
                    Descargar respaldo (.json)
                  </button>
                  <label className="cursor-pointer rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]">
                    Restaurar respaldo
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleRestoreDbBackup}
                      disabled={cloudBusy}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* DATOS DEL PERFIL MODAL */}
      {showProfileModal && (
        <ProfileSettingsModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUserUpdated={onUserUpdated}
          onLogout={onLogout}
        />
      )}
      {showVisitModal && (
        <VisitFormModal
          visit={editingVisit}
          defaultDate={visitDefaultDate}
          venues={venues}
          executives={executivesList}
          currentUser={user}
          onClose={() => {
            setShowVisitModal(false);
            setEditingVisit(null);
          }}
          onSaved={loadCalendarAndProposals}
        />
      )}
      {inspectingVisit && (
        <VisitDetailModal
          visit={inspectingVisit}
          canManageVisits={isManagement}
          onClose={() => setInspectingVisit(null)}
          onEditFull={(v) => {
            setInspectingVisit(null);
            setEditingVisit(v);
            setShowVisitModal(true);
          }}
          onSaveVisitNotes={async (visitId, visitNotes) => {
            await handleQuickVisitNotes(visitId, { visitNotes });
          }}
          onMoveToTimeline={handleMoveVisitToTimeline}
          onOpenPrintDay={(d) => {
            setPrintInitialMode('planilla_dia');
            setPrintInitialDate(d);
            setShowPrintModal(true);
          }}
        />
      )}
    </div>

    {inspectingCalEvent && (
      <>
        <div
          className="fixed inset-0 z-40 no-print"
          onClick={() => setInspectingCalEvent(null)}
        />
        <div
          className="fixed z-50 max-h-[calc(100dvh-24px)] overflow-y-auto rounded-md p-[6px] shadow-2xl no-print"
          style={{
            backgroundColor: inspectingCalEvent.event.color,
            top: `${inspectingCalEvent.top}px`,
            left: `${inspectingCalEvent.left}px`,
            width: `${inspectingCalEvent.width}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {inspectingCalEvent.side === 'left' && (
            <span
              className="pointer-events-none absolute -right-1.5 h-3 w-3 rotate-45"
              style={{
                backgroundColor: inspectingCalEvent.event.color,
                top: `${inspectingCalEvent.arrowTop}px`,
              }}
            />
          )}
          {inspectingCalEvent.side === 'right' && (
            <span
              className="pointer-events-none absolute -left-1.5 h-3 w-3 rotate-45"
              style={{
                backgroundColor: inspectingCalEvent.event.color,
                top: `${inspectingCalEvent.arrowTop}px`,
              }}
            />
          )}
          <div className="relative overflow-hidden rounded-[4px] bg-white">
            <div className="flex items-start justify-between gap-2 px-3.5 py-2.5">
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-[#232323] leading-snug break-words">
                  {inspectingCalEvent.event.title}
                </h3>
                <p className="mt-0.5 text-xs font-medium text-[#525550] truncate">
                  - {inspectingCalEvent.event.plannerLabel !== 'Sin asignar'
                    ? inspectingCalEvent.event.plannerLabel
                    : inspectingCalEvent.event.executiveLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingCalEvent(null)}
                className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111] shrink-0"
                aria-label="Cerrar"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="bg-[#EFEFEF] px-3.5 py-2.5 text-xs text-[#4A4C46] space-y-2">
              <div className="space-y-0.5">
                <p className="uppercase tracking-wide text-[#525550]">
                  {inspectingCalEvent.event.typeLabel}
                </p>
                <p className="uppercase tracking-wide text-[#525550]">
                  {inspectingCalEvent.event.venueLabel}
                </p>
              </div>

              <div className="space-y-0.5 tabular-nums">
                <p>
                  Desde:{' '}
                  {inspectingCalEvent.event.startTime
                    ? `${inspectingCalEvent.event.startTime} hs`
                    : 'Todo el día'}
                </p>
                {inspectingCalEvent.event.endTime && (
                  <p>Hasta: {inspectingCalEvent.event.endTime} hs</p>
                )}
              </div>

              <div className="border-t border-dashed border-[#8E928C] pt-2 space-y-0.5 tabular-nums">
                <p>
                  Invitados:{' '}
                  {inspectingCalEvent.event.guestsCount > 0
                    ? inspectingCalEvent.event.guestsCount
                    : 'Por definir'}
                </p>
                <p>Ejecutivo: {inspectingCalEvent.event.executiveLabel}</p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between px-1.5 pt-2 pb-0.5">
            {inspectingCalEvent.event.canOpen ? (
              <button
                type="button"
                onClick={() => {
                  const targetId = inspectingCalEvent.event.eventId;
                  setInspectingCalEvent(null);
                  onOpenEvent(targetId);
                }}
                className="w-full py-0.5 text-left text-[13px] font-medium text-white hover:underline"
              >
                Ver detalles del evento
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setInspectingCalEvent(null)}
                className="w-full py-0.5 text-left text-[13px] font-medium text-white hover:underline"
              >
                Cerrar
              </button>
            )}
          </div>
        </div>
      </>
    )}

    {showPrintModal && (
      <CalendarPrintModal
        initialMode={printInitialMode}
        initialDate={printInitialDate}
        user={user}
        venues={venues}
        events={events}
        visits={visits}
        periodLabel={periodRange.label}
        periodStartIso={periodRange.start}
        periodEndIso={periodRange.end}
        onClose={() => setShowPrintModal(false)}
      />
    )}

    <AssistantPanel
      screenId={section}
      screenLabel={
        section === 'mis_eventos'
          ? 'Mis eventos'
          : section === 'administracion'
          ? isManagement
            ? 'Panel general de eventos'
            : 'Eventos'
          : section === 'calendario'
          ? 'Calendario'
          : section === 'mi_calendario'
          ? 'Mi calendario'
          : section === 'tareas'
          ? 'Tareas'
          : section === 'proveedores'
          ? 'Catálogo de proveedores'
          : section === 'salones'
          ? 'Salones'
          : section === 'ejecutivas'
          ? 'Seguimiento de clientes'
          : section === 'equipo'
          ? 'Equipo y accesos'
          : section === 'sugerencias'
          ? 'Sugerencias de mejoras'
          : 'Portal Arpilar'
      }
      userRole={user.role}
      isPlannerManager={Boolean(user.isPlannerManager)}
    />
    </>
  );
};
