// PAP-1406 / PAP-220 — real in-memory SQLite tests for Founder link CAS + audit.
// This is synthetic local data, not a populated Staging clone of MIG-0168.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createCanonicalId } from "../src/platform/ids/canonical-id.ts";
import { StaffCenterRegistrationFounderLinkWriter } from "../src/app/staff-registration-center-founder-link-writer.ts";

const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(48)))
  .replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");

function fixture(t,founder=true) {
  const sql=new DatabaseSync(":memory:");
  t.after(()=>sql.close());
  sql.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE centers(id TEXT PRIMARY KEY);
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_staff_center_registration_links(
      center_id TEXT PRIMARY KEY REFERENCES centers(id) ON DELETE RESTRICT,
      token_sha256 TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
      version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      updated_by_user_id TEXT REFERENCES access_users(id)
    );
    CREATE TABLE workforce_staff_center_registration_link_events(
      id TEXT PRIMARY KEY, center_id TEXT NOT NULL REFERENCES workforce_staff_center_registration_links(center_id),
      actor_user_id TEXT NOT NULL REFERENCES access_users(id),
      previous_enabled INTEGER NOT NULL, next_enabled INTEGER NOT NULL,
      resulting_version INTEGER NOT NULL,
      idempotency_key_hash TEXT NOT NULL UNIQUE, changed_at TEXT NOT NULL,
      UNIQUE(center_id,resulting_version)
    );
  `);
  const centerId=createCanonicalId(), userId=createCanonicalId();
  sql.prepare("INSERT INTO centers(id) VALUES(?)").run(centerId);
  sql.prepare("INSERT INTO access_users(id) VALUES(?)").run(userId);
  const observations=[],batches=[];
  let calls=0;
  const db={
    prepare(text) {
      return {bind(...args) {
        observations.push({sql:text,args});
        return {
          first:()=>Promise.resolve(sql.prepare(text).get(...args)??null),
          run:()=>sql.prepare(text).run(...args)
        };
      }};
    },
    batch(statements) {
      sql.exec("BEGIN IMMEDIATE");
      try {
        for(const statement of statements) statement.run();
        sql.exec("COMMIT");
        batches.push(statements.length);
        return Promise.resolve([]);
      } catch(error) {
        if(sql.isTransaction) sql.exec("ROLLBACK");
        return Promise.reject(error);
      }
    }
  };
  const access={authorizeFounderHo:()=>{
    calls++;
    return founder?Promise.resolve():Promise.reject(Object.assign(new Error("Founder only"),{httpStatus:403}));
  }};
  const writer=new StaffCenterRegistrationFounderLinkWriter(db,access,secret);
  const count=table=>sql.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
  return {sql,writer,centerId,principal:{userId},observations,batches,count,calls:()=>calls};
}
const set=(f,enabled,expectedVersion,idempotencyKey)=>
  f.writer.setEnabled(f.principal,f.centerId,{enabled,expectedVersion,idempotencyKey});
const status=status=>error=>error?.httpStatus===status;

test("not Founder -> 403 before any D1 query or state write",async t=>{
  const f=fixture(t,false);
  await assert.rejects(set(f,true,0,"founder-auth-negative-0001"),status(403));
  assert.equal(f.calls(),1);
  assert.equal(f.observations.length,0);
  assert.equal(f.batches.length,0);
});
test("Center, expectedVersion, idempotency key validation fail closed",async t=>{
  const f=fixture(t);
  await assert.rejects(f.writer.setEnabled(f.principal,"bad",{enabled:true,expectedVersion:0,idempotencyKey:"founder-validated-0001"}),status(400));
  await assert.rejects(set(f,true,-1,"founder-validated-0002"),status(400));
  await assert.rejects(set(f,true,0,"short"),status(400));
  await assert.rejects(f.writer.setEnabled(f.principal,createCanonicalId(),{enabled:true,expectedVersion:0,idempotencyKey:"founder-missing-center-0003"}),status(404));
  assert.equal(f.batches.length,0);
});
test("uninitialized OFF remains virtual, no row and no audit",async t=>{
  const f=fixture(t);
  const off=await set(f,false,0,"founder-virtual-off-0001");
  assert.equal(off.enabled,false);
  assert.equal(off.version,0);
  assert.equal(f.count("workforce_staff_center_registration_links"),0);
  assert.equal(f.count("workforce_staff_center_registration_link_events"),0);
});
test("enable + immutable audit are atomic; idempotent replay does not reinsert",async t=>{
  const f=fixture(t);
  const first=await set(f,true,0,"founder-enable-0001");
  assert.equal(first.enabled,true);
  assert.equal(first.version,1);
  assert.equal(first.replayed,false);
  assert.match(first.token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(f.count("workforce_staff_center_registration_links"),1);
  assert.equal(f.count("workforce_staff_center_registration_link_events"),1);
  assert.equal(f.count("access_users"),1);
  assert.deepEqual(f.batches,[2]);
  const second=await set(f,true,0,"founder-enable-0001");
  assert.equal(second.replayed,true);
  assert.equal(second.version,1);
  assert.equal(f.count("workforce_staff_center_registration_link_events"),1);
  assert.deepEqual(f.batches,[2]);
  const event=f.sql.prepare("SELECT * FROM workforce_staff_center_registration_link_events").get();
  assert.equal(event.previous_enabled,0);
  assert.equal(event.next_enabled,1);
  assert.equal(event.resulting_version,1);
  assert.match(event.idempotency_key_hash,/^[0-9a-f]{64}$/);
  assert.equal(f.observations.some(q=>JSON.stringify(q.args).includes(first.token)),false);
});
test("disable with CAS, reject stale and duplicate key, retain events",async t=>{
  const f=fixture(t);
  await set(f,true,0,"founder-enable-0002");
  const off=await set(f,false,1,"founder-disable-0002");
  assert.equal(off.version,2);
  assert.equal(off.enabled,false);
  assert.equal(f.count("workforce_staff_center_registration_link_events"),2);
  await assert.rejects(set(f,true,1,"founder-stale-0002"),status(409));
  await assert.rejects(set(f,true,2,"founder-disable-0002"),status(409));
  const noOp=await set(f,false,2,"founder-noop-0002");
  assert.equal(noOp.version,2);
  assert.deepEqual(f.batches,[2,2]);
  assert.equal(f.count("workforce_staff_center_registration_link_events"),2);
  assert.equal(f.count("access_users"),1);
});
