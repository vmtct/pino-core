import { giftOrder } from "../src/modules/pinoria/application/pinoria-gift-order.ts";
// PAP-1354 / PAP-1097 S5 canonical SelfId+ItemId Loadout and S4 atomic revoke.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { PinoriaSelfLoadoutService } from "../src/modules/pinoria/application/pinoria-self-loadout-service.ts";
import { PinoriaSelfItemOwnershipCommandService } from "../src/modules/pinoria/application/pinoria-self-item-ownership-command-service.ts";

const migration162 = readFileSync(new URL("../migrations/0162_pinoria_self_item_ownership.sql", import.meta.url), "utf8");
const migration163 = readFileSync(new URL("../migrations/0164_pinoria_self_item_loadout.sql", import.meta.url), "utf8");
const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12, "0");
const now = "2026-11-02T12:00:00.000Z";
const context = { requestId: "pap1360-test-request", environment: "staging" };
const evidence = (key, fingerprint = key) => ({
  idempotencyKeyHash: String(key).padStart(64, "0"),
  requestFingerprint: String(fingerprint).padStart(64, "1"),
});
function slots(overrides = {}) {
  return { AURA_GROUND: null, AURA_BACK: null, BACK: null, OUTFIT: null, HAIR: null, FACE: null, HEADWEAR: null, PATH_MARK: null, ...overrides };
}
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON",
    "CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT)",
    "CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT)",
    "CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,item_key TEXT,display_name TEXT,item_type TEXT,slot TEXT,status TEXT,asset_key TEXT,asset_mime_type TEXT,asset_byte_size INTEGER,asset_sha256 TEXT,position_x REAL,position_y REAL,scale REAL,rotation_degrees REAL,revision INTEGER,created_by_user_id TEXT,created_at TEXT,updated_at TEXT,published_at TEXT,unpublished_at TEXT,variant_of_item_id TEXT,starter_eligible INTEGER,published_membership_revision INTEGER)",
    "CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT)",
    "CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT)",
    "CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT)",
    "CREATE TABLE person_staff_member_links(staff_member_id TEXT,person_id TEXT)",
    "CREATE TABLE workforce_staff_members(id TEXT,status TEXT)",
    "CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_id TEXT,scope_type TEXT,status TEXT,effective_from TEXT,effective_until TEXT)",
    "CREATE TABLE access_roles(id TEXT,status TEXT)",
    "CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER)",
  ].join(";") + ";");
  db.prepare("INSERT INTO access_users(id,status) VALUES(?,'active')").run(id(1));
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE',1,?)").run(id(2), id(12), now);
  db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(10));
  db.prepare("INSERT INTO person_student_profile_links VALUES(?,?)").run(id(11), id(12));
  db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(id(11), id(10));
  db.exec(migration162);
  db.exec(migration163);
  db.exec(readFileSync(new URL("../migrations/0169_pinoria_self_active_set_overlay.sql",import.meta.url),"utf8"));
  const seedItem = (n, slot, status = "PUBLISHED") => db.prepare(
    "INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,variant_of_item_id,starter_eligible,published_membership_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).run(id(n), "item-" + n, "Fixture " + slot, "WEARABLE", slot, status, "pinoria/item/uploads/" + n + ".png", "image/png", 100, "a".repeat(64), 0.2, 0.3, 1.25, 0, 1, id(1), now, now, status === "PUBLISHED" ? now : null, status === "PUBLISHED" ? null : now, null, 0, null);
  seedItem(4, "HAIR");
  seedItem(5, "FACE");
  seedItem(6, "OUTFIT");
  seedItem(7, "HAIR", "PUBLISHED");
  const own = n => db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,revoked_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'fixture',?,NULL,?)").run(id(2), id(n), id(1), now, now);
  own(4); own(5); own(6); own(7); db.prepare("UPDATE pinoria_items SET status=\u0027UNPUBLISHED\u0027,published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(7));
  const wrapper = {
    prepare(sql) {
      const make = (params = []) => ({
        bind(...args) { return make(args); },
        async first() { return db.prepare(sql).get(...params) ?? null; },
        async all() { return { results: db.prepare(sql).all(...params) }; },
        async run() { return db.prepare(sql).run(...params); },
      });
      return make();
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  };
  const loadout = new PinoriaSelfLoadoutService(wrapper, () => new Date(now));
  const revoke = new PinoriaSelfItemOwnershipCommandService(wrapper, () => new Date(now));
  const save = (items, expectedVersion = 0, ev = evidence("1")) => loadout.save({
    context, actorId: id(1), centerId: id(10), selfId: id(2),
    expectedVersion, itemIdsBySlot: items, reason: "PAP-1354 integration test", evidence: ev,
  });
  const revokeItem = (item, expectedSelfVersion = 1, ev = evidence("9")) => revoke.execute({
    context, actorId: id(1), centerId: id(10), selfId: id(2), itemId: id(item),
    mode: "REVOKE", expectedSelfVersion, reason: "PAP-1354 atomic equipped revoke", evidence: ev,
  });
  return { db, wrapper, loadout, save, revokeItem };
}


import { StudentHouseGiftStore, STUDENT_HOUSE_GIFT_PERMISSION } from "../src/modules/pinoria/application/pinoria-student-house-gift-store.ts";
const schema=readFileSync(new URL("../migrations/0222_pinoria_student_house_gift.sql",import.meta.url),"utf8")+readFileSync(new URL("../migrations/0244_pinoria_gift_visit_order.sql",import.meta.url),"utf8")+readFileSync(new URL("../migrations/0246_pinoria_staff_session_gift.sql",import.meta.url),"utf8");
const visit=id(30),center=id(10),self=id(2),actor=id(1),staff=id(31),role=id(32),gift=id(8),oldBack=id(9);
const actorContext={...context,requestId:id(60),actor:{actorType:"user",actorId:actor,subject:"synthetic-qa"}};
const policyRef="synthetic-house-ambient";
const clock=()=>new Date(now);
function offers(db,renderedIds=null,seed=visit){
 const candidates=db.prepare("WITH gift_seed(seed) AS (VALUES (?)) SELECT item_id itemId,revision,slot,asset_sha256 sha FROM pinoria_student_house_gift_candidates WHERE self_id=? ORDER BY "+giftOrder("item_id", "(SELECT seed FROM gift_seed)")+" LIMIT 3").all(seed,self).map(x=>({...x}));
 return {candidates,rendered:renderedIds===null?candidates:candidates.filter(x=>renderedIds.includes(x.itemId))};
}
function state(db){return db.prepare("SELECT * FROM pinoria_student_house_gift_jobs WHERE visit_id=?").get(visit);}
function snapshot(db){return {ownership:db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND status='ACTIVE'").get(self).n,grants:db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership_events WHERE provenance='SYSTEM'").get().n,self:db.prepare("SELECT version FROM pinoria_selfs WHERE id=?").get(self).version,loadout:db.prepare("SELECT version FROM pinoria_self_loadouts WHERE self_id=?").get(self).version,grantReceipts:db.prepare("SELECT count(*) n FROM pinoria_self_item_command_receipts").get().n,wearingReceipts:db.prepare("SELECT count(*) n FROM pinoria_self_loadout_command_receipts").get().n};}
async function setup(){
 const f=fixture(),{db,wrapper,save}=f;
 db.exec("ALTER TABLE pinoria_items ADD COLUMN check_in_item INTEGER DEFAULT 0; CREATE TABLE student_profile_identity_view(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT REFERENCES centers(id),version INTEGER,checked_out_at TEXT); CREATE UNIQUE INDEX staff_pk ON workforce_staff_members(id); CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT UNIQUE); CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);");
 db.prepare("INSERT INTO workforce_staff_members VALUES(?,'active')").run(staff);
 db.prepare("UPDATE access_users SET staff_member_id=? WHERE id=?").run(staff,actor);
 db.prepare("INSERT INTO access_roles VALUES(?,'active')").run(role);
 db.prepare("INSERT INTO access_role_assignments VALUES(?,?,?,'CENTER','active','2020-01-01T00:00:00Z',NULL)").run(actor,role,center);
 for(const [n,key] of [[51,STUDENT_HOUSE_GIFT_PERMISSION],[52,"pinoria.tv.dressing.view"],[53,"pinoria.tv.published.view"]]){
   db.prepare("INSERT INTO access_permissions VALUES(?,?)").run(id(n),key);db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(role,id(n));
 }
 db.prepare("INSERT INTO student_profile_identity_view VALUES(?,'ACTIVE')").run(id(11));
 db.prepare("INSERT INTO student_visits VALUES(?,?,?,1,NULL)").run(visit,id(11),center);
 for(const [n,slot,eligible,label] of [[8,"BACK",1,"A Gift"],[9,"BACK",0,"Old Back"],[13,"HEADWEAR",1,"B Gift"],[14,"AURA_BACK",1,"C Gift"],[15,"AURA_GROUND",1,"D Gift"]]){
   db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,starter_eligible,check_in_item) VALUES(?,?,?,'ACCESSORY',?,'PUBLISHED',?,'image/png',100,?,0.2,0.3,1.25,0,1,?,?,?,?,0,?)").run(id(n),"gift-"+n,label,slot,"pinoria/item/uploads/"+n+".png","a".repeat(64),actor,now,now,now,eligible);
 }
 db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'fixture',?,?)").run(self,oldBack,actor,now,now);
 await save(slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6),BACK:oldBack}));
 db.exec("CREATE TABLE persons(id TEXT PRIMARY KEY,gender TEXT);CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY, staff_member_id TEXT,center_id TEXT,status TEXT,check_out_at TEXT)");
 db.exec(schema);
 db.exec("INSERT INTO pinoria_gift_audience SELECT id,'ALL' FROM pinoria_items");
 const store=new StudentHouseGiftStore(wrapper,clock);
 const input=(overrides={})=>({context:actorContext,actorId:actor,staffId:staff,visitId:visit,centerId:center,selfId:self,visitVersion:1,policyRef,idempotencyKey:"pap2768-unique-fixture",offers:offers(db),action:"SELECT",itemId:gift,...overrides});
 return {...f,store,input};
}
const each=(name,fn)=>it(name,async()=>{const f=await setup();try{await fn(f)}finally{f.db.close()}});
const status=n=>e=>e?.httpStatus===n;
describe("PAP-2768 unmounted durable canonical Gift store",()=>{
 each("accepts pending, then atomically grants and replaces BACK only with canonical receipts and audit",async f=>{
  const before=snapshot(f.db),current=await f.loadout.read(self,center),cmd=f.input();
  assert.equal((await f.store.accept(cmd)).state,"PENDING");assert.deepEqual(snapshot(f.db),before);
  assert.equal((await f.store.accept(cmd)).state,"PENDING");
  assert.equal((await f.store.settle(context,visit,cmd.offers)).state,"COMMITTED");
  const next=await f.loadout.read(self,center);assert.equal(next.slots.BACK.itemId,gift);
  for(const k of ["HAIR","FACE","OUTFIT"])assert.deepEqual(next.slots[k],current.slots[k]);
  assert.equal(f.db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").get(self,oldBack).status,"ACTIVE");
  assert.deepEqual(snapshot(f.db),{ownership:before.ownership+1,grants:1,self:before.self+1,loadout:before.loadout+1,grantReceipts:before.grantReceipts+1,wearingReceipts:before.wearingReceipts+1});
  assert.equal((await f.store.accept(cmd)).state,"COMMITTED");
  assert.equal((await f.store.settle(context,visit,cmd.offers)).state,"COMMITTED");
  assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED'").get().n,1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_SELF_ITEM_GRANT' AND json_extract(payload_json,'$.visitId')=?").get(visit).n,1);
 });
 each("same Visit changed intent or key denied; no duplicate acceptance audit",async f=>{
  await f.store.accept(f.input());await assert.rejects(f.store.accept(f.input({action:"SKIP",itemId:undefined})),status(409));await assert.rejects(f.store.accept(f.input({idempotencyKey:"changed-key"})),status(409));assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED'").get().n,1);
 });
 each("Skip is terminal without Grant or Wearing",async f=>{const before=snapshot(f.db);const cmd=f.input({action:"SKIP",itemId:undefined});assert.equal((await f.store.accept(cmd)).state,"SKIPPED");assert.equal((await f.store.settle(context,visit,cmd.offers)).state,"SKIPPED");assert.deepEqual(snapshot(f.db),before);});
 each("zero media offers allows Skip without invented inventory",async f=>{const cmd=f.input({action:"SKIP",itemId:undefined,offers:offers(f.db,[])});assert.equal((await f.store.accept(cmd)).state,"SKIPPED");});
 each("fewer verified media offers supported, hidden fourth or nonrenderable selection denied",async f=>{await assert.rejects(f.store.accept(f.input({itemId:id(15)})),status(409));await assert.rejects(f.store.accept(f.input({offers:offers(f.db,[id(13)])})),status(409));const cmd=f.input({offers:offers(f.db,[gift])});assert.equal((await f.store.accept(cmd)).state,"PENDING");assert.equal((await f.store.settle(context,visit,cmd.offers)).state,"COMMITTED");});
 each("forged or reordered offer proof denied",async f=>{const real=offers(f.db);await assert.rejects(f.store.accept(f.input({offers:{candidates:real.candidates,rendered:[...real.rendered].reverse()}})),status(400));const bad={candidates:real.candidates.slice(0,1),rendered:real.rendered.slice(0,1)};await assert.rejects(f.store.accept(f.input({offers:bad})),status(409));assert.equal(state(f.db),undefined);});
 each("no feature permission, BO Manual alone insufficient",async f=>{f.db.prepare("DELETE FROM access_role_permissions WHERE permission_id=?").run(id(51));f.db.prepare("INSERT INTO access_permissions VALUES(?,?)").run(id(54),"pinoria.self.item.manage");f.db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(role,id(54));await assert.rejects(f.store.accept(f.input()),status(403));assert.equal(state(f.db),undefined);});
 each("wrong Center, inactive Staff, support principal, production denied",async f=>{f.db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(50));await assert.rejects(f.store.accept(f.input({centerId:id(50)})),status(403));await assert.rejects(f.store.accept(f.input({context:{...actorContext,actor:{...actorContext.actor,support:{sessionId:"synthetic"}}}})),status(403));await assert.rejects(f.store.accept(f.input({context:{...actorContext,environment:"production"}})),status(403));f.db.prepare("UPDATE workforce_staff_members SET status='inactive' WHERE id=?").run(staff);await assert.rejects(f.store.accept(f.input()),status(403));});
 each("GLOBAL assignment cannot substitute CENTER grant",async f=>{f.db.exec("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL");await assert.rejects(f.store.accept(f.input()),status(403));});
 each("stale catalog before admission denied and no orphan audit",async f=>{const cmd=f.input();f.db.prepare("UPDATE pinoria_items SET revision=2 WHERE id=?").run(gift);await assert.rejects(f.store.accept(cmd),status(409));assert.equal(state(f.db),undefined);assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED'").get().n,0);});
 each("closed Visit before worker commit denies and failure is durable without grant",async f=>{const cmd=f.input();const before=snapshot(f.db);await f.store.accept(cmd);f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=2 WHERE id=?").run(now,visit);await assert.rejects(f.store.settle(context,visit,cmd.offers),status(403));assert.equal((await f.store.fail(context,visit,"CLOSED")).state,"FAILED");assert.deepEqual(snapshot(f.db),before);});
 each("media proof changed at settlement leaves PENDING unchanged",async f=>{const cmd=f.input();const before=snapshot(f.db);await f.store.accept(cmd);await assert.rejects(f.store.settle(context,visit,offers(f.db,[id(13)])),status(409));assert.equal(state(f.db).state,"PENDING");assert.deepEqual(snapshot(f.db),before);});
 each("authority revoked after preparation but before batch rolls back",async f=>{
  const cmd=f.input(),before=snapshot(f.db);await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=async statements=>{f.db.prepare("DELETE FROM access_role_permissions WHERE permission_id=?").run(id(51));return batch(statements);};await assert.rejects(f.store.settle(context,visit,cmd.offers),status(409));assert.equal(state(f.db).state,"PENDING");assert.deepEqual(snapshot(f.db),before);
 });
 each("checkout race at batch boundary rolls back all canonical writes",async f=>{
  const cmd=f.input(),before=snapshot(f.db);await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=async statements=>{f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=2 WHERE id=?").run(now,visit);return batch(statements);};await assert.rejects(f.store.settle(context,visit,cmd.offers),status(409));assert.equal(state(f.db).state,"PENDING");assert.deepEqual(snapshot(f.db),before);
 });
 each("catalog unpublish at batch boundary rolls back",async f=>{
  const cmd=f.input(),before=snapshot(f.db);await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=async statements=>{f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',revision=2 WHERE id=?").run(gift);return batch(statements);};await assert.rejects(f.store.settle(context,visit,cmd.offers),status(409));assert.deepEqual(snapshot(f.db),before);
 });
 each("concurrent Self version fails before writes",async f=>{const cmd=f.input();await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=async statements=>{f.db.prepare("UPDATE pinoria_selfs SET version=version+1 WHERE id=?").run(self);return batch(statements);};await assert.rejects(f.store.settle(context,visit,cmd.offers),status(409));assert.equal(snapshot(f.db).grants,0);assert.equal(state(f.db).state,"PENDING");});
 each("concurrent Wearing save fails before writes",async f=>{const cmd=f.input();await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=async statements=>{f.wrapper.batch=batch;await f.save(slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6)}),1,evidence("33"));return batch(statements);};await assert.rejects(f.store.settle(context,visit,cmd.offers),status(409));assert.equal(snapshot(f.db).grants,0);assert.equal(snapshot(f.db).loadout,2);assert.equal(state(f.db).state,"PENDING");});
 each("late failure rolls back job, Grant and Wearing receipts",async f=>{const cmd=f.input(),before=snapshot(f.db);await f.store.accept(cmd);const batch=f.wrapper.batch;f.wrapper.batch=statements=>batch([...statements,f.wrapper.prepare("INSERT INTO nonexistent_table VALUES(1)")]);await assert.rejects(f.store.settle(context,visit,cmd.offers));assert.equal(state(f.db).state,"PENDING");assert.deepEqual(snapshot(f.db),before);});
 each("final receipt trigger refuses fabricated COMMITTED",async f=>{await f.store.accept(f.input());assert.throws(()=>f.db.prepare("UPDATE pinoria_student_house_gift_jobs SET state='COMMITTED',settled_at=?,expected_self_version=1,expected_loadout_version=1,settlement_audit_id=admission_audit_id WHERE visit_id=?").run(now,visit),/PINORIA_GIFT_FINAL/);assert.equal(state(f.db).state,"PENDING");});
 each("revoked unowned item re-grants revision once",async f=>{f.db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'prior fixture',?,?)").run(self,gift,actor,now,now);f.db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=2,revoked_at=?,updated_at=? WHERE self_id=? AND item_id=?").run(now,now,self,gift);const cmd=f.input();await f.store.accept(cmd);await f.store.settle(context,visit,cmd.offers);assert.equal(f.db.prepare("SELECT revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").get(self,gift).revision,3);assert.equal(snapshot(f.db).grants,1);});
 each("settlement retry after committed result has no side effect",async f=>{const cmd=f.input();await f.store.accept(cmd);await f.store.settle(context,visit,cmd.offers);const before=snapshot(f.db);await f.store.settle(context,visit,cmd.offers);assert.deepEqual(snapshot(f.db),before);});
});



it("candidate additive schema composes with every current numbered migration",async()=>{
 const {readdirSync}=await import("node:fs");
 const db=new DatabaseSync(":memory:");
 try{
  const files=readdirSync(new URL("../migrations/",import.meta.url)).filter(x=>x!=="0246_pinoria_staff_session_gift.sql"&&x.endsWith(".sql")&&x!=="0244_pinoria_gift_visit_order.sql"&&x!=="0222_pinoria_student_house_gift.sql").sort();
  for(const file of files)db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
  const before=db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n;
  db.exec(schema);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,before+3);
  for(const view of ["pinoria_student_house_gift_subjects","pinoria_student_house_gift_candidates","pinoria_student_house_gift_authority"]) assert.equal(db.prepare("SELECT count(*) n FROM "+view).get().n,0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check(pinoria_student_house_gift_jobs)").all(),[]);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 }finally{db.close()}
});

import {DomainError} from "../src/platform/errors/domain-error.ts";
import {ErrorCode} from "../src/platform/errors/error-codes.ts";
import {StudentHouseGiftRuntime} from "../src/modules/pinoria/application/pinoria-student-house-gift-runtime.ts";
import {parseStudentHouseGiftStation,STUDENT_HOUSE_GIFT_STATION_PATH} from "../src/transport/tos/tos-student-house-gift.ts";
function runtimeFixture(f){
 const scope={centerId:center,visitId:visit,visitVersion:1,policyRef};
 f.db.exec("CREATE TABLE gift_test_policy(revision INTEGER,enabled INTEGER); INSERT INTO gift_test_policy VALUES(1,1)");
 const stats={proof:0,images:0,authorize:0},control={mode:"normal",onVerify:null};
 const runtime=new StudentHouseGiftRuntime(f.wrapper,{
  async policy(){
   const p=f.db.prepare("SELECT revision,enabled FROM gift_test_policy").get();
   if(!p.enabled){const err=new DomainError({code:ErrorCode.AccessPermissionDenied,category:"forbidden",httpStatus:403,message:"Test policy denied"});throw err;}
   return {guard:f.wrapper.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM gift_test_policy WHERE revision=? AND enabled=1) THEN 1 ELSE abs(-9223372036854775808) END").bind(p.revision)};
  },
  async verify(actual,authorize,includeImages){
   assert.equal(actual.selfId,self);assert.equal(actual.visitId,visit);
   await authorize();stats.proof++;if(includeImages)stats.images++;
   if(control.mode==="infrastructure")throw Error("Synthetic transient R2 failure");
   const proof=offers(f.db,control.mode==="missing"?[id(13)]:null);
   if(control.onVerify)await control.onVerify();
   await authorize();
   if(control.mode==="changed")return null;
   return {offers:proof,items:includeImages?proof.rendered.map(i=>({itemId:i.itemId,displayName:"fixture",image:{mimeType:"image/png",bytesBase64:"eA=="}})):[]};
  }
 },clock);
 const a={context:actorContext,actorId:actor,staffId:staff,authorize:async actual=>{stats.authorize++;assert.equal(actual.centerId,center);assert.equal(actual.visitId,visit);}};
 const read=()=>runtime.read(scope,a);
 const submit=(token,overrides={})=>runtime.accept({...scope,action:"SELECT",itemId:gift,offerToken:token,idempotencyKey:"station-fixture-key",...overrides},a);
 const worker=()=>runtime.runPending(context,4);
 return {runtime,read,submit,worker,stats,control,a,scope};
}
describe("PAP-2768 server-side Station and bounded worker composition",()=>{
 each("GET presents exact token, POST only accepts, worker commits; exact retry does not re-read R2",async f=>{
  const x=runtimeFixture(f),before=snapshot(f.db),choice=await x.read();
  assert.equal(choice.phase,"CHOICE");assert.equal(choice.items.length,3);assert.match(choice.offerToken,/^[0-9a-f]{64}$/);
  assert.equal((await x.submit(choice.offerToken)).state,"PENDING");assert.deepEqual(snapshot(f.db),before);
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"COMMITTED"}]);
  assert.equal((await f.loadout.read(self,center)).slots.BACK.itemId,gift);
  const calls=x.stats.proof,after=snapshot(f.db);
  assert.equal((await x.submit(choice.offerToken)).state,"COMMITTED");assert.equal(x.stats.proof,calls);assert.deepEqual(snapshot(f.db),after);
  await assert.rejects(x.submit(choice.offerToken,{idempotencyKey:"different-key"}),status(409));
  const resolved=await x.read();assert.equal(resolved.phase,"RESOLVED");assert.equal(resolved.receipt.state,"COMMITTED");assert.equal(x.stats.proof,calls);
  assert.deepEqual(await x.worker(),[]);assert.equal(x.stats.images,1);
 });
 each("Station Skip terminates without Grant or pending job",async f=>{const x=runtimeFixture(f),before=snapshot(f.db),choice=await x.read();assert.equal((await x.submit(choice.offerToken,{action:"SKIP",itemId:undefined})).state,"SKIPPED");assert.deepEqual(await x.worker(),[]);assert.deepEqual(snapshot(f.db),before);});
 each("changed or forged token fails closed; client cannot submit stale offered Item",async f=>{const x=runtimeFixture(f),choice=await x.read();await assert.rejects(x.submit("0".repeat(64)),status(409));f.db.prepare("UPDATE pinoria_items SET revision=2 WHERE id=?").run(gift);await assert.rejects(x.submit(choice.offerToken),status(409));assert.equal(state(f.db),undefined);});
 each("revoked policy at accept batch boundary rolls back job and audit",async f=>{
  const x=runtimeFixture(f),choice=await x.read(),before=snapshot(f.db),batch=f.wrapper.batch;
  f.wrapper.batch=async stmts=>{f.db.exec("UPDATE gift_test_policy SET revision=2,enabled=0");return batch(stmts);};
  await assert.rejects(x.submit(choice.offerToken),status(409));assert.equal(state(f.db),undefined);assert.deepEqual(snapshot(f.db),before);
  assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED'").get().n,0);
 });
 each("late actor authority loss before media proof prevents admission",async f=>{
  const x=runtimeFixture(f),choice=await x.read();x.control.onVerify=()=>{f.db.prepare("DELETE FROM access_role_permissions WHERE permission_id=?").run(id(51));};
  await assert.rejects(x.submit(choice.offerToken),status(403));assert.equal(state(f.db),undefined);
 });
 each("closed Visit terminally fails without any media or ownership effect",async f=>{
  const x=runtimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);const before=snapshot(f.db),calls=x.stats.proof;
  f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=2 WHERE id=?").run(now,visit);
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"FAILED",failureCode:"CLOSED"}]);assert.equal(x.stats.proof,calls);assert.deepEqual(snapshot(f.db),before);assert.equal(state(f.db).failure_code,"CLOSED");
 });
 each("missing selected R2 item fails durable job and cannot equip",async f=>{
  const x=runtimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);const before=snapshot(f.db);x.control.mode="missing";
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"FAILED",failureCode:"MEDIA_UNAVAILABLE"}]);assert.deepEqual(snapshot(f.db),before);
 });
 each("worker provider fault or unstable catalog retains PENDING; subsequent healthy sweep succeeds",async f=>{
  const x=runtimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);const before=snapshot(f.db);x.control.mode="infrastructure";
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"RETRY"}]);assert.deepEqual(snapshot(f.db),before);assert.equal(state(f.db).state,"PENDING");
  x.control.mode="changed";assert.deepEqual(await x.worker(),[{visitId:visit,result:"RETRY"}]);assert.equal(state(f.db).state,"PENDING");
  x.control.mode="normal";assert.deepEqual(await x.worker(),[{visitId:visit,result:"COMMITTED"}]);assert.equal(snapshot(f.db).grants,1);
 });
 each("policy revoked at worker batch boundary leaves no partial grant",async f=>{
  const x=runtimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);const before=snapshot(f.db),batch=f.wrapper.batch;
  f.wrapper.batch=async stmts=>{f.wrapper.batch=batch;f.db.exec("UPDATE gift_test_policy SET revision=2,enabled=0");return batch(stmts);};
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"RETRY"}]);assert.deepEqual(snapshot(f.db),before);assert.equal(state(f.db).state,"PENDING");
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"FAILED",failureCode:"AUTHORITY_LOST"}]);assert.deepEqual(snapshot(f.db),before);
 });
 each("worker rejects operator actor and unbounded scan",async f=>{
  const x=runtimeFixture(f);await assert.rejects(x.runtime.runPending(actorContext,4),status(403));await assert.rejects(x.runtime.runPending(context,9),status(400));assert.equal(state(f.db),undefined);
 });
 it("strict transport parser rejects cross-Center ref, extra actor/Self/proof, invalid method and malformed intent",()=>{
  const b={centerId:center,visitId:visit,visitVersion:1,policyRef:"tvp2-house-ambient-"+center};
  const path=STUDENT_HOUSE_GIFT_STATION_PATH,post={...b,action:"SELECT",itemId:gift,offerToken:"a".repeat(64)};
  assert.equal(parseStudentHouseGiftStation({method:"GET",path,body:b}).method,"GET");
  assert.equal(parseStudentHouseGiftStation({method:"POST",path,body:post,idempotencyKey:"valid-key"}).command.itemId,gift);
  assert.equal(parseStudentHouseGiftStation({method:"POST",path:"pinoria/tv-policies/house-ambient/gift",body:post}),null);
  for(const field of ["selfId","actorId","offers","staffId","worker"])assert.throws(()=>parseStudentHouseGiftStation({method:"POST",path,body:{...post,[field]:self},idempotencyKey:"valid-key"}),status(400));
  assert.throws(()=>parseStudentHouseGiftStation({method:"GET",path,body:{...b,policyRef:"tvp2-house-ambient-"+id(99)}}),status(403));
  assert.throws(()=>parseStudentHouseGiftStation({method:"DELETE",path,body:b}),status(405));
  assert.throws(()=>parseStudentHouseGiftStation({method:"POST",path,body:{...post,action:"SKIP"},idempotencyKey:"valid-key"}),status(400));
 });
});

