import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const registry = JSON.parse(readFileSync(new URL('../docs/features/feature-registry.json', import.meta.url), 'utf8'));
const retiredRegistry = JSON.parse(readFileSync(new URL('../docs/features/retired-feature-registry.json', import.meta.url), 'utf8'));
const contractEpochs = JSON.parse(readFileSync(new URL('../.pino/contract-epochs.json', import.meta.url), 'utf8'));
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
  assert.equal(retiredRegistry.retiredFeatures.length, 12);
  for (const feature of retiredRegistry.retiredFeatures) {
    assert.equal(activeIds.has(feature.featureId), false, feature.featureId);
    assert.equal(activeCodes.has(feature.featureCode), false, feature.featureCode);
    assert.ok(feature.successorFeatureIds.length > 0, `${feature.featureCode} has no successor`);
    for (const successorId of feature.successorFeatureIds) assert.equal(activeIds.has(successorId), true, `${feature.featureCode} -> ${successorId}`);
  }
});


test('legacy Entry and Care identities remain facts-only reconstructed snapshots', () => {
  for (const code of ['PLT-ENTRY','PLT-CARE']) {
    const feature = byCode.get(code);
    assert.equal(feature.specStatus, 'RECONSTRUCTED');
    assert.equal(feature.readinessStatus, 'RECONSTRUCTED_ONLY');
    assert.equal(feature.governanceMode, 'LEGACY_RECONSTRUCTED');
    assert.equal(feature.featureKind, 'LEGACY_SNAPSHOT');
    assert.deepEqual(feature.dependencies, []);
    assert.match(feature.scopeNote, /Historical facts-only/);
  }
  const release = byCode.get('PLT-RELEASE');
  assert.equal(release.dependencies.some((d) => ['delivery-entry-governance','cross-project-slice-care-coordination'].includes(d.featureId)), false);
});

test('active approved feature authority cannot reinstate legacy Entry/Care admission authority', () => {
  const forbidden = /PLT-ENTRY|PLT-CARE|delivery:enter|delivery:claim/;
  for (const feature of registry.features.filter((item) => item.specStatus === 'APPROVED' && !['PLT-ENTRY','PLT-CARE'].includes(item.featureCode))) {
    const activePaths = [feature.specPath, feature.handoffPath, ...(feature.supplementalPaths ?? [])].filter(Boolean);
    for (const rel of new Set(activePaths)) {
      const body = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
      assert.doesNotMatch(body, forbidden, `${feature.featureCode}: ${rel}`);
    }
  }
});

test('delivery checkpoint guide keeps resume/entry facts-only compatibility telemetry', () => {
  const body = readFileSync(new URL('../docs/features/delivery/README.md', import.meta.url), 'utf8');
  assert.match(body, /compatibility inspection commands/);
  assert.match(body, /never grant, deny, or expand Jira Job \+ Directive authority/);
  assert.match(body, /factual attention signals, not a second workflow authority or continuation gate/);
  assert.doesNotMatch(body, /standard continuation entry command|normal entry|reruns the gate/);
});

test('SCHOOL Parent/Guardian identity is canonical, never a PLT-BO alias', () => {
  const parent = byCode.get('SCH-PARENTS-GUARDIANS');
  assert.ok(parent, 'canonical SCH feature is registered');
  assert.equal(parent.featureId, 'parents-guardians-canonical');
  assert.equal(parent.domain, 'SCHOOL');
  const featureGovernance = contractEpochs.contracts.find((contract) => contract.id === 'feature-governance');
  assert.ok(featureGovernance?.domains.includes('SCHOOL'), 'SCHOOL must participate in feature governance epoch checks');
  assert.equal(parent.featureKind, 'PRODUCT_CAPABILITY');
  assert.equal(parent.specStatus, 'APPROVED');
  assert.equal(parent.readinessStatus, 'READY_FOR_IMPLEMENTATION');
  assert.notEqual(parent.featureId, byCode.get('PLT-BO').featureId);
});
