import type { PortalSectionId } from '../components/AdminTeamPortal';
import type { EventTabId } from '../components/EventWorkspace';
import type { FolderTabId } from '../components/event/VendorsAndOrgTab';

export interface AppNavState {
  section: PortalSectionId;
  eventId: string | null;
  tab: EventTabId;
  folder: FolderTabId;
  menuVendorId: string | null;
}

const VALID_SECTIONS: readonly PortalSectionId[] = [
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

const VALID_TABS: readonly EventTabId[] = [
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

const VALID_FOLDERS: readonly FolderTabId[] = [
  'datos_generales',
  'ceremonia',
  'proveedores',
  'salon',
  'timing',
  'layout',
];

const INTERNAL_PARAMS = ['section', 'event', 'tab', 'folder', 'menu'] as const;

export const DEFAULT_APP_NAV: AppNavState = {
  section: 'administracion',
  eventId: null,
  tab: 'resumen',
  folder: 'datos_generales',
  menuVendorId: null,
};

export function isValidPortalSection(val: string | null | undefined): val is PortalSectionId {
  return Boolean(val && VALID_SECTIONS.includes(val as PortalSectionId));
}

export function isValidEventTab(val: string | null | undefined): val is EventTabId {
  return Boolean(val && VALID_TABS.includes(val as EventTabId));
}

export function isValidFolderTab(val: string | null | undefined): val is FolderTabId {
  return Boolean(val && VALID_FOLDERS.includes(val as FolderTabId));
}

export function isPublicInvitePath(pathname: string): boolean {
  return /^\/(?:confirmacionarpilar|confirmacion|invitacion)(?:\/|$)/i.test(pathname);
}

export function parseAppNav(href?: string): AppNavState {
  if (typeof window === 'undefined' && !href) return { ...DEFAULT_APP_NAV };
  try {
    const url = new URL(href || window.location.href);
    const sectionRaw = url.searchParams.get('section');
    const eventRaw = url.searchParams.get('event')?.trim() || null;
    const tabRaw = url.searchParams.get('tab');
    const folderRaw = url.searchParams.get('folder');
    const menuRaw = url.searchParams.get('menu')?.trim() || null;

    const section = isValidPortalSection(sectionRaw) ? sectionRaw : 'administracion';
    const tab = isValidEventTab(tabRaw) ? tabRaw : 'resumen';
    const folder = isValidFolderTab(folderRaw) ? folderRaw : 'datos_generales';
    const menuVendorId = tab === 'organizacion' && folder === 'proveedores' ? menuRaw : null;

    return {
      section,
      eventId: eventRaw,
      tab,
      folder,
      menuVendorId,
    };
  } catch {
    return { ...DEFAULT_APP_NAV };
  }
}

export function buildAppNavUrl(state: AppNavState, options?: { clearOnly?: boolean }): string {
  const url = new URL(window.location.href);
  for (const key of INTERNAL_PARAMS) {
    url.searchParams.delete(key);
  }

  if (options?.clearOnly) {
    return `${url.pathname}${url.search}${url.hash}`;
  }

  if (isPublicInvitePath(url.pathname)) {
    return `${url.pathname}${url.search}${url.hash}`;
  }

  if (state.eventId) {
    url.searchParams.set('event', state.eventId);
    if (state.tab && state.tab !== 'resumen') {
      url.searchParams.set('tab', state.tab);
    }
    if (state.tab === 'organizacion') {
      if (state.folder && state.folder !== 'datos_generales') {
        url.searchParams.set('folder', state.folder);
      }
      if (state.folder === 'proveedores' && state.menuVendorId) {
        url.searchParams.set('menu', state.menuVendorId);
      }
    }
  } else if (state.section && state.section !== 'administracion') {
    url.searchParams.set('section', state.section);
  }

  return `${url.pathname}${url.search}${url.hash}`;
}

export function syncAppNavHistory(state: AppNavState, mode: 'push' | 'replace' = 'push'): void {
  if (typeof window === 'undefined') return;
  if (isPublicInvitePath(window.location.pathname)) return;
  const nextRel = buildAppNavUrl(state);
  const currentRel = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextRel === currentRel) return;
  if (mode === 'replace') {
    window.history.replaceState(window.history.state, '', nextRel);
  } else {
    window.history.pushState({ appNav: state }, '', nextRel);
  }
}

export function clearAppNavHistory(): void {
  if (typeof window === 'undefined') return;
  const nextRel = buildAppNavUrl(DEFAULT_APP_NAV, { clearOnly: true });
  const currentRel = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextRel === currentRel) return;
  window.history.replaceState(null, '', nextRel);
}