import {Buffer} from "node:buffer";
import {createHash} from "node:crypto";
import {createStudentHouseGiftRuntime} from "../src/modules/pinoria/application/pinoria-student-house-gift-runtime.ts";
function realRuntimeFixture(f){
 const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64"),sha=createHash("sha256").update(bytes).digest("hex");
 f.db.prepare("UPDATE pinoria_items SET asset_byte_size=?,asset_sha256=? WHERE check_in_item=1").run(bytes.length,sha);
 for(const file of ["0135_pinoria_tv_config_authority.sql","0178_pinoria_tv_logical_visibility.sql"])f.db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
 f.db.prepare("INSERT INTO pinoria_tv_logical_visibility(policy_ref,display_name,visibility_scope,assigned_center_ids_json,revision,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES('tvp1-default','Synthetic House','CENTER',?,1,?,?,?,?)").run(JSON.stringify([center]),now,now,actor,actor);
 let mediaReads=0;
 const runtimeEnv={APP_ENV:"staging",DB:f.wrapper,MEDIA:{async get(key){assert.match(key,/^pinoria\/item\/uploads\//);mediaReads++;return{size:bytes.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha},async arrayBuffer(){return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}}}}};
 const runtime=createStudentHouseGiftRuntime(runtimeEnv);
 const scope={centerId:center,visitId:visit,visitVersion:1,policyRef:"tvp2-house-ambient-"+center};
 const a={context:actorContext,actorId:actor,staffId:staff,authorize:async actual=>assert.deepEqual({centerId:actual.centerId,visitId:actual.visitId},{centerId:center,visitId:visit})};
 return {runtime,runtimeEnv,read:()=>runtime.read(scope,a),submit:token=>runtime.accept({...scope,action:"SELECT",itemId:gift,offerToken:token,idempotencyKey:"real-supplier-fixture"},a),worker:()=>runtime.runPending(context,4),get mediaReads(){return mediaReads}};
}
describe("PAP-2768 real supplier and canonical policy witness",()=>{
 each("actual PAP-2041 R2 proof and actual logical visibility schema compose with atomic Gift",async f=>{
  const x=realRuntimeFixture(f),choice=await x.read();assert.equal(choice.phase,"CHOICE");assert.equal(choice.items.length,3);assert.equal(x.mediaReads,3);
  assert.equal((await x.submit(choice.offerToken)).state,"PENDING");assert.equal(x.mediaReads,6);
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"COMMITTED"}]);assert.equal(x.mediaReads,9);
  assert.equal((await f.loadout.read(self,center)).slots.BACK.itemId,gift);
  assert.equal((await x.submit(choice.offerToken)).state,"COMMITTED");assert.equal(x.mediaReads,9);
 });
 each("actual policy assignment CAS at settlement prevents all canonical effects",async f=>{
  const x=realRuntimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);const before=snapshot(f.db),batch=f.wrapper.batch;
  f.wrapper.batch=async stmts=>{f.wrapper.batch=batch;f.db.prepare("UPDATE pinoria_tv_logical_visibility SET visibility_scope='DEFAULT',assigned_center_ids_json='[]',revision=revision+1,updated_at=? WHERE policy_ref='tvp1-default'").run(now);return batch(stmts);};
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"RETRY"}]);assert.deepEqual(snapshot(f.db),before);assert.equal(state(f.db).state,"PENDING");
  assert.deepEqual(await x.worker(),[{visitId:visit,result:"FAILED",failureCode:"AUTHORITY_LOST"}]);assert.deepEqual(snapshot(f.db),before);
 });
});

