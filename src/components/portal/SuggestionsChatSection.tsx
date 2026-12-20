import React, { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Send } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { SuggestionMessage, UserSession } from '../../types';

interface SuggestionsChatSectionProps {
  user: UserSession;
  messages: SuggestionMessage[];
  onMessageAdded: (msg: SuggestionMessage) => void;
  onRefresh: () => Promise<void>;
}

function getRoleBadgeLabel(msg: SuggestionMessage): string {
  if (msg.authorRole === 'admin') return 'Administración';
  if (msg.authorRole === 'executive') return 'Ejecutiva';
  if (msg.authorRole === 'planner' && msg.isPlannerManager) return 'Manager de planificación';
  if (msg.authorRole === 'planner') return 'Planner';
  return 'Equipo';
}

function formatChatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export const SuggestionsChatSection: React.FC<SuggestionsChatSectionProps> = ({
  user,
  messages,
  onMessageAdded,
  onRefresh,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onRefresh();
  }, [onRefresh]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setError('');
    try {
      const created = await apiFetch<SuggestionMessage>('/api/suggestions', {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      onMessageAdded(created);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-[#E4E6E3] pb-4">
        <h1 className="text-2xl sm:text-[30px] font-medium tracking-[-0.025em] text-[#111111]">
          Sugerencias de mejoras
        </h1>
      </div>

      <div className="flex flex-col rounded-2xl border border-[#E4E6E3] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.03)] overflow-hidden h-[calc(100dvh-210px)] min-h-[400px]">
        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-3.5 bg-[#F4F5F4]/55">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center space-y-2 py-12">
              <MessageSquarePlus className="h-7 w-7 text-[#6F7E60] stroke-[1.5]" />
              <p className="text-sm font-medium text-[#111111]">
                Todavía no hay mensajes
              </p>
              <p className="text-xs text-[#525550]">
                Escribí la primera idea para el equipo.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.authorId === user.id;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[75%] rounded-2xl border px-3.5 py-2.5 sm:px-4 sm:py-3 space-y-1 ${
                      isMine
                        ? 'border-[#8D987F] bg-[#F1F3EE]'
                        : 'border-[#E4E6E3] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#525550]">
                      <span
                        className="inline-block h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: msg.authorColor || '#6F7E60' }}
                      />
                      <span className="font-semibold text-[#111111]">{msg.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{getRoleBadgeLabel(msg)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatChatTime(msg.createdAt)}</span>
                    </div>
                    <p className="text-sm text-[#111111] whitespace-pre-wrap break-words leading-relaxed">
                      {msg.content}
                    </p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form onSubmit={handleSend} className="border-t border-[#E4E6E3] bg-white p-3 sm:p-4 space-y-2">
          {error && (
            <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3 py-1.5 text-xs text-[#8F3D38]">
              {error}
            </div>
          )}
          <div className="flex items-end gap-2 sm:gap-2.5">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Escribí una sugerencia..."
              className="min-w-0 flex-1 resize-none rounded-xl border border-[#D2D6D0] bg-white px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#111111] px-4 sm:px-5 text-xs font-medium text-white transition hover:bg-[#232323] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{sending ? 'Enviando...' : 'Publicar'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
