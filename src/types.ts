export type UserRole = 'admin' | 'planner' | 'executive' | 'couple';

export type EventType = 'casamiento' | 'corporativo' | 'xv' | 'cumpleanos' | 'personalizado';

export type EventStatus = 'en_proceso' | 'finalizado';

export type RsvpStatus = 'pending' | 'confirmed' | 'declined';

export type DietType = 'none' | 'celiac' | 'vegetarian' | 'vegan' | 'other';

export type CeliacMode = '' | 'sealed' | 'adapted';

export type CompanionRelation = 'Pareja' | 'Familiar' | 'Hijo/hija' | 'Otro';

export type GuestSegment = 'a_comer' | 'despues_de_comer';

export type GuestAgeGroup = 'adulto' | 'adolescente' | 'menor';

export type VendorCategory =
  | 'catering'
  | 'barra'
  | 'djs'
  | 'foto_video'
  | 'ambientadoras'
  | 'extras';

export type ExtraSubcategory =
  | 'Cabina de fotos'
  | 'Cotillón'
  | 'Juegos'
  | 'Traslados'
  | 'Maquillaje y Peinado'
  | 'Vestidos'
  | 'Zapatos'
  | 'Trajes y etiqueta';

export type ReminderRuleType =
  | '1_week'
  | '1_day'
  | 'event_day'
  | '2_hours'
  | '1_hour'
  | 'custom';

export interface UserSession {
  id: string;
  username: string;
  role: UserRole;
  displayName: string;
  phone?: string;
  email?: string;
  plannerColor?: string;
  isPlannerManager?: boolean;
  active: boolean;
  impersonatingFromAdmin?: {
    id: string;
    username: string;
    displayName: string;
  } | null;
}

export interface PlannerUser {
  id: string;
  username: string;
  role?: 'planner' | 'executive';
  displayName: string;
  phone: string;
  email: string;
  plannerColor: string;
  isPlannerManager?: boolean;
  active: boolean;
  createdAt: string;
}

export interface Venue {
  id: string;
  name: string;
  areas: string[];
  locationText: string;
  mapsUrl: string;
  color: string;
  active: boolean;
}

export interface EventSummary {
  id: string;
  code: string;
  name: string;
  partner1Name: string;
  partner2Name: string;
  eventType: EventType;
  customEventType: string;
  startAt: string;
  endAt: string;
  venueId: string;
  venueName: string;
  venueArea: string;
  locationText: string;
  venueMapsUrl?: string;
  venueColor: string;
  expectedGuests: number;
  registeredCount: number;
  confirmedCount: number;
  plannerId: string | null;
  plannerName: string;
  plannerColor: string;
  assignedByName: string;
  salesExecutive: string;
  status: EventStatus;
  revision: number;
  rowVersion?: number;
  canAccessDetail: boolean;
  canEdit: boolean;
  invitationFileId: string | null;
  invitationFileName: string | null;
  invitationFileMime: string | null;
  invitationAfterFileId: string | null;
  invitationAfterFileName: string | null;
  invitationAfterFileMime: string | null;
  invitationTimeAComer: string;
  invitationTimeDespues: string;
  invitationFormTextAComer: string;
  invitationFormTextDespues: string;
  invitationMessage: string;
  closingDate?: string;
  eventFormat?: '' | 'formal' | 'coctel';
  executiveComments?: string;
  confirmedTime?: string;
  confirmedGuests?: number | null;
  groomName?: string;
  groomPhone?: string;
  groomEmail?: string;
  brideName?: string;
  bridePhone?: string;
  brideEmail?: string;
  ceremonyInVenue?: '' | 'si' | 'no';
  ceremonyType?: string;
  ceremonyHasMass?: '' | 'con_misa' | 'sin_misa';
  ceremonyOfficiant?: string;
  ceremonyDuration?: string;
  ceremonyComments?: string;
  ceremonyLocation?: string;
  ceremonyBrideEntryTime?: string;
  salonRoundTablesManual?: number | null;
  salonTablesCustomNote?: string;
  headTableType?: '' | 'rectangular' | 'redonda' | 'sin_mesa';
  headTableCapacity?: number | null;
  menuSubfolderEnabled?: boolean;
  vendorsNotes?: string;
  vendorsPlannerNotes?: string;
  cateringSummary?: {
    names: string;
    menuType: string;
  };
  providersSummary?: {
    ambientacion: string;
    dj: string;
    fotoVideo: string;
    otros: string;
  };
  observationsSummary?: string;
  coupleAccounts: { id: string; username: string; displayName: string; active: boolean }[];
}

export interface EventAssignmentHistory {
  id: string;
  previousPlannerName: string;
  newPlannerName: string;
  changedByName: string;
  createdAt: string;
}

