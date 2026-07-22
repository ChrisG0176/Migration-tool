/**
 * Static export contract test — no CloudSuite build required.
 * Run: node src/__tests__/bridge-exports.test.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const bridgeRoot = join(__dirname, '../..');
const index = readFileSync(join(bridgeRoot, 'src/index.ts'), 'utf8');
const manifest = JSON.parse(readFileSync(join(bridgeRoot, 'BRIDGE_MANIFEST.json'), 'utf8'));

for (const symbols of Object.values(manifest.tier1Exports)) {
  for (const sym of symbols) {
    if (sym.includes('re-export')) continue;
    assert.match(index, new RegExp(`\\b${sym}\\b`), `index.ts must export ${sym}`);
  }
}

assert.match(index, /BRIDGE_VERSION/);
assert.match(index, /contracts-events/);
assert.match(index, /resilience/);

console.log('cloudsuite-bridge export contract: PASSED');
