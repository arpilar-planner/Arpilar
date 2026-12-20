import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  MapPin,
} from 'lucide-react';
import { apiFetch, formatEventDateTime, formatShortDate } from '../lib/api';
import type { DietType, GuestAgeGroup, GuestSegment } from '../types';
import { ArpilarLogo } from './ArpilarLogo';

interface PublicPrefillGuest {
  lastName: string;
  firstName: string;
  email: string;
  ageGroup: GuestAgeGroup;
  guestSegment: GuestSegment;
  allowedCompanions: number;
  rsvpStatus: string;
  diet: DietType;
  celiacMode: '' | 'sealed' | 'adapted';
  dietOther: string;
  comment: string;
}

interface PublicEventInfo {
  id: string;
  code: string;
  name: string;
  partner1Name: string;
  partner2Name: string;
  eventType: string;
  customEventType: string;
  startAt: string;
  endAt: string;
  venueName: string;
  venueArea: string;
  locationText: string;
  venueMapsUrl?: string;
  invitationSegment: GuestSegment;
  invitationTime: string;
  invitationFormText: string;
  hasInvitationFile: boolean;
  invitationMime: string | null;
  invitationName: string | null;
  prefillGuest?: PublicPrefillGuest | null;
}

interface PersonForm {
  lastName: string;
  firstName: string;
  diet: DietType;
  celiacMode: '' | 'sealed' | 'adapted';
  dietOther: string;
  email: string;
  ageGroup: GuestAgeGroup;
}

const emptyPerson = (): PersonForm => ({
  lastName: '',
  firstName: '',
  diet: 'none',
  celiacMode: '',
  dietOther: '',
  email: '',
  ageGroup: 'adulto',
});

