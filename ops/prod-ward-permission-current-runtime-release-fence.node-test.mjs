import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  AUDIT_ACTION,
  CURRENT_DESCRIPTION,
  EXPECTED_ACCESS_KIND,
  EXPECTED_DOMAIN,
  EXPECTED_LABEL,
  EXPECTED_SCOPES_JSON,
  EXPECTED_SURFACE,
  INTENT_ACTION,
  PERMISSION_KEY,
  REPAIR_KEY,
  SERVING_CORE_SOURCE,
  SERVING_VERSION,
  STALE_DESCRIPTION,
  classifyReleaseFence,
  releaseFencePayload,
} from "./prod-ward-permission-current-runtime-reconcile.ts";

const SHA_A="0123456789abcdef0123456789abcdef01234567";
const SHA_B="1123456789abcdef0123456789abcdef01234567";
const PERMISSION_ID="00000000-0000-7000-8000-000000000001";

function freshDb(){
  const db=new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE audit_events (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
      occurred_at TEXT NOT NULL,
      request_id TEXT NOT NULL CHECK (length(request_id) = 36),
      actor_type TEXT NOT NULL CHECK (length(actor_type) BETWEEN 1 AND 64),
      actor_id TEXT CHECK (actor_id IS NULL OR length(actor_id) = 36),
      action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 128),
      subject_type TEXT NOT NULL CHECK (length(subject_type) BETWEEN 1 AND 64),
      subject_id TEXT CHECK (subject_id IS NULL OR length(subject_id) = 36),
      outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'denied')),
      environment TEXT NOT NULL CHECK (environment IN ('development', 'staging', 'production')),
      payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
      schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
    );
    CREATE TRIGGER audit_events_immutable_update
    BEFORE UPDATE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events rows are append-only');
    END;
    CREATE TRIGGER audit_events_immutable_delete
    BEFORE DELETE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events rows are append-only');
    END;
    CREATE TABLE access_permissions (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
      permission_key TEXT NOT NULL UNIQUE CHECK (length(permission_key) BETWEEN 3 AND 128),
      domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 64),
      display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
      description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000),
      access_kind TEXT NOT NULL CHECK (access_kind IN ('read', 'mutation')),
      surface_applicability TEXT NOT NULL CHECK (surface_applicability IN ('TOS', 'BO', 'BOTH')),
      allowed_scopes_json TEXT NOT NULL CHECK (json_valid(allowed_scopes_json)),
      contextual_policy TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.prepare(`INSERT INTO access_permissions(
    id,permission_key,domain,display_label,description,access_kind,surface_applicability,
    allowed_scopes_json,contextual_policy,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
    PERMISSION_ID,PERMISSION_KEY,EXPECTED_DOMAIN,EXPECTED_LABEL,CURRENT_DESCRIPTION,
    EXPECTED_ACCESS_KIND,EXPECTED_SURFACE,EXPECTED_SCOPES_JSON,null,
    "2026-09-20T00:00:00.000Z","2026-09-20T00:00:00.000Z"
  );
  return db;
}

function receipt(coreSha,servingVersion,mode){
  return {
    repairKey:REPAIR_KEY,
    permissionKey:PERMISSION_KEY,
    fromDescription:STALE_DESCRIPTION,
    toDescription:CURRENT_DESCRIPTION,
    workflowCoreSha:coreSha,
    servingCoreSource:SERVING_CORE_SOURCE,
    servingVersion,
    mode,
  };
}

function insertReceipt(db,id,action,payload){
  db.prepare(`INSERT INTO audit_events(
    id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
    outcome,environment,payload_json,schema_version
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id,"2026-09-20T00:00:00.000Z",id.replace(/^0/,"1"),
    "founder",null,action,"access_permission",PERMISSION_ID,
    "succeeded","production",payload,1
  );
}

function fenceState(db){
  const row=db.prepare(releaseFencePayload().sql).get();
  return {row,state:classifyReleaseFence(row)};
}

function exactCompletedDb(){
  const db=freshDb();
  insertReceipt(db,"00000000-0000-7000-8000-000000000101",INTENT_ACTION,JSON.stringify(receipt(SHA_A,SERVING_VERSION,"current-serving-reconcile-intent")));
  insertReceipt(db,"00000000-0000-7000-8000-000000000102",AUDIT_ACTION,JSON.stringify(receipt(SHA_A,SERVING_VERSION,"current-serving-reconcile")));
  return db;
}

test("release fence accepts only the exact canonical completed pair",()=>{
  const db=exactCompletedDb();
  const {row,state}=fenceState(db);
  assert.equal(row.intent_total_count,1);
  assert.equal(row.audit_total_count,1);
  assert.equal(row.complete_pair_count,1);
  assert.equal(state,"SAFE");
});

