import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const registry = JSON.parse(readFileSync(new URL('../docs/features/feature-registry.json', import.meta.url), 'utf8'));
const retiredRegistry = JSON.parse(readFileSync(new URL('../docs/features/retired-feature-registry.json', import.meta.url), 'utf8'));
const byCode = new Map(registry.features.map((feature) => [feature.featureCode, feature]));
const source = readFileSync(new URL('../docs/features/feature-registry.json', import.meta.url), 'utf8');

const canonicalReady = new Set([
  'PROPOSAL_ONLY','RECONSTRUCTED_ONLY','FOUNDER_REVIEW','APPROVED_NOT_IMPLEMENTATION_READY',
  'READY_WITH_PREREQUISITES','READY_FOR_IMPLEMENTATION','IMPLEMENTING','LOCAL_INTEGRATED',
  'STAGING_READY','PROD_READY','LIVE'
]);

test('registry uses agent-neutral readiness vocabulary', () => {
  assert.equal(registry.schemaVersion, 3);
  assert.doesNotMatch(source, /READY_FOR_CODEX|APPROVED_NOT_HANDOFF_READY|CODEX_HANDOFF/);
  for (const feature of registry.features) assert.ok(canonicalReady.has(feature.readinessStatus), `${feature.featureCode}: ${feature.readinessStatus}`);
});
test('Piner shell and Home are parent-child rather than duplicate owners', () => {
  const home = byCode.get('PSP-HOME');
  const member = byCode.get('PSP-MEMBER');
  assert.equal(home.featureKind, 'EXPERIENCE_SLICE');
  assert.equal(member.featureKind, 'EXPERIENCE_SLICE');
  assert.equal(home.scopeParentFeatureId, member.featureId);
});

test('Pinoria current-state records cannot masquerade as future authority', () => {
  for (const code of ['PNR-ACT','PNR-COMP']) {
    const feature = byCode.get(code);
    assert.equal(feature.featureKind, 'LEGACY_SNAPSHOT');
    assert.equal(feature.readinessStatus, 'RECONSTRUCTED_ONLY');
  }
  assert.equal(byCode.get('PNR-HOUSE').featureKind, 'INTEGRATION_SLICE');
  assert.equal(byCode.get('PNR-COMP-READY').featureKind, 'PRODUCT_CAPABILITY');
});
test('Workforce cutover and future scheduling aggregate do not become duplicate semantic owners', () => {
  const cut = byCode.get('WFM-CUT');
  const scheduling = byCode.get('WFM-SCHED');
  assert.equal(cut.featureKind, 'INTEGRATION_SLICE');
  assert.deepEqual(new Set(cut.overlapsWithFeatureIds), new Set(['workforce-staff-records','workforce-shift-operations','workforce-timekeeping']));
  assert.equal(scheduling.readinessStatus, 'PROPOSAL_ONLY');
  assert.deepEqual(new Set(scheduling.overlapsWithFeatureIds), new Set(['workforce-weekly-shift-planning','workforce-shift-operations']));
});

test('superseded legacy entries point to canonical replacements or explain the absence', () => {
  for (const feature of registry.features.filter((item) => item.specStatus === 'SUPERSEDED')) {
    assert.equal(feature.featureKind, 'LEGACY_SNAPSHOT');
    assert.ok(feature.supersededByFeatureIds?.length || feature.scopeNote, `${feature.featureCode} lacks replacement mapping/note`);
  }
});

test('retired feature identities are excluded from active delivery authority and cannot be reused', () => {
  const activeIds = new Set(registry.features.map((feature) => feature.featureId));
  const activeCodes = new Set(registry.features.map((feature) => feature.featureCode));
  assert.equal(activeIds.size, registry.features.length);
  assert.equal(activeCodes.size, registry.features.length);
  assert.equal(byCode.get('PLT-RELEASE')?.featureKind, 'GOVERNANCE');
  assert.equal(retiredRegistry.retiredFeatures.length, 11);
  for (const feature of retiredRegistry.retiredFeatures) {
    assert.equal(activeIds.has(feature.featureId), false, feature.featureId);
    assert.equal(activeCodes.has(feature.featureCode), false, feature.featureCode);
    assert.ok(feature.successorFeatureIds.length > 0, `${feature.featureCode} has no successor`);
    for (const successorId of feature.successorFeatureIds) assert.equal(activeIds.has(successorId), true, `${feature.featureCode} -> ${successorId}`);
  }
});
