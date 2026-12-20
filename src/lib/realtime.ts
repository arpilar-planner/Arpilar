import { useEffect, useRef } from 'react';
import { getSessionToken } from './api';
import type { NotificationItem, SuggestionMessage } from '../types';

export type StaffWsEvent =
  | { type: 'connected'; userId: string }
  | { type: 'notification'; notification: NotificationItem }
  | { type: 'suggestion_message'; message: SuggestionMessage }
  | { type: 'visits_updated'; visitId?: string }
  | { type: 'deals_updated'; dealId?: string }
  | { type: 'maintenance_enabled' };

export function useStaffRealtime(
  enabled: boolean,
  onEvent: (ev: StaffWsEvent) => void
): void {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let closedByCleanup = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/staff`;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        const token = getSessionToken();
        if (token && ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
      };

      ws.onmessage = (msgEv) => {
        try {
          const parsed = JSON.parse(msgEv.data) as StaffWsEvent;
          if (parsed && typeof parsed.type === 'string') {
            onEventRef.current(parsed);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (ev) => {
        ws = null;
        if (ev.code === 4003) {
          onEventRef.current({ type: 'maintenance_enabled' });
          return;
        }
        if (ev.code === 4001) {
          return;
        }
        if (!closedByCleanup) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (closedByCleanup || reconnectTimer !== null) return;
      const delay = Math.min(15000, 1000 * Math.pow(2, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.close();
        ws = null;
      }
    };
  }, [enabled]);
}
