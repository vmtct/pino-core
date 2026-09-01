import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const registry = JSON.parse(readFileSync(new URL('../docs/features/feature-registry.json', import.meta.url), 'utf8'));

function run(...args) {
  return spawnSync(process.execPath, ['scripts/slices.mjs', '--offline', ...args], { encoding:'utf8' });
}

test('pino:slices exposes the active canonical registry in agent-neutral terms', () => {
  const result = run('--json');
  assert.equal(result.status, 0, result.stderr);
  const rows = JSON.parse(result.stdout);
  assert.equal(rows.length, registry.features.length);
  assert.deepEqual(new Set(rows.map((row) => row.featureCode)), new Set(registry.features.map((feature) => feature.featureCode)));
  assert.equal(rows.some((row) => row.featureCode === 'PLT-RELEASE'), true);
  assert.ok(rows.every((row) => row.featureKind));
  assert.ok(rows.every((row) => !/CODEX/.test(row.readinessStatus)));
  assert.equal(rows.some((row) => row.featureCode === 'PLT-SESSION-LEGACY'), false);
});

test('pino:slices exposes overlap relations for operator review', () => {
  const result = run('--domain','WORKFORCE','--json');
  assert.equal(result.status, 0, result.stderr);
  const rows = JSON.parse(result.stdout);
  const cut = rows.find((row) => row.featureCode === 'WFM-CUT');
  assert.match(cut.relations, /overlap:WFM-STAFF,WFM-SHIFT,WFM-TIME/);
  const legacy = rows.find((row) => row.featureCode === 'PNR-ACT');
  assert.equal(legacy, undefined);
});