import {StudentHouseGiftTvReadService} from "../src/modules/pinoria/application/pinoria-student-house-gift-tv-read.ts";
import {parseStudentHouseGiftTv,GIFT_TV_WEARING_PATH,GIFT_TV_MEDIA_PATH} from "../src/transport/tos/tos-student-house-gift-tv.ts";
function tvFixture(f){
 const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64"),sha=createHash("sha256").update(bytes).digest("hex");
 const scope={centerId:center,visitId:visit,visitVersion:1,policyRef:"tvp2-house-ambient-"+center};
 const state={reads:0,authorizations:0,deny:false,corrupt:false,onMedia:null};
 const service=new StudentHouseGiftTvReadService(f.wrapper,{async get(key){state.reads++;assert.equal(key,"pinoria/item/uploads/8.png");if(state.onMedia)await state.onMedia();return{size:bytes.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha},async arrayBuffer(){const b=state.corrupt?Buffer.alloc(bytes.length):bytes;return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}}}});
 const authorize=async actual=>{state.authorizations++;assert.deepEqual(actual,scope);if(state.deny)throw Error("TV denied");};
 return{scope,state,service,authorize,read:()=>service.read(scope,authorize),media:(version=2,revision=1,itemId=gift)=>service.media(scope,{wearingVersion:version,itemId,itemRevision:revision},authorize),sha,bytes};
}
describe("PAP-2768 authoritative TV Wearing from exact Visit",()=>{
 each("pending request ends Choice but cannot change Wearing; committed canonical version replaces only BACK",async f=>{
  const x=realRuntimeFixture(f),tv=tvFixture(f),before=await tv.read();
  assert.equal(before.phase,"UNRESOLVED");assert.equal(before.wearing.version,1);assert.equal(before.wearing.slots.BACK,oldBack);
  assert.equal(Object.keys(before.wearing.slots).length,8);assert.equal(tv.state.reads,0);
  const choice=await x.read();await x.submit(choice.offerToken);
  const pending=await tv.read();assert.equal(pending.phase,"AMBIENT");assert.deepEqual(pending.wearing,before.wearing);assert.equal(await tv.media(),null);
  await x.worker();const committed=await tv.read();assert.equal(committed.phase,"AMBIENT");assert.equal(committed.wearing.version,2);assert.equal(committed.wearing.slots.BACK,gift);
  for(const k of ["HAIR","FACE","OUTFIT"])assert.equal(committed.wearing.slots[k],before.wearing.slots[k]);
  assert(!JSON.stringify(committed).includes("asset_key"));assert(!JSON.stringify(committed).includes("pinoria/item/uploads"));
  assert(!JSON.stringify(committed).includes(actor));assert(!JSON.stringify(committed).includes("COMMITTED"));assert.equal(tv.state.reads,0);
  const media=await tv.media();assert.equal(media.image.bytesBase64,tv.bytes.toString("base64"));assert.equal(media.sha256,tv.sha);assert.equal(tv.state.reads,1);
  assert.equal(await tv.media(1),null);assert.equal(await tv.media(2,2),null);assert.equal(await tv.media(2,1,id(15)),null);assert.equal(tv.state.reads,1);
 });
 each("Skip and failed Grant preserve original Wearing and resolve Choice",async f=>{
  const x=runtimeFixture(f),tv=tvFixture(f),before=await tv.read(),choice=await x.read();
  await x.submit(choice.offerToken);await f.store.fail(context,visit,"MEDIA_UNAVAILABLE");
  const failed=await tv.read();assert.equal(failed.phase,"AMBIENT");assert.deepEqual(failed.wearing,before.wearing);
 });
 each("closed Visit, foreign Center and stale Visit version never return Wearing",async f=>{
  const tv=tvFixture(f);assert(await tv.read());assert.equal(await tv.service.read({...tv.scope,centerId:id(50)},async()=>assert.fail("mismatched policy must fail before auth")),null);
  assert.equal(await tv.service.read({...tv.scope,visitVersion:2},async()=>{}),null);
  f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=2 WHERE id=?").run(now,visit);
  assert.equal(await tv.read(),null);assert.equal(await tv.media(),null);assert.equal(tv.state.reads,0);
 });
 each("R2 digest mismatch and checkout during IO suppress media",async f=>{
  const x=realRuntimeFixture(f),tv=tvFixture(f),choice=await x.read();await x.submit(choice.offerToken);await x.worker();
  tv.state.corrupt=true;assert.equal(await tv.media(),null);tv.state.corrupt=false;
  tv.state.onMedia=()=>f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=2 WHERE id=?").run(now,visit);
  assert.equal(await tv.media(),null);assert.equal(await tv.read(),null);
 });
 each("viewer ACL denial prevents any media IO",async f=>{
  const tv=tvFixture(f);tv.state.deny=true;await assert.rejects(tv.read(),/TV denied/);await assert.rejects(tv.media(),/TV denied/);assert.equal(tv.state.reads,0);
 });
 each("Viewer discovers real current Visit version without Reception permission or guessed revision",async f=>{
  const tv=tvFixture(f),s={centerId:center,visitId:visit,policyRef:tv.scope.policyRef};let checks=0;
  const authorize=async actual=>{checks++;assert.deepEqual(actual,s);};
  const first=await tv.service.read(s,authorize);assert.equal(first.visitVersion,1);assert.equal(first.wearing.selfId,self);assert.equal(checks,2);
  f.db.prepare("UPDATE student_visits SET version=3 WHERE id=?").run(visit);
  const current=await tv.service.read(s,authorize);assert.equal(current.visitVersion,3);assert.equal(current.wearing.version,1);
  assert.equal(await tv.read(),null);
  assert.equal(await tv.service.media(s,{wearingVersion:1,itemId:oldBack,itemRevision:1},async()=>assert.fail("unpinned media")),null);
  f.db.prepare("UPDATE student_visits SET checked_out_at=?,version=4 WHERE id=?").run(now,visit);
  assert.equal(await tv.service.read(s,authorize),null);assert.equal(tv.state.reads,0);
 });
 it("TV transport is GET-only and never accepts Self, actor or raw asset key",()=>{
  const scope={centerId:center,visitId:visit,visitVersion:1,policyRef:"tvp2-house-ambient-"+center};
  const q={...scope,wearingVersion:2,itemId:gift,itemRevision:1};
  assert.equal(parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_WEARING_PATH,body:scope}).kind,"WEARING");
  const discover={centerId:scope.centerId,visitId:scope.visitId,policyRef:scope.policyRef};
  assert.deepEqual(parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_WEARING_PATH,body:discover}),{kind:"WEARING",scope:discover});
  assert.throws(()=>parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_MEDIA_PATH,body:{...discover,wearingVersion:2,itemId:gift,itemRevision:1}}),status(400));
  for(const v of [0,-1,1.5,"1",null])assert.throws(()=>parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_WEARING_PATH,body:{...discover,visitVersion:v}}),status(400));
  assert.equal(parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_MEDIA_PATH,body:q}).kind,"MEDIA");
  for(const field of ["selfId","actorId","assetKey","permission"])assert.throws(()=>parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_MEDIA_PATH,body:{...q,[field]:self}}),status(400));
  for(const method of ["POST","PATCH","DELETE"])assert.throws(()=>parseStudentHouseGiftTv({method,path:GIFT_TV_WEARING_PATH,body:scope}),status(405));
  assert.throws(()=>parseStudentHouseGiftTv({method:"GET",path:GIFT_TV_WEARING_PATH,body:{...scope,policyRef:"tvp2-house-ambient-"+id(50)}}),status(403));
 });
});

