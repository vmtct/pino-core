import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STALE_SCOPES_JSON,CURRENT_SCOPES_JSON,classify,preflightPayload,intentPayload,updatePayload,auditPayload
} from './prod-ward-catalog-scope-current-runtime-reconcile.ts';

const SHA='0123456789abcdef0123456789abcdef01234567';
const VERSION='fb714b8c-0778-4172-9bc5-2ed9c58e4056';
const base={row_count:1,base_shape_match_count:1,intent_total_count:0,intent_exact_count:0,audit_total_count:0,audit_exact_count:0};

test('classify accepts only exact stale/current scope transition states',()=>{
  assert.equal(classify({...base,allowed_scopes_json:STALE_SCOPES_JSON}),'READY');
  assert.equal(classify({...base,allowed_scopes_json:CURRENT_SCOPES_JSON}),'ALREADY_CURRENT');
  assert.equal(classify({...base,allowed_scopes_json:'["CENTER"]'}),'BLOCKED');
  assert.equal(classify({...base,allowed_scopes_json:STALE_SCOPES_JSON,intent_total_count:1,intent_exact_count:1}),'READY_INTENT');
  assert.equal(classify({...base,allowed_scopes_json:CURRENT_SCOPES_JSON,intent_total_count:1,intent_exact_count:1}),'AUDIT_PENDING');
  assert.equal(classify({...base,allowed_scopes_json:CURRENT_SCOPES_JSON,intent_total_count:1,intent_exact_count:1,audit_total_count:1,audit_exact_count:1}),'COMPLETE');
});

test('generated SQL is pinned to one permission and exact old/new scopes',()=>{
  const all=[preflightPayload(SHA,VERSION).sql,intentPayload('2026-10-05T11:30:00.000Z',SHA,VERSION).sql,updatePayload('2026-10-05T11:31:00.000Z',SHA,VERSION).sql,auditPayload('2026-10-05T11:32:00.000Z',SHA,VERSION).sql].join('\n');
  assert.match(all,/pinoria\.ward\.catalog\.view/);
  assert.match(all,/\["GLOBAL"\]/);
  assert.match(all,/\["GLOBAL","CENTER"\]/);
  assert.doesNotMatch(updatePayload('2026-10-05T11:31:00.000Z',SHA,VERSION).sql,/UPDATE access_role_permissions/);
  assert.doesNotMatch(updatePayload('2026-10-05T11:31:00.000Z',SHA,VERSION).sql,/DELETE FROM/);
});

test('authority identifiers fail closed',()=>{
  assert.throws(()=>preflightPayload('bad',VERSION),/coreSha invalid/);
  assert.throws(()=>preflightPayload(SHA,'bad'),/servingVersion invalid/);
});

test('workflow is one-shot and pinned to the current serving deployment',()=>{
  const y=fs.readFileSync('.github/workflows/prod-ward-catalog-scope-current-runtime-reconcile.yml','utf8');
  assert.match(y,/Production Ward catalog scope current-runtime reconcile/);
  assert.match(y,/df3de5b3-66a5-4a69-ac38-1267c1778633/);
  assert.match(y,/fb714b8c-0778-4172-9bc5-2ed9c58e4056/);
  assert.match(y,/ff0757a1c3ea3afc9b1712fb8ea36ed0900750bf/);
  assert.match(y,/RECONCILE_WARD_CATALOG_SCOPE_CURRENT_RUNTIME/);
  assert.doesNotMatch(y,/workflow_dispatch:/);
  assert.doesNotMatch(y,/wrangler deploy|versions deploy|migrations apply/);
});
