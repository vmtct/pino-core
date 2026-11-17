import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {observationQuery,classifyPrimaryObservation} from "./pap2098-release-primary-observation.mjs";
test("fixed read-only query executes on actual synthetic canonical D1 schema",()=>{
 const db=new DatabaseSync(":memory:");
 for(const f of ["0001_platform_foundation.sql","0008_center_identity.sql","0009_tos_access_control.sql","0016_access_permission_registry_revisions.sql","0185_founder_manager_operational_policy.sql"])db.exec(readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8"));
 const row=db.prepare(observationQuery("PAP-2098#1","a".repeat(64))).get();
 assert.equal(row.snapshot,null);assert.equal(row.audits,"[]");assert.equal(row.revisions,"[]");
 assert.match(row.database_utc,/Z$/);
 assert.throws(()=>observationQuery("PAP-2098#1'","a".repeat(64)));
 assert.throws(()=>observationQuery("PAP-2098#1","bad"));
 db.close();
});
test("no rollback barrier from replica, mutation, failed or malformed result",()=>{
 const row={success:true,meta:{served_by_primary:true,changes:0,rows_written:0,changed_db:false},results:[{database_utc:"2026-11-17T01:20:00.000Z",snapshot:null,audits:"[]",revisions:"[]"}]};
 for(const p of [null,[],[{...row,meta:{...row.meta,served_by_primary:false}}],[{...row,meta:{...row.meta,rows_written:1}}],[row],[row,row]])assert.equal(classifyPrimaryObservation(p,{deadline:"2026-11-17T01:20:00.000Z"}).state,"UNKNOWN");
});
