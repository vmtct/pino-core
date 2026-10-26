import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = new URL('./', import.meta.url);
const tools = [
  'pap1025-prod-reset-fk-audit.py',
  'pap1025-prod-reset-manifest.py',
  'pap1025-prod-reset-isolated-rehearsal.py',
];

test('PAP-1025 dry-run tools require explicit local audit directory', () => {
  for (const name of tools) {
    const source = readFileSync(new URL(name, base), 'utf8');
    assert.match(source, /add_argument\('--audit-dir',required=True/);
    assert.match(source, /sqlite3\.connect\(':memory:'\)/);
    assert.doesNotMatch(source, /--remote|wrangler\s+d1|cloudflare\.request\(|https:\/\/api\.cloudflare\.com|\/d1\/database\//);
  }
});

test('PAP-1025 has no production apply or automatic execution action', () => {
  const readme = readFileSync(new URL('PAP1025_PROD_RESET_README.md', base), 'utf8');
  assert.match(readme, /DO NOT deploy or reuse these scripts as a Production wipe/);
  const script = readFileSync(new URL('pap1025-prod-reset-isolated-rehearsal.py', base), 'utf8');
  assert.match(script, /production_mutation':False/);
  assert.match(script, /assert preserved==after/);
  assert.match(script, /sqlite3\.connect\(':memory:'\)/);
  assert.match(script, /restored==trigger_hashes/);
  assert.match(script, /PRAGMA foreign_key_check/);
});
