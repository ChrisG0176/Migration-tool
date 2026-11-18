import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { INTERNAL_REQUEST_VERIFIER, INTERNAL_ROUTE_KEY, IS_PUBLIC_KEY } from '../constants';
import { JwksService } from '../services/jwks.service';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';
import type { InternalRequestVerifier } from '../interfaces/internal-request-verifier.interface';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly jwks: JwksService,
    private readonly reflector: Reflector,
    @Optional()
    @Inject(INTERNAL_REQUEST_VERIFIER)
    private readonly internalVerifier?: InternalRequestVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Internal service-to-service routes (@InternalRoute from
    // @pwt-ms/internal-auth): the HMAC signature REPLACES the user JWT. The
    // skip is only granted after the HMAC is verified here, so marking a route
    // internal can never make it unauthenticated. Checked before @Public so
    // that @Public cannot weaken an internal route. Fails closed when the
    // service does not provide the verifier (InternalAuthModule not imported).
    const isInternal = this.reflector.getAllAndOverride<boolean>(INTERNAL_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isInternal === true) {
      if (!this.internalVerifier) {
        this.logger.error('Internal route hit but no internal request verifier is registered (import InternalAuthModule)');
        throw new UnauthorizedException('Internal service authentication failed');
      }
      const request = context.switchToHttp().getRequest<object>();
      const valid = await this.internalVerifier.verifyIncomingRequest(request);
      if (!valid) throw new UnauthorizedException('Internal service authentication failed');
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{ headers: Record<string, string>; user?: JwtPayload }>();
    const token = this.extractBearerToken(request.headers.authorization);

    if (!token) {
      throw new UnauthorizedException('Missing Authorization header');
    }

    try {
      const payload = await this.jwks.verifyToken(token);
      request.user = payload as JwtPayload;
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private extractBearerToken(authorization: string | undefined): string | null {
    if (!authorization?.startsWith('Bearer ')) return null;
    return authorization.slice(7);
  }
}
