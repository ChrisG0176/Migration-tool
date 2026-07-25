import { OllamaAdapter } from '../src/adapters/ollama.adapter';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => body,
  } as unknown as Response;
}

describe('OllamaAdapter', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('sends a chat request and returns the message content', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      jsonResponse({ message: { content: 'hello world' } }),
    ) as unknown as typeof fetch;

    const adapter = new OllamaAdapter({ provider: 'ollama', model: 'llama3' });
    const result = await adapter.chat('system prompt', 'user message');

    expect(result).toBe('hello world');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(init.signal).toBeDefined();
  });

  it('retries on a 500 response and succeeds on the next attempt', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, false, 500))
      .mockResolvedValueOnce(jsonResponse({ message: { content: 'recovered' } }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const adapter = new OllamaAdapter({ provider: 'ollama' });
    const result = await adapter.chat('sys', 'user');

    expect(result).toBe('recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 10000);

  it('does not retry a 400 response and throws immediately', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({}, false, 400));
    global.fetch = fetchMock as unknown as typeof fetch;

    const adapter = new OllamaAdapter({ provider: 'ollama' });
    await expect(adapter.chat('sys', 'user')).rejects.toThrow('Ollama request failed: 400');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts the request once the configured timeout elapses and surfaces a timeout error', async () => {
    global.fetch = jest.fn((_url: string, init: { signal: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const adapter = new OllamaAdapter({ provider: 'ollama', timeoutMs: 20 });
    await expect(adapter.chat('sys', 'user')).rejects.toThrow('Ollama request timed out after 20ms');
  }, 10000);

  it('gives up after exhausting retries on persistent network errors', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    global.fetch = fetchMock as unknown as typeof fetch;

    const adapter = new OllamaAdapter({ provider: 'ollama' });
    await expect(adapter.chat('sys', 'user')).rejects.toThrow('ECONNREFUSED');
    expect(fetchMock).toHaveBeenCalledTimes(3); // initial + 2 retries
  }, 10000);
});
