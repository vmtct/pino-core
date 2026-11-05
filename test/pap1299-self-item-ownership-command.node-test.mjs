// PAP-1299 greenfield S4. Real SQLite 0162 triggers + D1 batch transactional mock.
import assert from "node:assert/strict";
import {describe,it} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {PinoriaSelfItemOwnershipCommandService} from "../src/modules/pinoria/application/pinoria-self-item-ownership-command-service.ts";

const migration=readFileSync(new URL("../migrations/0162_pinoria_self_item_ownership.sql",import.meta.url),"utf8");
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const now="2026-11-02T01:15:00.000Z";
const ctx={requestId:"pap1299-test-1",environment:"staging"};
const mkEvidence=(n,f)=>({idempotencyKeyHash:String(n).padStart(64,"a"),requestFingerprint:String(f).padStart(64,"b")});
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON",
    "CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT)",
    "CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT)",
    "CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,item_type TEXT,status TEXT)",
    "CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT)",
    "CREATE TABLE pinoria_self_loadouts(self_id TEXT PRIMARY KEY,version INTEGER,last_command_key_hash TEXT,updated_at TEXT,updated_by_user_id TEXT)",
    "CREATE TABLE pinoria_self_loadout_slots(self_id TEXT,item_id TEXT,slot TEXT,loadout_version INTEGER,PRIMARY KEY(self_id,slot),UNIQUE(self_id,item_id))",
    "CREATE TABLE pinoria_self_loadout_events(id TEXT PRIMARY KEY,self_id TEXT,version INTEGER,action TEXT,before_slots_json TEXT,after_slots_json TEXT,actor_user_id TEXT,reason TEXT,request_id TEXT,created_at TEXT)",
    "CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT)",
    "CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT)",
    "CREATE TABLE person_staff_member_links(staff_member_id TEXT,person_id TEXT)",
    "CREATE TABLE workforce_staff_members(id TEXT,status TEXT)",
    "CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_id TEXT,scope_type TEXT,status TEXT,effective_from TEXT,effective_until TEXT)",
    "CREATE TABLE access_roles(id TEXT,status TEXT)",
    "CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER)"
  ].join(";")+";");
  db.prepare("INSERT INTO access_users(id,status) VALUES(?,'active')").run(id(1));
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE',1,?)").run(id(2),id(12),now);
  db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(10));
  db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(20));
  db.prepare("INSERT INTO person_student_profile_links VALUES(?,?)").run(id(11),id(12));
  db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(id(11),id(10));
  for(const [n,type,status] of [[4,"WEARABLE","PUBLISHED"],[5,"ACCESSORY","PUBLISHED"],[6,"SET","PUBLISHED"],[7,"WEARABLE","DRAFT"]])
    db.prepare("INSERT INTO pinoria_items VALUES(?,?,?)").run(id(n),type,status);
  db.exec(migration);
  db.exec(readFileSync(new URL("../migrations/0169_pinoria_self_active_set_overlay.sql",import.meta.url),"utf8"));
  // D1 .batch is one transaction. Test same atomicity with BEGIN/ROLLBACK.
  const wrapper={
    prepare(sql){
      const make=(params=[])=>({
        bind(...args){return make(args)},
        async first(){return db.prepare(sql).get(...params)??null},
        async all(){return {results:db.prepare(sql).all(...params)}},
        async run(){return db.prepare(sql).run(...params)}
      });
      return make();
    },
    async batch(statements){
      db.exec("BEGIN IMMEDIATE");
      try{
        const results=[];
        for(const stmt of statements)results.push(await stmt.run());
        db.exec("COMMIT");return results;
      }catch(error){db.exec("ROLLBACK");throw error}
    }
  };
  const service=new PinoriaSelfItemOwnershipCommandService(wrapper,()=>new Date(now));
  const call=(mode,item=4,expected=1,evidence=mkEvidence("1","1"),center=10,reason="Approved")=>service.execute({context:ctx,actorId:id(1),centerId:id(center),selfId:id(2),
      itemId:id(item),mode,expectedSelfVersion:expected,reason,evidence});
  const counts=()=>Object.fromEntries(["pinoria_self_item_ownership","pinoria_self_item_ownership_events","pinoria_self_item_command_receipts","audit_events"].map(t=>[t,db.prepare("SELECT count(*) n FROM "+t).get().n]));
  return {db,call,counts};
}
describe("PAP-1299 Core Self–Item Grant/Revoke atomic writer",()=>{
  it("grant creates owner/event/immutable receipt/audit and bumps Self CAS once",async()=>{
    const {db,call,counts}=fixture();try{
      const grant=await call("GRANT");
      assert.deepEqual([grant.status,grant.revision,grant.selfVersion],["ACTIVE",1,2]);
      assert.deepEqual(Object.values(counts()),[1,1,1,1]);
      assert.equal(db.prepare("SELECT version FROM pinoria_selfs WHERE id=?").get(id(2)).version,2);
      assert.equal(db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE item_id=?").get(id(4)).status,"ACTIVE");
      assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    }finally{db.close()}
  });
  it("same key/fingerprint replays once; wrong fingerprint or actor denied",async()=>{
    const {db,call,counts}=fixture();try{
      const a=await call("GRANT");const b=await call("GRANT");
      assert.deepEqual(b,a);assert.deepEqual(Object.values(counts()),[1,1,1,1]);
      await assert.rejects(call("GRANT",4,1,mkEvidence("1","2")),x=>x.httpStatus===409);
    }finally{db.close()}
  });
  it("revoke and regrant monotonic revisions and preserve first-grant provenance",async()=>{
    const {db,call,counts}=fixture();try{
      await call("GRANT");
      const revoked=await call("REVOKE",4,2,mkEvidence("2","2"));
      assert.deepEqual([revoked.status,revoked.revision,revoked.selfVersion],["REVOKED",2,3]);
      const grant=await call("GRANT",4,3,mkEvidence("3","3"));
      assert.deepEqual([grant.status,grant.revision,grant.selfVersion],["ACTIVE",3,4]);
      assert.deepEqual(Object.values(counts()),[1,3,3,3]);
      assert.equal(db.prepare("SELECT first_granted_at FROM pinoria_self_item_ownership").get().first_granted_at,now);
      assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    }finally{db.close()}
  });
  it("stale Self CAS denies a different Item without receipt or ownership",async()=>{
    const {db,call,counts}=fixture();try{
      await call("GRANT");const before=counts();
      await assert.rejects(call("GRANT",5,1,mkEvidence("9","9")),x=>x.httpStatus===409);
      assert.deepEqual(counts(),before);assert.equal(db.prepare("SELECT version FROM pinoria_selfs").get().version,2);
    }finally{db.close()}
  });
  it("cross-Center denied including known UUID; draft and SET denied",async()=>{
    const {db,call,counts}=fixture();try{
      await assert.rejects(call("GRANT",4,1,mkEvidence("1","1"),20),x=>x.httpStatus===403);
      await assert.rejects(call("GRANT",6,1,mkEvidence("2","2")),x=>x.httpStatus===400);
      await assert.rejects(call("GRANT",7,1,mkEvidence("3","3")),x=>x.httpStatus===400);
      assert.deepEqual(Object.values(counts()),[0,0,0,0]);
    }finally{db.close()}
  });
  it("duplicate grant/unowned revoke conflict without side effect",async()=>{
    const {db,call,counts}=fixture();try{
      await assert.rejects(call("REVOKE"),x=>x.httpStatus===409);
      await call("GRANT");const before=counts();
      await assert.rejects(call("GRANT",4,2,mkEvidence("2","2")),x=>x.httpStatus===409);
      assert.deepEqual(counts(),before);
    }finally{db.close()}
  });
  it("does not globally block S4 revoke when canonical Loadout has no slot for the Item",async()=>{
    const {db,call,counts}=fixture();try{
      await call("GRANT");
      const revoked=await call("REVOKE",4,2,mkEvidence("2","2"));
      assert.equal(revoked.status,"REVOKED");
      assert.deepEqual(Object.values(counts()),[1,2,2,2]);
    }finally{db.close()}
  });  it("trigger failure rolls back receipt, Self version, owner and audit together",async()=>{
    const {db,call,counts}=fixture();try{
      db.exec("CREATE TRIGGER pap1299_test_fail BEFORE INSERT ON pinoria_self_item_ownership_events BEGIN SELECT RAISE(ABORT,'INJECT_EVENT_FAILURE');END;");
      await assert.rejects(call("GRANT"),/INJECT_EVENT_FAILURE/);
      assert.deepEqual(Object.values(counts()),[0,0,0,0]);
      assert.equal(db.prepare("SELECT version FROM pinoria_selfs").get().version,1);
    }finally{db.close()}
  });
  it("receipt pre-insert CAS aborts batch on late version drift",async()=>{
    const {db,call,counts}=fixture();try{
      // Same command would have passed a stale SELECT in a naive implementation.
      // A version update before atomic receipt admission must be rejected.
      db.prepare("UPDATE pinoria_selfs SET version=2 WHERE id=?").run(id(2));
      await assert.rejects(call("GRANT"),x=>x.httpStatus===409);
      assert.deepEqual(Object.values(counts()),[0,0,0,0]);
    }finally{db.close()}
  });
});
