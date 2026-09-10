import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/pre-ga-production-local-auth-verification.yml', import.meta.url), 'utf8');
const verifier = readFileSync(new URL('./pre-ga-production-verifier-worker.mjs', import.meta.url), 'utf8');
const config = readFileSync(new URL('./pre-ga-production-verification.wrangler.jsonc', import.meta.url), 'utf8');
const retired = readFileSync(new URL('../.github/workflows/prod-e4-staff-first-login-readonly-probe.yml', import.meta.url), 'utf8');

test('PRE_GA verifier is lifecycle, reset, exact-head and exact-serving fenced', () => {
  for (const token of [
    '/issues/600', 'PRE_GA_RESETTABLE', 'PRE_GA Production Reset',
    'CORE_DEPLOYMENT_ID', 'TEAM_DEPLOYMENT_ID', 'WEB_DEPLOYMENT_ID',
    'Core main changed during verification', 'Team main changed during verification',
    'Web main changed during verification', 'pino-core-production',
  ]) assert.ok(workflow.includes(token), token);
  assert.match(workflow, /Required local-auth verification secret binding/);
  assert.match(workflow, /Terminal exact-head and serving-identity attestation/);
});

test('verifier uses canonical local-password registration and minimal role authority only', () => {
  for (const token of [
    'https://join.pinohouse.art/api/staff-registration',
    'staff.profile.view_self', 'staff.schedule.view_self',
    '/api/staff-auth/login', '/api/staff-auth/logout',
    'workforce/staff-registration-requests', 'access/users/status',
    'fixtureTerminalState: "SUSPENDED"',
  ]) assert.ok(verifier.includes(token), token);
  assert.doesNotMatch(verifier, /cloudflare_access|external.?identity/i);
  assert.doesNotMatch(verifier, /D1Database|wrangler d1|INSERT INTO|UPDATE access_|DELETE FROM/i);
  assert.doesNotMatch(verifier, /ONBOARD_STAFF_WITH_ACCESS|PROVISION_ACCESS_FOR_STAFF/);
});

test('remote verifier has no production ingress and D1 evidence is read-only', () => {
  assert.match(config, /"binding": "TEAM"/);
  assert.match(config, /"service": "pino-team-os"/);
  assert.match(config, /"remote": true/);
  assert.doesNotMatch(config, /routes|workers_dev|custom_domain/i);
  assert.match(workflow, /CLOUDFLARE_D1_READ_TOKEN/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.match(workflow, /changed_db==false/);
  assert.match(workflow, /changes==0/);
});

test('historical metadata-only first-login probe is retired fail-closed', () => {
  assert.match(retired, /RETIRED_FAIL_CLOSED/);
  assert.match(retired, /cannot prove a production local-password login/);
  assert.doesNotMatch(retired, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.doesNotMatch(retired, /EXPECTED_EMAIL_SHA256/);
});

test('PRE_GA verification cleans synthetic residue and is superseded by LIVE_DURABLE', () => {
  assert.match(verifier, /Superseded synthetic PRE_GA verification attempt/);
  assert.match(verifier, /staff-registration-requests\/\$\{request\.id\}\/reject/);
  assert.match(workflow, /synthetic_pending_count==0/);
  assert.match(workflow, /synthetic_active_staff_count==0/);
  assert.match(workflow, /synthetic_active_access_count==0/);
  assert.ok((workflow.match(/Production is explicitly \*\*LIVE_DURABLE\*\*/g) ?? []).length >= 3);
});
test('remediation-induced lifecycle, reset-job, and ambiguous-approval gaps stay closed', () => {
  assert.ok((workflow.match(/\.state=="open" and \.user\.login=="vmtct"/g) ?? []).length >= 3);
  assert.ok((workflow.match(/Current production data is disposable\/mock\./g) ?? []).length >= 3);
  assert.match(workflow, /\.path=="\.github\/workflows\/pre-ga-production-reset\.yml"/);
  assert.match(workflow, /reset_jobs=/);
  assert.match(workflow, /\.name=="reset" and \.status=="completed" and \.conclusion=="success"/);
  assert.match(workflow, /\.run_attempt==1/);
  assert.match(workflow, /PRE_GA production reset #/);
  assert.match(workflow, /latest_reset_id/);
  assert.match(workflow, /PRE_GA_PRODUCTION_RESET: \*\*RECOVERY_ARMED\*\*/);
  assert.match(workflow, /Newest production reset terminal receipt is not PASS for selected reset run/);
  assert.match(workflow, /Production reset PASS does not post-date durable recovery arming/);
  assert.ok((verifier.match(/cleanupPriorFixtures\(env, founder\.cookie\)/g) ?? []).length >= 2);
  assert.match(verifier, /PRE_GA_VERIFY_CLEANUP_FAILED/);
});
