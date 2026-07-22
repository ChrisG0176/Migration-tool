import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../health.controller';

jest.mock('@pwt-ms/auth-guard', () => ({
  Public: () => (_t: unknown, _k: unknown, d: unknown) => d,
}), { virtual: true });

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();
    controller = module.get<HealthController>(HealthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('liveness()', () => {
    it('should return status ok', () => {
      const result = controller.liveness();
      expect(result.status).toBe('ok');
    });

    it('should return uptime as a number', () => {
      const result = controller.liveness();
      expect(typeof result.uptime).toBe('number');
      expect(result.uptime).toBeGreaterThanOrEqual(0);
    });

    it('should return ISO timestamp', () => {
      const result = controller.liveness();
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });
  });

  describe('readiness()', () => {
    it('should return status ready', () => {
      const result = controller.readiness();
      expect(result.status).toBe('ready');
    });

    it('should return uptime as a number', () => {
      const result = controller.readiness();
      expect(typeof result.uptime).toBe('number');
    });

    it('should return ISO timestamp', () => {
      const result = controller.readiness();
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });
  });
});
