import { Logger } from '@nestjs/common';
import { authenticateSocket, scheduleExpiryCheck, clearExpiryCheck } from '../ws-auth.util';

const makeSocket = (id = 'socket-1', token?: string) => ({
  id,
  disconnect: jest.fn(),
  handshake: {
    auth: token ? { token } : {},
    headers: {},
  },
  data: {} as Record<string, unknown>,
});

describe('authenticateSocket', () => {
  const logger = new Logger('test');

  it('stores tokenExp from the JWT payload on client.data', async () => {
    const socket = makeSocket('s-1', 'valid-token');
    const validateJwt = jest.fn().mockResolvedValue({ sub: 'user-1', exp: 1893456000 });

    const ok = await authenticateSocket(socket as any, validateJwt, logger);

    expect(ok).toBe(true);
    expect(socket.data['tokenExp']).toBe(1893456000);
  });

  it('sets tokenExp to undefined when the payload has no exp claim', async () => {
    const socket = makeSocket('s-2', 'valid-token');
    const validateJwt = jest.fn().mockResolvedValue({ sub: 'user-1' });

    await authenticateSocket(socket as any, validateJwt, logger);

    expect(socket.data['tokenExp']).toBeUndefined();
  });
});

describe('scheduleExpiryCheck / clearExpiryCheck', () => {
  const logger = new Logger('test');

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('disconnects the client once tokenExp is in the past', () => {
    const socket = makeSocket('s-1');
    socket.data['tokenExp'] = Math.floor(Date.now() / 1000) - 10; // already expired

    scheduleExpiryCheck(socket as any, logger);
    jest.advanceTimersByTime(30_000);

    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('does not disconnect while tokenExp is still in the future', () => {
    const socket = makeSocket('s-2');
    socket.data['tokenExp'] = Math.floor(Date.now() / 1000) + 3600; // expires in 1h

    scheduleExpiryCheck(socket as any, logger);
    jest.advanceTimersByTime(30_000);

    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('does nothing when tokenExp was never set', () => {
    const socket = makeSocket('s-3');

    scheduleExpiryCheck(socket as any, logger);
    jest.advanceTimersByTime(60_000);

    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('clearExpiryCheck stops further expiry checks for that client', () => {
    const socket = makeSocket('s-4');
    socket.data['tokenExp'] = Math.floor(Date.now() / 1000) + 10; // expires in 10s

    scheduleExpiryCheck(socket as any, logger);
    clearExpiryCheck(socket as any);
    jest.advanceTimersByTime(60_000); // well past expiry, but the timer was cleared

    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('clearExpiryCheck is a no-op for a client with no scheduled check', () => {
    const socket = makeSocket('s-5');
    expect(() => clearExpiryCheck(socket as any)).not.toThrow();
  });
});