import {runAcceptedStudentHouseGift,runScheduledStudentHouseGiftRecovery,STUDENT_HOUSE_GIFT_RECOVERY_CRON} from "../src/modules/pinoria/application/pinoria-student-house-gift-scheduled.ts";
import {runScheduledMaintenance} from "../src/app/scheduled-maintenance.ts";
describe("PAP-2768 durable async dispatch and recovery",()=>{
 each("exact fast-path Visit only; concurrent recovery is idempotent",async f=>{
  const x=realRuntimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);
  await runAcceptedStudentHouseGift(x.runtimeEnv,id(99));assert.equal(state(f.db).state,"PENDING");
  await Promise.all([runAcceptedStudentHouseGift(x.runtimeEnv,visit),runScheduledStudentHouseGiftRecovery(STUDENT_HOUSE_GIFT_RECOVERY_CRON,x.runtimeEnv)]);
  assert.equal(state(f.db).state,"COMMITTED");assert.equal(snapshot(f.db).grants,1);assert.equal(snapshot(f.db).loadout,2);
  await runAcceptedStudentHouseGift(x.runtimeEnv,visit);assert.equal(snapshot(f.db).grants,1);
 });
 each("durable recovery survives fast-path R2 transient failure",async f=>{
  const x=realRuntimeFixture(f),choice=await x.read();await x.submit(choice.offerToken);
  const broken={...x.runtimeEnv,MEDIA:{get:async()=>{throw new Error("Synthetic transient");}}};
  const before=snapshot(f.db);await assert.rejects(runAcceptedStudentHouseGift(broken,visit),/retained pending/);
  assert.equal(state(f.db).state,"PENDING");assert.deepEqual(snapshot(f.db),before);
  await assert.rejects(runScheduledStudentHouseGiftRecovery(STUDENT_HOUSE_GIFT_RECOVERY_CRON,broken),/retained pending/);
  await runScheduledStudentHouseGiftRecovery(STUDENT_HOUSE_GIFT_RECOVERY_CRON,x.runtimeEnv);
  assert.equal(state(f.db).state,"COMMITTED");assert.equal(snapshot(f.db).grants,1);
 });
 it("wrong cron and non-Staging scheduled recovery do no database or media work",async()=>{
  const denied={prepare(){assert.fail("Unexpected D1 access");}},MEDIA={get(){assert.fail("Unexpected R2 access");}};
  await runScheduledStudentHouseGiftRecovery("1 * * * *",{APP_ENV:"staging",DB:denied,MEDIA});
  await runScheduledStudentHouseGiftRecovery(STUDENT_HOUSE_GIFT_RECOVERY_CRON,{APP_ENV:"production",DB:denied,MEDIA});
  await runScheduledStudentHouseGiftRecovery(STUDENT_HOUSE_GIFT_RECOVERY_CRON,{APP_ENV:"development",DB:denied,MEDIA});
  await runAcceptedStudentHouseGift({APP_ENV:"production",DB:denied,MEDIA},visit);
 });
 it("Gift recovery failures never suppress Camera or Post cleanup siblings",async()=>{
  const calls=[],post=async()=>{calls.push("post");},photo=async()=>{calls.push("photo");},gift=async()=>{calls.push("gift");throw Error("synthetic gift failure");};
  await assert.rejects(runScheduledMaintenance(post,photo,gift),/synthetic gift failure/);
  assert.deepEqual(calls,["post","photo","gift"]);calls.length=0;
  await assert.rejects(runScheduledMaintenance(async()=>{calls.push("post");throw Error("synthetic post");},photo,gift),/Multiple scheduled maintenance/);
  assert.deepEqual(calls,["post","photo","gift"]);
 });
});

