import {
  CanActivate, ExecutionContext, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InternalAuthService, type InternalHttpRequest } from './internal-auth.service';
import { IS_INTERNAL_ROUTE_KEY } from './internal-auth.constants';

/**
 * Enforces the HMAC service-to-service signature on routes marked with
 * `@InternalRoute()`. Registered globally by InternalAuthModule AND attached
 * to every internal route by the decorator itself (UseGuards), so an internal
 * route cannot exist without this check. Verification is idempotent per
 * request (see InternalAuthService.verifyIncomingRequest).
 */
@Injectable()
export class InternalAuthGuard implements CanActivate {
  constructor(
    private readonly internalAuth: InternalAuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isInternal = this.reflector.getAllAndOverride<boolean>(IS_INTERNAL_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!isInternal) return true;

    const req = context.switchToHttp().getRequest<InternalHttpRequest>();
    const valid = await this.internalAuth.verifyIncomingRequest(req);

    if (!valid) {
      throw new UnauthorizedException('Internal service authentication failed');
    }

    return true;
  }
}
