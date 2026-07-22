export function parseJsonResponse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .replace(/^```(?:json)?\r?\n?/gm, '')
    .replace(/^```\r?\n?$/gm, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}
