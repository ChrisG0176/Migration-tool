import { MigrationCenterGateway } from '../migration-center.gateway';
import type { WsJwtValidator } from '../ws-jwt-validator.interface';

const makeSocket = (id = 'socket-1', token?: string) => ({
  id,
  join: jest.fn(),
  to: jest.fn().mockReturnThis(),
  emit: jest.fn(),
  disconnect: jest.fn(),
  handshake: {
    auth: token ? { token } : {},
    headers: {},
  },
  data: {} as Record<string, unknown>,
});

describe('MigrationCenterGateway', () => {
  let gateway: MigrationCenterGateway;
  let jwtValidator: WsJwtValidator;

  beforeEach(() => {
    jwtValidator = {
      validateJwt: jest.fn().mockResolvedValue({ sub: 'user-1', email: 'u@test.com' }),
    };
    gateway = new MigrationCenterGateway(jwtValidator);
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('handleConnection()', () => {
    it('accepts connections with a valid token', async () => {
      const socket = makeSocket('conn-1', 'valid-token');
      await gateway.handleConnection(socket as any);
      expect(jwtValidator.validateJwt).toHaveBeenCalledWith('valid-token');
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('rejects connections without a token', async () => {
      const socket = makeSocket('conn-2');
      await gateway.handleConnection(socket as any);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('disconnects the client once its token expires mid-session', async () => {
      jest.useFakeTimers();
      jwtValidator.validateJwt = jest.fn().mockResolvedValue({
        sub: 'user-1',
        exp: Math.floor(Date.now() / 1000) - 5, // already expired
      });
      const socket = makeSocket('conn-3', 'expiring-token');

      await gateway.handleConnection(socket as any);
      expect(socket.disconnect).not.toHaveBeenCalled(); // handshake itself succeeds
      jest.advanceTimersByTime(30_000);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });
  });

  describe('handleDisconnect()', () => {
    it('does not throw', () => {
      const socket = makeSocket('s-1', 'token');
      expect(() => gateway.handleDisconnect(socket as any)).not.toThrow();
    });
  });

  describe('handleJoin()', () => {
    it('joins the client to the project room', () => {
      const socket = makeSocket('s-1', 'token');
      gateway.handleJoin('proj-abc', socket as any);
      expect(socket.join).toHaveBeenCalledWith('project:proj-abc');
    });
  });

  describe('broadcastExecutionUpdate() / broadcastPhaseChange()', () => {
    it('emits execution:update to the project room', () => {
      const server = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
      (gateway as any).server = server;

      gateway.broadcastExecutionUpdate('proj-1', { step: 1 });

      expect(server.to).toHaveBeenCalledWith('project:proj-1');
      expect(server.emit).toHaveBeenCalledWith('execution:update', { step: 1 });
    });

    it('emits phase:change to the project room', () => {
      const server = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
      (gateway as any).server = server;

      gateway.broadcastPhaseChange('proj-1', { phase: 'discovery' });

      expect(server.to).toHaveBeenCalledWith('project:proj-1');
      expect(server.emit).toHaveBeenCalledWith('phase:change', { phase: 'discovery' });
    });
  });
});
