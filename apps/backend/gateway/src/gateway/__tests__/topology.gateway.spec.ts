import { TopologyGateway } from '../topology.gateway';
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
  data: {},
});

describe('TopologyGateway', () => {
  let gateway: TopologyGateway;
  let jwtValidator: WsJwtValidator;

  beforeEach(() => {
    jwtValidator = {
      validateJwt: jest.fn().mockResolvedValue({ sub: 'user-1', email: 'u@test.com' }),
    };
    gateway = new TopologyGateway(jwtValidator);
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('handleConnection()', () => {
    it('should accept connections with a valid token', async () => {
      const socket = makeSocket('conn-1', 'valid-token');
      await gateway.handleConnection(socket as any);
      expect(jwtValidator.validateJwt).toHaveBeenCalledWith('valid-token');
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('should reject connections without a token', async () => {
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
    it('should remove client from all rooms on disconnect', () => {
      const socket1 = makeSocket('s-1', 'token');
      const socket2 = makeSocket('s-2', 'token');
      gateway.handleJoin('proj-1', socket1 as any);
      gateway.handleJoin('proj-1', socket2 as any);
      gateway.handleDisconnect(socket1 as any);
      expect(() => gateway.handleJoin('proj-1', socket1 as any)).not.toThrow();
    });

    it('should not throw when disconnecting a client not in any room', () => {
      const socket = makeSocket('orphan', 'token');
      expect(() => gateway.handleDisconnect(socket as any)).not.toThrow();
    });
  });

  describe('handleJoin()', () => {
    it('should call client.join with the project room name', () => {
      const socket = makeSocket('s-1', 'token');
      gateway.handleJoin('proj-abc', socket as any);
      expect(socket.join).toHaveBeenCalledWith('project:proj-abc');
    });
  });

  describe('handleYjsUpdate()', () => {
    it('should relay the update to all other clients in the project room', () => {
      const socket = makeSocket('sender', 'token');
      const toMock = { emit: jest.fn() };
      socket.to.mockReturnValue(toMock);
      const update = new Uint8Array([1, 2, 3]);

      gateway.handleYjsUpdate({ projectId: 'proj-1', update }, socket as any);

      expect(socket.to).toHaveBeenCalledWith('project:proj-1');
      expect(toMock.emit).toHaveBeenCalledWith('yjs-update', update);
    });
  });
});