export const PublicInvitationView: React.FC<{
  code: string;
  inviteToken?: string | null;
  invitePayloadToken?: string | null;
  onExitToLogin?: () => void;
}> = ({ code, inviteToken, invitePayloadToken, onExitToLogin }) => {
  const [event, setEvent] = useState<PublicEventInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [primary, setPrimary] = useState<PersonForm>(emptyPerson());
  const [attending, setAttending] = useState<boolean>(true);
  const [comment, setComment] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submittedMessage, setSubmittedMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);
    const params = new URLSearchParams();
    if (inviteToken) params.set('inv', inviteToken);
    if (invitePayloadToken) params.set('g', invitePayloadToken);
    const qs = params.toString() ? `?${params.toString()}` : '';
    apiFetch<PublicEventInfo>(`/api/public/event/${encodeURIComponent(code)}${qs}`)
      .then((data) => {
        if (!active) return;
        setEvent(data);
        if (data.prefillGuest) {
          const pg = data.prefillGuest;
          setPrimary({
            ...emptyPerson(),
            lastName: pg.lastName || '',
            firstName: pg.firstName || '',
            email: pg.email || '',
            ageGroup: pg.ageGroup || 'adulto',
            diet: pg.diet || 'none',
            celiacMode: pg.celiacMode || '',
            dietOther: pg.dietOther || '',
          });
          setComment(pg.comment || '');
          if (pg.rsvpStatus === 'declined') {
            setAttending(false);
          } else {
            setAttending(true);
          }
        } else {
          setPrimary(emptyPerson());
          setComment('');
          setAttending(true);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [code, inviteToken, invitePayloadToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || submitting) return;
    setFormError('');
    setSubmitting(true);
    try {
      const primaryPayload: PersonForm =
        event.prefillGuest?.guestSegment === 'despues_de_comer' ||
        event.invitationSegment === 'despues_de_comer'
          ? { ...primary, diet: 'none', celiacMode: '', dietOther: '' }
          : primary;
      const res = await apiFetch<{
        ok: boolean;
        submissionId: string;
        eventId: string;
        totalPeople: number;
        message: string;
      }>(`/api/public/rsvp/${encodeURIComponent(event.code)}`, {
        method: 'POST',
        body: JSON.stringify({
          primary: primaryPayload,
          attending,
          companions: [],
          comment,
          inviteToken: inviteToken || undefined,
          invitePayloadToken: invitePayloadToken || undefined,
        }),
      });
      // Optional Firestore audit mirror loaded lazily so guest initial JS stays lightweight
      import('../services/firestoreSync')
        .then(({ recordPublicRsvpToFirestore }) =>
          recordPublicRsvpToFirestore(res.eventId, {
            submissionId: res.submissionId,
            primaryLastName: primary.lastName,
            primaryFirstName: primary.firstName,
            attending,
            totalPeople: res.totalPeople,
          })
        )
        .catch(() => {});
      setSubmittedMessage(res.message);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo enviar tu respuesta.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-[#525550]">
        Cargando invitación...
      </div>
    );
  }

  if (notFound || !event) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center">
        <ArpilarLogo compact />
        <h1 className="mt-6 text-2xl font-medium tracking-[-0.025em] text-[#111111]">
          Invitación no encontrada
        </h1>
        <p className="mt-2 max-w-md text-sm text-[#525550]">
          Verificá que el enlace recibido esté completo o consultá con los anfitriones.
        </p>
        {onExitToLogin && (
          <button
            type="button"
            onClick={onExitToLogin}
            className="mt-6 rounded-full bg-[#111111] px-6 py-2.5 text-xs font-medium text-white transition hover:bg-[#232323]"
          >
            Ir a Arpilar Planner
          </button>
        )}
      </div>
    );
  }

  const isNameLocked = Boolean(event.prefillGuest);
  const isAfterDinner =
    event.prefillGuest?.guestSegment === 'despues_de_comer' ||
    event.invitationSegment === 'despues_de_comer';

  const datePart = event.startAt ? event.startAt.split('T')[0] : '';
  const displayDateTime = event.invitationTime
    ? formatEventDateTime(datePart ? `${datePart}T${event.invitationTime}` : '')
    : isAfterDinner
    ? datePart
      ? formatShortDate(datePart)
      : 'Sin fecha'
    : formatEventDateTime(event.startAt);

  const invitationFileUrl = `/api/public/invitation/${encodeURIComponent(
    event.code
  )}/file?segment=${encodeURIComponent(event.invitationSegment || 'a_comer')}`;

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <header className="border-b border-[#E4E6E3] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 sm:h-16 max-w-4xl items-center justify-between gap-2 px-3 sm:px-5">
          <ArpilarLogo compact className="shrink-0" />
          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            <a
              href="#confirmar-asistencia"
              className="rounded-full bg-[#111111] px-3 py-1.5 sm:px-5 sm:py-2 text-[11px] sm:text-xs font-medium text-white transition hover:bg-[#232323] whitespace-nowrap"
            >
              <span className="sm:hidden">Confirmar</span>
              <span className="hidden sm:inline">Confirmar asistencia</span>
            </a>
            {onExitToLogin && (
              <button
                type="button"
                onClick={onExitToLogin}
                className="rounded-full border border-[#D2D6D0] bg-white px-3 py-1.5 sm:px-4 text-[11px] sm:text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4] whitespace-nowrap"
              >
                Ingresar
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-3.5 py-6 sm:px-4 sm:py-12 space-y-8 sm:space-y-10">
        {/* Invitación: contenedor transparente y sin borde */}
        <section className="bg-transparent border-0 flex flex-col items-center">
          {event.hasInvitationFile ? (
            event.invitationMime === 'application/pdf' ? (
              <div className="w-full max-w-2xl bg-transparent border-0 space-y-3 text-center">
                <iframe
                  src={invitationFileUrl}
                  title={event.name}
                  className="w-full h-[380px] sm:h-[540px] bg-transparent border-0"
                />
                <a
                  href={invitationFileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-full border border-[#D2D6D0] bg-white px-5 py-2.5 text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#6F7E60]" />
                  <span>Abrir invitación PDF</span>
                </a>
              </div>
            ) : (
              <img
                src={invitationFileUrl}
                alt={event.name}
                className="max-h-[720px] w-auto max-w-full object-contain bg-transparent border-0"
              />
            )
          ) : (
            <div className="w-full max-w-xl py-8 text-center space-y-4">
              <h1 className="font-serif text-4xl sm:text-5xl font-medium text-[#111111] leading-tight">
                {event.eventType === 'casamiento' && event.partner1Name && event.partner2Name
                  ? `${event.partner1Name} & ${event.partner2Name}`
                  : event.name}
              </h1>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2 text-sm text-[#232323]">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="h-4 w-4 text-[#6F7E60]" />
                  {displayDateTime}
                </span>
                {event.venueName && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#6F7E60]" />
                    {event.venueName}
                    {event.venueArea ? ` · ${event.venueArea}` : ''}
                  </span>
                )}
              </div>
              {event.locationText && (
                <p className="text-xs text-[#525550]">{event.locationText}</p>
              )}
              {event.venueMapsUrl && (
                <a
                  href={event.venueMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#5A684C] underline underline-offset-2 hover:text-[#111111]"
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span>Ver ubicación en Google Maps</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              )}
            </div>
          )}
        </section>

        {/* Formulario RSVP */}
        <section
          id="confirmar-asistencia"
          className="rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] p-4 sm:p-10"
        >
          {submittedMessage ? (
            <div className="py-10 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F1F3EE] text-[#6F7E60]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-2xl font-medium tracking-[-0.025em] text-[#111111]">
                {submittedMessage}
              </h2>
              <p className="text-sm text-[#525550]">
                {event.name} · {displayDateTime}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmittedMessage('');
                  if (event.prefillGuest) {
                    const pg = event.prefillGuest;
                    setPrimary({
                      ...emptyPerson(),
                      lastName: pg.lastName || '',
                      firstName: pg.firstName || '',
                      email: pg.email || '',
                      ageGroup: pg.ageGroup || 'adulto',
                      diet: pg.diet || 'none',
                      celiacMode: pg.celiacMode || '',
                      dietOther: pg.dietOther || '',
                    });
                    setComment(pg.comment || '');
                  } else {
                    setPrimary(emptyPerson());
                    setComment('');
                  }
                }}
                className="mt-4 rounded-full border border-[#D2D6D0] bg-white px-5 py-2 text-xs font-medium text-[#232323] transition hover:bg-[#F4F5F4]"
              >
                Modificar respuesta
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <h2 className="text-2xl sm:text-[28px] font-medium tracking-[-0.025em] text-[#111111]">
                  Confirmar asistencia
                </h2>
                {event.invitationFormText?.trim() && (
                  <p className="mt-1.5 text-xs text-[#525550]">
                    {event.invitationFormText}
                  </p>
                )}
              </div>

              {formError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs text-[#8F3D38]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* 1. Apellido y Nombre */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Apellido *
                  </label>
                  <input
                    type="text"
                    maxLength={150}
                    readOnly={isNameLocked}
                    tabIndex={isNameLocked ? -1 : undefined}
                    value={primary.lastName}
                    onChange={(e) => {
                      if (!isNameLocked) setPrimary({ ...primary, lastName: e.target.value });
                    }}
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-base sm:text-sm focus:outline-none ${
                      isNameLocked
                        ? 'border-[#E4E6E3] bg-[#F4F5F4] text-[#232323] cursor-not-allowed'
                        : 'border-[#D2D6D0] bg-[#FFFFFF] text-[#111111] focus:border-[#6F7E60] focus:bg-white'
                    }`}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Nombre *
                  </label>
                  <input
                    type="text"
                    maxLength={150}
                    readOnly={isNameLocked}
                    tabIndex={isNameLocked ? -1 : undefined}
                    value={primary.firstName}
                    onChange={(e) => {
                      if (!isNameLocked) setPrimary({ ...primary, firstName: e.target.value });
                    }}
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-base sm:text-sm focus:outline-none ${
                      isNameLocked
                        ? 'border-[#E4E6E3] bg-[#F4F5F4] text-[#232323] cursor-not-allowed'
                        : 'border-[#D2D6D0] bg-[#FFFFFF] text-[#111111] focus:border-[#6F7E60] focus:bg-white'
                    }`}
                    required
                  />
                </div>
              </div>

              {/* 2. ¿Vas a asistir? */}
              <div>
                <p className="text-xs font-medium text-[#232323] mb-2">¿Vas a asistir? *</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setAttending(true)}
                    className={`rounded-full border px-4 py-3 text-sm font-medium transition ${
                      attending
                        ? 'border-[#6F7E60] bg-[#F1F3EE] text-[#111111]'
                        : 'border-[#E4E6E3] bg-[#FFFFFF] text-[#232323] hover:bg-[#F4F5F4]'
                    }`}
                  >
                    Sí, voy a estar
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttending(false)}
                    className={`rounded-full border px-4 py-3 text-sm font-medium transition ${
                      !attending
                        ? 'border-[#232323] bg-[#F4F5F4] text-[#111111]'
                        : 'border-[#E4E6E3] bg-[#FFFFFF] text-[#232323] hover:bg-[#F4F5F4]'
                    }`}
                  >
                    No puedo asistir
                  </button>
                </div>
              </div>

              {/* 3. Restricción alimentaria (solo para invitados a comer) */}
              {!isAfterDinner && (
                <div>
                  <label className="block text-xs font-medium text-[#232323] mb-1.5">
                    Restricción alimentaria {attending ? '*' : '(opcional si no asistís)'}
                  </label>
                  <select
                    disabled={!attending}
                    value={primary.diet}
                    onChange={(e) =>
                      setPrimary({
                        ...primary,
                        diet: e.target.value as DietType,
                        celiacMode: e.target.value === 'celiac' ? primary.celiacMode : '',
                      })
                    }
                    className="w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3.5 py-2.5 text-base sm:text-sm text-[#111111] disabled:opacity-50 focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  >
                    <option value="none">Ninguna</option>
                    <option value="celiac">Celíaco/a</option>
                    <option value="vegetarian">Vegetariano/a</option>
                    <option value="vegan">Vegano/a</option>
                    <option value="other">Otro</option>
                  </select>

                  {attending && primary.diet === 'celiac' && (
                    <div className="mt-3 space-y-2 rounded-xl border border-[#8D987F] bg-[#FFFFFF] p-4">
                      <p className="text-xs font-medium text-[#111111]">Modalidad de menú celíaco *</p>
                      <label className="flex items-start gap-2.5 text-xs text-[#111111] cursor-pointer">
                        <input
                          type="radio"
                          name="primary-celiac"
                          checked={primary.celiacMode === 'sealed'}
                          onChange={() => setPrimary({ ...primary, celiacMode: 'sealed' })}
                          className="mt-0.5 accent-[#6F7E60]"
                        />
                        <span>
                          <strong>Menú sellado:</strong> 100% libre de gluten.
                        </span>
                      </label>
                      <label className="flex items-start gap-2.5 text-xs text-[#111111] cursor-pointer">
                        <input
                          type="radio"
                          name="primary-celiac"
                          checked={primary.celiacMode === 'adapted'}
                          onChange={() => setPrimary({ ...primary, celiacMode: 'adapted' })}
                          className="mt-0.5 accent-[#6F7E60]"
                        />
                        <span>
                          <strong>Menú adaptado:</strong> mismo menú del evento elaborado con ingredientes libres de gluten; no se garantiza ausencia de contaminación cruzada.
                        </span>
                      </label>
                    </div>
                  )}

                  {attending && primary.diet === 'other' && (
                    <input
                      type="text"
                      maxLength={250}
                      value={primary.dietOther}
                      onChange={(e) => setPrimary({ ...primary, dietOther: e.target.value })}
                      placeholder="Especificá tu restricción alimentaria *"
                      className="mt-2.5 w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3.5 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                      required
                    />
                  )}
                </div>
              )}

              {/* 4. Comentario adicional */}
              <div>
                <label className="block text-xs font-medium text-[#232323] mb-1.5">
                  Comentario adicional
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Mensaje opcional para los anfitriones..."
                  className="w-full rounded-xl border border-[#D2D6D0] bg-[#FFFFFF] px-3.5 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex justify-end border-t border-[#E4E6E3] pt-5">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full sm:w-auto rounded-full bg-[#111111] px-7 py-3 text-sm font-medium text-white transition hover:bg-[#232323] disabled:opacity-60"
                >
                  {submitting ? 'Enviando...' : 'Enviar respuesta'}
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
};
