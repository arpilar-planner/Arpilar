import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Send, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { UserRole } from '../types';

interface ChatMessage {
  id: string;
  sender: 'assistant' | 'user' | 'error';
  text: string;
}

const FAQ_BY_SCREEN: Record<string, string[]> = {
  invitados: [
    '¿Cómo agrego invitados a la lista?',
    '¿Cómo importo o descargo un Excel?',
    '¿Cómo confirmo asistencia?',
  ],
  mesas: [
    '¿Cómo creo y organizo las mesas?',
    '¿Cómo asigno invitados a una mesa?',
  ],
  proveedores: [
    '¿Cómo agrego proveedores al evento?',
    '¿Cuándo se habilitan Menú y Barra?',
  ],
  organizacion: [
    '¿Cómo uso el Timing del evento?',
    '¿Cuándo se habilitan Menú y Barra?',
    '¿Cómo funciona el editor de Layout?',
  ],
  notas: [
    '¿Quién puede ver mis notas?',
    '¿Cómo busco notas de otros eventos?',
  ],
  mis_eventos: [
    '¿Cómo paso de tarjetas a la tabla completa?',
    '¿Cómo filtro y oculto columnas?',
  ],
};

const DEFAULT_FAQS = [
  '¿Qué puedo hacer en esta pantalla?',
  '¿Cómo veo las notas del evento?',
  '¿Qué permisos tiene mi perfil?',
];

export const AssistantPanel: React.FC<{
  screenId: string;
  screenLabel: string;
  userRole: UserRole;
  isPlannerManager?: boolean;
  /** Lift the FAB slightly higher when placed above the Notas FAB inside EventWorkspace */
  aboveNotesFab?: boolean;
}> = ({ screenId, screenLabel, userRole, isPlannerManager = false, aboveNotesFab = false }) => {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const roleLabel = useMemo(() => {
    if (userRole === 'couple') return 'Novios';
    if (userRole === 'admin') return 'Administrador';
    if (userRole === 'executive') return 'Comercial / Dirección';
    return isPlannerManager ? 'Planner Manager' : 'Planner';
  }, [userRole, isPlannerManager]);

  const faqs = useMemo(() => {
    const key = screenId.toLowerCase();
    for (const [k, list] of Object.entries(FAQ_BY_SCREEN)) {
      if (key.includes(k)) return list;
    }
    return DEFAULT_FAQS;
  }, [screenId]);

  useEffect(() => {
    if (!open || configured !== null) return;
    let active = true;
    apiFetch<{ configured: boolean }>('/api/assistant/status')
      .then((res) => {
        if (active) setConfigured(Boolean(res.configured));
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [open, configured]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const sendQuestion = async (rawText: string) => {
    const question = rawText.trim();
    if (!question || loading) return;
    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}_${Math.random()}`, sender: 'user', text: question },
    ]);
    setLoading(true);
    try {
      const res = await apiFetch<{ answer: string }>('/api/assistant/ask', {
        method: 'POST',
        body: JSON.stringify({
          question,
          screenId,
          screenLabel,
        }),
      });
      setConfigured(true);
      setMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}_${Math.random()}`, sender: 'assistant', text: res.answer },
      ]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'El asistente no está disponible en este momento.';
      if (/no está disponible/i.test(msg) || /configurad/i.test(msg)) {
        setConfigured(false);
      }
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}_${Math.random()}`, sender: 'error', text: msg },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const fabBottomClass = aboveNotesFab ? 'bottom-[86px]' : 'bottom-5';

  return (
    <>
      {/* Floating Action Button (FAB) */}
      {(!open || minimized) && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          aria-label="Abrir Asistente Arpilar"
          title="Asistente Arpilar"
          className={`no-print fixed right-5 ${fabBottomClass} z-40 flex h-12 w-12 items-center justify-center rounded-full border border-[#6F7E60]/50 bg-white text-[#5A684C] shadow-[0_10px_24px_rgba(17,17,17,0.14)] transition hover:scale-105 hover:border-[#6F7E60] hover:bg-[#F1F3EE] active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#6F7E60] focus:ring-offset-2`}
        >
          <Sparkles className="h-5 w-5 stroke-[1.8]" />
        </button>
      )}

      {/* Right-side non-blocking Assistant Panel */}
      {open && !minimized && (
        <aside
          aria-label="Asistente Arpilar"
          className={`no-print fixed right-3 sm:right-5 ${
            aboveNotesFab ? 'bottom-[84px]' : 'bottom-5'
          } z-40 flex w-[calc(100vw-24px)] sm:w-[360px] max-h-[min(560px,calc(100vh-116px))] flex-col overflow-hidden rounded-2xl border border-[#D2D6D0] bg-white shadow-[0_18px_42px_rgba(17,17,17,0.18)]`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-[#E4E6E3] bg-[#F8F9F7] px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F1F3EE] text-[#5A684C] border border-[#8D987F]/50">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-medium text-[#111111] leading-tight truncate">
                  Asistente Arpilar
                </h3>
                <p className="text-[10px] text-[#727570] truncate">
                  Guía de uso · {roleLabel} · {screenLabel}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setMinimized(true)}
                aria-label="Minimizar asistente"
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#E4E6E3] hover:text-[#111111]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setMinimized(false);
                }}
                aria-label="Cerrar asistente"
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#E4E6E3] hover:text-[#111111]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div
            ref={listRef}
            className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3.5 text-xs"
          >
            {/* Greeting */}
            <div className="rounded-xl border border-[#E4E6E3] bg-[#F8F9F7] px-3.5 py-2.5 text-[#232323] leading-relaxed">
              Hola, soy el <strong>Asistente Arpilar</strong>. Te explico paso a paso cómo usar{' '}
              <strong>{screenLabel}</strong> según tu perfil (solo consulta, no modifico datos).
            </div>

            {configured === false && (
              <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-[#8F3D38] leading-relaxed">
                El asistente de IA no está disponible porque todavía falta configurar la integración en el servidor.
              </div>
            )}

            {/* FAQ chips shown initially */}
            {messages.length === 0 && configured !== false && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#727570]">
                  Preguntas frecuentes
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {faqs.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendQuestion(q)}
                      disabled={loading}
                      className="rounded-full border border-[#D2D6D0] bg-white px-2.5 py-1 text-left text-[11px] text-[#232323] transition hover:border-[#6F7E60] hover:bg-[#F1F3EE]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={
                  m.sender === 'user'
                    ? 'ml-8 rounded-xl bg-[#111111] px-3.5 py-2.5 text-white leading-relaxed'
                    : m.sender === 'error'
                    ? 'rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3.5 py-2.5 text-[#8F3D38] leading-relaxed'
                    : 'mr-4 rounded-xl border border-[#8D987F]/50 bg-[#F1F3EE] px-3.5 py-2.5 text-[#111111] whitespace-pre-wrap leading-relaxed'
                }
              >
                {m.text}
              </div>
            ))}

            {loading && (
              <div className="mr-8 rounded-xl border border-[#E4E6E3] bg-[#F8F9F7] px-3.5 py-2 text-[#525550]">
                Consultando...
              </div>
            )}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="flex items-center gap-2 border-t border-[#E4E6E3] bg-white px-3 py-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading || configured === false}
              maxLength={800}
              placeholder="Escribí tu consulta..."
              className="h-9 flex-1 rounded-full border border-[#D2D6D0] bg-[#F8F9F7] px-3.5 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:bg-white focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || !input.trim() || configured === false}
              aria-label="Enviar consulta"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white transition hover:bg-[#232323] disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
};
