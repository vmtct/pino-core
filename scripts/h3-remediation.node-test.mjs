import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root=new URL('../',import.meta.url); const r=(p)=>readFileSync(new URL(p,root),'utf8');
const latch=r('.github/workflows/production-live-durable-latch.yml');
const pregaWatch=r('.github/workflows/pre-ga-recovery-watchdog.yml');
const releaseWatch=r('.github/workflows/production-release-recovery-watchdog.yml');
const unresolved=r('scripts/assert-no-unresolved-recovery.sh');
const reset=r('.github/workflows/pre-ga-production-reset.yml');
const resetOp=r('ops/pre-ga-reset.ts');

test('H3 F01 LIVE_DURABLE is serialized with PRE_GA mutation/recovery and refuses unresolved recovery',()=>{
  assert.match(latch,/concurrency:\n  group: pino-core-production/);
  assert.match(pregaWatch,/pre-ga-staging-reset-rehearsal\.yml.*pino-core-staging-recovery.*pino-core-production/);
  assert.ok(latch.indexOf('assert-no-unresolved-recovery.sh production') < latch.indexOf('git commit -m "governance: latch production LIVE_DURABLE"'));
});
test('H3 F02 non-success run recovery cannot be suppressed by ordinary PASS',()=>{
  for(const text of [pregaWatch,releaseWatch]) { assert.doesNotMatch(text,/terminal PASS; watchdog/); assert.doesNotMatch(text,/already has terminal PASS/); }
  assert.doesNotMatch(unresolved,/startswith\(\$p \+ ": \*\*PASS"\)/);
  assert.match(unresolved,/WATCHDOG_RECOVERED/);
});
test('H3 F04 reset canonicalizes Founder source custody before PASS and revokes pre-canonical sessions',()=>{
  assert.match(reset,/PINO_PRODUCTION_SOURCE_STAFF_PASSWORD_PEPPER/);
  assert.match(reset,/canonicalize-founder-custody production/);
  assert.ok(reset.indexOf('canonicalize-founder-custody production') < reset.indexOf('reset_completed=true'));
  assert.match(resetOp,/ON CONFLICT\(user_id\) DO UPDATE SET/);
  assert.match(resetOp,/PRE_GA canonical Founder custody activation/);
  assert.match(resetOp,/WHERE user_id=\? AND revoked_at IS NULL/);
  assert.match(resetOp,/PRE_GA_RESET_PRECANONICAL_FOUNDER_SESSION_REMAINS/);
});