it("Student House validates paired media at the worn revision",async()=>{
 const {scope,authorize}=tvFixture({});
 const files=new Map();
 function asset(n){
  const bytes=Uint8Array.of(n),sha256=createHash("sha256").update(bytes).digest("hex");
  const key="pinoria/item/uploads/"+sha256+".png";
  files.set(key,{size:1,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha256},arrayBuffer:async()=>bytes.buffer});
  return {key,sha256,mimeType:"image/png",byteSize:1};
 }
 const base=asset(1),front=asset(2),back=asset(3);
 const saved={slot:"HEADWEAR",asset:base,headwearLayers:{sourceSha256:base.sha256,front,back}};
 const service=new StudentHouseGiftTvReadService({prepare(sql){
  assert.match(sql,/revision<=.*PUBLISHED/);
  return {bind(item,rev){assert.equal(item,gift);assert.equal(rev,3);return {first:async()=>({snapshot_json:JSON.stringify(saved)})}}};
 }},{get:async key=>files.get(key)});
 service.snapshot=async()=>({projection:{wearing:{version:2}},rows:[{slot:"HEADWEAR",item_id:gift,item_revision:3,asset_key_snapshot:base.key,asset_sha256_snapshot:base.sha256,asset_mime_type_snapshot:"image/png"}]});
 const read=()=>service.media(scope,{wearingVersion:2,itemId:gift,itemRevision:3},authorize);
 const data=await read();
 assert.equal(data.parts.front.image.bytesBase64,"Ag==");
 assert.equal(data.parts.back.image.bytesBase64,"Aw==");
 assert(!JSON.stringify(data).includes("uploads"));
 files.get(back.key).arrayBuffer=async()=>Uint8Array.of(4).buffer;
 assert.equal(await read(),null);
});

