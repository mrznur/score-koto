import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { API_KEY, SOCKET_URL, type CricketMatch, type FootballMatch } from '../services/api';

interface UseLiveUpdatesProps {
  onFootballUpdate?: (matches: FootballMatch[]) => void;
  onCricketUpdate?: (matches: CricketMatch[]) => void;
}

export function useLiveUpdates({ onFootballUpdate, onCricketUpdate }: UseLiveUpdatesProps) {
  const handlers = useRef({ onFootballUpdate, onCricketUpdate });
  handlers.current = { onFootballUpdate, onCricketUpdate };

  useEffect(() => {
    const socket: Socket = io(SOCKET_URL, {
      transports: ['websocket'],
      auth: { apiKey: API_KEY },
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
      reconnectionAttempts: Infinity,
    });
    socket.on('football:live', (m: FootballMatch[]) => handlers.current.onFootballUpdate?.(m));
    socket.on('cricket:live', (m: CricketMatch[]) => handlers.current.onCricketUpdate?.(m));
    return () => { socket.disconnect(); };
  }, []);
}
