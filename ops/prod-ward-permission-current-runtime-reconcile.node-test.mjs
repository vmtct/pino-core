import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIT_ACTION, CURRENT_DESCRIPTION, INTENT_ACTION, REPAIR_KEY, SERVING_CORE_SOURCE, SERVING_VERSION, STALE_DESCRIPTION,
  auditPayload, classify, classifyReleaseFence, intentPayload, preflightPayload, releaseFencePayload, updatePayload
} from "./prod-ward-permission-current-runtime-reconcile.ts";

const SHA_A="0123456789abcdef0123456789abcdef01234567";
const SHA_B="1123456789abcdef0123456789abcdef01234567";
const VERSION="80898c37-e23f-4e31-a5d7-7989b6b83894";
const base={row_count:1,shape_match_count:1,description:STALE_DESCRIPTION,intent_total_count:0,intent_exact_count:0,audit_total_count:0,audit_exact_count:0};

test("reconcile state machine is fail closed on non-exact or duplicate receipts",()=>{
  assert.equal(classify(base),"READY");
  assert.equal(classify({...base,intent_total_count:1,intent_exact_count:1}),"READY_INTENT");
  assert.equal(classify({...base,description:CURRENT_DESCRIPTION}),"ALREADY_CURRENT");
  assert.equal(classify({...base,description:CURRENT_DESCRIPTION,intent_total_count:1,intent_exact_count:1}),"AUDIT_PENDING");
  assert.equal(classify({...base,description:CURRENT_DESCRIPTION,intent_total_count:1,intent_exact_count:1,audit_total_count:1,audit_exact_count:1}),"COMPLETE");
  assert.equal(classify({...base,intent_total_count:1,intent_exact_count:0}),"BLOCKED");
  assert.equal(classify({...base,audit_total_count:1,audit_exact_count:0}),"BLOCKED");
  assert.equal(classify({...base,intent_total_count:2,intent_exact_count:2}),"BLOCKED");
  assert.equal(classify({...base,row_count:2}),"BLOCKED");
  assert.equal(classify({...base,shape_match_count:0}),"BLOCKED");
});

test("preflight binds recovery receipts to exact authority epoch and payload",()=>{
  const sql=preflightPayload(SHA_A,VERSION).sql;
  for(const token of [INTENT_ACTION,AUDIT_ACTION,REPAIR_KEY,SHA_A,SERVING_CORE_SOURCE,VERSION,"permissionKey","fromDescription","toDescription","workflowCoreSha","servingCoreSource","servingVersion","subject_type='access_permission'","actor_type='founder'","schema_version=1","json(payload_json)=json(json_object("]) assert.match(sql,new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")));
  assert.match(sql,/intent_total_count/);
  assert.match(sql,/intent_exact_count/);
  assert.match(sql,/audit_total_count/);
  assert.match(sql,/audit_exact_count/);
});

test("intent receipt is broad-unique but exact-payload bound",()=>{
  const sql=intentPayload("2026-09-20T16:15:00.000Z",SHA_A,VERSION).sql;
  assert.match(sql,/ACCESS_PERMISSION_METADATA_RECONCILE_INTENT/);
  assert.match(sql,new RegExp(SERVING_CORE_SOURCE));
  assert.match(sql,new RegExp(SHA_A));
  assert.match(sql,/current-serving-reconcile-intent/);
  assert.match(sql,/NOT EXISTS/);
  assert.match(sql,/repairKey/);
});

test("update CAS requires exact intent provenance for the same epoch",()=>{
  const sql=updatePayload("2026-09-20T16:15:00.000Z",SHA_A,VERSION).sql;
  assert.match(sql,/UPDATE access_permissions/);
  assert.match(sql,/five-slot/);
  assert.match(sql,/eight-slot/);
  assert.match(sql,/EXISTS/);
  assert.match(sql,new RegExp(SHA_A));
  assert.match(sql,new RegExp(VERSION));
  assert.match(sql,/current-serving-reconcile-intent/);
  assert.doesNotMatch(sql,/\bDELETE\b|\bDROP\b|\bALTER\b|access_role_assignments|access_roles/);
});

test("final audit requires exact intent and keeps broad uniqueness",()=>{
  const sql=auditPayload("2026-09-20T16:15:00.000Z",SHA_A,VERSION).sql;
  assert.match(sql,/ACCESS_PERMISSION_METADATA_RECONCILED/);
  assert.match(sql,new RegExp(SERVING_CORE_SOURCE));
  assert.match(sql,new RegExp(SHA_A));
  assert.match(sql,/current-serving-reconcile/);
  assert.match(sql,/EXISTS/);
  assert.match(sql,/NOT EXISTS/);
});

test("authority constructors reject malformed epoch inputs",()=>{
  assert.throws(()=>preflightPayload("bad",VERSION),/coreSha invalid/);
  assert.throws(()=>preflightPayload(SHA_A,"bad"),/servingVersion invalid/);
  assert.throws(()=>updatePayload("2026-09-20T16:15:00.000Z",SHA_B,"bad"),/servingVersion invalid/);
});


test("release fence is safe only for zero receipts or one exact completed pair",()=>{
  const sql=releaseFencePayload().sql;
  for(const token of [INTENT_ACTION,AUDIT_ACTION,REPAIR_KEY,SERVING_CORE_SOURCE,SERVING_VERSION,"workflowCoreSha","servingVersion","complete_pair_count","json_valid","json_each(payload_json)","repair_key_entry.value","length(CAST(json_extract(i.payload_json,'$.workflowCoreSha') AS BLOB))=40","instr(json_extract(i.payload_json,'$.workflowCoreSha'),char(0))=0","json(i.payload_json)=json(json_object(","json(a.payload_json)=json(json_object(","NOT GLOB '*[^0-9a-f]*'","display_label"]) assert.match(sql,new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")));
  const canonicalRow={permission_row_count:1,permission_shape_match_count:1};
  assert.equal(classifyReleaseFence({...canonicalRow,intent_total_count:0,audit_total_count:0,complete_pair_count:0}),"SAFE");
  assert.equal(classifyReleaseFence({...canonicalRow,intent_total_count:1,audit_total_count:1,complete_pair_count:1}),"SAFE");
  assert.equal(classifyReleaseFence({...canonicalRow,intent_total_count:1,audit_total_count:0,complete_pair_count:0}),"BLOCKED");
  assert.equal(classifyReleaseFence({...canonicalRow,intent_total_count:1,audit_total_count:1,complete_pair_count:0}),"BLOCKED");
  assert.equal(classifyReleaseFence({...canonicalRow,intent_total_count:2,audit_total_count:2,complete_pair_count:2}),"BLOCKED");
  assert.equal(classifyReleaseFence({permission_row_count:0,permission_shape_match_count:0,intent_total_count:0,audit_total_count:0,complete_pair_count:0}),"BLOCKED");
  assert.equal(classifyReleaseFence({permission_row_count:1,permission_shape_match_count:0,intent_total_count:0,audit_total_count:0,complete_pair_count:0}),"BLOCKED");
});
