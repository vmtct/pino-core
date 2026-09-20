import assert from "node:assert/strict";
import test from "node:test";
import {
  CURRENT_DESCRIPTION, STALE_DESCRIPTION, SERVING_CORE_SOURCE, classify, intentPayload, updatePayload, auditPayload
} from "./prod-ward-permission-current-runtime-reconcile.ts";

const stale={row_count:1,shape_match_count:1,description:STALE_DESCRIPTION,intent_count:0,audit_count:0};
test("reconcile state machine is fail closed without synthesizing recovery receipts",()=>{
  assert.equal(classify(stale),"READY");
  assert.equal(classify({...stale,intent_count:1}),"READY_INTENT");
  assert.equal(classify({...stale,description:CURRENT_DESCRIPTION}),"ALREADY_CURRENT");
  assert.equal(classify({...stale,description:CURRENT_DESCRIPTION,intent_count:1}),"AUDIT_PENDING");
  assert.equal(classify({...stale,description:CURRENT_DESCRIPTION,intent_count:1,audit_count:1}),"COMPLETE");
  assert.equal(classify({...stale,row_count:2}),"BLOCKED");
  assert.equal(classify({...stale,shape_match_count:0}),"BLOCKED");
  assert.equal(classify({...stale,audit_count:1}),"BLOCKED");
});
test("intent receipt is bounded to the stale row and serving identity",()=>{
  const sql=intentPayload("2026-09-20T16:15:00.000Z","0123456789abcdef0123456789abcdef01234567","80898c37-e23f-4e31-a5d7-7989b6b83894").sql;
  assert.match(sql,/ACCESS_PERMISSION_METADATA_RECONCILE_INTENT/);
  assert.match(sql,/five-slot/);
  assert.match(sql,new RegExp(SERVING_CORE_SOURCE));
  assert.match(sql,/NOT EXISTS/);
});
test("update is a bounded CAS from five-slot to eight-slot only",()=>{
  const sql=updatePayload("2026-09-20T16:15:00.000Z").sql;
  assert.match(sql,/UPDATE access_permissions/);
  assert.match(sql,/five-slot/);
  assert.match(sql,/eight-slot/);
  assert.match(sql,/permission_key='pinoria\.wardrobe\.view'/);
  assert.match(sql,/allowed_scopes_json='\["GLOBAL","CENTER"\]'/);
  assert.doesNotMatch(sql,/\bDELETE\b|\bDROP\b|\bALTER\b|access_role_assignments|access_roles/);
});
test("audit insert is idempotent and binds current serving identity",()=>{
  const sql=auditPayload("2026-09-20T16:15:00.000Z","0123456789abcdef0123456789abcdef01234567","80898c37-e23f-4e31-a5d7-7989b6b83894").sql;
  assert.match(sql,/ACCESS_PERMISSION_METADATA_RECONCILED/);
  assert.match(sql,/serving-core-f98f4-wardrobe-view-eight-slot/);
  assert.match(sql,new RegExp(SERVING_CORE_SOURCE));
  assert.match(sql,/80898c37-e23f-4e31-a5d7-7989b6b83894/);
  assert.match(sql,/current-serving-reconcile/);
  assert.match(sql,/NOT EXISTS/);
});
