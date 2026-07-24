import {
  CanActivate, ExecutionContext, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Request } from 'express';
import { InternalAuthService } from './internal-auth.service';
import { IS_INTERNAL_ROUTE_KEY } from './internal-auth.constants';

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

    const req = context.switchToHttp().getRequest<Request>();
    const rawBody = req.body ? JSON.stringify(req.body) : '';

    const valid = await this.internalAuth.verifyRequest(
      req.method,
      req.path,
      rawBody,
      req.headers as Record<string, string | string[] | undefined>,
    );

    if (!valid) {
      throw new UnauthorizedException('Internal service authentication failed');
    }

    return true;
  }
}
