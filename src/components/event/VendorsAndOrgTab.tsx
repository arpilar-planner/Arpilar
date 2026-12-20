import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  Eye,
  FileText,
  Flower2,
  Folder,
  Footprints,
  Gamepad2,
  Globe,
  Heart,
  Instagram,
  LayoutGrid,
  Lock,
  Mail,
  MessageCircle,
  Music,
  Paperclip,
  PartyPopper,
  Phone,
  Plus,
  Search,
  Shirt,
  Sparkles,
  Trash2,
  Upload,
  Users,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react';
import {
  apiFetch,
  buildWhatsAppLink,
  downloadAuthedFile,
  extractPrimaryTelUri,
  extractVendorWhatsAppNumber,
  fetchAuthedBlobUrl,
  formatDateWithWeekday,
} from '../../lib/api';
import {
  detectCateringMenuVendorKey,
  type CateringMenuModality,
} from '../../data/cateringMenus';
import { CateringMenuView } from './CateringMenuView';
import type {
  CateringSubfolder,
  EventLayoutFile,
  EventLayoutNote,
  EventProductionSheet,
  EventScheduleItem,
  EventSummary,
  EventVendor,
  Guest,
  SeatingTable,
  UserRole,
  Vendor,
  VendorCategory,
} from '../../types';

interface VendorsCatalogTabProps {
  eventId?: string;
  eventName?: string;
  userRole: UserRole;
  canEdit?: boolean;
  vendors: Vendor[];
  onAddedToEvent?: () => Promise<void>;
  headerAction?: React.ReactNode;
}

interface CategoryCoverConfig {
  id: VendorCategory;
  label: string;
  icon: React.ReactNode;
}

const SectorArtwork: React.FC<{ category: VendorCategory; className?: string }> = ({
  category,
  className = 'h-20 w-32',
}) => {
  switch (category) {
    case 'catering':
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <circle cx="68" cy="24.5" r="2.8" stroke="#6F7E60" strokeWidth="1.1" />
          <path
            d="M36 60C36 42.3 50.3 28 68 28C85.7 28 100 42.3 100 60"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <path
            d="M46 51C48.5 41.5 55.5 35.5 64 34"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M22 60H118"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <path
            d="M104 60C107 54 111 50 116 48M109 53C109 49 112 46 115 46"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'barra':
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <path
            d="M49 24H91C91 37.5 81.5 46 70 46C58.5 46 49 37.5 49 24Z"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M52 31.5C58 33 64 30 70 31.5C76 33 82 30 88 31.5"
            stroke="#8D987F"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M70 46V68M58 68H82"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <path
            d="M74 37L88 18"
            stroke="#6F7E60"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M87 20A4.5 4.5 0 1 1 91.5 27"
            stroke="#6F7E60"
            strokeWidth="1.05"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'djs':
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <circle cx="64" cy="44" r="26" stroke="#111111" strokeWidth="1.15" />
          <path
            d="M46 37A19 19 0 0 1 64 25"
            stroke="#8D987F"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M82 51A19 19 0 0 1 64 63"
            stroke="#8D987F"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <circle cx="64" cy="44" r="7.5" stroke="#111111" strokeWidth="1.1" />
          <circle cx="64" cy="44" r="1.8" stroke="#6F7E60" strokeWidth="1.1" />
          <circle cx="101" cy="24" r="3" stroke="#6F7E60" strokeWidth="1.1" />
          <path
            d="M100 27C98 38 94 48 86 55"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'foto_video':
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <rect
            x="38"
            y="28"
            width="64"
            height="40"
            rx="10"
            stroke="#111111"
            strokeWidth="1.15"
          />
          <path
            d="M56 28C57.5 23 60 21 64 21H76C80 21 82.5 23 84 28"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="70" cy="48" r="12.5" stroke="#111111" strokeWidth="1.15" />
          <circle cx="70" cy="48" r="7" stroke="#6F7E60" strokeWidth="1" />
          <circle cx="91" cy="36" r="1.6" fill="#6F7E60" />
        </svg>
      );
    case 'ambientadoras':
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <path
            d="M61 68H79M63 68C61 60 63 52 66 49H74C77 52 79 60 77 68"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M70 49C70 39 69 31 68 26.5"
            stroke="#6F7E60"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <circle cx="68" cy="20" r="6.5" stroke="#111111" strokeWidth="1.15" />
          <path
            d="M65.5 19.5C67 17.5 70 18 70.5 20.2C71 22 68.5 23 67.5 21.5"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M70 49C76 41 82 34 88 28"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M81 36C80 31 83 27 87 28C86 32 84 35 81 36Z"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path
            d="M67 49C60 43 54 38 49 34"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M57 41C55 37 52 34 49 34C50 38 53 41 57 41Z"
            stroke="#6F7E60"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'extras':
    default:
      return (
        <svg viewBox="0 0 140 88" fill="none" className={className} aria-hidden="true">
          <path
            d="M42 68H98"
            stroke="#111111"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <rect
            x="55"
            y="39"
            width="6"
            height="29"
            rx="2"
            stroke="#111111"
            strokeWidth="1.15"
          />
          <path
            d="M58 26C56 29.5 55.5 32.5 58 34.5C60.5 32.5 60 29.5 58 26Z"
            stroke="#6F7E60"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <rect
            x="76"
            y="31"
            width="6"
            height="37"
            rx="2"
            stroke="#111111"
            strokeWidth="1.15"
          />
          <path
            d="M79 18C77 21.5 76.5 24.5 79 26.5C81.5 24.5 81 21.5 79 18Z"
            stroke="#6F7E60"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <path
            d="M42 30V36M39 33H45"
            stroke="#8D987F"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M96 24V30M93 27H99"
            stroke="#8D987F"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </svg>
      );
  }
};

const CATEGORY_COVERS: CategoryCoverConfig[] = [
  {
    id: 'catering',
    label: 'Catering',
    icon: <UtensilsCrossed className="h-3.5 w-3.5" />,
  },
  {
    id: 'barra',
    label: 'Barras exclusivas',
    icon: <Wine className="h-3.5 w-3.5" />,
  },
  {
    id: 'djs',
    label: 'DJs',
    icon: <Music className="h-3.5 w-3.5" />,
  },
  {
    id: 'foto_video',
    label: 'Foto & Video',
    icon: <Camera className="h-3.5 w-3.5" />,
  },
  {
    id: 'ambientadoras',
    label: 'Ambientaciones',
    icon: <Flower2 className="h-3.5 w-3.5" />,
  },
  {
    id: 'extras',
    label: 'Extras',
    icon: <PartyPopper className="h-3.5 w-3.5" />,
  },
];

const EXTRA_SUBCATEGORIES: { name: string; icon: React.ReactNode }[] = [
  { name: 'Cabina de fotos', icon: <Camera className="h-3 w-3" /> },
  { name: 'Cotillón', icon: <PartyPopper className="h-3 w-3" /> },
  { name: 'Juegos', icon: <Gamepad2 className="h-3 w-3" /> },
  { name: 'Traslados', icon: <Car className="h-3 w-3" /> },
  { name: 'Maquillaje y Peinado', icon: <Sparkles className="h-3 w-3" /> },
  { name: 'Vestidos', icon: <Sparkles className="h-3 w-3" /> },
  { name: 'Zapatos', icon: <Footprints className="h-3 w-3" /> },
  { name: 'Trajes y etiqueta', icon: <Shirt className="h-3 w-3" /> },
];

