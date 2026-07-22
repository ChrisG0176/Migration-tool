import { SetMetadata } from '@nestjs/common';
import { IS_INTERNAL_ROUTE_KEY } from './internal-auth.constants';

export const InternalRoute = (): ClassDecorator & MethodDecorator =>
  SetMetadata(IS_INTERNAL_ROUTE_KEY, true);