export interface Guest {
  id: string;
  eventId: string;
  lastName: string;
  firstName: string;
  familyGroup: string;
  isOriginalList: boolean;
  isCompanion: boolean;
  primaryGuestId: string | null;
  primaryGuestName: string;
  companionRelation: string;
  companionRelationOther: string;
  rsvpStatus: RsvpStatus;
  diet: DietType;
  celiacMode: CeliacMode;
  dietOther: string;
  email: string;
  comment: string;
  tableId: string | null;
  tableName: string;
  possibleDuplicate: boolean;
  guestSegment: GuestSegment;
  ageGroup: GuestAgeGroup;
  allowedCompanions: number;
  whatsapp: string;
  inviteToken: string;
  invitePayloadToken?: string;
  invitationSentAt: string | null;
  rowVersion?: number;
  updatedAt: string;
}

export interface UploadedGuestPdf {
  id: string;
  segment: GuestSegment;
  originalName: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface SeatingTable {
  id: string;
  eventId: string;
  name: string;
  sizeType: 'medium' | 'large';
  capacity: number;
  rowVersion?: number;
  updatedAt: string;
}

export interface SharedNote {
  id: string;
  eventId: string;
  section: 'couple' | 'planner';
  content: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  revision: number;
  rowVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderInput {
  ruleType: ReminderRuleType;
  customAt?: string;
}

export interface EventReminder {
  id: string;
  ruleType: ReminderRuleType;
  remindAt: string;
  sentAt: string | null;
}

export interface EventPhase {
  id: string;
  eventId: string;
  phaseNumber: number;
  shortTitle: string;
  title: string;
  subtitle: string;
  sortOrder: number;
  rowVersion?: number;
}

export interface EventTask {
  id: string;
  eventId: string;
  title: string;
  description: string;
  assignee: 'couple' | 'planner';
  completed: boolean;
  dueDate: string;
  dueTime: string;
  linkUrl: string;
  sourceNoteId: string | null;
  phase?: number;
  invitedPeople?: string;
  createdByName: string;
  createdByRole?: UserRole;
  reminders: EventReminder[];
  rowVersion?: number;
  updatedAt: string;
}

export interface CalendarEntry {
  id: string;
  eventId: string;
  entryType: 'reunion' | 'visita' | 'degustacion' | 'otro';
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  description: string;
  meetingUrl: string;
  locationText: string;
  mapsUrl: string;
  participants: 'couple' | 'planner' | 'both';
  invitedPeople?: string;
  reminders: EventReminder[];
  rowVersion?: number;
  updatedAt: string;
}

export interface Vendor {
  id: string;
  name: string;
  category: VendorCategory;
  subcategory: string;
  description: string;
  websiteUrl: string;
  instagramHandle: string;
  phone: string;
  email: string;
  imageUrl: string;
  active: boolean;
}

export interface EventVendorAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface EventVendor {
  id: string;
  eventId: string;
  vendorId: string | null;
  name: string;
  category: string;
  status: 'seleccionado' | 'contratado' | 'confirmado';
  notes: string;
  plannerPrivateNotes?: string;
  coupleLiked?: boolean;
  plannerConfirmed?: boolean;
  cateringFormat?: '' | 'formal' | 'coctel';
  phone: string;
  email: string;
  instagramHandle: string;
  websiteUrl: string;
  attachments?: EventVendorAttachment[];
  rowVersion?: number;
  updatedAt: string;
}

export interface CateringSubfolderFile {
  id: string;
  eventId: string;
  eventVendorId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface CateringSubfolder {
  eventVendorId: string;
  vendorId: string | null;
  vendorName: string;
  vendorCategory: string;
  plannerConfirmed: boolean;
  cateringFormat: '' | 'formal' | 'coctel';
  notes: string;
  receptionStations: string;
  receptionPremium: string;
  receptionComments: string;
  mainCourse: string;
  dessert: string;
  menuComments: string;
  cake: string;
  sweetTable: string;
  partyEnd: string;
  selectedModality?: '' | 'formal' | 'cocktail';
  selectedItems?: string[];
  itemComments?: Record<string, string>;
  itemQuantities?: Record<string, number>;
  barNotes?: string;
  barOptions?: CateringBarOption[];
  barUpdatedByName?: string;
  barUpdatedAt?: string;
  extRowVersion?: number;
  files: CateringSubfolderFile[];
  rowVersion?: number;
  updatedByName: string;
  updatedAt: string;
}

export interface CateringBarOption {
  id: string;
  label: string;
  quantity?: number;
  notes?: string;
}

export interface EventScheduleItem {
  id: string;
  eventId: string;
  startTime: string;
  endTime: string;
  title: string;
  responsible: string;
  notes: string;
  createdByName: string;
  rowVersion?: number;
  updatedAt: string;
}

export interface EventLayoutFile {
  id: string;
  eventId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface EventLayoutNote {
  id: string;
  eventId: string;
  title: string;
  content: string;
  authorName: string;
  rowVersion?: number;
  updatedAt: string;
}

export interface EventProductionSheet {
  eventId: string;
  tablesSummaryOverride: string;
  generalComments: string;
  salonHeadTableType: string;
  salonLinenType: string;
  salonDetails: string;
  salonCenterpieces: string;
  salonComments: string;
  decorLivingIndoor: string;
  decorLivingGallery: string;
  decorLivingOutdoor: string;
  decorDetail: string;
  decorHighTables: string;
  decorComments: string;
  menuReceptionStations: string;
  menuReceptionPremium: string;
  menuReceptionComments: string;
  menuMainCourse: string;
  menuDessert: string;
  menuComments: string;
  menuCake: string;
  menuSweetTable: string;
  menuPartyEnd: string;
  drinksBarOptions: string;
  drinksComments: string;
  rowVersion?: number;
  updatedByName: string;
  updatedAt: string;
}

export interface ProposalFile {
  id: string;
  eventId: string;
  originalName: string;
  sizeBytes: number;
  version: number;
  isCurrent: boolean;
  uploadedByName: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  eventId: string | null;
  eventName: string;
  title: string;
  body: string;
  targetSection: string;
  linkId?: string;
  readAt: string | null;
  createdAt: string;
}

export interface PdfTableDraft {
  tableName: string;
  suggestedSizeType: 'medium' | 'large';
  suggestedCapacity: number;
  guests: {
    rawName: string;
    matchedGuestId: string | null;
    matchedGuestName: string | null;
    matchStatus: 'matched' | 'not_confirmed' | 'ambiguous' | 'unmatched';
    candidates: { id: string; fullName: string; rsvpStatus: RsvpStatus }[];
  }[];
}

export type VisitConfirmationStatus = 'confirmada' | 'pendiente' | 'reprogramada' | 'cancelada';

export interface VenueVisit {
  id: string;
  visitDate: string;
  visitTime: string;
  slotNote: string;
  venueId: string | null;
  venueName: string;
  venueArea: string;
  venueColor?: string;
  venueMapsUrl?: string;
  venueHostExecutive: string;
  executiveUserId: string | null;
  executiveName: string;
  clientNames: string;
  comments: string;
  pax: string;
  tentativeEventDate: string;
  phone: string;
  meetingNotes: string;
  visitNotes: string;
  confirmationStatus: VisitConfirmationStatus;
  createdById: string;
  createdByName: string;
  rowVersion?: number;
  updatedAt: string;
}

export type PersonalTaskCategory =
  | 'visita'
  | 'reunion'
  | 'llamada'
  | 'presupuesto'
  | 'seguimiento'
  | 'otro';

export interface PersonalCalendarTask {
  id: string;
  userId: string;
  dueDate: string;
  dueTime: string;
  title: string;
  category: PersonalTaskCategory;
  clientName: string;
  notes: string;
  completed: boolean;
  rowVersion?: number;
  updatedAt: string;
}

export type ExecutivePipelineStage =
  | 'primer_contacto'
  | 'reunion_inicial'
  | 'visita_salon'
  | 'propuesta'
  | 'reserva'
  | 'cierre';

export type ExecutiveDealStatus = 'activo' | 'cerrado' | 'descartado';

export interface ExecutiveDealNote {
  id: string;
  dealId: string;
  stage: ExecutivePipelineStage;
  content: string;
  authorId: string;
  authorName: string;
  createdAt: string;
}

export interface ExecutiveDeal {
  id: string;
  clientNames: string;
  phone: string;
  email: string;
  venueId: string;
  venueName: string;
  venueArea: string;
  venueColor: string;
  venueMapsUrl: string;
  tentativeDate: string;
  pax: string;
  currentStage: ExecutivePipelineStage;
  assignedExecutiveId: string | null;
  assignedExecutiveName: string;
  linkedVisitId: string | null;
  status: ExecutiveDealStatus;
  createdAt: string;
  updatedAt: string;
  rowVersion?: number;
  notes: ExecutiveDealNote[];
}

export interface SuggestionMessage {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  authorColor: string;
  isPlannerManager: boolean;
  content: string;
  createdAt: string;
}

export type EventsTableColumnId =
  | 'name'
  | 'clients'
  | 'date'
  | 'eventType'
  | 'venue'
  | 'guests'
  | 'catering'
  | 'menuType'
  | 'ambientacion'
  | 'dj'
  | 'fotoVideo'
  | 'otros'
  | 'status'
  | 'observations';

export interface UserPreferences {
  eventsTableColumns?: EventsTableColumnId[];
}

export interface GroupedNotesEvent {
  eventId: string;
  eventName: string;
  startAt: string;
  venueName: string;
  notes: SharedNote[];
}

export type LayoutFurnitureCategory =
  | 'mesas'
  | 'sillas'
  | 'living'
  | 'barras'
  | 'pista'
  | 'ceremonia'
  | 'escenario'
  | 'otros';

export interface LayoutPlanItem {
  id: string;
  furnitureId: string;
  category: LayoutFurnitureCategory;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface EventLayoutPlan {
  eventId: string;
  templateId: string;
  templateName: string;
  canvasWidth: number;
  canvasHeight: number;
  items: LayoutPlanItem[];
  rowVersion: number;
  updatedByName: string;
  updatedAt: string;
}