export const VendorsCatalogView: React.FC<VendorsCatalogTabProps> = ({
  eventId,
  eventName,
  userRole,
  canEdit = true,
  vendors,
  onAddedToEvent,
  headerAction,
}) => {
  const canAddToEvent =
    canEdit && Boolean(eventId) && (userRole === 'admin' || userRole === 'planner' || userRole === 'executive');
  const [activeCategory, setActiveCategory] = useState<VendorCategory | null>(null);
  const [extraSub, setExtraSub] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleAssignVendorToEvent = async (v: Vendor) => {
    if (!eventId) return;
    setFeedback('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors`, {
        method: 'POST',
        body: JSON.stringify({
          vendorId: v.id,
          status: 'confirmado',
          plannerConfirmed: true,
        }),
      });
      setFeedback(`"${v.name}" se sumó y confirmó en el evento.`);
      if (onAddedToEvent) await onAddedToEvent();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo vincular el proveedor.');
    }
  };

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const filteredVendors = useMemo(() => {
    if (!trimmedQuery) return vendors;
    return vendors.filter((v) => {
      const hay = `${v.name} ${v.category} ${v.subcategory} ${v.description} ${v.instagramHandle} ${v.email} ${v.phone} ${v.websiteUrl}`.toLowerCase();
      return hay.includes(trimmedQuery);
    });
  }, [vendors, trimmedQuery]);

  const renderCompactCard = (v: Vendor) => {
    const igHandles = (v.instagramHandle || '')
      .split(/\s+/)
      .map((h) => h.trim())
      .filter(Boolean);
    const hasWhatsApp = Boolean(extractVendorWhatsAppNumber(v.phone));
    const telUri = extractPrimaryTelUri(v.phone);

    const hasAnyActions = Boolean(
      v.websiteUrl ||
        igHandles.length > 0 ||
        (v.phone && (hasWhatsApp || telUri)) ||
        v.email ||
        canAddToEvent
    );

    return (
      <article
        key={v.id}
        className="flex flex-col overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] transition-colors duration-150 hover:border-[#C7C1B5]"
      >
        {v.imageUrl && (
          <div className="h-24 w-full overflow-hidden border-b border-[#E4E6E3] bg-white px-3 py-2 flex items-center justify-center">
            <img
              src={v.imageUrl}
              alt={v.name}
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain"
            />
          </div>
        )}

        <div className="flex flex-1 flex-col justify-between p-3.5 gap-2.5">
          <div className="space-y-1">
            <h4 className="text-[13px] font-medium text-[#111111] leading-snug">
              {v.name}
            </h4>
            {(v.phone || v.email) && (
              <div className="space-y-0.5 pt-1 text-[11px] text-[#232323]">
                {v.phone && (
                  <p className="flex items-center gap-1 tabular-nums truncate">
                    <Phone className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                    <span className="truncate">{v.phone}</span>
                  </p>
                )}
                {v.email && (
                  <p className="flex items-center gap-1 min-w-0">
                    <Mail className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                    <a
                      href={`mailto:${v.email}`}
                      className="truncate text-[#232323] hover:text-[#111111] hover:underline"
                    >
                      {v.email}
                    </a>
                  </p>
                )}
              </div>
            )}
          </div>

          {hasAnyActions && (
            <div className="space-y-2 border-t border-[#E4E6E3] pt-2">
              <div className="flex flex-wrap items-center gap-1">
                {v.websiteUrl && (
                  <a
                    href={v.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] whitespace-nowrap"
                  >
                    <Globe className="h-3 w-3 text-[#6F7E60]" />
                    <span>Web</span>
                  </a>
                )}
                {igHandles.map((handle) => {
                  const clean = handle.replace(/^@/, '');
                  const label = handle.startsWith('@') ? handle : `@${handle}`;
                  return (
                    <a
                      key={clean}
                      href={`https://instagram.com/${clean}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] max-w-[130px]"
                      title={label}
                    >
                      <Instagram className="h-3 w-3 shrink-0 text-[#6F7E60]" />
                      <span className="truncate">{label}</span>
                    </a>
                  );
                })}
                {v.phone && hasWhatsApp && (
                  <a
                    href={buildWhatsAppLink(v.phone)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#E5EAE0] whitespace-nowrap"
                  >
                    <MessageCircle className="h-3 w-3 text-[#5A684C]" />
                    <span>WhatsApp</span>
                  </a>
                )}
                {v.phone && !hasWhatsApp && telUri && (
                  <a
                    href={telUri}
                    className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] whitespace-nowrap"
                  >
                    <Phone className="h-3 w-3 text-[#6F7E60]" />
                    <span>Llamar</span>
                  </a>
                )}
                {v.email && (
                  <a
                    href={`mailto:${v.email}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F5F4] whitespace-nowrap"
                  >
                    <Mail className="h-3 w-3 text-[#6F7E60]" />
                    <span>Email</span>
                  </a>
                )}
              </div>

              {canAddToEvent && (
                <button
                  type="button"
                  onClick={() => handleAssignVendorToEvent(v)}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-full bg-[#111111] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#232323] transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>Sumar al evento</span>
                </button>
              )}
            </div>
          )}
        </div>
      </article>
    );
  };

  const isKosherCatering = (v: Vendor): boolean =>
    v.category === 'catering' &&
    (v.id === 'vendor_cat_tibtuna' ||
      v.id === 'vendor_cat_sucathdavid' ||
      /kosher|casher/i.test(`${v.subcategory} ${v.description}`));

  const renderCateringSeparatedGrid = (items: Vendor[]) => {
    const regularCaterings = items.filter((v) => !isKosherCatering(v));
    const kosherCaterings = items.filter((v) => isKosherCatering(v));

    return (
      <div className="space-y-6">
        {regularCaterings.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {regularCaterings.map(renderCompactCard)}
          </div>
        )}

        {kosherCaterings.length > 0 && (
          <div
            className={
              regularCaterings.length > 0
                ? 'border-t border-[#E4E6E3] pt-5 space-y-3'
                : 'space-y-3'
            }
          >
            <div className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[#6F7E60]"
                aria-hidden="true"
              />
              <h4 className="text-sm font-medium text-[#5A684C]">
                Catering Kosher
              </h4>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
              {kosherCaterings.map(renderCompactCard)}
            </div>
          </div>
        )}
      </div>
    );
  };

  const selectedCover = activeCategory
    ? CATEGORY_COVERS.find((c) => c.id === activeCategory) || null
    : null;

  const activeCategoryVendors = useMemo(() => {
    if (!activeCategory) return [];
    return filteredVendors.filter((v) => {
      if (v.category !== activeCategory) return false;
      if (activeCategory === 'extras' && extraSub !== 'all') {
        return v.subcategory.toLowerCase() === extraSub.toLowerCase();
      }
      return true;
    });
  }, [filteredVendors, activeCategory, extraSub]);

  const showCoversOverview = activeCategory === null && trimmedQuery.length === 0;
  const showGlobalSearchResults = activeCategory === null && trimmedQuery.length > 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header + Search + Optional Action */}
      <div className="flex flex-col gap-3 border-b border-[#E4E6E3] pb-3 sm:pb-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-lg sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
          Proveedores
        </h1>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#727570]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar proveedor, @instagram o rubro..."
              className="h-10 w-full rounded-full border border-[#D2D6D0] bg-white pl-10 pr-9 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {headerAction}
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-2.5 text-xs font-medium text-[#111111]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#5A684C]" />
          <span>{feedback}</span>
        </div>
      )}

      {/* VIEW 1: 6 Category Covers ("Carátulas") with Fine-Line Minimalist Drawings */}
      {showCoversOverview && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {CATEGORY_COVERS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setActiveCategory(cat.id);
                setExtraSub('all');
              }}
              className="group overflow-hidden rounded-3xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] text-left transition-colors hover:border-[#8D987F]"
            >
              <div className="flex h-28 sm:h-32 w-full items-center justify-center border-b border-[#E4E6E3] bg-[#F4F5F4]/45">
                <SectorArtwork
                  category={cat.id}
                  className="h-20 w-32 transition-transform duration-200 ease-out group-hover:scale-105"
                />
              </div>
              <div className="px-4 py-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm sm:text-base font-medium text-[#111111] tracking-tight truncate">
                    {cat.label}
                  </h3>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#5A684C] whitespace-nowrap shrink-0 group-hover:underline">
                    <span>Ver</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* VIEW 2: Inside a Selected Category Cover */}
      {selectedCover && (
        <div className="space-y-5">
          {/* Quick Category Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setActiveCategory(null);
                setExtraSub('all');
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#6F7E60]" />
              <span>Todas las carátulas</span>
            </button>

            <div className="flex items-center gap-1 overflow-x-auto rounded-full bg-[#F4F5F4] border border-[#E4E6E3] p-1 max-w-full">
              {CATEGORY_COVERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(c.id);
                    setExtraSub('all');
                  }}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeCategory === c.id
                      ? 'bg-[#111111] text-white shadow-xs'
                      : 'text-[#525550] hover:text-[#111111]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Compact Category Cover Banner */}
          <div className="relative overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] flex items-center gap-4 p-4">
            <div className="flex h-16 w-24 sm:h-20 sm:w-28 shrink-0 items-center justify-center rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-1">
              <SectorArtwork category={selectedCover.id} className="h-full w-full" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-xl sm:text-2xl font-medium text-[#111111] tracking-tight">
                {selectedCover.label}
              </h3>
            </div>
          </div>

          {/* Extras Subcategory Filter Bar */}
          {activeCategory === 'extras' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setExtraSub('all')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  extraSub === 'all'
                    ? 'bg-[#111111] text-white'
                    : 'border border-[#E4E6E3] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                }`}
              >
                Todos
              </button>
              {EXTRA_SUBCATEGORIES.map((sub) => (
                <button
                  key={sub.name}
                  type="button"
                  onClick={() => setExtraSub(sub.name)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    extraSub === sub.name
                      ? 'bg-[#111111] text-white'
                      : 'border border-[#E4E6E3] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                  }`}
                >
                  {sub.icon}
                  <span>{sub.name}</span>
                </button>
              ))}
            </div>
          )}

          {/* Compact Squares Grid inside Category */}
          {activeCategoryVendors.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white p-8 text-center space-y-3">
              <p className="text-sm text-[#525550]">
                No se encontraron proveedores en {selectedCover.label} con el filtro actual.
              </p>
              {trimmedQuery && (
                <button
                  type="button"
                  onClick={() => setActiveCategory(null)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  Buscar "{searchQuery}" en todos los rubros
                </button>
              )}
            </div>
          ) : activeCategory === 'catering' ? (
            renderCateringSeparatedGrid(activeCategoryVendors)
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
              {activeCategoryVendors.map(renderCompactCard)}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: Global Search Results across all categories (when searching from Covers view) */}
      {showGlobalSearchResults && (
        <div className="space-y-6">
          <div className="flex items-center justify-between border-b border-[#E4E6E3] pb-2">
            <p className="text-xs text-[#525550] tabular-nums">
              {filteredVendors.length}{' '}
              {filteredVendors.length === 1 ? 'resultado' : 'resultados'} para "{searchQuery}"
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs font-medium text-[#5A684C] hover:underline"
            >
              Volver a carátulas
            </button>
          </div>

          {filteredVendors.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white p-10 text-center text-sm text-[#525550]">
              No se encontraron proveedores que coincidan con la búsqueda.
            </div>
          ) : (
            CATEGORY_COVERS.map((cat) => {
              const items = filteredVendors.filter((v) => v.category === cat.id);
              if (items.length === 0) return null;
              return (
                <section key={cat.id} className="space-y-3">
                  <div className="border-b border-[#E4E6E3] pb-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory(cat.id);
                        setExtraSub('all');
                      }}
                      className="inline-flex items-center gap-2 text-sm font-medium text-[#111111] hover:text-[#5A684C]"
                    >
                      <span className="text-[#6F7E60]">{cat.icon}</span>
                      <span>{cat.label}</span>
                    </button>
                  </div>
                  {cat.id === 'catering' ? (
                    renderCateringSeparatedGrid(items)
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                      {items.map(renderCompactCard)}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Corporativo',
  cumple_15: 'Cumpleaños de 15',
  cumpleanos: 'Cumpleaños',
  bautismo: 'Bautismo',
  aniversario: 'Aniversario',
  personalizado: 'Personalizado',
};

const MAP_CATALOG_CAT_LABEL: Record<VendorCategory, string> = {
  catering: 'Catering',
  barra: 'Barras exclusivas',
  djs: 'DJs',
  foto_video: 'Foto & Video',
  ambientadoras: 'Ambientaciones',
  extras: 'Extras',
};

const isCateringVendor = (cat: string, vendorCategory?: VendorCategory): boolean =>
  vendorCategory === 'catering' || /catering/i.test(cat || '');

export type FolderTabId = 'datos_generales' | 'ceremonia' | 'proveedores' | 'salon';

interface EventOrganizationTabProps {
  event: EventSummary;
  eventId: string;
  eventName?: string;
  userRole: UserRole;
  canEdit?: boolean;
  eventVendors: EventVendor[];
  catalogVendors: Vendor[];
  guests: Guest[];
  tables: SeatingTable[];
  activeFolder?: FolderTabId;
  onFolderChange?: (
    folder: FolderTabId,
    menuVendorId?: string | null,
    mode?: 'push' | 'replace'
  ) => void;
  activeMenuVendorId?: string | null;
  onMenuVendorChange?: (menuVendorId: string | null, mode?: 'push' | 'replace') => void;
  onEventPatched?: (ev: EventSummary) => void;
  onOpenTab?: (tab: 'invitados' | 'mesas') => void;
  onRefresh: () => Promise<void>;
}

export const EventOrganizationTab: React.FC<EventOrganizationTabProps> = ({
  event,
  eventId,
  userRole,
  canEdit: canEditProp = true,
  eventVendors,
  catalogVendors,
  guests,
  tables,
  activeFolder: activeFolderProp,
  onFolderChange,
  activeMenuVendorId: activeMenuVendorIdProp,
  onMenuVendorChange,
  onEventPatched,
  onOpenTab,
  onRefresh,
}) => {
  const isCouple = userRole === 'couple';
  const canEditStaff =
    canEditProp && (userRole === 'admin' || userRole === 'planner' || userRole === 'executive');
  const canEditOrg =
    canEditProp &&
    (userRole === 'admin' ||
      userRole === 'planner' ||
      userRole === 'executive' ||
      userRole === 'couple');

  const [internalFolder, setInternalFolder] = useState<FolderTabId>('datos_generales');
  const activeFolder = activeFolderProp ?? internalFolder;
  const setActiveFolder = (folder: FolderTabId, menuVendorId: string | null = null) => {
    setInternalFolder(folder);
    setInternalCateringVendorId(menuVendorId);
    onFolderChange?.(folder, menuVendorId, 'push');
  };
  const [orgError, setOrgError] = useState('');
  const [orgFeedback, setOrgFeedback] = useState('');

  // ---------------- SYNCED ORGANIZATION FORM STATE ----------------
  const [orgDraft, setOrgDraft] = useState({
    groomName: event.groomName || event.partner1Name || '',
    groomPhone: event.groomPhone || '',
    groomEmail: event.groomEmail || '',
    brideName: event.brideName || event.partner2Name || '',
    bridePhone: event.bridePhone || '',
    brideEmail: event.brideEmail || '',
    confirmedTime: event.confirmedTime || '',
    confirmedGuests:
      event.confirmedGuests !== null && event.confirmedGuests !== undefined
        ? String(event.confirmedGuests)
        : '',
    eventFormat: (event.eventFormat || '') as '' | 'formal' | 'coctel',
    headTableType: (event.headTableType || '') as '' | 'rectangular' | 'redonda' | 'sin_mesa',
    headTableCapacity:
      event.headTableCapacity !== null && event.headTableCapacity !== undefined
        ? String(event.headTableCapacity)
        : '2',
    ceremonyInVenue: (event.ceremonyInVenue || '') as '' | 'si' | 'no',
    ceremonyType: event.ceremonyType || '',
    ceremonyHasMass: (event.ceremonyHasMass || '') as '' | 'con_misa' | 'sin_misa',
    ceremonyOfficiant: event.ceremonyOfficiant || '',
    ceremonyDuration: event.ceremonyDuration || '',
    ceremonyComments: event.ceremonyComments || '',
    ceremonyLocation: event.ceremonyLocation || '',
    ceremonyBrideEntryTime: event.ceremonyBrideEntryTime || '',
    salonRoundTablesManual:
      event.salonRoundTablesManual !== null && event.salonRoundTablesManual !== undefined
        ? String(event.salonRoundTablesManual)
        : '',
    salonTablesCustomNote: event.salonTablesCustomNote || '',
    vendorsNotes: event.vendorsNotes || '',
    vendorsPlannerNotes: event.vendorsPlannerNotes || '',
  });
  const [savingOrg, setSavingOrg] = useState(false);

  useEffect(() => {
    setOrgDraft({
      groomName: event.groomName || event.partner1Name || '',
      groomPhone: event.groomPhone || '',
      groomEmail: event.groomEmail || '',
      brideName: event.brideName || event.partner2Name || '',
      bridePhone: event.bridePhone || '',
      brideEmail: event.brideEmail || '',
      confirmedTime: event.confirmedTime || '',
      confirmedGuests:
        event.confirmedGuests !== null && event.confirmedGuests !== undefined
          ? String(event.confirmedGuests)
          : '',
      eventFormat: (event.eventFormat || '') as '' | 'formal' | 'coctel',
      headTableType: (event.headTableType || '') as '' | 'rectangular' | 'redonda' | 'sin_mesa',
      headTableCapacity:
        event.headTableCapacity !== null && event.headTableCapacity !== undefined
          ? String(event.headTableCapacity)
          : '2',
      ceremonyInVenue: (event.ceremonyInVenue || '') as '' | 'si' | 'no',
      ceremonyType: event.ceremonyType || '',
      ceremonyHasMass: (event.ceremonyHasMass || '') as '' | 'con_misa' | 'sin_misa',
      ceremonyOfficiant: event.ceremonyOfficiant || '',
      ceremonyDuration: event.ceremonyDuration || '',
      ceremonyComments: event.ceremonyComments || '',
      ceremonyLocation: event.ceremonyLocation || '',
      ceremonyBrideEntryTime: event.ceremonyBrideEntryTime || '',
      salonRoundTablesManual:
        event.salonRoundTablesManual !== null && event.salonRoundTablesManual !== undefined
          ? String(event.salonRoundTablesManual)
          : '',
      salonTablesCustomNote: event.salonTablesCustomNote || '',
      vendorsNotes: event.vendorsNotes || '',
      vendorsPlannerNotes: event.vendorsPlannerNotes || '',
    });
  }, [event]);

  const patchOrganization = async (
    payload: Record<string, unknown>,
    successMsg = 'Cambios guardados.'
  ) => {
    setSavingOrg(true);
    setOrgError('');
    setOrgFeedback('');
    try {
      const res = await apiFetch<{ event: EventSummary }>(`/api/events/${eventId}/organization`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...payload,
          revision: event.revision,
          rowVersion: event.rowVersion ?? event.revision ?? 1,
        }),
      });
      onEventPatched?.(res.event);
      setOrgFeedback(successMsg);
      void loadProduction();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudieron guardar los cambios.');
    } finally {
      setSavingOrg(false);
    }
  };

  // ---------------- PROVEEDORES CATALOG + EVENT VENDORS ----------------
  const [vendorSearch, setVendorSearch] = useState('');
  const [vendorCategory, setVendorCategory] = useState<VendorCategory | null>(null);
  const [extraSub, setExtraSub] = useState<string>('all');
  const [cateringFilter, setCateringFilter] = useState<'all' | 'formal' | 'coctel'>('all');
  const [cateringSubfolders, setCateringSubfolders] = useState<CateringSubfolder[]>([]);
  const cateringSubfoldersRef = useRef<CateringSubfolder[]>(cateringSubfolders);
  useEffect(() => {
    cateringSubfoldersRef.current = cateringSubfolders;
  }, [cateringSubfolders]);
  const [loadingCateringSubfolders, setLoadingCateringSubfolders] = useState(false);
  const [internalCateringVendorId, setInternalCateringVendorId] = useState<string | null>(
    activeMenuVendorIdProp ?? null
  );
  const activeCateringVendorId =
    activeMenuVendorIdProp !== undefined ? activeMenuVendorIdProp : internalCateringVendorId;
  const setActiveCateringVendorId = useCallback(
    (next: string | null, mode: 'push' | 'replace' = 'push') => {
      setInternalCateringVendorId(next);
      onMenuVendorChange?.(next, mode);
    },
    [onMenuVendorChange]
  );
  const activeCateringVendorIdRef = useRef<string | null>(activeCateringVendorId);
  useEffect(() => {
    activeCateringVendorIdRef.current = activeCateringVendorId;
  }, [activeCateringVendorId]);
  const [cateringDraft, setCateringDraft] = useState({
    notes: '',
    receptionStations: '',
    receptionPremium: '',
    receptionComments: '',
    mainCourse: '',
    dessert: '',
    menuComments: '',
    cake: '',
    sweetTable: '',
    partyEnd: '',
  });
  const [savingCateringSubfolder, setSavingCateringSubfolder] = useState(false);
  const [uploadingCateringFiles, setUploadingCateringFiles] = useState(false);
  const [deletingCateringFileId, setDeletingCateringFileId] = useState<string | null>(null);
  const cateringFileInputRef = useRef<HTMLInputElement | null>(null);

  // Modal: + Sumar al evento (catalog or manual)
  const [addModalVendor, setAddModalVendor] = useState<Vendor | null>(null);
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualCategory, setManualCategory] = useState('');
  const [manualName, setManualName] = useState('');
  const [modalNotes, setModalNotes] = useState('');
  const [modalPlannerNotes, setModalPlannerNotes] = useState('');
  const [modalCateringFormat, setModalCateringFormat] = useState<'formal' | 'coctel'>(
    event.eventFormat === 'coctel' ? 'coctel' : 'formal'
  );
  const [addingVendor, setAddingVendor] = useState(false);

  // Editing an added eventVendor's notes/private notes
  const [editingEvVendorId, setEditingEvVendorId] = useState<string | null>(null);
  const [editEvNotes, setEditEvNotes] = useState('');
  const [editEvPlannerNotes, setEditEvPlannerNotes] = useState('');
  const [editEvCateringFormat, setEditEvCateringFormat] = useState<'' | 'formal' | 'coctel'>('');
  const [savingEvVendor, setSavingEvVendor] = useState(false);
  const [togglingVendorId, setTogglingVendorId] = useState<string | null>(null);

  // Inline PDF Preview Modal
  const [previewFile, setPreviewFile] = useState<{
    id: string;
    name: string;
    mimeType: string;
    blobUrl: string;
    apiUrl: string;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewFile?.blobUrl) {
        URL.revokeObjectURL(previewFile.blobUrl);
      }
    };
  }, [previewFile]);

  const handleOpenPreviewFile = async (
    attId: string,
    name: string,
    mimeType: string,
    customApiUrl?: string
  ) => {
    const apiUrl = customApiUrl || `/api/files/${attId}`;
    setOrgError('');
    if (mimeType && !mimeType.includes('pdf') && !mimeType.startsWith('image/')) {
      await downloadAuthedFile(apiUrl, name);
      return;
    }
    setLoadingPreviewId(attId);
    try {
      const blobUrl = await fetchAuthedBlobUrl(apiUrl);
      if (previewFile?.blobUrl) URL.revokeObjectURL(previewFile.blobUrl);
      setPreviewFile({ id: attId, name, mimeType: mimeType || 'application/pdf', blobUrl, apiUrl });
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo abrir el archivo.');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const closePreviewFile = () => {
    if (previewFile?.blobUrl) URL.revokeObjectURL(previewFile.blobUrl);
    setPreviewFile(null);
  };

  // ---------------- SECONDARY OPERATIONAL SECTIONS (Timing, Layout, Producción PDF) ----------------
  const [showOperationalDrawer, setShowOperationalDrawer] = useState(false);
  const [operationalSubTab, setOperationalSubTab] = useState<'timing' | 'layout' | 'salon_pdf'>(
    'timing'
  );

  // Timing state
  const [scheduleItems, setScheduleItems] = useState<EventScheduleItem[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [schedStart, setSchedStart] = useState('19:00');
  const [schedEnd, setSchedEnd] = useState('');
  const [schedTitle, setSchedTitle] = useState('');
  const [schedNotes, setSchedNotes] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Layout state
  const [layoutFiles, setLayoutFiles] = useState<EventLayoutFile[]>([]);
  const [layoutNotes, setLayoutNotes] = useState<EventLayoutNote[]>([]);
  const [loadingLayout, setLoadingLayout] = useState(false);
  const [uploadingLayoutPdf, setUploadingLayoutPdf] = useState(false);
  const [editingLayoutNoteId, setEditingLayoutNoteId] = useState<string | null>(null);
  const [layoutNoteTitle, setLayoutNoteTitle] = useState('');
  const [layoutNoteContent, setLayoutNoteContent] = useState('');
  const [savingLayoutNote, setSavingLayoutNote] = useState(false);

  // Production sheet (Salón, Ambientación, Menú Madero, Bebidas)
  const [production, setProduction] = useState<EventProductionSheet>({
    eventId,
    tablesSummaryOverride: '',
    generalComments: '',
    salonHeadTableType: '',
    salonLinenType: '',
    salonDetails: '',
    salonCenterpieces: '',
    salonComments: '',
    decorLivingIndoor: '',
    decorLivingGallery: '',
    decorLivingOutdoor: '',
    decorDetail: '',
    decorHighTables: '',
    decorComments: '',
    menuReceptionStations: '',
    menuReceptionPremium: '',
    menuReceptionComments: '',
    menuMainCourse: '',
    menuDessert: '',
    menuComments: '',
    menuCake: '',
    menuSweetTable: '',
    menuPartyEnd: '',
    drinksBarOptions: '',
    drinksComments: '',
    updatedByName: '',
    updatedAt: '',
    rowVersion: 0,
  });
  const [loadingProduction, setLoadingProduction] = useState(false);
  const [savingProduction, setSavingProduction] = useState(false);

  const loadSchedule = useCallback(async () => {
    setLoadingSchedule(true);
    try {
      const items = await apiFetch<EventScheduleItem[]>(`/api/events/${eventId}/schedule`);
      setScheduleItems(items);
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo cargar el timing.');
    } finally {
      setLoadingSchedule(false);
    }
  }, [eventId]);

  const loadLayout = useCallback(async () => {
    setLoadingLayout(true);
    try {
      const res = await apiFetch<{ files: EventLayoutFile[]; notes: EventLayoutNote[] }>(
        `/api/events/${eventId}/layout`
      );
      setLayoutFiles(res.files);
      setLayoutNotes(res.notes);
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo cargar el layout del evento.');
    } finally {
      setLoadingLayout(false);
    }
  }, [eventId]);

  const loadProduction = useCallback(async () => {
    setLoadingProduction(true);
    try {
      const data = await apiFetch<EventProductionSheet>(`/api/events/${eventId}/production`);
      setProduction(data);
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudieron cargar los datos.');
    } finally {
      setLoadingProduction(false);
    }
  }, [eventId]);

  const loadCateringSubfolders = useCallback(async () => {
    setLoadingCateringSubfolders(true);
    try {
      const list = await apiFetch<CateringSubfolder[]>(`/api/events/${eventId}/catering-subfolders`);
      setCateringSubfolders(list);
      const curr = activeCateringVendorIdRef.current;
      if (curr && !list.some((s) => s.eventVendorId === curr)) {
        setActiveCateringVendorId(null, 'replace');
      }
    } catch (err) {
      setOrgError(
        err instanceof Error ? err.message : 'No se pudieron cargar las subcarpetas de catering.'
      );
    } finally {
      setLoadingCateringSubfolders(false);
    }
  }, [eventId, setActiveCateringVendorId]);

  useEffect(() => {
    void loadSchedule();
    void loadLayout();
    void loadProduction();
  }, [loadSchedule, loadLayout, loadProduction]);

  useEffect(() => {
    void loadCateringSubfolders();
  }, [loadCateringSubfolders, eventVendors]);

  const handleSaveProduction = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingProduction(true);
    setOrgError('');
    setOrgFeedback('');
    try {
      const saved = await apiFetch<EventProductionSheet>(`/api/events/${eventId}/production`, {
        method: 'PUT',
        body: JSON.stringify(production),
      });
      setProduction(saved);
      setOrgFeedback('Datos guardados correctamente.');
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudieron guardar los datos.');
    } finally {
      setSavingProduction(false);
    }
  };

  // ---------------- LIVE GUEST & TABLE STATS ----------------
  const confirmedGuestsList = useMemo(
    () => guests.filter((g) => g.rsvpStatus === 'confirmed'),
    [guests]
  );

  const guestBreakdown = useMemo(() => {
    const aComer = confirmedGuestsList.filter((g) => g.guestSegment !== 'despues_de_comer');
    return {
      totalList: guests.length,
      totalConfirmed: confirmedGuestsList.length,
      pendingCount: guests.filter((g) => g.rsvpStatus === 'pending').length,
      adultosComer: aComer.filter((g) => g.ageGroup === 'adulto').length,
      adolescentesComer: aComer.filter((g) => g.ageGroup === 'adolescente').length,
      menoresComer: aComer.filter((g) => g.ageGroup === 'menor').length,
      despuesComer: confirmedGuestsList.filter((g) => g.guestSegment === 'despues_de_comer').length,
      aComerTotal: aComer.length,
      seatedConfirmedCount: aComer.filter((g) => Boolean(g.tableId)).length,
    };
  }, [guests, confirmedGuestsList]);

  const roundTablesAutoCount = useMemo(
    () => tables.filter((t) => !/principal/i.test(t.name)).length,
    [tables]
  );

  const effectiveFormat: '' | 'formal' | 'coctel' = orgDraft.eventFormat || event.eventFormat || '';

  const effectiveGuestsCountDisplay = useMemo(() => {
    if (orgDraft.confirmedGuests.trim() !== '') return Number(orgDraft.confirmedGuests) || 0;
    if (guestBreakdown.totalConfirmed > 0) return guestBreakdown.totalConfirmed;
    if (guestBreakdown.totalList > 0) return guestBreakdown.totalList;
    return event.expectedGuests || 0;
  }, [orgDraft.confirmedGuests, guestBreakdown, event.expectedGuests]);

  // ---------------- VENDOR HANDLERS ----------------
  const eventVendorByCatalogId = useMemo(() => {
    const map = new Map<string, EventVendor>();
    eventVendors.forEach((ev) => {
      if (ev.vendorId) map.set(ev.vendorId, ev);
    });
    return map;
  }, [eventVendors]);

  const activeCateringSubfolder = useMemo(
    () =>
      activeCateringVendorId
        ? cateringSubfolders.find((s) => s.eventVendorId === activeCateringVendorId) || null
        : null,
    [activeCateringVendorId, cateringSubfolders]
  );

  const activeCateringMenuVendorKey = useMemo(
    () =>
      activeCateringSubfolder
        ? detectCateringMenuVendorKey(
            activeCateringSubfolder.vendorId,
            activeCateringSubfolder.vendorName
          )
        : null,
    [activeCateringSubfolder]
  );

  const handleAutoSaveCateringMenu = useCallback(
    async (patch: {
      selectedModality?: '' | CateringMenuModality;
      selectedItems?: string[];
    }) => {
      if (!activeCateringVendorId || !canEditStaff) return;
      const currentSub = cateringSubfoldersRef.current.find(
        (s) => s.eventVendorId === activeCateringVendorId
      );
      const saved = await apiFetch<CateringSubfolder>(
        `/api/events/${eventId}/catering-subfolders/${activeCateringVendorId}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            ...patch,
            rowVersion: currentSub?.rowVersion ?? 0,
          }),
        }
      );
      const nextList = cateringSubfoldersRef.current.map((item) =>
        item.eventVendorId === saved.eventVendorId ? saved : item
      );
      cateringSubfoldersRef.current = nextList;
      setCateringSubfolders(nextList);
    },
    [activeCateringVendorId, canEditStaff, eventId]
  );

  useEffect(() => {
    if (!activeCateringSubfolder) return;
    setCateringDraft({
      notes: activeCateringSubfolder.notes || '',
      receptionStations: activeCateringSubfolder.receptionStations || '',
      receptionPremium: activeCateringSubfolder.receptionPremium || '',
      receptionComments: activeCateringSubfolder.receptionComments || '',
      mainCourse: activeCateringSubfolder.mainCourse || '',
      dessert: activeCateringSubfolder.dessert || '',
      menuComments: activeCateringSubfolder.menuComments || '',
      cake: activeCateringSubfolder.cake || '',
      sweetTable: activeCateringSubfolder.sweetTable || '',
      partyEnd: activeCateringSubfolder.partyEnd || '',
    });
  }, [activeCateringSubfolder]);

  const handleSaveCateringSubfolder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeCateringVendorId || !canEditStaff) return;
    setSavingCateringSubfolder(true);
    setOrgError('');
    setOrgFeedback('');
    try {
      const saved = await apiFetch<CateringSubfolder>(
        `/api/events/${eventId}/catering-subfolders/${activeCateringVendorId}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            ...cateringDraft,
            rowVersion: activeCateringSubfolder?.rowVersion ?? 0,
          }),
        }
      );
      setCateringSubfolders((prev) =>
        prev.map((item) => (item.eventVendorId === saved.eventVendorId ? saved : item))
      );
      setOrgFeedback('Subcarpeta de catering guardada correctamente.');
      void loadProduction();
    } catch (err) {
      setOrgError(
        err instanceof Error ? err.message : 'No se pudo guardar la subcarpeta de catering.'
      );
    } finally {
      setSavingCateringSubfolder(false);
    }
  };

  const handleUploadCateringFiles = async (evVendorId: string, fileList: File[]) => {
    if (fileList.length === 0 || !canEditStaff) return;
    setUploadingCateringFiles(true);
    setOrgError('');
    setOrgFeedback('');
    try {
      const fd = new FormData();
      fileList.forEach((f) => fd.append('files', f));
      await apiFetch(`/api/events/${eventId}/catering-subfolders/${evVendorId}/files`, {
        method: 'POST',
        body: fd,
      });
      await loadCateringSubfolders();
      setOrgFeedback('Archivo adjuntado a la subcarpeta.');
    } catch (err) {
      setOrgError(
        err instanceof Error ? err.message : 'No se pudo subir el archivo a la subcarpeta.'
      );
    } finally {
      setUploadingCateringFiles(false);
      if (cateringFileInputRef.current) cateringFileInputRef.current.value = '';
    }
  };

  const handleDeleteCateringFile = async (evVendorId: string, fileId: string) => {
    if (!canEditStaff) return;
    setDeletingCateringFileId(fileId);
    setOrgError('');
    try {
      await apiFetch(
        `/api/events/${eventId}/catering-subfolders/${evVendorId}/files/${fileId}`,
        { method: 'DELETE' }
      );
      await loadCateringSubfolders();
      setOrgFeedback('Archivo eliminado de la subcarpeta.');
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo eliminar el archivo.');
    } finally {
      setDeletingCateringFileId(null);
    }
  };

  const openAddCatalogModal = (vendor: Vendor) => {
    setAddModalVendor(vendor);
    setModalNotes('');
    setModalPlannerNotes('');
    setModalCateringFormat(effectiveFormat === 'coctel' ? 'coctel' : 'formal');
    setOrgError('');
  };

  const handleConfirmAddCatalogVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addModalVendor) return;
    setAddingVendor(true);
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors`, {
        method: 'POST',
        body: JSON.stringify({
          vendorId: addModalVendor.id,
          status: 'confirmado',
          plannerConfirmed: true,
          notes: modalNotes,
          plannerPrivateNotes: modalPlannerNotes,
          cateringFormat: addModalVendor.category === 'catering' ? modalCateringFormat : '',
        }),
      });
      setAddModalVendor(null);
      setModalNotes('');
      setModalPlannerNotes('');
      setOrgFeedback(`"${addModalVendor.name}" se sumó y confirmó en el evento.`);
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo sumar el proveedor.');
    } finally {
      setAddingVendor(false);
    }
  };

  const handleConfirmAddManualVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCategory.trim() || !manualName.trim()) {
      setOrgError('Completá el rubro y el nombre del proveedor.');
      return;
    }
    setAddingVendor(true);
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors`, {
        method: 'POST',
        body: JSON.stringify({
          category: manualCategory.trim(),
          name: manualName.trim(),
          status: 'confirmado',
          plannerConfirmed: true,
          notes: modalNotes,
          plannerPrivateNotes: modalPlannerNotes,
          cateringFormat: isCateringVendor(manualCategory) ? modalCateringFormat : '',
        }),
      });
      setShowManualModal(false);
      setManualCategory('');
      setManualName('');
      setModalNotes('');
      setModalPlannerNotes('');
      setOrgFeedback('Proveedor manual contratado y confirmado en el evento.');
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo sumar el proveedor.');
    } finally {
      setAddingVendor(false);
    }
  };

  const handleToggleCoupleLike = async (ev: EventVendor) => {
    if (!canEditOrg) return;
    setTogglingVendorId(ev.id);
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors/${ev.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          coupleLiked: !ev.coupleLiked,
          rowVersion: ev.rowVersion ?? 1,
        }),
      });
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo actualizar la preferencia.');
    } finally {
      setTogglingVendorId(null);
    }
  };

  const handleStartEditEvVendor = (ev: EventVendor) => {
    setEditingEvVendorId(ev.id);
    setEditEvNotes(ev.notes || '');
    setEditEvPlannerNotes(ev.plannerPrivateNotes || '');
    setEditEvCateringFormat(ev.cateringFormat || '');
    setOrgError('');
  };

  const handleSaveEvVendorDetails = async (evVendorId: string) => {
    if (!canEditStaff) return;
    setSavingEvVendor(true);
    setOrgError('');
    try {
      const targetEv = eventVendors.find((item) => item.id === evVendorId);
      await apiFetch(`/api/events/${eventId}/vendors/${evVendorId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          notes: editEvNotes,
          plannerPrivateNotes: editEvPlannerNotes,
          cateringFormat: editEvCateringFormat,
          rowVersion: targetEv?.rowVersion ?? 1,
        }),
      });
      setEditingEvVendorId(null);
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo guardar el proveedor.');
    } finally {
      setSavingEvVendor(false);
    }
  };

  const handleRemoveEventVendor = async (evVendorId: string) => {
    if (!canEditStaff) return;
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors/${evVendorId}`, { method: 'DELETE' });
      if (editingEvVendorId === evVendorId) setEditingEvVendorId(null);
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo quitar el proveedor.');
    }
  };

  const handleDeleteVendorFile = async (evVendorId: string, fileId: string) => {
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/vendors/${evVendorId}/files/${fileId}`, {
        method: 'DELETE',
      });
      await onRefresh();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo eliminar el archivo.');
    }
  };

  // Schedule handlers
  const resetScheduleForm = () => {
    setEditingScheduleId(null);
    setSchedStart('19:00');
    setSchedEnd('');
    setSchedTitle('');
    setSchedNotes('');
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    setOrgError('');
    try {
      if (editingScheduleId) {
        const currentSched = scheduleItems.find((s) => s.id === editingScheduleId);
        await apiFetch(`/api/events/${eventId}/schedule/${editingScheduleId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            startTime: schedStart,
            endTime: schedEnd,
            title: schedTitle,
            responsible: '',
            notes: schedNotes,
            rowVersion: currentSched?.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch(`/api/events/${eventId}/schedule`, {
          method: 'POST',
          body: JSON.stringify({
            startTime: schedStart,
            endTime: schedEnd,
            title: schedTitle,
            responsible: '',
            notes: schedNotes,
          }),
        });
      }
      resetScheduleForm();
      await loadSchedule();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo guardar el horario.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleEditSchedule = (item: EventScheduleItem) => {
    setEditingScheduleId(item.id);
    setSchedStart(item.startTime);
    setSchedEnd(item.endTime || '');
    setSchedTitle(item.title);
    setSchedNotes(item.notes || '');
    setOrgError('');
  };

  const handleDeleteSchedule = async (itemId: string) => {
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/schedule/${itemId}`, { method: 'DELETE' });
      if (editingScheduleId === itemId) resetScheduleForm();
      await loadSchedule();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo eliminar el horario.');
    }
  };

  // Layout handlers
  const resetLayoutNoteForm = () => {
    setEditingLayoutNoteId(null);
    setLayoutNoteTitle('');
    setLayoutNoteContent('');
  };

  const handleUploadLayoutFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return;
    setUploadingLayoutPdf(true);
    setOrgError('');
    try {
      const fd = new FormData();
      fileList.forEach((f) => fd.append('files', f));
      await apiFetch(`/api/events/${eventId}/layout/files`, { method: 'POST', body: fd });
      await loadLayout();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudieron subir los PDFs.');
    } finally {
      setUploadingLayoutPdf(false);
    }
  };

  const handleDeleteLayoutFile = async (fileId: string) => {
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/layout/files/${fileId}`, { method: 'DELETE' });
      await loadLayout();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo eliminar el PDF.');
    }
  };

  const handleSaveLayoutNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!layoutNoteContent.trim()) return;
    setSavingLayoutNote(true);
    setOrgError('');
    try {
      if (editingLayoutNoteId) {
        const currentNote = layoutNotes.find((n) => n.id === editingLayoutNoteId);
        await apiFetch(`/api/events/${eventId}/layout/notes/${editingLayoutNoteId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: layoutNoteTitle,
            content: layoutNoteContent,
            rowVersion: currentNote?.rowVersion ?? 1,
          }),
        });
      } else {
        await apiFetch(`/api/events/${eventId}/layout/notes`, {
          method: 'POST',
          body: JSON.stringify({ title: layoutNoteTitle, content: layoutNoteContent }),
        });
      }
      resetLayoutNoteForm();
      await loadLayout();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo guardar la anotación.');
    } finally {
      setSavingLayoutNote(false);
    }
  };

  const handleEditLayoutNote = (note: EventLayoutNote) => {
    setEditingLayoutNoteId(note.id);
    setLayoutNoteTitle(note.title || '');
    setLayoutNoteContent(note.content);
    setOrgError('');
  };

  const handleDeleteLayoutNote = async (noteId: string) => {
    setOrgError('');
    try {
      await apiFetch(`/api/events/${eventId}/layout/notes/${noteId}`, { method: 'DELETE' });
      if (editingLayoutNoteId === noteId) resetLayoutNoteForm();
      await loadLayout();
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'No se pudo eliminar la anotación.');
    }
  };

  // ---------------- CATALOG FILTERING FOR PROVEEDORES ----------------
  const trimmedSearch = vendorSearch.trim().toLowerCase();
  const filteredCatalogVendors = useMemo(() => {
    return catalogVendors.filter((v) => {
      if (trimmedSearch) {
        const hay = `${v.name} ${v.category} ${v.subcategory} ${v.description} ${v.instagramHandle} ${v.email} ${v.phone}`.toLowerCase();
        if (!hay.includes(trimmedSearch)) return false;
      }
      if (vendorCategory && v.category !== vendorCategory) return false;
      if (vendorCategory === 'extras' && extraSub !== 'all') {
        if (v.subcategory.toLowerCase() !== extraSub.toLowerCase()) return false;
      }
      if (v.category === 'catering' && cateringFilter !== 'all') {
        const linked = eventVendorByCatalogId.get(v.id);
        if (linked?.cateringFormat && linked.cateringFormat !== cateringFilter) return false;
      }
      return true;
    });
  }, [catalogVendors, trimmedSearch, vendorCategory, extraSub, cateringFilter, eventVendorByCatalogId]);

  const isKosherCatering = (v: Vendor): boolean =>
    v.category === 'catering' &&
    (v.id === 'vendor_cat_tibtuna' ||
      v.id === 'vendor_cat_sucathdavid' ||
      /kosher|casher/i.test(`${v.subcategory} ${v.description}`));

  // ---------------- RENDER CATALOG VENDOR CARD (inside Carpeta -> Proveedores) ----------------
  const renderOrgCatalogCard = (v: Vendor) => {
    const linked = eventVendorByCatalogId.get(v.id);
    const isAdded = Boolean(linked);
    const isLiked = Boolean(linked?.coupleLiked);
    const attachments = linked?.attachments || [];
    const igHandles = (v.instagramHandle || '').split(/\s+/).map((h) => h.trim()).filter(Boolean);
    const hasWhatsApp = Boolean(extractVendorWhatsAppNumber(v.phone));

    return (
      <article
        key={v.id}
        className={`relative flex flex-col overflow-hidden rounded-2xl border transition-colors duration-150 ${
          isAdded
            ? 'border-[#5A684C] bg-[#F1F3EE] ring-1 ring-[#6F7E60]/50 shadow-xs'
            : 'border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] hover:border-[#C7C1B5]'
        }`}
      >
        {isAdded && (
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            {isLiked && (
              <span
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/95 border border-[#E5C6C3] text-[#B54B45] shadow-xs"
                title="Me gusta de los novios"
              >
                <Heart className="h-3 w-3 fill-current" />
              </span>
            )}
            <span
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#5A684C] text-white shadow-xs"
              title="Confirmado en el evento"
            >
              <Check className="h-3.5 w-3.5" />
            </span>
          </div>
        )}

        {v.imageUrl && (
          <div className="relative h-24 w-full overflow-hidden border-b border-[#E4E6E3] bg-white px-3 py-2 flex items-center justify-center">
            <img
              src={v.imageUrl}
              alt={v.name}
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain"
            />
          </div>
        )}

        <div className="flex flex-1 flex-col justify-between p-3.5 gap-2.5">
          <div className="space-y-1">
            <div
              className={`flex items-start justify-between gap-2 ${
                !v.imageUrl && isAdded ? (isLiked ? 'pr-14' : 'pr-8') : ''
              }`}
            >
              <h4 className="text-[13px] font-medium text-[#111111] leading-snug">{v.name}</h4>
              {isAdded && (
                <span className="shrink-0 rounded-full border border-[#8D987F] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5A684C]">
                  Confirmado
                </span>
              )}
            </div>

            {v.category === 'catering' && (linked?.cateringFormat || effectiveFormat) && (
              <p className="text-[10.5px] font-medium text-[#5A684C]">
                Formato:{' '}
                {(linked?.cateringFormat || effectiveFormat) === 'coctel' ? 'Cocktail' : 'Formal'}
              </p>
            )}

            {(v.phone || v.email) && (
              <div className="space-y-0.5 pt-0.5 text-[11px] text-[#232323]">
                {v.phone && (
                  <p className="flex items-center gap-1 tabular-nums truncate">
                    <Phone className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                    <span className="truncate">{v.phone}</span>
                  </p>
                )}
                {v.email && (
                  <p className="flex items-center gap-1 min-w-0">
                    <Mail className="h-2.5 w-2.5 shrink-0 text-[#727570]" />
                    <span className="truncate">{v.email}</span>
                  </p>
                )}
              </div>
            )}

            {linked?.notes && (
              <p className="mt-1.5 rounded-lg bg-white/90 border border-[#E4E6E3] px-2 py-1 text-[11px] text-[#232323] line-clamp-2">
                {linked.notes}
              </p>
            )}
            {!isCouple && linked?.plannerPrivateNotes && (
              <p className="rounded-lg bg-[#FDF9EE] border border-[#E6DFC5] px-2 py-1 text-[10.5px] text-[#5C4E22] line-clamp-2">
                Privado: {linked.plannerPrivateNotes}
              </p>
            )}
          </div>

          <div className="space-y-2 border-t border-[#E4E6E3] pt-2">
            {/* Links */}
            {(v.websiteUrl || igHandles.length > 0 || (v.phone && hasWhatsApp)) && (
              <div className="flex flex-wrap items-center gap-1">
                {v.websiteUrl && (
                  <a
                    href={v.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#111111] hover:bg-[#F4F5F4]"
                  >
                    <Globe className="h-2.5 w-2.5 text-[#6F7E60]" />
                    <span>Web</span>
                  </a>
                )}
                {igHandles.slice(0, 1).map((handle) => {
                  const clean = handle.replace(/^@/, '');
                  return (
                    <a
                      key={clean}
                      href={`https://instagram.com/${clean}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#111111] hover:bg-[#F4F5F4] max-w-[110px]"
                    >
                      <Instagram className="h-2.5 w-2.5 shrink-0 text-[#6F7E60]" />
                      <span className="truncate">@{clean}</span>
                    </a>
                  );
                })}
                {v.phone && hasWhatsApp && (
                  <a
                    href={buildWhatsAppLink(v.phone)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2 py-0.5 text-[10.5px] font-medium text-[#111111] hover:bg-[#E5EAE0]"
                  >
                    <MessageCircle className="h-2.5 w-2.5 text-[#5A684C]" />
                    <span>WA</span>
                  </a>
                )}
              </div>
            )}

            {/* Attachments on added vendor */}
            {linked && attachments.length > 0 && (
              <div className="space-y-1">
                {attachments.map((att) => (
                  <button
                    key={att.id}
                    type="button"
                    disabled={loadingPreviewId === att.id}
                    onClick={() => handleOpenPreviewFile(att.id, att.originalName, att.mimeType)}
                    className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-[#D2D6D0] bg-white px-2 py-1 text-left text-[10.5px] font-medium text-[#111111] hover:border-[#6F7E60] hover:bg-[#F4F5F4]"
                    title="Ver propuesta PDF"
                  >
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <Eye className="h-3 w-3 shrink-0 text-[#6F7E60]" />
                      <span className="truncate">{att.originalName}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-[#525550]">Ver</span>
                  </button>
                ))}
              </div>
            )}

            {/* Action buttons */}
            {!linked ? (
              canEditStaff && (
                <button
                  type="button"
                  onClick={() => openAddCatalogModal(v)}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-full bg-[#111111] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#232323] transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>Sumar al evento</span>
                </button>
              )
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={!canEditOrg || togglingVendorId === linked.id}
                  onClick={() => handleToggleCoupleLike(linked)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    isLiked
                      ? 'border-[#D99B96] bg-[#FDF2F1] text-[#8F3D38]'
                      : 'border-[#D2D6D0] bg-white text-[#525550] hover:text-[#111111]'
                  }`}
                  title={isLiked ? 'Quitar preferencia' : 'Dar me gusta (preferencia de novios)'}
                >
                  <Heart className={`h-3 w-3 ${isLiked ? 'fill-current' : ''}`} />
                  <span>{isLiked ? 'Preferido' : 'Me gusta'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  };

  // ---------------- RENDER HEAD TABLE SELECTOR (SYNCED IN DATOS GENERALES & SALÓN) ----------------
  const renderHeadTableSelector = (compact = false) => {
    const typeOptions: { id: 'rectangular' | 'redonda' | 'sin_mesa'; label: string; range?: string }[] = [
      { id: 'rectangular', label: 'Mesa principal rectangular', range: '2 a 24 personas' },
      { id: 'redonda', label: 'Mesa principal redonda', range: '2 a 12 personas' },
      { id: 'sin_mesa', label: 'Sin mesa principal' },
    ];
    const maxCap = orgDraft.headTableType === 'rectangular' ? 24 : 12;
    const capChoices = Array.from({ length: maxCap - 1 }, (_, idx) => idx + 2);

    return (
      <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {typeOptions.map((opt) => {
            const active = orgDraft.headTableType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={!canEditOrg || savingOrg}
                onClick={() => {
                  const nextType = opt.id;
                  const nextCap =
                    nextType === 'sin_mesa'
                      ? null
                      : Math.min(
                          nextType === 'rectangular' ? 24 : 12,
                          Math.max(2, Number(orgDraft.headTableCapacity) || 2)
                        );
                  setOrgDraft((d) => ({
                    ...d,
                    headTableType: nextType,
                    headTableCapacity: nextCap !== null ? String(nextCap) : '',
                  }));
                  void patchOrganization(
                    { headTableType: nextType, headTableCapacity: nextCap },
                    'Mesa principal actualizada.'
                  );
                }}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-[#6F7E60] bg-[#F1F3EE] text-[#111111]'
                    : 'border-[#E4E6E3] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                } disabled:opacity-60`}
              >
                <p className="text-xs font-medium text-[#111111]">{opt.label}</p>
                {opt.range && <p className="mt-0.5 text-[10.5px] text-[#525550]">{opt.range}</p>}
              </button>
            );
          })}
        </div>

        {(orgDraft.headTableType === 'rectangular' || orgDraft.headTableType === 'redonda') && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/60 px-3.5 py-2.5">
            <label className="text-xs font-medium text-[#232323]">
              Cantidad de personas en mesa principal:
            </label>
            <select
              value={orgDraft.headTableCapacity || '2'}
              disabled={!canEditOrg || savingOrg}
              onChange={(e) => {
                const cap = Number(e.target.value);
                setOrgDraft((d) => ({ ...d, headTableCapacity: String(cap) }));
                void patchOrganization(
                  { headTableType: orgDraft.headTableType, headTableCapacity: cap },
                  'Capacidad de mesa principal actualizada.'
                );
              }}
              className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none disabled:opacity-60"
            >
              {capChoices.map((n) => (
                <option key={n} value={n}>
                  {n} personas
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    );
  };

  // ---------------- MAIN RENDER ----------------
  const folderTabs: { id: FolderTabId; label: string; badge?: string }[] = [
    { id: 'datos_generales', label: 'Datos generales' },
    { id: 'ceremonia', label: 'Ceremonia' },
    { id: 'proveedores', label: 'Proveedores', badge: String(eventVendors.length) },
    { id: 'salon', label: 'Salón' },
  ];

  const eventTypeDisplay =
    event.eventType === 'personalizado' && event.customEventType?.trim()
      ? event.customEventType.trim()
      : EVENT_TYPE_LABELS[event.eventType] || 'Evento';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Carpeta de organización
        </h2>
      </div>

      {/* 4 Folder tabs ("Carpetitas") + nested "Menú" subfolder beside Proveedores */}
      <div className="flex items-end gap-1 sm:gap-2 overflow-x-auto border-b border-[#E4E6E3]">
        {folderTabs.map((tab) => {
          const isProveedoresTab = tab.id === 'proveedores';
          const active =
            activeFolder === tab.id && !(isProveedoresTab && activeCateringVendorId !== null);
          return (
            <React.Fragment key={tab.id}>
              <button
                type="button"
                onClick={() => {
                  setActiveFolder(tab.id, null);
                }}
                className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-t-xl sm:rounded-t-2xl border px-3 py-2 sm:px-4 sm:py-2.5 text-xs font-medium transition -mb-px whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#8D987F] border-b-[#FFFFFF] bg-white text-[#111111]'
                    : 'border-transparent bg-[#F4F5F4]/80 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]'
                }`}
              >
                <Folder className={`h-3.5 w-3.5 ${active ? 'text-[#6F7E60]' : 'text-[#5A684C]'}`} />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span className="text-[11px] text-[#525550] tabular-nums">({tab.badge})</span>
                )}
              </button>

              {isProveedoresTab &&
                cateringSubfolders.map((sub) => {
                  const subActive =
                    activeFolder === 'proveedores' && activeCateringVendorId === sub.eventVendorId;
                  const subLabel =
                    cateringSubfolders.length === 1 ? 'Menú' : `Menú · ${sub.vendorName}`;
                  return (
                    <button
                      key={sub.eventVendorId}
                      type="button"
                      title={
                        !isCouple && !sub.plannerConfirmed
                          ? `Oculta para los novios hasta confirmar ${sub.vendorName}`
                          : `Menú · ${sub.vendorName}`
                      }
                      onClick={() => {
                        setActiveFolder('proveedores', sub.eventVendorId);
                      }}
                      className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-t-xl sm:rounded-t-2xl border px-3 py-2 sm:px-4 sm:py-2.5 text-xs font-medium transition -mb-px whitespace-nowrap shrink-0 ${
                        subActive
                          ? 'border-[#8D987F] border-b-[#FFFFFF] bg-white text-[#111111]'
                          : sub.plannerConfirmed
                          ? 'border-transparent bg-[#F4F5F4]/80 text-[#5A684C] hover:bg-[#F4F5F4] hover:text-[#111111]'
                          : 'border-transparent bg-[#FDF9EE] text-[#5C4E22] hover:bg-[#F7F1DD]'
                      }`}
                    >
                      {sub.plannerConfirmed ? (
                        <UtensilsCrossed className="h-3.5 w-3.5" />
                      ) : (
                        <Lock className="h-3.5 w-3.5" />
                      )}
                      <span>{subLabel}</span>
                    </button>
                  );
                })}
            </React.Fragment>
          );
        })}
      </div>

      {orgError && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs font-medium text-[#8F3D38]">
          {orgError}
        </div>
      )}
      {orgFeedback && (
        <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-3 text-xs font-medium text-[#111111]">
          {orgFeedback}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 1. DATOS GENERALES                                                    */}
      {/* ===================================================================== */}
      {activeFolder === 'datos_generales' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void patchOrganization(
              {
                groomName: orgDraft.groomName,
                groomPhone: orgDraft.groomPhone,
                groomEmail: orgDraft.groomEmail,
                brideName: orgDraft.brideName,
                bridePhone: orgDraft.bridePhone,
                brideEmail: orgDraft.brideEmail,
                confirmedTime: orgDraft.confirmedTime,
                confirmedGuests:
                  orgDraft.confirmedGuests.trim() === '' ? null : Number(orgDraft.confirmedGuests),
                eventFormat: orgDraft.eventFormat,
              },
              'Datos generales guardados.'
            );
          }}
          className="space-y-5"
        >
          {/* DATOS FIJOS (sin fecha de cierre) */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] pb-3">
              <div>
                <h3 className="text-sm sm:text-base font-medium text-[#111111]">Datos fijos</h3>
                <p className="text-xs text-[#525550]">
                  Información principal del evento y datos de contacto de los novios.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F5F4] border border-[#E4E6E3] px-2.5 py-1 text-[11px] font-medium text-[#525550]">
                <Lock className="h-3 w-3 text-[#6F7E60]" />
                <span>Ficha fija</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/70 px-3.5 py-2.5">
                <p className="text-[11px] text-[#525550]">Tipo de evento</p>
                <p className="mt-0.5 text-sm font-medium text-[#111111]">{eventTypeDisplay}</p>
              </div>
              <div className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/70 px-3.5 py-2.5">
                <p className="text-[11px] text-[#525550]">Fecha del evento</p>
                <p className="mt-0.5 text-sm font-medium text-[#111111] capitalize">
                  {event.startAt ? formatDateWithWeekday(event.startAt) : 'Por definir'}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/70 px-3.5 py-2.5">
                <p className="text-[11px] text-[#525550]">Salón</p>
                <p className="mt-0.5 text-sm font-medium text-[#111111]">
                  {event.venueName || 'Sin definir'}
                  {event.venueArea ? ` · ${event.venueArea}` : ''}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/70 px-3.5 py-2.5">
                <p className="text-[11px] text-[#525550]">Planner asignada</p>
                <p className="mt-0.5 text-sm font-medium text-[#111111]">
                  {event.plannerName || 'Sin asignar'}
                </p>
              </div>
            </div>

            {/* Novio / Novia contacto */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              <div className="rounded-xl border border-[#E4E6E3] bg-white p-3.5 space-y-3">
                <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                  Datos del novio / pareja 1
                </p>
                <div>
                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                    Nombre y apellido del novio
                  </label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.groomName}
                    onChange={(e) => setOrgDraft((d) => ({ ...d, groomName: e.target.value }))}
                    placeholder="Nombre y apellido"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Teléfono del novio
                    </label>
                    <input
                      type="text"
                      disabled={!canEditOrg}
                      value={orgDraft.groomPhone}
                      onChange={(e) => setOrgDraft((d) => ({ ...d, groomPhone: e.target.value }))}
                      placeholder="Ej. +54 9 11..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Mail del novio
                    </label>
                    <input
                      type="email"
                      disabled={!canEditOrg}
                      value={orgDraft.groomEmail}
                      onChange={(e) => setOrgDraft((d) => ({ ...d, groomEmail: e.target.value }))}
                      placeholder="correo@ejemplo.com"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E4E6E3] bg-white p-3.5 space-y-3">
                <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                  Datos de la novia / pareja 2
                </p>
                <div>
                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                    Nombre y apellido de la novia
                  </label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.brideName}
                    onChange={(e) => setOrgDraft((d) => ({ ...d, brideName: e.target.value }))}
                    placeholder="Nombre y apellido"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Teléfono de la novia
                    </label>
                    <input
                      type="text"
                      disabled={!canEditOrg}
                      value={orgDraft.bridePhone}
                      onChange={(e) => setOrgDraft((d) => ({ ...d, bridePhone: e.target.value }))}
                      placeholder="Ej. +54 9 11..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Mail de la novia
                    </label>
                    <input
                      type="email"
                      disabled={!canEditOrg}
                      value={orgDraft.brideEmail}
                      onChange={(e) => setOrgDraft((d) => ({ ...d, brideEmail: e.target.value }))}
                      placeholder="correo@ejemplo.com"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* DATOS A CONFIRMAR + FORMATO */}
          <section className="rounded-2xl border border-[#D8DDD3] bg-[#F8F9F6] p-4 sm:p-6 space-y-4">
            <div className="border-b border-[#E4E6E3] pb-3">
              <h3 className="text-sm sm:text-base font-medium text-[#111111]">Datos a confirmar</h3>
              <p className="text-xs text-[#525550]">
                Definiciones operativas sincronizadas con Resumen y Salón.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Horario confirmado del evento
                </label>
                <input
                  type="text"
                  disabled={!canEditOrg}
                  value={orgDraft.confirmedTime}
                  onChange={(e) => setOrgDraft((d) => ({ ...d, confirmedTime: e.target.value }))}
                  placeholder={
                    event.startAt?.includes('T')
                      ? `Propuesta: ${event.startAt.split('T')[1].slice(0, 5)} hs`
                      : 'Ej. 20:00 a 04:30 hs'
                  }
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#232323]">
                    Cantidad de invitados
                  </label>
                  {canEditOrg && guestBreakdown.totalConfirmed > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOrgDraft((d) => ({
                          ...d,
                          confirmedGuests: String(guestBreakdown.totalConfirmed),
                        }))
                      }
                      className="text-[10.5px] font-medium text-[#5A684C] hover:underline"
                    >
                      Usar confirmados ({guestBreakdown.totalConfirmed})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  disabled={!canEditOrg}
                  value={orgDraft.confirmedGuests}
                  onChange={(e) => setOrgDraft((d) => ({ ...d, confirmedGuests: e.target.value }))}
                  placeholder={String(effectiveGuestsCountDisplay)}
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] tabular-nums focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                />
                <p className="mt-1 text-[10.5px] text-[#525550] tabular-nums">
                  En lista: {guestBreakdown.totalConfirmed} confirmados / {guestBreakdown.totalList}{' '}
                  cargados
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Formato del evento
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'formal', label: 'Formal' },
                      { id: 'coctel', label: 'Cocktail' },
                    ] as const
                  ).map((opt) => {
                    const active = orgDraft.eventFormat === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEditOrg}
                        onClick={() => setOrgDraft((d) => ({ ...d, eventFormat: opt.id }))}
                        className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'border-[#6F7E60] bg-[#111111] text-white'
                            : 'border-[#D2D6D0] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                        } disabled:opacity-60`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* MESA PRINCIPAL VINCULADA A SALÓN */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-medium text-[#111111]">Mesa principal</h3>
                <p className="text-xs text-[#525550]">
                  Vinculada automáticamente con la sección de Salón.
                </p>
              </div>
            </div>
            {renderHeadTableSelector(true)}
          </section>

          {canEditOrg && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingOrg}
                className="rounded-full bg-[#111111] px-6 py-2.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
              >
                {savingOrg ? 'Guardando...' : 'Guardar datos generales'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* ===================================================================== */}
      {/* 2. CEREMONIA                                                          */}
      {/* ===================================================================== */}
      {activeFolder === 'ceremonia' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void patchOrganization(
              {
                ceremonyInVenue: orgDraft.ceremonyInVenue,
                ceremonyType: orgDraft.ceremonyType,
                ceremonyHasMass: orgDraft.ceremonyHasMass,
                ceremonyOfficiant: orgDraft.ceremonyOfficiant,
                ceremonyDuration: orgDraft.ceremonyDuration,
                ceremonyComments: orgDraft.ceremonyComments,
                ceremonyLocation: orgDraft.ceremonyLocation,
                ceremonyBrideEntryTime: orgDraft.ceremonyBrideEntryTime,
              },
              'Información de ceremonia guardada.'
            );
          }}
          className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-5"
        >
          <div className="border-b border-[#E4E6E3] pb-3">
            <h3 className="text-sm sm:text-base font-medium text-[#111111]">Ceremonia</h3>
            <p className="mt-0.5 text-xs text-[#525550]">
              Definí cómo y dónde se realizará la ceremonia del evento.
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs sm:text-sm font-medium text-[#111111]">
              ¿La ceremonia se realiza en el salón?
            </p>
            <div className="grid grid-cols-2 gap-3 max-w-sm">
              {(
                [
                  { id: 'si', label: 'Sí, en el salón' },
                  { id: 'no', label: 'No, fuera del salón' },
                ] as const
              ).map((opt) => {
                const active = orgDraft.ceremonyInVenue === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEditOrg}
                    onClick={() =>
                      setOrgDraft((d) => ({
                        ...d,
                        ceremonyInVenue: opt.id,
                      }))
                    }
                    className={`rounded-xl border px-4 py-2.5 text-xs font-medium transition ${
                      active
                        ? 'border-[#6F7E60] bg-[#111111] text-white'
                        : 'border-[#D2D6D0] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                    } disabled:opacity-60`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {orgDraft.ceremonyInVenue === 'si' && (
            <div className="space-y-4 rounded-2xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-4 sm:p-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Tipo de ceremonia
                  </label>
                  <select
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyType}
                    onChange={(e) =>
                      setOrgDraft((d) => ({
                        ...d,
                        ceremonyType: e.target.value,
                        ceremonyHasMass: e.target.value === 'religiosa' ? d.ceremonyHasMass : '',
                      }))
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  >
                    <option value="">Seleccionar tipo...</option>
                    <option value="religiosa">Religiosa</option>
                    <option value="simbolica">Simbólica</option>
                    <option value="otras">Otras</option>
                  </select>
                </div>

                {orgDraft.ceremonyType === 'religiosa' && (
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Modalidad religiosa
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'con_misa', label: 'Con misa' },
                          { id: 'sin_misa', label: 'Sin misa' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!canEditOrg}
                          onClick={() => setOrgDraft((d) => ({ ...d, ceremonyHasMass: opt.id }))}
                          className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                            orgDraft.ceremonyHasMass === opt.id
                              ? 'border-[#6F7E60] bg-[#111111] text-white'
                              : 'border-[#D2D6D0] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Oficiante</label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyOfficiant}
                    onChange={(e) =>
                      setOrgDraft((d) => ({ ...d, ceremonyOfficiant: e.target.value }))
                    }
                    placeholder="Ej. Padre Juan, celebrante, familiar..."
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Duración</label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyDuration}
                    onChange={(e) =>
                      setOrgDraft((d) => ({ ...d, ceremonyDuration: e.target.value }))
                    }
                    placeholder="Ej. 30 minutos"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Comentarios de la ceremonia
                </label>
                <textarea
                  rows={4}
                  disabled={!canEditOrg}
                  value={orgDraft.ceremonyComments}
                  onChange={(e) =>
                    setOrgDraft((d) => ({ ...d, ceremonyComments: e.target.value }))
                  }
                  placeholder="Armado de sillas, música de ingreso, cortejo, lluvia, micrófonos..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                />
              </div>
            </div>
          )}

          {orgDraft.ceremonyInVenue === 'no' && (
            <div className="space-y-4 rounded-2xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-4 sm:p-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Tipo de ceremonia
                  </label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyType}
                    onChange={(e) => setOrgDraft((d) => ({ ...d, ceremonyType: e.target.value }))}
                    placeholder="Ej. Iglesia, Civil, Parroquia..."
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    Lugar donde se realiza
                  </label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyLocation}
                    onChange={(e) =>
                      setOrgDraft((d) => ({ ...d, ceremonyLocation: e.target.value }))
                    }
                    placeholder="Ej. Parroquia Nuestra Señora del Pilar"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">
                    ¿A qué hora entra la novia?
                  </label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyBrideEntryTime}
                    onChange={(e) =>
                      setOrgDraft((d) => ({ ...d, ceremonyBrideEntryTime: e.target.value }))
                    }
                    placeholder="Ej. 18:30 hs"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1">Duración</label>
                  <input
                    type="text"
                    disabled={!canEditOrg}
                    value={orgDraft.ceremonyDuration}
                    onChange={(e) =>
                      setOrgDraft((d) => ({ ...d, ceremonyDuration: e.target.value }))
                    }
                    placeholder="Ej. 45 minutos"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Comentarios</label>
                <textarea
                  rows={4}
                  disabled={!canEditOrg}
                  value={orgDraft.ceremonyComments}
                  onChange={(e) =>
                    setOrgDraft((d) => ({ ...d, ceremonyComments: e.target.value }))
                  }
                  placeholder="Traslados, coordinación de llegada al salón, fotos..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                />
              </div>
            </div>
          )}

          {canEditOrg && orgDraft.ceremonyInVenue && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingOrg}
                className="rounded-full bg-[#111111] px-6 py-2.5 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
              >
                {savingOrg ? 'Guardando...' : 'Guardar ceremonia'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* ===================================================================== */}
      {/* 3. PROVEEDORES (estilo catálogo + sumar al evento + Madero + notas)   */}
      {/* ===================================================================== */}
      {activeFolder === 'proveedores' && (
        <div className="space-y-6">
          {/* SUBCARPETA MENÚ (oculta para novios hasta confirmar contratación) */}
          {activeCateringSubfolder ? (
            <form
              onSubmit={handleSaveCateringSubfolder}
              className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4E6E3] pb-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-medium text-[#111111]">
                      Menú · {activeCateringSubfolder.vendorName}
                    </h3>
                    {activeCateringSubfolder.cateringFormat && (
                      <span className="rounded-full border border-[#D2D6D0] bg-[#F4F5F4] px-2.5 py-0.5 text-[10.5px] font-medium text-[#232323]">
                        {activeCateringSubfolder.cateringFormat === 'coctel' ? 'Cocktail' : 'Formal'}
                      </span>
                    )}
                    {isCouple ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#8D987F] bg-[#F1F3EE] px-2.5 py-0.5 text-[10.5px] font-medium text-[#5A684C]">
                        <Eye className="h-3 w-3" />
                        <span>Solo lectura</span>
                      </span>
                    ) : activeCateringSubfolder.plannerConfirmed ? (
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
                      ? 'Detalle gastronómico y archivos del catering confirmado para tu evento.'
                      : activeCateringSubfolder.plannerConfirmed
                      ? 'Contratación confirmada. Los novios pueden consultar este contenido en modo lectura.'
                      : 'Podés cargar y editar toda la información ahora. Los novios la verán cuando confirmes la contratación.'}
                  </p>
                </div>

                {canEditStaff && !activeCateringMenuVendorKey && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={savingCateringSubfolder || loadingCateringSubfolders}
                      className="rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                    >
                      {savingCateringSubfolder ? 'Guardando...' : 'Guardar cambios'}
                    </button>
                  </div>
                )}
              </div>

              {/* PDF MENÚ (ARCHIVOS ADJUNTOS DE LA SUBCARPETA) */}
              <div className="space-y-3 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Paperclip className="h-3.5 w-3.5 text-[#5A684C]" />
                    <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                      PDF menú ({activeCateringSubfolder.files.length})
                    </p>
                  </div>
                  {canEditStaff && (
                    <div>
                      <input
                        ref={cateringFileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const selected = Array.from(e.target.files || []);
                          if (selected.length > 0) {
                            void handleUploadCateringFiles(
                              activeCateringSubfolder.eventVendorId,
                              selected
                            );
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingCateringFiles}
                        onClick={() => cateringFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:border-[#6F7E60] disabled:opacity-60 transition"
                      >
                        <Upload className="h-3.5 w-3.5 text-[#6F7E60]" />
                        <span>{uploadingCateringFiles ? 'Subiendo...' : 'Adjuntar archivo'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {activeCateringSubfolder.files.length === 0 ? (
                  <p className="text-xs text-[#727570]">
                    {canEditStaff
                      ? 'Todavía no hay archivos adjuntos (PDF, JPG, PNG o WebP hasta 10 MB).'
                      : 'No hay archivos adjuntos.'}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {activeCateringSubfolder.files.map((file) => {
                      const fileApiUrl = `/api/events/${eventId}/catering-subfolders/${activeCateringSubfolder.eventVendorId}/files/${file.id}`;
                      return (
                        <li
                          key={file.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-white px-3 py-2"
                        >
                          <button
                            type="button"
                            disabled={loadingPreviewId === file.id}
                            onClick={() =>
                              void handleOpenPreviewFile(
                                file.id,
                                file.originalName,
                                file.mimeType,
                                fileApiUrl
                              )
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium text-[#111111] hover:text-[#5A684C]"
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#6F7E60]" />
                            <span className="truncate">{file.originalName}</span>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void handleOpenPreviewFile(
                                  file.id,
                                  file.originalName,
                                  file.mimeType,
                                  fileApiUrl
                                )
                              }
                              className="rounded-full border border-[#D2D6D0] px-2.5 py-1 text-[11px] font-medium text-[#232323] hover:bg-[#F4F5F4]"
                            >
                              Ver
                            </button>
                            {canEditStaff && (
                              <button
                                type="button"
                                disabled={deletingCateringFileId === file.id}
                                onClick={() =>
                                  void handleDeleteCateringFile(
                                    activeCateringSubfolder.eventVendorId,
                                    file.id
                                  )
                                }
                                className="rounded-full p-1 text-[#727570] hover:bg-[#FDF2F1] hover:text-[#8F3D38] disabled:opacity-50"
                                aria-label="Eliminar archivo"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* MENÚ INTERACTIVO CON MODALIDAD Y CHECKBOXES (Madero / Meet / Pepi Gourmet) */}
              {activeCateringMenuVendorKey && (
                <CateringMenuView
                  vendorKey={activeCateringMenuVendorKey}
                  vendorName={activeCateringSubfolder.vendorName}
                  selectedModality={
                    activeCateringSubfolder.selectedModality ||
                    (activeCateringSubfolder.cateringFormat === 'coctel'
                      ? 'cocktail'
                      : activeCateringSubfolder.cateringFormat === 'formal'
                      ? 'formal'
                      : '')
                  }
                  selectedItems={activeCateringSubfolder.selectedItems || []}
                  canEdit={canEditStaff}
                  onAutoSave={handleAutoSaveCateringMenu}
                />
              )}

              {/* CONTENIDO DEL MENÚ Y NOTAS (solo para caterings sin menú estructurado) */}
              {!activeCateringMenuVendorKey && (canEditStaff ? (
                <div className="space-y-5">
                  <div className="space-y-3">
                    <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                      Recepción
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Estaciones incluidas
                      </label>
                      <textarea
                        rows={3}
                        value={cateringDraft.receptionStations}
                        onChange={(e) =>
                          setCateringDraft((p) => ({ ...p, receptionStations: e.target.value }))
                        }
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Islas Premium / Opcionales
                      </label>
                      <textarea
                        rows={2}
                        value={cateringDraft.receptionPremium}
                        onChange={(e) =>
                          setCateringDraft((p) => ({ ...p, receptionPremium: e.target.value }))
                        }
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Comentarios de recepción
                      </label>
                      <textarea
                        rows={2}
                        value={cateringDraft.receptionComments}
                        onChange={(e) =>
                          setCateringDraft((p) => ({ ...p, receptionComments: e.target.value }))
                        }
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-[#E4E6E3] pt-4">
                    <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                      Menú principal
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">
                          Plato Principal
                        </label>
                        <textarea
                          rows={3}
                          value={cateringDraft.mainCourse}
                          onChange={(e) =>
                            setCateringDraft((p) => ({ ...p, mainCourse: e.target.value }))
                          }
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">
                          Postre
                        </label>
                        <textarea
                          rows={3}
                          value={cateringDraft.dessert}
                          onChange={(e) =>
                            setCateringDraft((p) => ({ ...p, dessert: e.target.value }))
                          }
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Comentarios del menú (cambios, novios, menores, dietas especiales)
                      </label>
                      <textarea
                        rows={3}
                        value={cateringDraft.menuComments}
                        onChange={(e) =>
                          setCateringDraft((p) => ({ ...p, menuComments: e.target.value }))
                        }
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-[#E4E6E3] pt-4">
                    <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                      Otros
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[#232323] mb-1">
                        Torta principal
                      </label>
                      <input
                        type="text"
                        value={cateringDraft.cake}
                        onChange={(e) =>
                          setCateringDraft((p) => ({ ...p, cake: e.target.value }))
                        }
                        className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">
                          Mesa dulce
                        </label>
                        <textarea
                          rows={2}
                          value={cateringDraft.sweetTable}
                          onChange={(e) =>
                            setCateringDraft((p) => ({ ...p, sweetTable: e.target.value }))
                          }
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#232323] mb-1">
                          Final de fiesta
                        </label>
                        <textarea
                          rows={2}
                          value={cateringDraft.partyEnd}
                          onChange={(e) =>
                            setCateringDraft((p) => ({ ...p, partyEnd: e.target.value }))
                          }
                          className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-[#E4E6E3] pt-4">
                    <label className="block text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                      Notas generales del catering
                    </label>
                    <textarea
                      rows={3}
                      value={cateringDraft.notes}
                      onChange={(e) =>
                        setCateringDraft((p) => ({ ...p, notes: e.target.value }))
                      }
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  {[
                    {
                      section: 'Recepción',
                      items: [
                        { label: 'Estaciones incluidas', value: activeCateringSubfolder.receptionStations },
                        { label: 'Islas Premium / Opcionales', value: activeCateringSubfolder.receptionPremium },
                        { label: 'Comentarios de recepción', value: activeCateringSubfolder.receptionComments },
                      ],
                    },
                    {
                      section: 'Menú principal',
                      items: [
                        { label: 'Plato Principal', value: activeCateringSubfolder.mainCourse },
                        { label: 'Postre', value: activeCateringSubfolder.dessert },
                        { label: 'Comentarios del menú', value: activeCateringSubfolder.menuComments },
                      ],
                    },
                    {
                      section: 'Otros',
                      items: [
                        { label: 'Torta principal', value: activeCateringSubfolder.cake },
                        { label: 'Mesa dulce', value: activeCateringSubfolder.sweetTable },
                        { label: 'Final de fiesta', value: activeCateringSubfolder.partyEnd },
                      ],
                    },
                    {
                      section: 'Notas',
                      items: [{ label: 'Notas del catering', value: activeCateringSubfolder.notes }],
                    },
                  ].map((group) => {
                    const filled = group.items.filter((i) => i.value.trim());
                    if (filled.length === 0) return null;
                    return (
                      <div key={group.section} className="space-y-2.5 border-t border-[#E4E6E3] pt-4 first:border-t-0 first:pt-0">
                        <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
                          {group.section}
                        </p>
                        <div className="space-y-2">
                          {filled.map((item) => (
                            <div
                              key={item.label}
                              className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/40 px-3.5 py-2.5"
                            >
                              <p className="text-[11px] font-medium text-[#525550]">{item.label}</p>
                              <p className="mt-0.5 text-xs text-[#111111] whitespace-pre-wrap leading-relaxed">
                                {item.value}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {![
                    activeCateringSubfolder.receptionStations,
                    activeCateringSubfolder.receptionPremium,
                    activeCateringSubfolder.receptionComments,
                    activeCateringSubfolder.mainCourse,
                    activeCateringSubfolder.dessert,
                    activeCateringSubfolder.menuComments,
                    activeCateringSubfolder.cake,
                    activeCateringSubfolder.sweetTable,
                    activeCateringSubfolder.partyEnd,
                    activeCateringSubfolder.notes,
                  ].some((v) => v.trim()) && (
                    <p className="text-xs text-[#727570]">
                      Todavía no hay detalles cargados en esta subcarpeta.
                    </p>
                  )}
                </div>
              ))}
            </form>
          ) : (
            <>
              {/* Top search + Manual Add */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative w-full sm:w-80">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#727570]" />
                  <input
                    type="text"
                    value={vendorSearch}
                    onChange={(e) => setVendorSearch(e.target.value)}
                    placeholder="Buscar proveedor del catálogo..."
                    className="h-10 w-full rounded-full border border-[#D2D6D0] bg-white pl-10 pr-9 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                  />
                  {vendorSearch && (
                    <button
                      type="button"
                      onClick={() => setVendorSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
                      aria-label="Limpiar"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {canEditStaff && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowManualModal(true);
                      setManualCategory('');
                      setManualName('');
                      setModalNotes('');
                      setModalPlannerNotes('');
                      setModalCateringFormat(effectiveFormat === 'coctel' ? 'coctel' : 'formal');
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#6F7E60]" />
                    <span>Sumar proveedor manual</span>
                  </button>
                )}
              </div>

              {/* Catálogo visual por carátulas (mismo formato que la sección general de Proveedores) */}
              {vendorCategory === null && trimmedSearch.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {CATEGORY_COVERS.map((cat) => {
                    const countInCat = eventVendors.filter((ev) => {
                      const catMatch = catalogVendors.find((cv) => cv.id === ev.vendorId)?.category;
                      if (catMatch) return catMatch === cat.id;
                      return ev.category.toLowerCase().includes(cat.label.toLowerCase().slice(0, 5));
                    }).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setVendorCategory(cat.id);
                          setExtraSub('all');
                        }}
                        className="group overflow-hidden rounded-3xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] text-left transition-colors hover:border-[#8D987F]"
                      >
                        <div className="flex h-28 w-full items-center justify-center border-b border-[#E4E6E3] bg-[#F4F5F4]/45">
                          <SectorArtwork
                            category={cat.id}
                            className="h-20 w-32 transition-transform duration-200 ease-out group-hover:scale-105"
                          />
                        </div>
                        <div className="px-4 py-3.5 flex items-center justify-between gap-2">
                          <h3 className="text-sm sm:text-base font-medium text-[#111111] tracking-tight truncate">
                            {cat.label}
                          </h3>
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5A684C] whitespace-nowrap shrink-0">
                            {countInCat > 0 && (
                              <span className="rounded-full bg-[#F1F3EE] border border-[#8D987F] px-2 py-0.5 tabular-nums">
                                {countInCat} {countInCat === 1 ? 'contratado' : 'contratados'}
                              </span>
                            )}
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setVendorCategory(null);
                        setExtraSub('all');
                        setVendorSearch('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 text-[#6F7E60]" />
                      <span>Todas las carátulas</span>
                    </button>

                    <div className="flex items-center gap-1 overflow-x-auto rounded-full bg-[#F4F5F4] border border-[#E4E6E3] p-1 max-w-full">
                      {CATEGORY_COVERS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setVendorCategory(c.id);
                            setExtraSub('all');
                          }}
                          className={`rounded-full px-3 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                            vendorCategory === c.id
                              ? 'bg-[#111111] text-white'
                              : 'text-[#525550] hover:text-[#111111]'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Catering Formal vs Cocktail filter */}
                  {vendorCategory === 'catering' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/60 px-3.5 py-2.5">
                      <span className="text-xs text-[#525550]">
                        Formato de evento actual:{' '}
                        <strong className="text-[#111111]">
                          {effectiveFormat === 'coctel'
                            ? 'Cocktail'
                            : effectiveFormat === 'formal'
                            ? 'Formal'
                            : 'Sin definir'}
                        </strong>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'all', label: 'Todos' },
                            { id: 'formal', label: 'Propuestas Formal' },
                            { id: 'coctel', label: 'Propuestas Cocktail' },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setCateringFilter(f.id)}
                            className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                              cateringFilter === f.id
                                ? 'bg-[#111111] text-white'
                                : 'bg-white border border-[#D2D6D0] text-[#232323]'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {vendorCategory === 'extras' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExtraSub('all')}
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          extraSub === 'all'
                            ? 'bg-[#111111] text-white'
                            : 'border border-[#E4E6E3] bg-white text-[#232323]'
                        }`}
                      >
                        Todos
                      </button>
                      {EXTRA_SUBCATEGORIES.map((sub) => (
                        <button
                          key={sub.name}
                          type="button"
                          onClick={() => setExtraSub(sub.name)}
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                            extraSub === sub.name
                              ? 'bg-[#111111] text-white'
                              : 'border border-[#E4E6E3] bg-white text-[#232323]'
                          }`}
                        >
                          {sub.icon}
                          <span>{sub.name}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredCatalogVendors.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[#D2D6D0] bg-white p-8 text-center text-xs text-[#525550]">
                      No se encontraron proveedores para este filtro.
                    </div>
                  ) : vendorCategory === 'catering' ? (
                    <div className="space-y-5">
                      {filteredCatalogVendors.filter((v) => !isKosherCatering(v)).length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                          {filteredCatalogVendors
                            .filter((v) => !isKosherCatering(v))
                            .map(renderOrgCatalogCard)}
                        </div>
                      )}
                      {filteredCatalogVendors.filter(isKosherCatering).length > 0 && (
                        <div className="border-t border-[#E4E6E3] pt-4 space-y-3">
                          <h4 className="text-sm font-medium text-[#5A684C]">Catering Kosher</h4>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                            {filteredCatalogVendors
                              .filter(isKosherCatering)
                              .map(renderOrgCatalogCard)}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                      {filteredCatalogVendors.map(renderOrgCatalogCard)}
                    </div>
                  )}
                </div>
              )}

              {/* PROVEEDORES CONTRATADOS EN EL EVENTO (gestión detallada, propuestas PDF, me gusta, confirmación definitiva) */}
              <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] bg-[#F4F5F4]/55 px-4 py-3.5 sm:px-6">
                  <div>
                    <h3 className="text-sm sm:text-base font-medium text-[#111111]">
                      Proveedores contratados en el evento ({eventVendors.length})
                    </h3>
                    <p className="text-[11px] text-[#525550]">
                      Adjuntá propuestas en PDF, indicá preferencias con el corazón y confirmá los proveedores definitivos.
                    </p>
                  </div>
                </div>

                {eventVendors.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#525550]">
                    Todavía no hay proveedores contratados en el evento. Elegí desde las carátulas usando «+ Sumar al evento».
                  </div>
                ) : (
                  <ul className="divide-y divide-[#E4E6E3]">
                    {eventVendors.map((item) => {
                      const attachments = item.attachments || [];
                      const isEditing = editingEvVendorId === item.id;
                      const isCatering = isCateringVendor(item.category);
                      return (
                        <li
                          key={item.id}
                          className={`p-4 sm:px-6 space-y-3 transition ${
                            item.plannerConfirmed ? 'bg-[#F1F3EE]/70' : 'bg-white'
                          }`}
                        >
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-medium text-[#5A684C]">{item.category}</span>
                                <span className="text-[#727570]">·</span>
                                <span className="font-medium text-[#111111]">{item.name}</span>
                                {isCatering && item.cateringFormat && (
                                  <span className="rounded-full border border-[#D2D6D0] bg-[#F4F5F4] px-2.5 py-0.5 text-[11px] font-medium text-[#232323]">
                                    {item.cateringFormat === 'coctel' ? 'Cocktail' : 'Formal'}
                                  </span>
                                )}
                                {item.plannerConfirmed && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#5A684C] px-2.5 py-0.5 text-[11px] font-medium text-white">
                                    <Check className="h-3 w-3" />
                                    <span>Confirmado</span>
                                  </span>
                                )}
                                {item.coupleLiked && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#D99B96] bg-[#FDF2F1] px-2.5 py-0.5 text-[11px] font-medium text-[#8F3D38]">
                                    <Heart className="h-3 w-3 fill-current" />
                                    <span>Elegido por los novios</span>
                                  </span>
                                )}
                              </div>

                              {!isEditing && item.notes && (
                                <p className="text-xs text-[#232323] whitespace-pre-wrap">
                                  {item.notes}
                                </p>
                              )}

                              {!isEditing && !isCouple && item.plannerPrivateNotes && (
                                <div className="rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-3 py-2 text-xs text-[#5C4E22]">
                                  <span className="font-medium">Comentario privado planners: </span>
                                  <span>{item.plannerPrivateNotes}</span>
                                </div>
                              )}
                            </div>

                            {/* Actions on eventVendor row */}
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {cateringSubfolders.some((s) => s.eventVendorId === item.id) && (
                                <button
                                  type="button"
                                  onClick={() => setActiveCateringVendorId(item.id)}
                                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                                    item.plannerConfirmed
                                      ? 'border-[#8D987F] bg-[#F1F3EE] text-[#5A684C] hover:bg-[#E5EAE0]'
                                      : 'border-[#E6DFC5] bg-[#FDF9EE] text-[#5C4E22] hover:bg-[#F7F1DD]'
                                  }`}
                                >
                                  {item.plannerConfirmed ? (
                                    <UtensilsCrossed className="h-3.5 w-3.5" />
                                  ) : (
                                    <Lock className="h-3.5 w-3.5" />
                                  )}
                                  <span>Menú</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={!canEditOrg || togglingVendorId === item.id}
                                onClick={() => handleToggleCoupleLike(item)}
                                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                                  item.coupleLiked
                                    ? 'border-[#D99B96] bg-[#FDF2F1] text-[#8F3D38]'
                                    : 'border-[#D2D6D0] bg-white text-[#525550] hover:text-[#111111]'
                                }`}
                                title="Indicar preferencia con corazón"
                              >
                                <Heart
                                  className={`h-3.5 w-3.5 ${item.coupleLiked ? 'fill-current' : ''}`}
                                />
                                <span>{item.coupleLiked ? 'Me gusta' : 'Like'}</span>
                              </button>

                              {canEditStaff && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEditing
                                        ? setEditingEvVendorId(null)
                                        : handleStartEditEvVendor(item)
                                    }
                                    className="rounded-full p-1.5 text-[#232323] hover:bg-[#F4F5F4]"
                                    title="Editar notas"
                                  >
                                    <Edit3 className="h-4 w-4" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleRemoveEventVendor(item.id)}
                                    className="rounded-full p-1.5 text-[#8F3D38] hover:bg-[#FDF2F1]"
                                    title="Quitar del evento"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Inline edit form for vendor notes */}
                          {isEditing && canEditStaff && (
                            <div className="rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/60 p-3.5 space-y-3">
                              {isCatering && (
                                <div>
                                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                                    Formato de catering
                                  </label>
                                  <select
                                    value={editEvCateringFormat}
                                    onChange={(e) =>
                                      setEditEvCateringFormat(
                                        e.target.value as '' | 'formal' | 'coctel'
                                      )
                                    }
                                    className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs text-[#111111]"
                                  >
                                    <option value="">General</option>
                                    <option value="formal">Formal</option>
                                    <option value="coctel">Cocktail</option>
                                  </select>
                                </div>
                              )}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                                    Comentarios (visibles para los novios)
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={editEvNotes}
                                    onChange={(e) => setEditEvNotes(e.target.value)}
                                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111]"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#5C4E22] mb-1">
                                    Comentarios privados de las planners (oculto a novios)
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={editEvPlannerNotes}
                                    onChange={(e) => setEditEvPlannerNotes(e.target.value)}
                                    className="w-full rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-3 py-2 text-xs text-[#111111]"
                                  />
                                </div>
                              </div>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingEvVendorId(null)}
                                  className="rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#232323]"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  disabled={savingEvVendor}
                                  onClick={() => handleSaveEvVendorDetails(item.id)}
                                  className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#232323]"
                                >
                                  {savingEvVendor ? 'Guardando...' : 'Guardar'}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Attachments list with inline view + download */}
                          {attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {attachments.map((att) => (
                                <div
                                  key={att.id}
                                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#E4E6E3] bg-white px-3 py-1 text-xs"
                                >
                                  <FileText className="h-3.5 w-3.5 shrink-0 text-[#6F7E60]" />
                                  <button
                                    type="button"
                                    disabled={loadingPreviewId === att.id}
                                    onClick={() =>
                                      handleOpenPreviewFile(att.id, att.originalName, att.mimeType)
                                    }
                                    className="inline-flex min-w-0 items-center gap-1 font-medium text-[#111111] hover:text-[#5A684C] hover:underline"
                                    title="Visualizar propuesta"
                                  >
                                    <span className="max-w-[160px] truncate">{att.originalName}</span>
                                    <Eye className="h-3 w-3 shrink-0 text-[#6F7E60]" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      downloadAuthedFile(`/api/files/${att.id}`, att.originalName).catch(
                                        (err) =>
                                          setOrgError(
                                            err instanceof Error
                                              ? err.message
                                              : 'No se pudo descargar.'
                                          )
                                      )
                                    }
                                    className="rounded-full p-0.5 text-[#525550] hover:text-[#111111]"
                                    title="Descargar"
                                  >
                                    <Download className="h-3 w-3" />
                                  </button>
                                  {canEditStaff && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteVendorFile(item.id, att.id)}
                                      className="rounded-full p-0.5 text-[#8F3D38] hover:bg-[#FDF2F1]"
                                      title="Eliminar"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* NOTAS DE PROVEEDORES DEBAJO DE LOS BLOQUES */}
              <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
                <h3 className="text-sm sm:text-base font-medium text-[#111111]">
                  Notas de proveedores
                </h3>

                <div className={`grid grid-cols-1 ${!isCouple ? 'lg:grid-cols-2' : ''} gap-4`}>
                  <div>
                    <label className="block text-xs font-medium text-[#232323] mb-1">
                      Notas compartidas sobre proveedores
                    </label>
                    <textarea
                      rows={4}
                      disabled={!canEditOrg}
                      value={orgDraft.vendorsNotes}
                      onChange={(e) => setOrgDraft((d) => ({ ...d, vendorsNotes: e.target.value }))}
                      placeholder="Anotaciones, consultas o definiciones sobre proveedores..."
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                    />
                  </div>

                  {!isCouple && (
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-medium text-[#5C4E22] mb-1">
                        <Lock className="h-3 w-3" />
                        <span>Comentarios privados de las planners (no visibles para los novios)</span>
                      </label>
                      <textarea
                        rows={4}
                        disabled={!canEditStaff}
                        value={orgDraft.vendorsPlannerNotes}
                        onChange={(e) =>
                          setOrgDraft((d) => ({ ...d, vendorsPlannerNotes: e.target.value }))
                        }
                        placeholder="Comentarios internos del equipo de planners sobre presupuestos, condiciones o seguimientos..."
                        className="w-full rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none disabled:opacity-70"
                      />
                    </div>
                  )}
                </div>

                {canEditOrg && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingOrg}
                      onClick={() =>
                        void patchOrganization(
                          isCouple
                            ? { vendorsNotes: orgDraft.vendorsNotes }
                            : {
                                vendorsNotes: orgDraft.vendorsNotes,
                                vendorsPlannerNotes: orgDraft.vendorsPlannerNotes,
                              },
                          'Notas de proveedores guardadas.'
                        )
                      }
                      className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                    >
                      {savingOrg ? 'Guardando...' : 'Guardar notas'}
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. SALÓN                                                              */}
      {/* ===================================================================== */}
      {activeFolder === 'salon' && (
        <div className="space-y-5">
          {/* Desglose de invitados */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] pb-3">
              <div>
                <h3 className="text-sm sm:text-base font-medium text-[#111111]">
                  Cantidad y desglose de invitados
                </h3>
                <p className="text-xs text-[#525550]">
                  Sincronizado con la lista de invitados del evento.
                </p>
              </div>
              {onOpenTab && (
                <button
                  type="button"
                  onClick={() => onOpenTab('invitados')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  <Users className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>Ver lista de invitados</span>
                </button>
              )}
            </div>

            {/* 4 Desglose boxes (auto-calculated from guest list) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Adultos a comer', value: guestBreakdown.adultosComer },
                { label: 'Adolescentes a comer', value: guestBreakdown.adolescentesComer },
                { label: 'Menores a comer', value: guestBreakdown.menoresComer },
                { label: 'Invitados después de comer', value: guestBreakdown.despuesComer },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/55 p-3.5"
                >
                  <p className="text-[11px] font-medium text-[#525550]">{stat.label}</p>
                  <p className="mt-1 text-2xl font-medium text-[#111111] tabular-nums">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Cantidad de mesas dentro del salón */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] pb-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-sm sm:text-base font-medium text-[#111111]">
                  Cantidad de mesas dentro del salón
                </h3>
                <span className="rounded-full border border-[#D2D6D0] bg-[#F4F5F4] px-2.5 py-0.5 text-[11px] font-medium text-[#232323]">
                  Formato: {effectiveFormat === 'coctel' ? 'Cocktail' : 'Formal'}
                </span>
              </div>
              {effectiveFormat !== 'coctel' && onOpenTab && (
                <button
                  type="button"
                  onClick={() => onOpenTab('mesas')}
                  className="rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#232323]"
                >
                  Abrir armado de mesas
                </button>
              )}
            </div>

            {effectiveFormat === 'coctel' ? (
              <div className="space-y-3">
                <textarea
                  rows={4}
                  disabled={!canEditOrg}
                  value={orgDraft.salonTablesCustomNote}
                  onChange={(e) =>
                    setOrgDraft((d) => ({ ...d, salonTablesCustomNote: e.target.value }))
                  }
                  placeholder="Escribí acá el detalle personalizado de mesas dentro del salón..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2.5 text-xs sm:text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none disabled:bg-[#F4F5F4]"
                />
                {canEditOrg && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingOrg}
                      onClick={() =>
                        void patchOrganization(
                          { salonTablesCustomNote: orgDraft.salonTablesCustomNote },
                          'Detalle de mesas guardado.'
                        )
                      }
                      className="rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
                    >
                      Guardar
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-medium text-[#111111] tabular-nums">
                      {tables.length}
                    </span>
                    <span className="text-xs text-[#525550] tabular-nums">
                      {tables.length === 1 ? 'mesa armada' : 'mesas armadas'}
                      {roundTablesAutoCount !== tables.length
                        ? ` (${roundTablesAutoCount} redondas)`
                        : ''}
                    </span>
                  </div>
                  <p className="text-xs text-[#525550] tabular-nums">
                    {guestBreakdown.seatedConfirmedCount} de {guestBreakdown.aComerTotal} invitados
                    confirmados a comer ubicados.
                  </p>
                </div>

                {tables.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#D2D6D0] bg-[#F4F5F4]/40 px-4 py-4 text-xs text-[#727570]">
                    Todavía no hay mesas configuradas en Armado de mesas.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
                    {tables.map((t) => {
                      const count = confirmedGuestsList.filter((g) => g.tableId === t.id).length;
                      return (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/55 px-3 py-2.5"
                        >
                          <span className="truncate text-xs font-medium text-[#111111]">
                            {t.name}
                          </span>
                          <span className="shrink-0 text-[11px] font-medium text-[#525550] tabular-nums">
                            {count}/{t.capacity}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Mesa principal */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6 space-y-3">
            <div>
              <h3 className="text-sm sm:text-base font-medium text-[#111111]">Mesa principal</h3>
              <p className="text-xs text-[#525550]">
                Esta selección también se refleja automáticamente en Datos generales y en los informes PDF.
              </p>
            </div>
            {renderHeadTableSelector()}
          </section>

          {/* Secondary collapsible operational details (Timing, Layout PDF, Salón/Ambientación/Bebidas PDF) */}
          <section className="rounded-2xl border border-[#E4E6E3] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setShowOperationalDrawer((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 bg-[#F4F5F4]/70 px-4 py-3.5 sm:px-6 text-left hover:bg-[#F4F5F4]"
            >
              <div>
                <p className="text-xs sm:text-sm font-medium text-[#111111]">
                  Timing, Layout y detalles operativos para informes PDF
                </p>
                <p className="text-[11px] text-[#525550]">
                  Horarios, planos del layout, mantelería, ambientación y barra de bebidas.
                </p>
              </div>
              {showOperationalDrawer ? (
                <ChevronUp className="h-4 w-4 text-[#525550]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#525550]" />
              )}
            </button>

            {showOperationalDrawer && (
              <div className="border-t border-[#E4E6E3] p-4 sm:p-6 space-y-5">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'timing', label: `Timing (${scheduleItems.length})` },
                      {
                        id: 'layout',
                        label: `Layout (${layoutFiles.length + layoutNotes.length})`,
                      },
                      { id: 'salon_pdf', label: 'Salón, Ambientación y Bebidas PDF' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setOperationalSubTab(sub.id)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        operationalSubTab === sub.id
                          ? 'bg-[#111111] text-white'
                          : 'border border-[#D2D6D0] bg-white text-[#232323] hover:bg-[#F4F5F4]'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>

                {/* Timing */}
                {operationalSubTab === 'timing' && (
                  <div className="space-y-4">
                    {canEditStaff && (
                      <form onSubmit={handleSaveSchedule} className="space-y-3 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-4">
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <input
                            type="time"
                            value={schedStart}
                            onChange={(e) => setSchedStart(e.target.value)}
                            className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs tabular-nums"
                            required
                          />
                          <input
                            type="time"
                            value={schedEnd}
                            onChange={(e) => setSchedEnd(e.target.value)}
                            className="rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs tabular-nums"
                          />
                          <input
                            type="text"
                            value={schedTitle}
                            onChange={(e) => setSchedTitle(e.target.value)}
                            placeholder="Momento o actividad *"
                            className="sm:col-span-2 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                            required
                          />
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={schedNotes}
                            onChange={(e) => setSchedNotes(e.target.value)}
                            placeholder="Indicaciones opcionales..."
                            className="flex-1 rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                          {editingScheduleId && (
                            <button
                              type="button"
                              onClick={resetScheduleForm}
                              className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs"
                            >
                              Cancelar
                            </button>
                          )}
                          <button
                            type="submit"
                            disabled={savingSchedule}
                            className="rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white"
                          >
                            {savingSchedule ? 'Guardando...' : editingScheduleId ? 'Guardar' : 'Agregar'}
                          </button>
                        </div>
                      </form>
                    )}

                    {loadingSchedule ? (
                      <p className="text-xs text-[#525550]">Cargando timing...</p>
                    ) : scheduleItems.length === 0 ? (
                      <p className="text-xs text-[#525550]">Sin horarios cargados.</p>
                    ) : (
                      <ul className="divide-y divide-[#E4E6E3] rounded-xl border border-[#E4E6E3]">
                        {scheduleItems.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-medium text-[#5A684C] tabular-nums shrink-0">
                                {item.startTime}
                                {item.endTime ? ` – ${item.endTime}` : ''} hs
                              </span>
                              <span className="font-medium text-[#111111] truncate">{item.title}</span>
                              {item.notes && <span className="text-[#525550] truncate">· {item.notes}</span>}
                            </div>
                            {canEditStaff && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleEditSchedule(item)}
                                  className="rounded-full p-1 text-[#232323] hover:bg-[#F4F5F4]"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSchedule(item.id)}
                                  className="rounded-full p-1 text-[#8F3D38] hover:bg-[#FDF2F1]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Layout */}
                {operationalSubTab === 'layout' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-[#111111]">Planos PDF del layout</p>
                      {canEditStaff && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-white">
                          <Upload className="h-3.5 w-3.5" />
                          <span>{uploadingLayoutPdf ? 'Subiendo...' : 'Subir PDF'}</span>
                          <input
                            type="file"
                            multiple
                            accept=".pdf,application/pdf"
                            disabled={uploadingLayoutPdf}
                            onChange={(e) => {
                              const sel = e.target.files ? Array.from(e.target.files) : [];
                              e.target.value = '';
                              void handleUploadLayoutFiles(sel);
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>

                    {loadingLayout ? (
                      <p className="text-xs text-[#525550]">Cargando layout...</p>
                    ) : (
                      <>
                        {layoutFiles.length > 0 && (
                          <ul className="divide-y divide-[#E4E6E3] rounded-xl border border-[#E4E6E3]">
                            {layoutFiles.map((file) => (
                              <li key={file.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenPreviewFile(file.id, file.originalName, file.mimeType)
                                  }
                                  className="inline-flex items-center gap-2 font-medium text-[#111111] hover:underline"
                                >
                                  <FileText className="h-3.5 w-3.5 text-[#6F7E60]" />
                                  <span>{file.originalName}</span>
                                </button>
                                {canEditStaff && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteLayoutFile(file.id)}
                                    className="rounded-full p-1 text-[#8F3D38] hover:bg-[#FDF2F1]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}

                        {canEditStaff && (
                          <form onSubmit={handleSaveLayoutNote} className="space-y-2 rounded-xl border border-[#E4E6E3] bg-[#F4F5F4]/45 p-3.5">
                            <input
                              type="text"
                              value={layoutNoteTitle}
                              onChange={(e) => setLayoutNoteTitle(e.target.value)}
                              placeholder="Sector o título (opcional)"
                              className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs"
                            />
                            <textarea
                              rows={2}
                              value={layoutNoteContent}
                              onChange={(e) => setLayoutNoteContent(e.target.value)}
                              placeholder="Anotación de distribución..."
                              className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs"
                              required
                            />
                            <div className="flex justify-end gap-2">
                              {editingLayoutNoteId && (
                                <button
                                  type="button"
                                  onClick={resetLayoutNoteForm}
                                  className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1 text-xs"
                                >
                                  Cancelar
                                </button>
                              )}
                              <button
                                type="submit"
                                disabled={savingLayoutNote}
                                className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-white"
                              >
                                {savingLayoutNote ? 'Guardando...' : 'Guardar anotación'}
                              </button>
                            </div>
                          </form>
                        )}

                        {layoutNotes.length > 0 && (
                          <ul className="divide-y divide-[#E4E6E3] rounded-xl border border-[#E4E6E3]">
                            {layoutNotes.map((n) => (
                              <li key={n.id} className="flex items-start justify-between gap-2 px-4 py-2.5 text-xs">
                                <div>
                                  {n.title && <p className="font-medium text-[#111111]">{n.title}</p>}
                                  <p className="text-[#232323] whitespace-pre-wrap">{n.content}</p>
                                </div>
                                {canEditStaff && (
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleEditLayoutNote(n)}
                                      className="p-1 text-[#232323]"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteLayoutNote(n.id)}
                                      className="p-1 text-[#8F3D38]"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Producción operativa PDF */}
                {operationalSubTab === 'salon_pdf' && (
                  <form onSubmit={handleSaveProduction} className="space-y-4">
                    <fieldset disabled={!canEditStaff} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Tipo mantelería salón
                          </label>
                          <input
                            type="text"
                            value={production.salonLinenType}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, salonLinenType: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Detalles del salón
                          </label>
                          <input
                            type="text"
                            value={production.salonDetails}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, salonDetails: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Centros de mesa
                          </label>
                          <input
                            type="text"
                            value={production.salonCenterpieces}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, salonCenterpieces: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Livings interior
                          </label>
                          <input
                            type="text"
                            value={production.decorLivingIndoor}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, decorLivingIndoor: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Livings galería
                          </label>
                          <input
                            type="text"
                            value={production.decorLivingGallery}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, decorLivingGallery: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Livings exterior
                          </label>
                          <input
                            type="text"
                            value={production.decorLivingOutdoor}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, decorLivingOutdoor: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Mesas altas
                          </label>
                          <input
                            type="text"
                            value={production.decorHighTables}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, decorHighTables: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Opciones de barra libre (Bebidas)
                          </label>
                          <textarea
                            rows={2}
                            value={production.drinksBarOptions}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, drinksBarOptions: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#232323] mb-1">
                            Comentarios generales operativos
                          </label>
                          <textarea
                            rows={2}
                            value={production.generalComments}
                            onChange={(e) =>
                              setProduction((p) => ({ ...p, generalComments: e.target.value }))
                            }
                            className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>
                    </fieldset>
                    {canEditStaff && (
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingProduction}
                          className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white"
                        >
                          {savingProduction ? 'Guardando...' : 'Guardar detalles PDF'}
                        </button>
                      </div>
                    )}
                  </form>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: + SUMAR PROVEEDOR DEL CATÁLOGO                                 */}
      {/* ===================================================================== */}
      {addModalVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleConfirmAddCatalogVendor}
            className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#5A684C]">
                  {MAP_CATALOG_CAT_LABEL[addModalVendor.category]}
                </p>
                <h3 className="text-lg font-medium text-[#111111]">
                  Sumar proveedor al evento
                </h3>
                <p className="text-xs text-[#525550]">{addModalVendor.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalVendor(null)}
                className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {addModalVendor.category === 'catering' && (
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Formato de propuesta de catering
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'formal', label: 'Formal' },
                      { id: 'coctel', label: 'Cocktail' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModalCateringFormat(opt.id)}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        modalCateringFormat === opt.id
                          ? 'border-[#6F7E60] bg-[#111111] text-white'
                          : 'border-[#D2D6D0] bg-white text-[#232323]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Comentarios (visibles para los novios)
              </label>
              <textarea
                rows={3}
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Alcance, propuesta seleccionada o detalles para los novios..."
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5C4E22] mb-1">
                Comentarios privados de las planners (oculto a novios)
              </label>
              <textarea
                rows={2}
                value={modalPlannerNotes}
                onChange={(e) => setModalPlannerNotes(e.target.value)}
                placeholder="Notas internas del equipo..."
                className="w-full rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAddModalVendor(null)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={addingVendor}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60"
              >
                {addingVendor ? 'Sumando...' : '+ Sumar al evento'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: + SUMAR PROVEEDOR MANUAL                                       */}
      {/* ===================================================================== */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleConfirmAddManualVendor}
            className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-[#111111]">Sumar proveedor manual</h3>
                <p className="text-xs text-[#525550]">
                  Para proveedores externos fuera del catálogo Arpilar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="rounded-full p-1 text-[#525550] hover:bg-[#F4F5F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">Rubro *</label>
                <input
                  type="text"
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value)}
                  placeholder="Ej. Catering, Foto..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1">
                  Empresa o nombre *
                </label>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Nombre del proveedor"
                  className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111]"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Comentarios (visibles para los novios)
              </label>
              <textarea
                rows={3}
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5C4E22] mb-1">
                Comentarios privados de las planners
              </label>
              <textarea
                rows={2}
                value={modalPlannerNotes}
                onChange={(e) => setModalPlannerNotes(e.target.value)}
                className="w-full rounded-xl border border-[#E6DFC5] bg-[#FDF9EE] px-3 py-2 text-xs text-[#111111]"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#232323]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={addingVendor}
                className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white"
              >
                {addingVendor ? 'Sumando...' : '+ Sumar al evento'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: VISUALIZAR PROPUESTA PDF / IMAGEN INLINE                       */}
      {/* ===================================================================== */}
      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/60 p-3 sm:p-6 backdrop-blur-[2px]">
          <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E4E6E3] bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[#E4E6E3] px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 shrink-0 text-[#6F7E60]" />
                <p className="truncate text-sm font-medium text-[#111111]">{previewFile.name}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthedFile(previewFile.apiUrl, previewFile.name).catch(
                      () => {}
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4]"
                >
                  <Download className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>Descargar</span>
                </button>
                <button
                  type="button"
                  onClick={closePreviewFile}
                  className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
                  aria-label="Cerrar vista previa"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-[#F4F5F4] overflow-hidden">
              {previewFile.mimeType.startsWith('image/') ? (
                <div className="flex h-full w-full items-center justify-center p-4 overflow-auto">
                  <img
                    src={previewFile.blobUrl}
                    alt={previewFile.name}
                    className="max-h-full max-w-full object-contain rounded-lg shadow-sm"
                  />
                </div>
              ) : (
                <iframe
                  src={previewFile.blobUrl}
                  title={previewFile.name}
                  className="h-full w-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
