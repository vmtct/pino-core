import assert from "node:assert/strict";
import test from "node:test";
import {
  CURRENT_DESCRIPTION, LEGACY_DESCRIPTION, classify, updatePayload, auditPayload
} from "./prod-ward-permission-compat-repair.ts";

const base={row_count:1,shape_match_count:1,description:CURRENT_DESCRIPTION,audit_count:0};
test("repair state machine is fail closed and recoverable",()=>{
  assert.equal(classify(base),"READY");
  assert.equal(classify({...base,description:LEGACY_DESCRIPTION}),"REPAIR_APPLIED_AUDIT_PENDING");
  assert.equal(classify({...base,description:LEGACY_DESCRIPTION,audit_count:1}),"COMPLETE");
  assert.equal(classify({...base,row_count:2}),"BLOCKED");
  assert.equal(classify({...base,shape_match_count:0}),"BLOCKED");
  assert.equal(classify({...base,audit_count:1}),"BLOCKED");
});
test("update is a bounded CAS from eight-slot to five-slot only",()=>{
  const sql=updatePayload("2026-09-20T14:30:00.000Z").sql;
  assert.match(sql,/UPDATE access_permissions/);
  assert.match(sql,/eight-slot/);
  assert.match(sql,/five-slot/);
  assert.match(sql,/permission_key='pinoria\.wardrobe\.view'/);
  assert.match(sql,/allowed_scopes_json='\["GLOBAL","CENTER"\]'/);
  assert.doesNotMatch(sql,/\bDELETE\b|\bDROP\b|\bALTER\b|access_role_assignments|access_roles/);
});
test("audit insert is idempotent and binds serving identity",()=>{
  const sql=auditPayload("2026-09-20T14:30:00.000Z","0123456789abcdef0123456789abcdef01234567","c05010f7-c8d8-4ac7-af07-eded0edd68e1").sql;
  assert.match(sql,/ACCESS_PERMISSION_COMPAT_REPAIR_APPLIED/);
  assert.match(sql,/legacy-core-wardrobe-view-five-slot/);
  assert.match(sql,/1d7339d57e5d4f914a6ddb2b8d86774cffb15fba/);
  assert.match(sql,/c05010f7-c8d8-4ac7-af07-eded0edd68e1/);
  assert.match(sql,/NOT EXISTS/);
});
