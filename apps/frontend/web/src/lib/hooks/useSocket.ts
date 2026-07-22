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
      auth: { token },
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
