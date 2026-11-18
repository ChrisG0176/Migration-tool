import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { INTERNAL_AUTH_VERIFIED, INTERNAL_ROUTE_KEY, ROLES_KEY } from '../constants';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Internal service-to-service routes carry no user, so roles are not
    // evaluated - but only once the request has been HMAC-verified
    // (JwtAuthGuard / InternalAuthGuard set the non-forgeable Symbol marker).
    // Without the marker the request is rejected (fail closed).
    const isInternal = this.reflector.getAllAndOverride<boolean>(INTERNAL_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isInternal === true) {
      const req = context.switchToHttp().getRequest<Record<symbol, unknown>>();
      if (req[INTERNAL_AUTH_VERIFIED] === true) return true;
      throw new UnauthorizedException('Internal service authentication failed');
    }

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest<{ user?: JwtPayload }>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('No authenticated user on request');
    }

    const userRoles = user.realm_access?.roles ?? [];
    const hasRole = requiredRoles.some((role) => userRoles.includes(role));

    if (!hasRole) {
      throw new ForbiddenException(`Required roles: ${requiredRoles.join(', ')}`);
    }

    return true;
  }
}
