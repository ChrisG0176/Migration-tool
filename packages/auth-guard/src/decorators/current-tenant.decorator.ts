import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { resolveTenantId } from '../tenant';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';

export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest<{ user: JwtPayload }>();
    return resolveTenantId(request.user);
  },
);
