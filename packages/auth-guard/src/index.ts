export { AuthGuardModule } from './auth-guard.module';
export { JwksService } from './services/jwks.service';
export { JwtAuthGuard } from './guards/jwt-auth.guard';
export { RolesGuard } from './guards/roles.guard';
export { Public } from './decorators/public.decorator';
export { Roles } from './decorators/roles.decorator';
export { CurrentUser } from './decorators/current-user.decorator';
export { CurrentTenant } from './decorators/current-tenant.decorator';
export { resolveTenantId } from './tenant';
export type { JwtPayload, AuthenticatedRequest } from './interfaces/jwt-payload.interface';
export {
  IS_PUBLIC_KEY,
  ROLES_KEY,
  PERMISSIONS_KEY,
  INTERNAL_ROUTE_KEY,
  INTERNAL_REQUEST_VERIFIER,
  INTERNAL_AUTH_VERIFIED,
} from './constants';
export type { InternalRequestVerifier } from './interfaces/internal-request-verifier.interface';
