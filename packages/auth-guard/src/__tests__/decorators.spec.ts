import 'reflect-metadata';
import { Public } from '../decorators/public.decorator';
import { Roles } from '../decorators/roles.decorator';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../constants';

describe('Decorators', () => {
  describe('@Public()', () => {
    it('should set IS_PUBLIC_KEY metadata to true on a method', () => {
      class TestController {
        @Public()
        publicRoute(): void {}
      }

      const metadata = Reflect.getMetadata(IS_PUBLIC_KEY, TestController.prototype.publicRoute);
      expect(metadata).toBe(true);
    });

    it('should set IS_PUBLIC_KEY metadata to true on a class', () => {
      @Public()
      class TestController {}

      const metadata = Reflect.getMetadata(IS_PUBLIC_KEY, TestController);
      expect(metadata).toBe(true);
    });
  });

  describe('@Roles()', () => {
    it('should set ROLES_KEY metadata with given roles', () => {
      class TestController {
        @Roles('admin', 'engineer')
        adminRoute(): void {}
      }

      const metadata = Reflect.getMetadata(ROLES_KEY, TestController.prototype.adminRoute);
      expect(metadata).toEqual(['admin', 'engineer']);
    });

    it('should set ROLES_KEY metadata with single role', () => {
      class TestController {
        @Roles('viewer')
        viewerRoute(): void {}
      }

      const metadata = Reflect.getMetadata(ROLES_KEY, TestController.prototype.viewerRoute);
      expect(metadata).toEqual(['viewer']);
    });
  });
});
