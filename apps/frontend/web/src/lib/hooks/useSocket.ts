'use client';

import { useEffect, useRef, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken } from '@/lib/auth/session';

const GATEWAY_URL = process.env['NEXT_PUBLIC_GATEWAY_URL'] ?? 'http://localhost:3100';

type EventHandler = (data: unknown) => void;

export function useSocket(namespace: string, events: Record<string, EventHandler>) {
  const socketRef = useRef<Socket | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;

  const connect = useCallback(async () => {
    if (socketRef.current?.connected) return;

    const token = await getAccessToken();
    if (!token) return;

    const socket = io(`${GATEWAY_URL}/${namespace}`, {
      transports: ['websocket'],
      autoConnect: true,
      // A function (not a static object) so socket.io-client re-invokes it —
      // and gets a freshly-fetched, non-expired token — before every
      // connection attempt, including its own automatic reconnects. A plain
      // `auth: { token }` object would keep resending the token captured at
      // the very first connect, which fails forever once it expires.
      auth: (cb) => {
        getAccessToken().then((freshToken) => cb({ token: freshToken ?? '' }));
      },
    });

    // The gateway disconnects a client outright once its token expires
    // mid-session (see ws-auth.util.ts's scheduleExpiryCheck). Socket.IO
    // does not auto-reconnect after a server-initiated disconnect, so
    // reconnect explicitly — the `auth` callback above will supply a fresh
    // token, and this naturally becomes a no-op if the user's session
    // itself has expired (getAccessToken resolves null).
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') {
        socket.connect();
      }
    });

    socketRef.current = socket;

    Object.entries(eventsRef.current).forEach(([event, handler]) => {
      socket.on(event, handler);
    });
  }, [namespace]);

  useEffect(() => {
    connect();
    return () => {
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [connect]);

  const emit = useCallback((event: string, data?: unknown) => {
    socketRef.current?.emit(event, data);
  }, []);

  return { emit, socket: socketRef.current };
}