function openStaff(f){
 f.db.prepare("INSERT INTO person_staff_member_links VALUES(?,?)").run(staff,id(12));
 f.db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,'OPEN',NULL)").run(id(88),staff,center);
 const choices=offers(f.db,null,id(88));
 return f.input({visitId:id(88),offers:choices,itemId:choices.rendered[0].itemId});
}
each("authorized Staff self grant settles exactly once",async f=>{
 const cmd=openStaff(f);
 await f.store.accept(cmd);
 assert.equal(await f.store.checkPending(cmd.visitId),"READY");
 assert.equal((await f.store.settle(context,cmd.visitId,cmd.offers)).state,"COMMITTED");
 await assert.rejects(f.store.accept({...cmd,idempotencyKey:"another-grant-attempt"}));
 assert.equal(f.db.prepare("SELECT count(*) n FROM pinoria_student_house_gift_jobs").get().n,1);
});
each("Staff checkout blocks pending gift",async f=>{
 const cmd=openStaff(f);
 await f.store.accept(cmd);
 f.db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?").run(now);
 assert.equal(await f.store.checkPending(cmd.visitId),"CLOSED");
 await assert.rejects(f.store.settle(context,cmd.visitId,cmd.offers));
});

each("Staff grant requires same Center and Gift permission even for self",async f=>{
 const cmd=openStaff(f);
 await assert.rejects(f.store.accept({...cmd,centerId:id(50)}),status(403));
 f.db.exec("DELETE FROM access_role_permissions");
 await assert.rejects(f.store.accept(cmd),status(403));
 assert.equal(f.db.prepare("SELECT count(*) n FROM pinoria_student_house_gift_jobs").get().n,0);
});

