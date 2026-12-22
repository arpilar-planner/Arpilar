import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Wrench } from 'lucide-react';
import { apiFetch, MAINTENANCE_EVENT, setSessionToken } from './lib/api';
import {
  buildAppNavUrl,
  clearAppNavHistory,
  DEFAULT_APP_NAV,
  isPublicInvitePath,
  isValidPortalSection,
  parseAppNav,
  syncAppNavHistory,
  type AppNavState,
} from './lib/appHistory';
import { useStaffRealtime, type StaffWsEvent } from './lib/realtime';
import type {
  EventSummary,
  NotificationItem,
  PlannerUser,
  SuggestionMessage,
  UserSession,
  Vendor,
  Venue,
} from './types';
import type { PortalSectionId } from './components/AdminTeamPortal';
import type { EventTabId } from './components/EventWorkspace';
import type { FolderTabId } from './components/event/VendorsAndOrgTab';
import { MaintenanceScreen } from './components/MaintenanceScreen';
import { OfflineIndicator } from './components/PWAInstallButton';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const PublicInvitationView = lazy(() =>
  import('./components/PublicInvitationView').then((m) => ({ default: m.PublicInvitationView }))
);
const EventWorkspace = lazy(() =>
  import('./components/EventWorkspace').then((m) => ({ default: m.EventWorkspace }))
);
const AdminTeamPortal = lazy(() =>
  import('./components/AdminTeamPortal').then((m) => ({ default: m.AdminTeamPortal }))
);

interface RouteParams {
  publicCode: string | null;
  inviteToken: string | null;
  invitePayloadToken: string | null;
  activationToken: string | null;
}

function extractEventCodeFromPayloadToken(token: string | null): string | null {
  if (!token) return null;
  try {
    const bodyPart = token.trim().split('.')[0];
    if (!bodyPart) return null;
    const base64 = bodyPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded) as { ec?: unknown };
    return typeof parsed.ec === 'string' && parsed.ec.trim() ? parsed.ec.trim() : null;
  } catch {
    return null;
  }
}

function parseUrlParams(): RouteParams {
  if (typeof window === 'undefined') {
    return { publicCode: null, inviteToken: null, invitePayloadToken: null, activationToken: null };
  }
  const url = new URL(window.location.href);
  const invQuery = url.searchParams.get('invitacion');
  const pathMatch = url.pathname.match(
    /^\/(?:confirmacionarpilar|confirmacion|invitacion)\/([^/]+)(?:\/([^/]+))?/i
  );
  const invitePayloadToken = url.searchParams.get('g');
  const publicCode =
    invQuery ||
    (pathMatch ? decodeURIComponent(pathMatch[1]) : null) ||
    extractEventCodeFromPayloadToken(invitePayloadToken);
  const inviteToken =
    url.searchParams.get('inv') || (pathMatch?.[2] ? decodeURIComponent(pathMatch[2]) : null);
  const activationToken = url.searchParams.get('activar') || url.searchParams.get('token');
  return {
    publicCode: publicCode ? publicCode.trim() : null,
    inviteToken: inviteToken ? inviteToken.trim() : null,
    invitePayloadToken: invitePayloadToken ? invitePayloadToken.trim() : null,
    activationToken: activationToken ? activationToken.trim() : null,
  };
}

const ScreenFallback = (
  <div className="flex min-h-screen items-center justify-center bg-white text-sm text-[#525550]">
    Cargando Arpilar Planner...
  </div>
);

