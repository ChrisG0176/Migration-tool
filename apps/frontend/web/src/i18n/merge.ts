type Messages = Record<string, unknown>;

function isPlainObject(value: unknown): value is Messages {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deep-merges app-owned messages over the shared `@pwt-ms/i18n` messages.
 * Leaves win, so the app can add namespaces/keys without editing the shared
 * package. Neither input is mutated.
 */
export function mergeMessages(base: Messages, overlay: Messages): Messages {
  const out: Messages = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const existing = out[key];
    out[key] = isPlainObject(existing) && isPlainObject(value) ? mergeMessages(existing, value) : value;
  }
  return out;
}
