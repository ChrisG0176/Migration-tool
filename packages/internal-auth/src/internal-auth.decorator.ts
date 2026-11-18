import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { IS_INTERNAL_ROUTE_KEY } from './internal-auth.constants';
import { InternalAuthGuard } from './internal-auth.guard';

/**
 * Marks a controller or handler as an internal service-to-service route
 * (ADR-003). Mount such routes under `/<service>/internal/*`; the gateway
 * never proxies them.
 *
 * Effect:
 * - HMAC signature REQUIRED (InternalAuthGuard is attached directly to the
 *   route, in addition to the global guard, so the check cannot be left out;
 *   a service that does not import InternalAuthModule fails at bootstrap
 *   because the guard's dependencies cannot be resolved).
 * - User JWT NOT required and `@Roles` NOT evaluated: `@pwt-ms/auth-guard`'s
 *   JwtAuthGuard verifies the HMAC itself for these routes (fails closed if
 *   the verifier is missing) instead of a JWT, and RolesGuard only skips once
 *   the request is marked HMAC-verified.
 * - Overrides `@Public()`: an internal route is never anonymous.
 * - Gateway-signed requests are rejected.
 */
export const InternalRoute = (): ClassDecorator & MethodDecorator =>
  applyDecorators(
    SetMetadata(IS_INTERNAL_ROUTE_KEY, true),
    UseGuards(InternalAuthGuard),
  ) as ClassDecorator & MethodDecorator;
