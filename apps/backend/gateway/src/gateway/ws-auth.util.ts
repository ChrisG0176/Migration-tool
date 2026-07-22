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
    return true;
  } catch {
    logger.warn(`WebSocket rejected — invalid token (${client.id})`);
    return false;
  }
}
