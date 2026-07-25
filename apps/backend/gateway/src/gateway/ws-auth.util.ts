import { Logger } from '@nestjs/common';
import type { Socket } from 'socket.io';
import type { JwtPayload } from 'jsonwebtoken';

/** Validate Socket.IO handshake JWT (auth.token or Authorization header). */
export async function authenticateSocket(
  client: Socket,
  validateJwt: (token: string) => Promise<JwtPayload>,
  logger: Logger,
): Promise<boolean> {
  const authToken = client.handshake.auth?.['token'] as string | undefined;
  const header = client.handshake.headers?.authorization;
  const bearerToken = typeof header === 'string' && header.startsWith('Bearer ')
    ? header.slice(7)
    : undefined;
  const token = authToken ?? bearerToken;

  if (!token) {
    logger.warn(`WebSocket rejected — missing token (${client.id})`);
    return false;
  }

  try {
    const payload = await validateJwt(token);
    client.data['userId'] = payload.sub ?? '';
    client.data['userEmail'] = typeof payload.email === 'string' ? payload.email : '';
    client.data['userRoles'] = (payload as JwtPayload & { realm_access?: { roles?: string[] } })
      .realm_access?.roles ?? [];
    client.data['tokenExp'] = typeof payload.exp === 'number' ? payload.exp : undefined;
    return true;
  } catch {
    logger.warn(`WebSocket rejected — invalid token (${client.id})`);
    return false;
  }
}

const EXPIRY_CHECK_INTERVAL_MS = 30_000;
const expiryTimers = new WeakMap<Socket, ReturnType<typeof setInterval>>();

/**
 * authenticateSocket() only validates the JWT once, at handshake time.
 * Without this, a client whose token expires mid-session stays connected
 * (and able to send/receive messages) until it disconnects for some other
 * reason. Poll client.data.tokenExp (set by authenticateSocket) and force a
 * disconnect once it's passed, so "reject expired tokens" holds for the
 * lifetime of the connection, not just at connect time.
 */
export function scheduleExpiryCheck(client: Socket, logger: Logger): void {
  const timer = setInterval(() => {
    const tokenExp = client.data['tokenExp'] as number | undefined;
    if (tokenExp !== undefined && Date.now() >= tokenExp * 1000) {
      logger.warn(`WebSocket token expired mid-session — disconnecting (${client.id})`);
      client.disconnect(true);
    }
  }, EXPIRY_CHECK_INTERVAL_MS);
  timer.unref?.(); // don't hold the process open just for this housekeeping timer
  expiryTimers.set(client, timer);
}

export function clearExpiryCheck(client: Socket): void {
  const timer = expiryTimers.get(client);
  if (timer) {
    clearInterval(timer);
    expiryTimers.delete(client);
  }
}