export default function App() {
  const [route, setRoute] = useState<RouteParams>(() => parseUrlParams());
  const [bootLoading, setBootLoading] = useState(true);
  const [user, setUser] = useState<UserSession | null>(null);
  const [hasAnyUsers, setHasAnyUsers] = useState(true);
  const [requiresBootstrapSecret, setRequiresBootstrapSecret] = useState(false);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [persistenceBlocked, setPersistenceBlocked] = useState(false);
  const [togglingMaintenance, setTogglingMaintenance] = useState(false);
  const [switchingViewAs, setSwitchingViewAs] = useState(false);

  const [events, setEvents] = useState<EventSummary[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [planners, setPlanners] = useState<PlannerUser[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionMessage[]>([]);
  const [realtimeTick, setRealtimeTick] = useState(0);

  const [navState, setNavState] = useState<AppNavState>(() => parseAppNav());
  const navStateRef = useRef<AppNavState>(navState);
  const lastPortalSectionRef = useRef<PortalSectionId>(navState.section || 'administracion');

  const selectedEventId = navState.eventId;
  const selectedEventTab = navState.tab;
  const selectedOrgFolder = navState.folder;
  const selectedMenuVendorId = navState.menuVendorId;

  useEffect(() => {
    navStateRef.current = navState;
    if (!navState.eventId) {
      lastPortalSectionRef.current = navState.section;
    }
  }, [navState]);

  const updateNav = useCallback(
    (patch: Partial<AppNavState>, mode: 'push' | 'replace' = 'push') => {
      const prev = navStateRef.current;
      const next: AppNavState = { ...prev, ...patch };
      if (next.tab !== 'organizacion') {
        next.folder = 'datos_generales';
        next.menuVendorId = null;
      } else if (next.folder !== 'proveedores') {
        next.menuVendorId = null;
      }
      if (!next.eventId) {
        lastPortalSectionRef.current = next.section;
      }
      navStateRef.current = next;
      syncAppNavHistory(next, mode);
      setNavState(next);
    },
    []
  );

  useEffect(() => {
    const onPop = () => {
      setRoute(parseUrlParams());
      const parsed = parseAppNav();
      if (!parsed.eventId) {
        lastPortalSectionRef.current = parsed.section;
      }
      navStateRef.current = parsed;
      setNavState(parsed);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Load Firebase connectivity check lazily only for authenticated staff users (never on public guest RSVP load)
  useEffect(() => {
    if (!user || user.role === 'couple') return;
    import('./firebase')
      .then(({ testFirestoreConnection }) => testFirestoreConnection())
      .catch(() => {});
  }, [user]);

  const loadAuthenticatedData = useCallback(async (activeUser: UserSession) => {
    const isStaff =
      activeUser.role === 'admin' || activeUser.role === 'planner' || activeUser.role === 'executive';
    const [evRes, venRes, vndRes, notifRes, planRes, sugRes] = await Promise.all([
      apiFetch<EventSummary[]>('/api/events'),
      apiFetch<Venue[]>('/api/venues'),
      apiFetch<Vendor[]>('/api/vendors'),
      apiFetch<NotificationItem[]>('/api/notifications'),
      isStaff ? apiFetch<PlannerUser[]>('/api/team/planners') : Promise.resolve([]),
      isStaff ? apiFetch<SuggestionMessage[]>('/api/suggestions').catch(() => []) : Promise.resolve([]),
    ]);
    setEvents(evRes);
    setVenues(venRes);
    setVendors(vndRes);
    setNotifications(notifRes);
    setPlanners(planRes);
    setSuggestions(sugRes);

    if (activeUser.role === 'couple' && evRes.length > 0) {
      updateNav({ eventId: evRes[0].id }, 'replace');
    } else if (navStateRef.current.eventId) {
      const exists = evRes.some((e) => e.id === navStateRef.current.eventId);
      if (!exists) {
        updateNav(
          {
            eventId: null,
            section: lastPortalSectionRef.current || 'administracion',
            tab: 'resumen',
            folder: 'datos_generales',
            menuVendorId: null,
          },
          'replace'
        );
      }
    }
  }, [updateNav]);

  const refreshNotifications = useCallback(async () => {
    try {
      const notifRes = await apiFetch<NotificationItem[]>('/api/notifications');
      setNotifications(notifRes);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshSuggestions = useCallback(async () => {
    try {
      const list = await apiFetch<SuggestionMessage[]>('/api/suggestions');
      setSuggestions(list);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    await loadAuthenticatedData(user);
  }, [user, loadAuthenticatedData]);

  const forceMaintenanceLockout = useCallback((msg?: string, blocked = false) => {
    setSessionToken(null);
    setUser(null);
    setEvents([]);
    setVenues([]);
    setVendors([]);
    setPlanners([]);
    setNotifications([]);
    setSuggestions([]);
    navStateRef.current = { ...DEFAULT_APP_NAV };
    lastPortalSectionRef.current = 'administracion';
    setNavState({ ...DEFAULT_APP_NAV });
    clearAppNavHistory();
    setMaintenanceMode(true);
    setPersistenceBlocked(blocked);
    if (msg) setMaintenanceMessage(msg);
  }, []);

  useEffect(() => {
    const onMaintenance = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string; persistenceBlocked?: boolean }>).detail;
      forceMaintenanceLockout(detail?.message, Boolean(detail?.persistenceBlocked));
    };
    window.addEventListener(MAINTENANCE_EVENT, onMaintenance);
    return () => window.removeEventListener(MAINTENANCE_EVENT, onMaintenance);
  }, [forceMaintenanceLockout]);

  const handleToggleMaintenance = useCallback(async (nextEnabled: boolean) => {
    setTogglingMaintenance(true);
    try {
      const res = await apiFetch<{ enabled: boolean; message: string }>('/api/admin/maintenance', {
        method: 'PUT',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      setMaintenanceMode(Boolean(res.enabled));
      setMaintenanceMessage(res.message || '');
    } catch {
      // keep current state on failure
    } finally {
      setTogglingMaintenance(false);
    }
  }, []);

  const isStaffUser = Boolean(
    user && (user.role === 'admin' || user.role === 'planner' || user.role === 'executive')
  );

  const handleWsEvent = useCallback(
    (ev: StaffWsEvent) => {
      if (ev.type === 'maintenance_enabled') {
        forceMaintenanceLockout();
        return;
      }
      if (ev.type === 'notification') {
        setNotifications((prev) =>
          prev.some((n) => n.id === ev.notification.id) ? prev : [ev.notification, ...prev].slice(0, 100)
        );
      } else if (ev.type === 'suggestion_message') {
        setSuggestions((prev) =>
          prev.some((m) => m.id === ev.message.id) ? prev : [...prev, ev.message]
        );
      } else if (ev.type === 'visits_updated' || ev.type === 'deals_updated') {
        setRealtimeTick((t) => t + 1);
      }
    },
    [forceMaintenanceLockout]
  );

  useStaffRealtime(isStaffUser, handleWsEvent);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const me = await apiFetch<{
          user: UserSession | null;
          hasAnyUsers: boolean;
          requiresBootstrapSecret?: boolean;
          maintenanceMode?: boolean;
          maintenanceMessage?: string;
        }>('/api/auth/me');
        if (!active) return;
        setHasAnyUsers(me.hasAnyUsers);
        setRequiresBootstrapSecret(Boolean(me.requiresBootstrapSecret));
        setMaintenanceMode(Boolean(me.maintenanceMode));
        setMaintenanceMessage(me.maintenanceMessage || '');
        setPersistenceBlocked(false);
        if (me.user && (!me.maintenanceMode || me.user.role === 'admin' || me.user.impersonatingFromAdmin)) {
          setUser(me.user);
          await loadAuthenticatedData(me.user);
        } else if (me.maintenanceMode) {
          setSessionToken(null);
        }
      } catch {
        // leave unauthenticated
      } finally {
        if (active) setBootLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadAuthenticatedData]);

  const handleAuthenticated = async (loggedUser: UserSession) => {
    setUser(loggedUser);
    setHasAnyUsers(true);
    navStateRef.current = { ...DEFAULT_APP_NAV };
    lastPortalSectionRef.current = 'administracion';
    setNavState({ ...DEFAULT_APP_NAV });
    if (route.activationToken && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('activar');
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
      setRoute((prev) => ({ ...prev, activationToken: null }));
    }
    clearAppNavHistory();
    try {
      await loadAuthenticatedData(loggedUser);
    } catch {
      setSessionToken(null);
      setUser(null);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network/transient errors on logout; local session clears in finally
    } finally {
      setSessionToken(null);
      setUser(null);
      setEvents([]);
      setNotifications([]);
      setSuggestions([]);
      navStateRef.current = { ...DEFAULT_APP_NAV };
      lastPortalSectionRef.current = 'administracion';
      setNavState({ ...DEFAULT_APP_NAV });
      clearAppNavHistory();
    }
  };

  const handleSwitchToPlannerView = useCallback(
    async (plannerIdToView: string, openEventId?: string | null) => {
      setSwitchingViewAs(true);
      try {
        const res = await apiFetch<{ user: UserSession }>('/api/admin/view-as-planner', {
          method: 'POST',
          body: JSON.stringify({ plannerId: plannerIdToView }),
        });
        setUser(res.user);
        await loadAuthenticatedData(res.user);
        if (openEventId) {
          updateNav(
            {
              eventId: openEventId,
              tab: 'resumen',
              folder: 'datos_generales',
              menuVendorId: null,
            },
            'push'
          );
        } else {
          updateNav(
            {
              eventId: null,
              section: 'mis_eventos',
              tab: 'resumen',
              folder: 'datos_generales',
              menuVendorId: null,
            },
            'push'
          );
        }
      } finally {
        setSwitchingViewAs(false);
      }
    },
    [loadAuthenticatedData, updateNav]
  );

  const handleStopViewAsAdmin = useCallback(async () => {
    setSwitchingViewAs(true);
    try {
      const res = await apiFetch<{ user: UserSession }>('/api/admin/stop-view-as', {
        method: 'POST',
      });
      setUser(res.user);
      updateNav(
        {
          eventId: null,
          section: 'equipo',
          tab: 'resumen',
          folder: 'datos_generales',
          menuVendorId: null,
        },
        'push'
      );
      await loadAuthenticatedData(res.user);
    } finally {
      setSwitchingViewAs(false);
    }
  }, [loadAuthenticatedData, updateNav]);

  const handleOpenPublicPreview = useCallback(
    (code: string, inviteToken?: string | null, invitePayloadToken?: string | null) => {
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('invitacion');
        url.searchParams.delete('inv');
        url.searchParams.delete('g');
        url.searchParams.delete('section');
        url.searchParams.delete('event');
        url.searchParams.delete('tab');
        url.searchParams.delete('folder');
        url.searchParams.delete('menu');
        url.pathname = inviteToken
          ? `/confirmacionarpilar/${encodeURIComponent(code)}/${encodeURIComponent(inviteToken)}`
          : `/confirmacionarpilar/${encodeURIComponent(code)}`;
        if (!inviteToken && invitePayloadToken) {
          url.searchParams.set('g', invitePayloadToken);
        }
        window.history.pushState({}, '', url.toString());
      }
      setRoute((prev) => ({
        ...prev,
        publicCode: code,
        inviteToken: inviteToken || null,
        invitePayloadToken: !inviteToken ? invitePayloadToken || null : null,
      }));
    },
    []
  );

  const handleBackToTeamPortal = useCallback(() => {
    updateNav(
      {
        eventId: null,
        section: lastPortalSectionRef.current || 'administracion',
        tab: 'resumen',
        folder: 'datos_generales',
        menuVendorId: null,
      },
      'push'
    );
    refreshAll();
  }, [refreshAll, updateNav]);

  const handleEventUpdated = useCallback((updatedEv: EventSummary) => {
    setEvents((prev) => prev.map((e) => (e.id === updatedEv.id ? updatedEv : e)));
  }, []);

  const handleOpenEvent = useCallback(
    (
      evId: string,
      tab: EventTabId = 'resumen',
      folder: FolderTabId = 'datos_generales',
      menuVendorId: string | null = null
    ) => {
      updateNav({ eventId: evId, tab, folder, menuVendorId }, 'push');
    },
    [updateNav]
  );

  const handlePortalSectionChange = useCallback(
    (sec: PortalSectionId, mode: 'push' | 'replace' = 'push') => {
      updateNav(
        {
          eventId: null,
          section: sec,
          tab: 'resumen',
          folder: 'datos_generales',
          menuVendorId: null,
        },
        mode
      );
    },
    [updateNav]
  );

  const handleEventTabChange = useCallback(
    (tab: EventTabId, folder?: FolderTabId, mode: 'push' | 'replace' = 'push') => {
      const nextFolder: FolderTabId =
        tab === 'organizacion' ? folder ?? navStateRef.current.folder : 'datos_generales';
      updateNav({ tab, folder: nextFolder, menuVendorId: null }, mode);
    },
    [updateNav]
  );

  const handleOrgFolderChange = useCallback(
    (folder: FolderTabId, menuVendorId: string | null = null, mode: 'push' | 'replace' = 'push') => {
      updateNav({ tab: 'organizacion', folder, menuVendorId }, mode);
    },
    [updateNav]
  );

  const handleMenuVendorChange = useCallback(
    (menuVendorId: string | null, mode: 'push' | 'replace' = 'push') => {
      updateNav({ tab: 'organizacion', folder: 'proveedores', menuVendorId }, mode);
    },
    [updateNav]
  );

  const handleExitPublicPreview = () => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('invitacion');
      url.searchParams.delete('inv');
      url.searchParams.delete('g');
      if (isPublicInvitePath(url.pathname)) {
        url.pathname = '/';
      }
      if (user) {
        const nextUrl = new URL(url.toString());
        window.history.pushState({}, '', nextUrl.toString());
        const restoredRel = buildAppNavUrl(navStateRef.current);
        window.history.replaceState({ appNav: navStateRef.current }, '', restoredRel);
      } else {
        window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
    setRoute((prev) => ({ ...prev, publicCode: null, inviteToken: null, invitePayloadToken: null }));
  };

  if (bootLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-sm text-[#525550]">
        Iniciando Arpilar Planner...
      </div>
    );
  }

  // Strict Maintenance Mode Gate: blocks ALL non-admin views including public invitations & RSVP
  if (maintenanceMode && user?.role !== 'admin' && !user?.impersonatingFromAdmin) {
    return (
      <>
        <MaintenanceScreen
          hasAnyUsers={hasAnyUsers}
          requiresBootstrapSecret={requiresBootstrapSecret}
          message={maintenanceMessage}
          persistenceBlocked={persistenceBlocked}
          onAuthenticated={handleAuthenticated}
        />
        <OfflineIndicator />
      </>
    );
  }

  const adminMaintenanceBanner =
    (user?.role === 'admin' || Boolean(user?.impersonatingFromAdmin)) && maintenanceMode ? (
      <div className="no-print sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 border-b border-[#D8C59B] bg-[#FBF6E9] px-3 py-2 sm:px-6 text-xs text-[#6B4E16]">
        <div className="flex items-center gap-2 font-medium">
          <Wrench className="h-3.5 w-3.5 shrink-0 text-[#8A6823]" />
          <span>
            Modo mantenimiento activo — nadie puede acceder ni ver datos (solo administración).
          </span>
        </div>
        {user?.role === 'admin' && (
          <button
            type="button"
            disabled={togglingMaintenance}
            onClick={() => handleToggleMaintenance(false)}
            className="rounded-full bg-[#111111] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition whitespace-nowrap"
          >
            {togglingMaintenance ? 'Actualizando...' : 'Desactivar mantenimiento'}
          </button>
        )}
      </div>
    ) : null;

  const adminViewAsBanner = user?.impersonatingFromAdmin ? (
    <div className="no-print sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 border-b border-[#2D3828] bg-[#1D241A] px-3 py-2 sm:px-6 text-xs text-white">
      <div className="flex items-center gap-2 font-medium">
        <Eye className="h-3.5 w-3.5 shrink-0 text-[#BAC4AE]" />
        <span>
          Viendo panel como planner: <strong>{user.displayName}</strong> (@{user.username})
        </span>
      </div>
      <div className="flex items-center gap-2">
        {selectedEventId && (
          <button
            type="button"
            onClick={handleBackToTeamPortal}
            className="rounded-full border border-white/25 px-3 py-1 text-[11px] font-medium text-white hover:bg-white/10 transition whitespace-nowrap"
          >
            Ver panel de planner
          </button>
        )}
        <button
          type="button"
          disabled={switchingViewAs}
          onClick={handleStopViewAsAdmin}
          className="rounded-full bg-white px-3.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#EAECE8] disabled:opacity-60 transition whitespace-nowrap"
        >
          {switchingViewAs ? 'Volviendo...' : 'Volver a Administración'}
        </button>
      </div>
    </div>
  ) : null;

  // Public Invitation / RSVP Route (accessible without login when NOT in maintenance mode)
  if (route.publicCode) {
    return (
      <Suspense fallback={ScreenFallback}>
        {adminMaintenanceBanner}
        <PublicInvitationView
          code={route.publicCode}
          inviteToken={route.inviteToken}
          invitePayloadToken={route.invitePayloadToken}
          onExitToLogin={handleExitPublicPreview}
        />
        <OfflineIndicator />
      </Suspense>
    );
  }

  const activationSwitchBanner =
    user && route.activationToken ? (
      <div className="no-print sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 border-b border-[#8D987F] bg-[#F1F3EE] px-3 py-2 sm:px-6 text-xs text-[#111111]">
        <span>
          Abriste un enlace de activación de cuenta, pero ya hay una sesión iniciada ({user.displayName}).
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              handleLogout();
            }}
            className="rounded-full bg-[#111111] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#232323] transition whitespace-nowrap"
          >
            Cerrar sesión y activar cuenta
          </button>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.delete('activar');
                url.searchParams.delete('token');
                window.history.replaceState({}, '', url.toString());
              }
              setRoute((prev) => ({ ...prev, activationToken: null }));
            }}
            className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-[11px] font-medium text-[#232323] hover:bg-[#F4F5F4] transition whitespace-nowrap"
          >
            Ignorar
          </button>
        </div>
      </div>
    ) : null;

  if (!user) {
    return (
      <Suspense fallback={ScreenFallback}>
        <AuthScreen
          hasAnyUsers={hasAnyUsers}
          requiresBootstrapSecret={requiresBootstrapSecret}
          initialToken={route.activationToken}
          onAuthenticated={handleAuthenticated}
          onOpenPublicPreview={handleOpenPublicPreview}
        />
        <OfflineIndicator />
      </Suspense>
    );
  }

  // Couple Panel: strictly isolated, opens their assigned event directly
  if (user.role === 'couple') {
    const coupleEventId = selectedEventId || events[0]?.id;
    if (!coupleEventId) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-white p-6 text-center">
          <div className="max-w-md rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-8 space-y-4">
            <h2 className="text-2xl font-medium text-[#111111]">
              Panel de los novios
            </h2>
            <p className="text-sm text-[#525550]">
              Tu cuenta todavía no tiene un evento vinculado. Consultá con tu planner de Arpilar.
            </p>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-full bg-[#111111] px-6 py-2.5 text-xs font-medium text-white transition hover:bg-[#232323]"
            >
              Cerrar sesión
            </button>
          </div>
          <OfflineIndicator />
        </div>
      );
    }

    return (
      <Suspense fallback={ScreenFallback}>
        {activationSwitchBanner}
        <EventWorkspace
          user={user}
          eventId={coupleEventId}
          initialTab={selectedEventTab}
          initialOrgFolder={selectedOrgFolder}
          initialMenuVendorId={selectedMenuVendorId}
          onTabChange={handleEventTabChange}
          onOrgFolderChange={handleOrgFolderChange}
          onMenuVendorChange={handleMenuVendorChange}
          venues={venues}
          vendors={vendors}
          planners={planners}
          notifications={notifications}
          onRefreshNotifications={refreshNotifications}
          onOpenPublicPreview={handleOpenPublicPreview}
          onUserUpdated={(updated) => setUser(updated)}
          onLogout={handleLogout}
        />
        <OfflineIndicator />
      </Suspense>
    );
  }

  // Admin / Planner Panel
  if (selectedEventId) {
    return (
      <Suspense fallback={ScreenFallback}>
        {adminMaintenanceBanner}
        {adminViewAsBanner}
        {activationSwitchBanner}
        <EventWorkspace
          user={user}
          eventId={selectedEventId}
          initialTab={selectedEventTab}
          initialOrgFolder={selectedOrgFolder}
          initialMenuVendorId={selectedMenuVendorId}
          onTabChange={handleEventTabChange}
          onOrgFolderChange={handleOrgFolderChange}
          onMenuVendorChange={handleMenuVendorChange}
          staffEvents={events}
          onSwitchEvent={handleOpenEvent}
          venues={venues}
          vendors={vendors}
          planners={planners}
          notifications={notifications}
          onRefreshNotifications={refreshNotifications}
          suggestions={suggestions}
          onSuggestionAdded={(msg) =>
            setSuggestions((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
          }
          onRefreshSuggestions={refreshSuggestions}
          onBackToTeamPortal={handleBackToTeamPortal}
          onNavigatePortalSection={(sec) => {
            const nextSec = isValidPortalSection(sec) ? sec : 'administracion';
            updateNav(
              {
                eventId: null,
                section: nextSec,
                tab: 'resumen',
                folder: 'datos_generales',
                menuVendorId: null,
              },
              'push'
            );
            refreshAll();
          }}
          realtimeTick={realtimeTick}
          onOpenPublicPreview={handleOpenPublicPreview}
          onUserUpdated={(updated) => setUser(updated)}
          onLogout={handleLogout}
          onEventUpdated={handleEventUpdated}
        />
        <OfflineIndicator />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={ScreenFallback}>
      {adminMaintenanceBanner}
      {adminViewAsBanner}
      {activationSwitchBanner}
      <AdminTeamPortal
        user={user}
        events={events}
        venues={venues}
        vendors={vendors}
        planners={planners}
        notifications={notifications}
        suggestions={suggestions}
        onSuggestionAdded={(msg) =>
          setSuggestions((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
        }
        onRefreshSuggestions={refreshSuggestions}
        realtimeTick={realtimeTick}
        activeSection={navState.section}
        onSectionChange={handlePortalSectionChange}
        onRefreshAll={refreshAll}
        onOpenEvent={handleOpenEvent}
        onUserUpdated={(updated) => setUser(updated)}
        onLogout={handleLogout}
        maintenanceMode={maintenanceMode}
        togglingMaintenance={togglingMaintenance}
        onToggleMaintenance={handleToggleMaintenance}
        onViewAsPlanner={handleSwitchToPlannerView}
        switchingViewAs={switchingViewAs}
      />
      <OfflineIndicator />
    </Suspense>
  );
}