each("male learner cannot accept female offer even with stale manifest",async f=>{
 const cmd=f.input();
 f.db.prepare("INSERT INTO persons VALUES(?,?)").run(id(12),"MALE");
 f.db.prepare("UPDATE pinoria_gift_audience SET audience='FEMALE' WHERE item_id=?").run(gift);
 await assert.rejects(f.store.accept(cmd),status(409));
});
each("change of audience before settlement rolls back gift",async f=>{
 const cmd=f.input();await f.store.accept(cmd);
 f.db.prepare("UPDATE pinoria_gift_audience SET audience='FEMALE' WHERE item_id=?").run(gift);
 await assert.rejects(f.store.settle(context,visit,cmd.offers));
});

each("PIS sync is atomic, stale rows reject the entire batch",async f=>{
 const put=f.db.prepare("INSERT INTO pinoria_gift_sync VALUES(?,?,?,?,?)");
 const row={id:gift,key:"gift-8",revision:1,previous:"ALL",audience:"MALE"};
 const get=()=>f.db.prepare("SELECT audience FROM pinoria_gift_audience WHERE item_id=?").get(gift).audience;
 assert.throws(()=>put.run("one","x",actor,JSON.stringify([row,{...row,id:id(99)}]),now),/GIFT_SYNC_STALE/);
 assert.equal(get(),"ALL");
 put.run("two","y",actor,JSON.stringify([row]),now);
 assert.equal(get(),"MALE");
 assert.throws(()=>put.run("three","z",actor,JSON.stringify([row]),now),/GIFT_SYNC_STALE/);
});
