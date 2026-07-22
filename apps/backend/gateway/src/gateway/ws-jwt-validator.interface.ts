import type { JwtPayload } from 'jsonwebtoken';

export interface WsJwtValidator {
  validateJwt(token: string): Promise<JwtPayload>;
}

export const WS_JWT_VALIDATOR = Symbol('WS_JWT_VALIDATOR');
