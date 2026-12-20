import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  CheckCheck,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiFetch,
  buildGuestPublicInviteUrl,
  DEFAULT_INVITATION_MESSAGE,
  downloadAuthedFile,
  fetchAuthedBlobUrl,
  formatEventDateTime,
  formatInvitationMessage,
  formatLongDateFull,
  getPublicAppOrigin,
} from '../../lib/api';
import type {
  EventProductionSheet,
  EventScheduleItem,
  EventSummary,
  Guest,
  NotificationItem,
  SeatingTable,
} from '../../types';

// =======================
// INVITATION TAB
// =======================
export const InvitationTab: React.FC<{
  event: EventSummary;
  canEdit?: boolean;
  onRefresh: () => Promise<void>;
}> = ({ event, canEdit = true, onRefresh }) => {
  const defaultEventTime = event.startAt?.includes('T') ? event.startAt.split('T')[1].slice(0, 5) : '';

  const [uploadingSeg, setUploadingSeg] = useState<'a_comer' | 'despues_de_comer' | null>(null);
  const [deletingSeg, setDeletingSeg] = useState<'a_comer' | 'despues_de_comer' | null>(null);
  const [savingSettingsSeg, setSavingSettingsSeg] = useState<'a_comer' | 'despues_de_comer' | null>(null);
  const [savingMessage, setSavingMessage] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [previewAComerUrl, setPreviewAComerUrl] = useState<string | null>(null);
  const [previewDespuesUrl, setPreviewDespuesUrl] = useState<string | null>(null);

  const [timeAComer, setTimeAComer] = useState(event.invitationTimeAComer || defaultEventTime);
  const [timeDespues, setTimeDespues] = useState(event.invitationTimeDespues || '');
  const [formTextAComer, setFormTextAComer] = useState(event.invitationFormTextAComer || '');
  const [formTextDespues, setFormTextDespues] = useState(event.invitationFormTextDespues || '');
  const [invitationMessage, setInvitationMessage] = useState(
    event.invitationMessage || DEFAULT_INVITATION_MESSAGE
  );

  useEffect(() => {
    setTimeAComer(event.invitationTimeAComer || defaultEventTime);
    setTimeDespues(event.invitationTimeDespues || '');
    setFormTextAComer(event.invitationFormTextAComer || '');
    setFormTextDespues(event.invitationFormTextDespues || '');
    setInvitationMessage(event.invitationMessage || DEFAULT_INVITATION_MESSAGE);
  }, [
    event.id,
    event.invitationTimeAComer,
    event.invitationTimeDespues,
    event.invitationFormTextAComer,
    event.invitationFormTextDespues,
    event.invitationMessage,
    defaultEventTime,
  ]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!event.invitationFileId) {
      setPreviewAComerUrl(null);
      return;
    }
    fetchAuthedBlobUrl(`/api/files/${event.invitationFileId}`)
      .then((url) => {
        createdUrl = url;
        if (active) setPreviewAComerUrl(url);
      })
      .catch(() => {
        if (active) setPreviewAComerUrl(`/api/files/${event.invitationFileId}`);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [event.invitationFileId]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!event.invitationAfterFileId) {
      setPreviewDespuesUrl(null);
      return;
    }
    fetchAuthedBlobUrl(`/api/files/${event.invitationAfterFileId}`)
      .then((url) => {
        createdUrl = url;
        if (active) setPreviewDespuesUrl(url);
      })
      .catch(() => {
        if (active) setPreviewDespuesUrl(`/api/files/${event.invitationAfterFileId}`);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [event.invitationAfterFileId]);

  const handleUploadFile = async (
    segment: 'a_comer' | 'despues_de_comer',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingSeg(segment);
    setError('');
    setFeedback('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('segment', segment);
      await apiFetch(`/api/events/${event.id}/invitation?segment=${segment}`, {
        method: 'POST',
        body: formData,
      });
      setFeedback(
        segment === 'despues_de_comer'
          ? 'Invitación "Después de comer" subida correctamente.'
          : 'Invitación "A comer" subida correctamente.'
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al subir el archivo.');
    } finally {
      setUploadingSeg(null);
    }
  };

  const handleDeleteFile = async (segment: 'a_comer' | 'despues_de_comer') => {
    setDeletingSeg(segment);
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/api/events/${event.id}/invitation?segment=${segment}`, { method: 'DELETE' });
      setFeedback(
        segment === 'despues_de_comer'
          ? 'Archivo de invitación "Después de comer" eliminado.'
          : 'Archivo de invitación "A comer" eliminado.'
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la invitación.');
    } finally {
      setDeletingSeg(null);
    }
  };

  const handleSaveSettings = async (segment: 'a_comer' | 'despues_de_comer') => {
    setSavingSettingsSeg(segment);
    setError('');
    setFeedback('');
    try {
      const payload =
        segment === 'despues_de_comer'
          ? {
              invitationTimeDespues: timeDespues,
              invitationFormTextDespues: formTextDespues,
              rowVersion: event.rowVersion ?? event.revision ?? 1,
            }
          : {
              invitationTimeAComer: timeAComer,
              invitationFormTextAComer: formTextAComer,
              rowVersion: event.rowVersion ?? event.revision ?? 1,
            };
      await apiFetch(`/api/events/${event.id}/invitation/settings`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setFeedback(
        segment === 'despues_de_comer'
          ? 'Configuración de invitación "Después de comer" guardada.'
          : 'Configuración de invitación "A comer" guardada.'
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la configuración.');
      await onRefresh().catch(() => {});
    } finally {
      setSavingSettingsSeg(null);
    }
  };

  const handleSaveInvitationMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingMessage(true);
    setError('');
    setFeedback('');
    const finalMessage = invitationMessage.trim() || DEFAULT_INVITATION_MESSAGE;
    try {
      await apiFetch(`/api/events/${event.id}/invitation/message`, {
        method: 'PATCH',
        body: JSON.stringify({
          message: finalMessage,
          rowVersion: event.rowVersion ?? event.revision ?? 1,
        }),
      });
      setInvitationMessage(finalMessage);
      setFeedback('Mensaje de invitación guardado.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el mensaje.');
      await onRefresh().catch(() => {});
    } finally {
      setSavingMessage(false);
    }
  };

  const sampleInviteUrl = buildGuestPublicInviteUrl(getPublicAppOrigin(), event.code, {
    inviteToken: 'ejemplo123',
  });

  const renderCard = (opts: {
    segment: 'a_comer' | 'despues_de_comer';
    title: string;
    subtitle: string;
    fileId: string | null;
    fileName: string | null;
    fileMime: string | null;
    previewUrl: string | null;
    timeValue: string;
    onTimeChange: (v: string) => void;
    timeHint: string;
    formTextValue: string;
    onFormTextChange: (v: string) => void;
  }) => {
    const isPdf = opts.fileMime === 'application/pdf';
    const isUploading = uploadingSeg === opts.segment;
    const isDeleting = deletingSeg === opts.segment;
    const isSaving = savingSettingsSeg === opts.segment;

    return (
      <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3.5 sm:p-6 space-y-4 sm:space-y-5 flex flex-col justify-between">
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-base font-medium text-[#111111]">{opts.title}</h3>
              <p className="mt-0.5 text-xs text-[#525550]">{opts.subtitle}</p>
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] transition">
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {isUploading ? 'Subiendo...' : opts.fileId ? 'Reemplazar' : 'Subir archivo'}
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => handleUploadFile(opts.segment, e)}
                    disabled={isUploading}
                    className="hidden"
                  />
                </label>
                {opts.fileId && (
                  <button
                    type="button"
                    onClick={() => handleDeleteFile(opts.segment)}
                    disabled={isDeleting}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2 text-xs font-medium text-[#8F3D38] hover:bg-[#F9E4E2] disabled:opacity-60 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{isDeleting ? 'Eliminando...' : 'Eliminar'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {opts.fileId ? (
            <div>
              <p className="mb-2 text-xs text-[#525550]">Vista previa ({opts.fileName})</p>
              <div className="mx-auto bg-transparent p-0 border-0 shadow-none">
                {opts.previewUrl ? (
                  isPdf ? (
                    <iframe
                      title={`Vista previa ${opts.title}`}
                      src={opts.previewUrl}
                      className="h-[380px] w-full border-0 bg-transparent"
                    />
                  ) : (
                    <img
                      src={opts.previewUrl}
                      alt={`${opts.title} ${event.name}`}
                      className="mx-auto max-h-[380px] w-auto max-w-full object-contain border-0 bg-transparent shadow-none"
                    />
                  )
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D2D6D0] bg-[#FFFFFF] py-8 px-4 text-center">
              <ImageIcon className="h-7 w-7 text-[#727570]" />
              <p className="mt-2 text-sm font-medium text-[#232323]">Sin archivo cargado</p>
              <p className="mt-1 text-xs text-[#525550]">
                JPG, PNG, WebP o PDF (hasta 10 MB).
              </p>
            </div>
          )}

          <div className="border-t border-[#E4E6E3] pt-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Horario de invitación
              </label>
              <input
                type="time"
                value={opts.timeValue}
                disabled={!canEdit}
                onChange={(e) => opts.onTimeChange(e.target.value)}
                className="w-full sm:w-44 rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-70"
              />
              <p className="mt-1 text-[11px] text-[#525550]">{opts.timeHint}</p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-[#232323]">
                  Texto arriba del formulario (opcional)
                </label>
                {canEdit && opts.formTextValue && (
                  <button
                    type="button"
                    onClick={() => opts.onFormTextChange('')}
                    className="text-[11px] text-[#525550] hover:text-[#111111] underline"
                  >
                    Quitar texto
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                maxLength={500}
                value={opts.formTextValue}
                disabled={!canEdit}
                onChange={(e) => opts.onFormTextChange(e.target.value)}
                placeholder="Texto opcional sobre el formulario."
                className="w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-70"
              />
            </div>
          </div>
        </div>

        {canEdit && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => handleSaveSettings(opts.segment)}
              disabled={isSaving}
              className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
            >
              {isSaving ? 'Guardando...' : 'Guardar horario y texto'}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Invitación
        </h2>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-sm text-[#8F3D38]">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-4 py-3 text-sm text-[#111111]">
          {feedback}
        </div>
      )}

      <form
        onSubmit={handleSaveInvitationMessage}
        className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-3.5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-base font-medium text-[#111111]">
              Mensaje al enviar la invitación
            </h3>
            <p className="mt-0.5 text-xs text-[#525550]">
              Párrafo que se envía por WhatsApp o email junto con el link de confirmación. Pueden personalizarlo los novios o la planner.
            </p>
          </div>
          {canEdit && invitationMessage.trim() !== DEFAULT_INVITATION_MESSAGE && (
            <button
              type="button"
              onClick={() => setInvitationMessage(DEFAULT_INVITATION_MESSAGE)}
              className="self-start text-xs font-medium text-[#5A684C] hover:underline shrink-0"
            >
              Restaurar mensaje genérico
            </button>
          )}
        </div>

        <div>
          <textarea
            rows={3}
            maxLength={1000}
            value={invitationMessage}
            disabled={!canEdit}
            onChange={(e) => setInvitationMessage(e.target.value)}
            placeholder={DEFAULT_INVITATION_MESSAGE}
            className="w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-70"
          />
          <p className="mt-1.5 text-[11px] text-[#525550]">
            El link personalizado se agrega automáticamente al final (o podés escribir{' '}
            <span className="font-mono text-[#111111]">[LINK]</span> donde quieras ubicarlo).
          </p>
        </div>

        <div className="rounded-xl border border-[#E4E6E3] bg-[#F8F9F7] px-3.5 py-3 space-y-1">
          <p className="text-[11px] font-medium text-[#525550]">Vista previa del mensaje:</p>
          <p className="text-xs text-[#111111] whitespace-pre-wrap break-all">
            {formatInvitationMessage(invitationMessage, sampleInviteUrl)}
          </p>
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingMessage}
              className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
            >
              {savingMessage ? 'Guardando...' : 'Guardar mensaje'}
            </button>
          </div>
        )}
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {renderCard({
          segment: 'a_comer',
          title: 'Invitación · A comer',
          subtitle: 'Archivo, horario y texto para el inicio del evento.',
          fileId: event.invitationFileId,
          fileName: event.invitationFileName,
          fileMime: event.invitationFileMime,
          previewUrl: previewAComerUrl,
          timeValue: timeAComer,
          onTimeChange: setTimeAComer,
          timeHint: defaultEventTime
            ? `Horario base del evento: ${defaultEventTime} hs.`
            : 'Horario visible en la invitación.',
          formTextValue: formTextAComer,
          onFormTextChange: setFormTextAComer,
        })}
        {renderCard({
          segment: 'despues_de_comer',
          title: 'Invitación · Después de comer',
          subtitle: 'Archivo, horario y texto para quienes llegan después de cenar.',
          fileId: event.invitationAfterFileId,
          fileName: event.invitationAfterFileName,
          fileMime: event.invitationAfterFileMime,
          previewUrl: previewDespuesUrl,
          timeValue: timeDespues,
          onTimeChange: setTimeDespues,
          timeHint: 'Ej. 23:30 hs.',
          formTextValue: formTextDespues,
          onFormTextChange: setFormTextDespues,
        })}
      </div>
    </div>
  );
};

// =======================
// DOWNLOADS TAB
// =======================
interface PrintPreviewData {
  eventName: string;
  eventCode: string;
  title: string;
  generatedAt: string;
  headers: string[];
  rows: string[][];
}

type OperationalReportType = 'info_general' | 'bebidas' | 'cocina' | 'timing';

const EVENT_TYPE_PRINT_LABELS: Record<string, string> = {
  casamiento: 'Casamiento',
  corporativo: 'Corporativo',
  xv: 'Fiesta de XV',
  cumpleanos: 'Cumpleaños',
  personalizado: 'Evento',
};

function formatGuestDietLabel(g: Guest): string {
  if (g.diet === 'celiac') {
    return g.celiacMode === 'sealed'
      ? 'Celíaco/a (Sellado)'
      : g.celiacMode === 'adapted'
      ? 'Celíaco/a (Adaptado)'
      : 'Celíaco/a';
  }
  if (g.diet === 'vegetarian') return 'Vegetariano/a';
  if (g.diet === 'vegan') return 'Vegano/a';
  if (g.diet === 'other') return g.dietOther || 'Otra restricción';
  return 'Ninguna';
}

export const DownloadsTab: React.FC<{
  event: EventSummary;
  guests: Guest[];
  tables?: SeatingTable[];
}> = ({ event, guests, tables = [] }) => {
  const [loadingPrint, setLoadingPrint] = useState<string | null>(null);
  const [printPreview, setPrintPreview] = useState<PrintPreviewData | null>(null);
  const [operationalPreview, setOperationalPreview] = useState<{
    type: OperationalReportType;
    title: string;
    production: EventProductionSheet;
    schedule: EventScheduleItem[];
    generatedAt: string;
  } | null>(null);
  const [error, setError] = useState('');

  const confirmedGuests = useMemo(
    () => guests.filter((g) => g.rsvpStatus === 'confirmed'),
    [guests]
  );
  const confirmedCount = confirmedGuests.length;
  const seatedConfirmedCount = useMemo(
    () =>
      confirmedGuests.filter(
        (g) => g.guestSegment !== 'despues_de_comer' && Boolean(g.tableId)
      ).length,
    [confirmedGuests]
  );
  const specialMenusGuests = useMemo(
    () => confirmedGuests.filter((g) => g.diet !== 'none'),
    [confirmedGuests]
  );
  const specialMenusCount = specialMenusGuests.length;

  const eventStatsForPdf = useMemo(() => {
    const aComer = confirmedGuests.filter((g) => g.guestSegment !== 'despues_de_comer');
    return {
      adultosComer: aComer.filter((g) => g.ageGroup === 'adulto').length,
      menoresComer: aComer.filter((g) => g.ageGroup === 'menor').length,
      adolescentesComer: aComer.filter((g) => g.ageGroup === 'adolescente').length,
      despuesComer: confirmedGuests.filter((g) => g.guestSegment === 'despues_de_comer').length,
    };
  }, [confirmedGuests]);

  const generalHeaderInfo = useMemo(() => {
    const rawType =
      event.eventType === 'personalizado' && event.customEventType?.trim()
        ? event.customEventType.trim()
        : EVENT_TYPE_PRINT_LABELS[event.eventType] || 'Evento';
    const fullDate = event.startAt ? formatLongDateFull(event.startAt) : 'Fecha a definir';
    const startT = event.startAt?.includes('T') ? event.startAt.split('T')[1].slice(0, 5) : '';
    const endT = event.endAt?.includes('T') ? event.endAt.split('T')[1].slice(0, 5) : '';
    const scheduleText =
      startT && endT ? `De ${startT} a ${endT}` : startT ? `Desde ${startT} hs` : 'Horario a definir';
    const coupleNames: string[] = [];
    if (event.partner1Name?.trim()) coupleNames.push(event.partner1Name.trim());
    if (event.partner2Name?.trim()) coupleNames.push(event.partner2Name.trim());
    const coupleDisplay = coupleNames.length > 0 ? coupleNames.join(' / ') : event.name;
    return {
      eventType: rawType,
      venueLine: event.venueName
        ? `${rawType} en ${event.venueName}${event.venueArea ? ` (${event.venueArea})` : ''}`
        : rawType,
      fullDate,
      scheduleText,
      coupleNames,
      coupleDisplay,
      executive: event.salesExecutive?.trim() || 'Sin asignar',
    };
  }, [event]);

  const operationalReports: {
    id: OperationalReportType;
    badgeTitle: string;
    cardTitle: string;
    description: string;
  }[] = [
    {
      id: 'info_general',
      badgeTitle: 'Informe General',
      cardTitle: 'Info General del evento',
      description:
        'Incluye datos generales, datos del salón, ambientación, menú completo y bebidas en recuadros listos para imprimir.',
    },
    {
      id: 'bebidas',
      badgeTitle: 'Responsable de Bebidas',
      cardTitle: 'Responsable de Bebidas',
      description:
        'Datos generales del evento arriba y detalle completo de barra libre y comentarios de bebidas debajo.',
    },
    {
      id: 'cocina',
      badgeTitle: 'Responsable de Cocina',
      cardTitle: 'Responsable de Cocina',
      description:
        'Datos generales del evento arriba y detalle completo del menú, recepción, torta, final de fiesta y dietas especiales.',
    },
    {
      id: 'timing',
      badgeTitle: 'Timing del evento',
      cardTitle: 'Timing del evento',
      description:
        'Hoja limpia con los datos generales del evento y el cronograma horario completo para coordinación.',
    },
  ];

  const guestReports = [
    {
      id: 'general',
      title: 'Lista general de invitados',
      description: 'Incluye invitados cargados, confirmados, pendientes, que no asisten, dietas y mesa asignada.',
      count: guests.length,
      emptyText: 'Todavía no hay invitados registrados.',
    },
    {
      id: 'mesas',
      title: 'Distribución por mesa',
      description: 'Listado ordenado por número de mesa con invitados confirmados.',
      count: seatedConfirmedCount,
      emptyText: 'No hay invitados confirmados asignados a mesas todavía.',
    },
    {
      id: 'recepcion',
      title: 'Planilla de recepción',
      description: 'Orden alfabético de confirmados con su mesa para el ingreso del evento.',
      count: confirmedCount,
      emptyText: 'No hay asistentes confirmados todavía.',
    },
    {
      id: 'menus',
      title: 'Menús especiales y alergias',
      description: 'Confirmados con celiaquía (sellado o adaptado), vegetarianismo, veganismo u otras restricciones.',
      count: specialMenusCount,
      emptyText: 'No hay confirmados con restricciones alimentarias.',
    },
  ];

  const handleOpenPrintPdf = async (type: string) => {
    setLoadingPrint(type);
    setError('');
    try {
      const data = await apiFetch<PrintPreviewData>(
        `/api/events/${event.id}/export/${type}?format=json`
      );
      setOperationalPreview(null);
      setPrintPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar la vista para PDF.');
    } finally {
      setLoadingPrint(null);
    }
  };

  const handleOpenOperationalPdf = async (rep: { id: OperationalReportType; badgeTitle: string }) => {
    setLoadingPrint(rep.id);
    setError('');
    try {
      const [production, schedule] = await Promise.all([
        apiFetch<EventProductionSheet>(`/api/events/${event.id}/production`),
        rep.id === 'timing'
          ? apiFetch<EventScheduleItem[]>(`/api/events/${event.id}/schedule`)
          : Promise.resolve([] as EventScheduleItem[]),
      ]);
      setPrintPreview(null);
      setOperationalPreview({
        type: rep.id,
        title: rep.badgeTitle,
        production,
        schedule,
        generatedAt: new Date().toLocaleString('es-AR', {
          timeZone: 'America/Argentina/Buenos_Aires',
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo preparar el informe PDF.');
    } finally {
      setLoadingPrint(null);
    }
  };

  const renderGeneralBox = (prod?: EventProductionSheet, includeStats = true) => {
    const tablesCountLabel =
      prod?.tablesSummaryOverride?.trim() || String(tables.length || 0);
    return (
      <div className="arpilar-print-keep space-y-1.5">
        <p className="text-center text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111]">
          Datos generales
        </p>
        <div className="border border-[#232323] p-3 text-xs text-[#111111] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 border-b border-[#D2D6D0] pb-2.5">
            <div className="space-y-1">
              <p className="font-bold text-[12.5px]">{generalHeaderInfo.venueLine}</p>
              {generalHeaderInfo.coupleNames.length > 0 ? (
                generalHeaderInfo.coupleNames.map((n, idx) => (
                  <p key={idx} className="font-semibold">
                    {n}
                  </p>
                ))
              ) : (
                <p className="font-semibold">{event.name}</p>
              )}
            </div>
            <div className="space-y-1">
              <p className="font-bold text-[12.5px]">{generalHeaderInfo.fullDate}</p>
              <p className="font-semibold tabular-nums">{generalHeaderInfo.scheduleText}</p>
              <p className="font-semibold">Ejecutiva: {generalHeaderInfo.executive}</p>
            </div>
          </div>

          {includeStats && (
            <>
              <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-[11.5px]">
                <div className="flex items-center justify-between max-w-[230px]">
                  <span>Adultos a comer</span>
                  <span className="font-bold tabular-nums">{eventStatsForPdf.adultosComer}</span>
                </div>
                <div className="flex items-center justify-between max-w-[230px]">
                  <span>Después de comer</span>
                  <span className="font-bold tabular-nums">{eventStatsForPdf.despuesComer}</span>
                </div>
                <div className="flex items-center justify-between max-w-[230px]">
                  <span>Menores a comer</span>
                  <span className="font-bold tabular-nums">{eventStatsForPdf.menoresComer}</span>
                </div>
                <div className="flex items-center justify-between max-w-[230px]">
                  <span>Cantidad de mesas</span>
                  <span className="font-bold tabular-nums">{tablesCountLabel}</span>
                </div>
                <div className="flex items-center justify-between max-w-[230px]">
                  <span>Adolescentes a comer</span>
                  <span className="font-bold tabular-nums">{eventStatsForPdf.adolescentesComer}</span>
                </div>
              </div>

              {prod?.generalComments?.trim() && (
                <div className="space-y-1 pt-1">
                  <p className="text-[11px] font-bold text-[#111111]">Comentarios</p>
                  <div className="border border-[#232323] px-2.5 py-2 text-[11px] font-semibold leading-snug whitespace-pre-wrap">
                    {prod.generalComments}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderSalonBox = (prod: EventProductionSheet) => (
    <div className="arpilar-print-keep space-y-1.5">
      <p className="text-center text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111]">
        Datos del salón
      </p>
      <div className="border border-[#232323] p-3 text-xs text-[#111111] space-y-2">
        <div className="grid grid-cols-[180px_1fr] gap-y-1.5 gap-x-4 text-[11.5px]">
          <span className="text-[#232323]">Tipo de Mesa Principal:</span>
          <span className="font-bold">{prod.salonHeadTableType || '—'}</span>

          <span className="text-[#232323]">Tipo mantelería salón:</span>
          <span className="font-bold">{prod.salonLinenType || '—'}</span>

          <span className="text-[#232323]">Detalles del salón:</span>
          <span className="font-bold">{prod.salonDetails || '—'}</span>

          <span className="text-[#232323]">Centros de Mesa:</span>
          <span className="font-bold">{prod.salonCenterpieces || '—'}</span>
        </div>

        {prod.salonComments.trim() && (
          <div className="space-y-1 pt-1">
            <p className="text-[11px] font-bold">Comentarios</p>
            <div className="border border-[#232323] px-2.5 py-1.5 text-[11px] font-semibold whitespace-pre-wrap">
              {prod.salonComments}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderDecorBox = (prod: EventProductionSheet) => (
    <div className="arpilar-print-keep space-y-1.5">
      <p className="text-center text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111]">
        Datos de la ambientación
      </p>
      <div className="border border-[#232323] p-3 text-xs text-[#111111] space-y-2.5">
        <div className="grid grid-cols-3 gap-3 border-b border-[#D2D6D0] pb-2 text-[11.5px]">
          <div>
            Livings en interiores: <span className="font-bold tabular-nums">{prod.decorLivingIndoor || '0'}</span>
          </div>
          <div>
            Livings en galerías: <span className="font-bold tabular-nums">{prod.decorLivingGallery || '0'}</span>
          </div>
          <div>
            Livings en exterior: <span className="font-bold tabular-nums">{prod.decorLivingOutdoor || '0'}</span>
          </div>
        </div>

        <div className="space-y-1 text-[11.5px]">
          <p className="font-bold">Detalle de la Ambientación</p>
          <p className="whitespace-pre-wrap">{prod.decorDetail || '—'}</p>
          <div className="flex items-center justify-between max-w-md pt-1">
            <span>Mesas altas con banquetas:</span>
            <span className="font-bold tabular-nums">{prod.decorHighTables || '0'}</span>
          </div>
        </div>

        {prod.decorComments.trim() && (
          <div className="space-y-1 pt-1">
            <p className="text-[11px] font-bold">Comentarios</p>
            <div className="border border-[#232323] px-2.5 py-1.5 text-[11px] font-semibold whitespace-pre-wrap">
              {prod.decorComments}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderMenuBox = (prod: EventProductionSheet) => (
    <div className="space-y-1.5">
      <p className="text-center text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111]">
        Datos del menú
      </p>
      <div className="border border-[#232323] p-3.5 text-xs text-[#111111] space-y-4">
        {/* RECEPCION */}
        <div className="arpilar-print-keep space-y-2">
          <p className="text-center text-[11.5px] font-bold uppercase tracking-[0.06em]">
            Recepción
          </p>
          {prod.menuReceptionStations.trim() && (
            <div className="space-y-1">
              <p className="text-[11px] font-bold text-[#111111]">Estaciones incluidas</p>
              <p className="text-[11px] leading-relaxed whitespace-pre-wrap">
                {prod.menuReceptionStations}
              </p>
            </div>
          )}
          {prod.menuReceptionPremium.trim() && (
            <div className="space-y-1">
              <p className="text-center text-[11px] font-bold uppercase tracking-[0.04em]">
                Islas Premium / Opcionales
              </p>
              <p className="text-[11px] leading-relaxed whitespace-pre-wrap">
                {prod.menuReceptionPremium}
              </p>
            </div>
          )}
          {prod.menuReceptionComments.trim() && (
            <div className="space-y-1">
              <p className="text-[11px] font-bold">Comentarios</p>
              <div className="border border-[#232323] px-2.5 py-1.5 text-[11px] font-semibold whitespace-pre-wrap">
                {prod.menuReceptionComments}
              </div>
            </div>
          )}
          {!prod.menuReceptionStations.trim() &&
            !prod.menuReceptionPremium.trim() &&
            !prod.menuReceptionComments.trim() && (
              <p className="text-[11px] text-[#525550]">Sin detalles de recepción cargados.</p>
            )}
        </div>

        {/* MENU */}
        <div className="arpilar-print-keep space-y-2 border-t border-[#D2D6D0] pt-3">
          <p className="text-center text-[11.5px] font-bold uppercase tracking-[0.06em]">Menú</p>
          <div className="space-y-2 text-[11px]">
            <div>
              <p className="font-bold">Plato Principal:</p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                {prod.menuMainCourse || '—'}
              </p>
            </div>
            <div>
              <p className="font-bold">Postre:</p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                {prod.menuDessert || '—'}
              </p>
            </div>
            {prod.menuComments.trim() && (
              <div className="space-y-1 pt-1">
                <p className="font-bold">Comentarios</p>
                <div className="border border-[#232323] px-2.5 py-1.5 font-semibold whitespace-pre-wrap">
                  {prod.menuComments}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* DIETAS CONFIRMADAS */}
        {specialMenusGuests.length > 0 && (
          <div className="arpilar-print-keep space-y-1.5 border-t border-[#D2D6D0] pt-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.04em]">
              Restricciones alimentarias confirmadas ({specialMenusGuests.length})
            </p>
            <table className="w-full border-collapse border border-[#BFC4BC] text-[10.5px]">
              <thead>
                <tr className="bg-[#F4F5F4]">
                  <th className="border border-[#BFC4BC] px-2 py-1 text-left font-bold">Invitado</th>
                  <th className="border border-[#BFC4BC] px-2 py-1 text-left font-bold">Restricción</th>
                </tr>
              </thead>
              <tbody>
                {specialMenusGuests.map((g) => (
                  <tr key={g.id}>
                    <td className="border border-[#BFC4BC] px-2 py-1">
                      {g.lastName}, {g.firstName}
                    </td>
                    <td className="border border-[#BFC4BC] px-2 py-1">{formatGuestDietLabel(g)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* OTROS */}
        {(prod.menuCake.trim() || prod.menuSweetTable.trim() || prod.menuPartyEnd.trim()) && (
          <div className="arpilar-print-keep space-y-2 border-t border-[#D2D6D0] pt-3 text-[11px]">
            <p className="text-center text-[11.5px] font-bold uppercase tracking-[0.06em]">Otros</p>
            {prod.menuCake.trim() && (
              <p>
                <span className="font-bold">Torta principal:</span> {prod.menuCake}
              </p>
            )}
            {prod.menuSweetTable.trim() && (
              <div>
                <p className="font-bold">Mesa Dulce:</p>
                <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">{prod.menuSweetTable}</p>
              </div>
            )}
            {prod.menuPartyEnd.trim() && (
              <div>
                <p className="font-bold">Final de fiesta:</p>
                <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">{prod.menuPartyEnd}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  const renderDrinksBox = (prod: EventProductionSheet) => (
    <div className="arpilar-print-keep space-y-1.5">
      <p className="text-center text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111]">
        Datos de las bebidas
      </p>
      <div className="border border-[#232323] p-3 text-xs text-[#111111] space-y-3">
        <div className="space-y-1">
          <p className="text-[11px] font-bold">Opciones de barra libre</p>
          <p className="text-[11.5px] whitespace-pre-wrap leading-relaxed">
            {prod.drinksBarOptions || '—'}
          </p>
        </div>

        {prod.drinksComments.trim() && (
          <div className="space-y-1">
            <p className="text-[11px] font-bold">Comentarios</p>
            <div className="border border-[#232323] px-2.5 py-2 text-[11px] font-semibold whitespace-pre-wrap">
              {prod.drinksComments}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="border-b border-[#E4E6E3] pb-3 sm:pb-4">
        <h2 className="text-lg sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Descargas e informes
        </h2>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs sm:text-sm text-[#8F3D38]">
          {error}
        </div>
      )}

      {/* Informes operativos del evento (PDFs) */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm sm:text-base font-medium text-[#111111]">
            Informes operativos del evento
          </h3>
        </div>

        <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
          {operationalReports.map((rep) => (
            <div
              key={rep.id}
              className="flex flex-col justify-between rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6"
            >
              <div>
                <h4 className="text-base font-medium text-[#111111]">{rep.cardTitle}</h4>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenOperationalPdf(rep)}
                  disabled={loadingPrint === rep.id}
                  className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{loadingPrint === rep.id ? 'Preparando...' : 'Ver / Guardar PDF'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Listados de invitados (Excel + PDF) */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm sm:text-base font-medium text-[#111111]">
            Listados de invitados
          </h3>
        </div>

        <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
          {guestReports.map((rep) => {
            const disabled = rep.count === 0;
            return (
              <div
                key={rep.id}
                className="flex flex-col justify-between rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-6"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-base font-medium text-[#111111]">{rep.title}</h4>
                    <span className="text-xs font-medium text-[#525550] tabular-nums shrink-0">
                      {rep.count} reg.
                    </span>
                  </div>
                  {disabled && (
                    <p className="mt-2 text-xs font-medium text-[#8A6823]">{rep.emptyText}</p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {disabled ? (
                    <>
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center gap-2 rounded-full border border-[#E4E6E3] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#727570] cursor-not-allowed"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        <span>Excel (.xlsx)</span>
                      </button>
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center gap-2 rounded-full border border-[#E4E6E3] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#727570] cursor-not-allowed"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>Vista PDF</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthedFile(
                            `/api/events/${event.id}/export/${rep.id}`,
                            `${event.code}_${rep.id}.xlsx`
                          ).catch((err) =>
                            setError(
                              err instanceof Error ? err.message : 'No se pudo descargar el Excel.'
                            )
                          )
                        }
                        className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] transition"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Descargar Excel</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenPrintPdf(rep.id)}
                        disabled={loadingPrint === rep.id}
                        className="inline-flex items-center gap-2 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
                      >
                        <Printer className="h-3.5 w-3.5 text-[#6F7E60]" />
                        <span>{loadingPrint === rep.id ? 'Preparando...' : 'Imprimir / Guardar PDF'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Printable Guest List Preview Modal (via portal for clean PDF printing) */}
      {printPreview &&
        createPortal(
          <div className="arpilar-print-portal fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/50 p-3 sm:p-4 overflow-y-auto">
            <div className="arpilar-print-portal-card w-full max-w-4xl rounded-2xl border border-[#E4E6E3] bg-white p-4 sm:p-6 shadow-2xl max-h-[90vh] flex flex-col">
              <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] pb-4">
                <h3 className="text-base sm:text-lg font-medium text-[#111111]">
                  Vista de impresión / Guardar como PDF
                </h3>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-4 sm:px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] transition"
                  >
                    <Printer className="h-4 w-4" />
                    <span>Imprimir / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintPreview(null)}
                    className="rounded-full p-2 text-[#525550] hover:bg-[#F4F5F4]"
                    aria-label="Cerrar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="arpilar-print-scroll mt-4 overflow-y-auto flex-1 pr-1">
                <div id="arpilar-print-sheet" className="font-sans space-y-4 text-[#111111]">
                  <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#232323] pb-2.5">
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#525550]">
                        ARPILAR · #{printPreview.eventCode}
                      </p>
                      <h4 className="font-sans text-lg sm:text-xl font-semibold text-[#111111] break-words">
                        {printPreview.eventName} — {printPreview.title}
                      </h4>
                    </div>
                    <p className="text-[11px] text-[#525550]">Generado: {printPreview.generatedAt}</p>
                  </div>

                  {/* Datos generales al inicio de todo PDF */}
                  {renderGeneralBox(undefined, false)}

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[480px] border-collapse border border-[#BFC4BC] text-left text-xs">
                      <thead>
                        <tr className="bg-[#F4F5F4]">
                          {printPreview.headers.map((h, i) => (
                            <th
                              key={i}
                              className="border border-[#BFC4BC] px-3 py-2 font-semibold text-[#232323]"
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {printPreview.rows.map((r, rIdx) => (
                          <tr key={rIdx}>
                            {r.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="border border-[#BFC4BC] px-3 py-2 text-[#111111]"
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Printable Operational PDF Preview Modal (Info General, Bebidas, Cocina, Timing) */}
      {operationalPreview &&
        createPortal(
          <div className="arpilar-print-portal fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/50 p-3 sm:p-4 overflow-y-auto">
            <div className="arpilar-print-portal-card w-full max-w-4xl rounded-2xl border border-[#E4E6E3] bg-white p-4 sm:p-6 shadow-2xl max-h-[90vh] flex flex-col">
              <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E6E3] pb-4">
                <h3 className="text-base sm:text-lg font-medium text-[#111111]">
                  {operationalPreview.title} — Vista para PDF
                </h3>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-4 sm:px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] transition"
                  >
                    <Printer className="h-4 w-4" />
                    <span>Imprimir / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOperationalPreview(null)}
                    className="rounded-full p-2 text-[#525550] hover:bg-[#F4F5F4]"
                    aria-label="Cerrar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="arpilar-print-scroll mt-4 overflow-y-auto flex-1 pr-1">
                <div
                  id="arpilar-print-sheet"
                  className="arpilar-print-portrait font-sans space-y-5 text-[#111111]"
                >
                  {operationalPreview.type === 'timing' ? (
                    <div className="space-y-6 p-2 sm:p-4">
                      <div className="text-center space-y-0.5 pb-2 border-b border-[#E4E6E3]">
                        <p className="text-xl font-medium tracking-[0.22em] text-[#727570]">
                          ARPILAR
                        </p>
                        <p className="text-xs italic text-[#727570]">El arte de organizar</p>
                      </div>

                      {renderGeneralBox(operationalPreview.production, false)}

                      <div className="space-y-3 pt-2">
                        <p className="text-sm font-bold uppercase tracking-[0.06em] text-[#111111]">
                          TIMING:
                        </p>
                        {operationalPreview.schedule.length === 0 ? (
                          <p className="text-xs text-[#525550]">
                            Todavía no hay horarios cargados en Organización del evento · Timing.
                          </p>
                        ) : (
                          <ul className="space-y-2.5 text-sm text-[#111111]">
                            {operationalPreview.schedule.map((item) => (
                              <li key={item.id} className="leading-snug">
                                <span className="font-bold tabular-nums">
                                  {item.startTime}
                                  {item.endTime ? ` a ${item.endTime}` : ''}
                                </span>
                                {' - '}
                                <span className="font-semibold">{item.title}</span>
                                {item.notes && (
                                  <span className="block text-xs text-[#525550] mt-0.5">
                                    {item.notes}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Header bar matching Arpilar operational sheets */}
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4E6E3] pb-3">
                        <div className="text-[10.5px] text-[#525550] tabular-nums">
                          {operationalPreview.generatedAt}
                        </div>
                        <div className="text-center">
                          <p className="text-xs font-medium tracking-[0.18em] text-[#525550]">
                            ARPILAR · El arte de organizar
                          </p>
                          <p className="text-[11px] font-semibold text-[#111111] mt-0.5">
                            {event.name} · #{event.code}
                          </p>
                        </div>
                        <div className="border border-[#232323] px-3 py-1.5 min-w-[170px] text-center">
                          <p className="text-xs font-bold text-[#111111]">
                            {operationalPreview.title}
                          </p>
                        </div>
                      </div>

                      {renderGeneralBox(operationalPreview.production, true)}

                      {operationalPreview.type === 'info_general' && (
                        <>
                          {renderSalonBox(operationalPreview.production)}
                          {renderDecorBox(operationalPreview.production)}
                          {renderMenuBox(operationalPreview.production)}
                          {renderDrinksBox(operationalPreview.production)}
                        </>
                      )}

                      {operationalPreview.type === 'bebidas' &&
                        renderDrinksBox(operationalPreview.production)}

                      {operationalPreview.type === 'cocina' &&
                        renderMenuBox(operationalPreview.production)}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

// =======================
// NOTIFICATIONS TAB
// =======================
export const NotificationsTab: React.FC<{
  eventId?: string;
  eventName?: string;
  notifications: NotificationItem[];
  onRefresh: () => Promise<void>;
  onNavigateSection?: (eventId: string, section: string, linkId?: string) => void;
}> = ({ eventId, notifications, onRefresh, onNavigateSection }) => {
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(
    () => (eventId ? notifications.filter((n) => n.eventId === eventId) : notifications),
    [eventId, notifications]
  );

  const unreadCount = useMemo(() => filtered.filter((n) => !n.readAt).length, [filtered]);

  const browserPermission =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';

  const handleMarkOneRead = async (n: NotificationItem) => {
    try {
      if (!n.readAt) {
        await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
        await onRefresh();
      }
      if (onNavigateSection && n.targetSection) {
        onNavigateSection(n.eventId || '', n.targetSection, n.linkId);
      }
    } catch {
      // keep UI resilient
    }
  };

  const handleMarkAllRead = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      await onRefresh();
    } catch {
      // keep UI resilient
    } finally {
      setBusy(false);
    }
  };

  const handleRequestBrowserPush = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      await Notification.requestPermission();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#E4E6E3] pb-4">
        <h2 className="text-2xl sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
          Notificaciones
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {browserPermission === 'default' && (
            <button
              type="button"
              onClick={handleRequestBrowserPush}
              className="inline-flex items-center gap-2 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
            >
              <Bell className="h-3.5 w-3.5 text-[#6F7E60]" />
              <span>Habilitar avisos del navegador</span>
            </button>
          )}
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
            >
              <CheckCheck className="h-4 w-4 text-[#6F7E60]" />
              <span>Marcar todas como leídas ({unreadCount})</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-12 text-center">
          <Bell className="mx-auto h-8 w-8 text-[#727570]" />
          <p className="mt-3 text-sm font-medium text-[#111111]">Sin notificaciones por ahora</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((n) => {
            const isUnread = !n.readAt;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => handleMarkOneRead(n)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  isUnread
                    ? 'border-[#8D987F] bg-[#F1F3EE]/80 hover:bg-[#F1F3EE]'
                    : 'border-[#E4E6E3] bg-white hover:bg-[#F4F5F4]/60'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {isUnread && (
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#6F7E60]" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-[#111111]">{n.title}</p>
                      <p className="mt-0.5 text-xs text-[#232323]">{n.body}</p>
                      {!eventId && (
                        <p className="mt-1 text-[11px] font-medium text-[#5A684C]">
                          {n.eventName}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-[#525550] tabular-nums">
                    {formatEventDateTime(n.createdAt)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
