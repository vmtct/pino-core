import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PERMISSION_REGISTRY } from '../src/modules/access-control/domain/permission-registry.ts';
import {
  INVENTORY_SQL,
  REGISTRY_V2_AUTHORITY,
  planPermissionIdentityProvision,
  provisionQueries,
  verifyPermissionIdentityProvision,
} from './prod-access-permission-identity-provision.ts';

test('v2 plans only missing source identities and tolerates unknown tombstones', () => {
  const retained = PERMISSION_REGISTRY.slice(0, 3).map((definition) => definition.key);
  const plan = planPermissionIdentityProvision([...retained, 'legacy.retired.permission']);
  assert.equal(plan.authority, REGISTRY_V2_AUTHORITY);
  assert.equal(plan.sourceCount, PERMISSION_REGISTRY.length);
  assert.equal(plan.missingCount, PERMISSION_REGISTRY.length - retained.length);
  assert.deepEqual(plan.unknownPersistedKeys, ['legacy.retired.permission']);
});

test('v2 provision queries are append-only and metadata snapshots come from code', async () => {
  const existing = PERMISSION_REGISTRY.slice(1).map((definition) => definition.key);
  const result = await provisionQueries(existing, '2026-10-05T13:45:00.000Z', '123e4567-e89b-42d3-a456-426614174000');
  assert.equal(result.queries.length, 1);
  const query = result.queries[0];
  assert.match(query.sql, /^INSERT INTO access_permissions /);
  assert.match(query.sql, /ON CONFLICT\(permission_key\) DO NOTHING$/);
  assert.doesNotMatch(query.sql, /\bUPDATE\b|\bDELETE\b/i);
  const definition = PERMISSION_REGISTRY[0];
  assert.equal(query.params[1], definition.key);
  assert.equal(query.params[6], definition.surfaceApplicability);
  assert.equal(query.params[7], JSON.stringify(definition.allowedScopes));
  assert.match(result.receiptQuery.sql, /^INSERT INTO access_permission_registry_revisions /);
  assert.doesNotMatch(result.receiptQuery.sql, /\bUPDATE\b|\bDELETE\b/i);
  assert.equal(result.receiptQuery.params[6], '123e4567-e89b-42d3-a456-426614174000');
  await assert.rejects(() => provisionQueries(existing, '2026-10-05T13:45:00.000Z', 'release-run-1'), /REQUEST_ID must be UUID-shaped/);
});

test('v2 verify requires every source key but ignores unknown persisted rows', () => {
  const all = PERMISSION_REGISTRY.map((definition) => definition.key);
  assert.equal(verifyPermissionIdentityProvision([...all, 'legacy.retired.permission']).status, 'PASS');
  assert.throws(() => verifyPermissionIdentityProvision(all.slice(1)), /PERMISSION_IDENTITY_PROVISION_INCOMPLETE/);
  assert.equal(INVENTORY_SQL, 'SELECT permission_key FROM access_permissions ORDER BY permission_key');
});

test('production release wires append-only provisioning behind a v2 predecessor fence', () => {
  const workflow = fs.readFileSync('.github/workflows/core-production-release.yml', 'utf8');
  assert.match(workflow, /PINO_ACCESS_REGISTRY_CONTROL_PLANE_V2/);
  assert.match(workflow, /prod-access-permission-identity-provision\.ts --plan/);
  assert.match(workflow, /PINO_ACCESS_REGISTRY_V2_RUNTIME_MARKER/);
  assert.match(workflow, /missing_count/);
  assert.match(workflow, /permission-metadata update\/delete/);
});
