import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';

function getParamDecoratorFactory(decorator: Function) {
  class TestController {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    testMethod(@decorator() _user: unknown) {}
  }
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, TestController, 'testMethod');
  const factory = args[Object.keys(args)[0]].factory;
  return factory;
}

describe('CurrentUser decorator', () => {
  it('extracts user from request', () => {
    const { CurrentUser } = require('../decorators/current-user.decorator');
    const factory = getParamDecoratorFactory(CurrentUser);

    const mockUser = { sub: 'user-123', email: 'test@example.com', roles: ['admin'] };
    const mockRequest = { user: mockUser };
    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
      }),
    } as unknown as ExecutionContext;

    const result = factory(undefined, mockContext);
    expect(result).toBe(mockUser);
  });

  it('returns undefined when user is not on request', () => {
    const { CurrentUser } = require('../decorators/current-user.decorator');
    const factory = getParamDecoratorFactory(CurrentUser);

    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({}),
      }),
    } as unknown as ExecutionContext;

    const result = factory(undefined, mockContext);
    expect(result).toBeUndefined();
  });
});