for(const kind of ["duplicate-sha","extra-key","wrong-version","invalid-sha","embedded-nul-sha","duplicate-repair-key"]){
  test(`release fence blocks malformed receipt provenance: ${kind}`,()=>{
    const db=freshDb();
    let intent=receipt(SHA_A,SERVING_VERSION,"current-serving-reconcile-intent");
    let audit=receipt(SHA_A,SERVING_VERSION,"current-serving-reconcile");
    let intentJson=JSON.stringify(intent);
    let auditJson=JSON.stringify(audit);
    if(kind==="duplicate-sha"){
      auditJson=auditJson.slice(0,-1)+`,"workflowCoreSha":"${SHA_B}"}`;
    }else if(kind==="extra-key"){
      auditJson=auditJson.slice(0,-1)+',"unexpectedAuthority":"present"}';
    }else if(kind==="wrong-version"){
      const wrong="00000000-0000-0000-0000-000000000000";
      intentJson=JSON.stringify({...intent,servingVersion:wrong});
      auditJson=JSON.stringify({...audit,servingVersion:wrong});
    }else if(kind==="invalid-sha"){
      intentJson=JSON.stringify({...intent,workflowCoreSha:"not-a-sha"});
      auditJson=JSON.stringify({...audit,workflowCoreSha:"not-a-sha"});
    }else if(kind==="embedded-nul-sha"){
      const nulSha=SHA_A+"\0evil";
      intentJson=JSON.stringify({...intent,workflowCoreSha:nulSha});
      auditJson=JSON.stringify({...audit,workflowCoreSha:nulSha});
    }else{
      intentJson='{"repairKey":"unrelated",'+JSON.stringify(intent).slice(1);
      auditJson='{"repairKey":"unrelated",'+JSON.stringify(audit).slice(1);
    }
    insertReceipt(db,"00000000-0000-7000-8000-000000000201",INTENT_ACTION,intentJson);
    insertReceipt(db,"00000000-0000-7000-8000-000000000202",AUDIT_ACTION,auditJson);
    const {row,state}=fenceState(db);
    assert.equal(row.intent_total_count,1);
    assert.equal(row.audit_total_count,1);
    assert.equal(row.complete_pair_count,0);
    assert.equal(state,"BLOCKED");
  });
}

test("release fence blocks duplicate-repairKey receipts even beside one canonical completed pair",()=>{
  const db=exactCompletedDb();
  const intent=JSON.stringify(receipt(SHA_B,SERVING_VERSION,"current-serving-reconcile-intent"));
  const audit=JSON.stringify(receipt(SHA_B,SERVING_VERSION,"current-serving-reconcile"));
  insertReceipt(db,"00000000-0000-7000-8000-000000000301",INTENT_ACTION,'{"repairKey":"unrelated",'+intent.slice(1));
  insertReceipt(db,"00000000-0000-7000-8000-000000000302",AUDIT_ACTION,'{"repairKey":"unrelated",'+audit.slice(1));
  const {row,state}=fenceState(db);
  assert.equal(row.intent_total_count,2);
  assert.equal(row.audit_total_count,2);
  assert.equal(row.complete_pair_count,1);
  assert.equal(state,"BLOCKED");
});

test("release fence blocks nested or array repairKey receipts beside one canonical completed pair",()=>{
  const db=exactCompletedDb();
  insertReceipt(db,"00000000-0000-7000-8000-000000000311",INTENT_ACTION,JSON.stringify({meta:{repairKey:REPAIR_KEY}}));
  insertReceipt(db,"00000000-0000-7000-8000-000000000312",AUDIT_ACTION,JSON.stringify([{repairKey:REPAIR_KEY}]));
  const {row,state}=fenceState(db);
  assert.equal(row.intent_total_count,2);
  assert.equal(row.audit_total_count,2);
  assert.equal(row.complete_pair_count,1);
  assert.equal(state,"BLOCKED");
});

test("release fence blocks canonical permission-row shape drift",()=>{
  const db=exactCompletedDb();
  assert.equal(fenceState(db).state,"SAFE");
  db.prepare("UPDATE access_permissions SET display_label='Drifted label' WHERE permission_key=?").run(PERMISSION_KEY);
  assert.equal(fenceState(db).state,"BLOCKED");
});

test("release fence blocks zero-receipt permission-row absence or shape drift",()=>{
  const missing=freshDb();
  missing.prepare("DELETE FROM access_permissions WHERE permission_key=?").run(PERMISSION_KEY);
  let result=fenceState(missing);
  assert.equal(result.row.intent_total_count,0);
  assert.equal(result.row.audit_total_count,0);
  assert.equal(result.row.complete_pair_count,0);
  assert.equal(result.row.permission_row_count,0);
  assert.equal(result.state,"BLOCKED");

  const drift=freshDb();
  drift.prepare("UPDATE access_permissions SET display_label='Drifted label' WHERE permission_key=?").run(PERMISSION_KEY);
  result=fenceState(drift);
  assert.equal(result.row.intent_total_count,0);
  assert.equal(result.row.audit_total_count,0);
  assert.equal(result.row.complete_pair_count,0);
  assert.equal(result.row.permission_row_count,1);
  assert.equal(result.row.permission_shape_match_count,0);
  assert.equal(result.state,"BLOCKED");
});

test("fixture uses append-only audit semantics",()=>{
  const db=exactCompletedDb();
  assert.throws(()=>db.exec("UPDATE audit_events SET schema_version=2"),/append-only/);
  assert.throws(()=>db.exec("DELETE FROM audit_events"),/append-only/);
});
