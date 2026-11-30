import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/messages/en';
import * as sharedModule from '@pwt-ms/i18n/locales/en';
import { mergeMessages } from '@/i18n/merge';

/**
 * next-intl does not type-check message keys here, so this guards the M2-06
 * screens: every literal key passed to a translator in the physical components
 * (and the pages that use them) must exist in the merged en messages, and every
 * template key (`status.${key}`) must point at an existing namespace.
 */

// The shared locale module exports `en` (CommonJS named export); unwrap it however it is interop-wrapped.
type Bag = Record<string, unknown>;
const sharedMod = sharedModule as unknown as { en?: Bag; default?: { en?: Bag } };
const shared: Bag = sharedMod.en ?? sharedMod.default?.en ?? {};
const messages = mergeMessages(shared, en as unknown as Record<string, unknown>);

function lookup(keyPath: string): unknown {
  let cur: unknown = messages;
  for (const part of keyPath.split('.').filter(Boolean)) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const root = path.resolve(__dirname, '..', '..');
const files = [
  ...readdirSync(__dirname).filter((f) => f.endsWith('.tsx')).map((f) => path.join(__dirname, f)),
  path.join(root, 'app', '[locale]', '(app)', 'migration-center', 'discovery', 'page.tsx'),
  path.join(root, 'app', '[locale]', '(app)', 'migration-center', 'servers', 'detail', 'page.tsx'),
];

describe('physical server screens: translation keys', () => {
  for (const file of files) {
    it(`${path.basename(path.dirname(file))}/${path.basename(file)} uses only existing keys`, () => {
      const src = readFileSync(file, 'utf8');
      const decls = [...src.matchAll(/const (\w+) = useTranslations\('([^']+)'\)/g)].map((m) => ({
        pos: m.index ?? 0, name: m[1], ns: m[2],
      }));
      const missing: string[] = [];
      for (const m of src.matchAll(/\b(t|th|tp|tc)\((?:'([^']+)'|`([^`]+)`)/g)) {
        const pos = m.index ?? 0;
        const decl = decls.filter((d) => d.name === m[1] && d.pos < pos).pop();
        if (!decl) { missing.push(`${m[0]} (no translator)`); continue; }
        if (m[2]) {
          const key = `${decl.ns}.${m[2]}`;
          if (typeof lookup(key) !== 'string') missing.push(key);
        } else {
          const prefix = (m[3] ?? '').split('${')[0].replace(/\.$/, '');
          const key = prefix ? `${decl.ns}.${prefix}` : decl.ns;
          const node = lookup(key);
          if (!node || typeof node !== 'object') missing.push(`${key}.*`);
        }
      }
      expect(missing).toEqual([]);
    });
  }
});
