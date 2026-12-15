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
const schema=readFileSync(new URL("../ops/pap2768-student-house-gift-schema.sql",import.meta.url),"utf8");
const visit=id(30),center=id(10),self=id(2),actor=id(1),staff=id(31),role=id(32),gift=id(8),oldBack=id(9);
const actorContext={...context,requestId:id(60),actor:{actorType:"user",actorId:actor,subject:"synthetic-qa"}};
const policyRef="synthetic-house-ambient";
const clock=()=>new Date(now);
function offers(db,renderedIds=null){
 const candidates=db.prepare("SELECT item_id itemId,revision,slot,asset_sha256 sha FROM pinoria_student_house_gift_candidates WHERE self_id=? ORDER BY display_name,item_id LIMIT 3").all(self).map(x=>({...x}));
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
 db.exec(schema);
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
  const files=readdirSync(new URL("../migrations/",import.meta.url)).filter(x=>x.endsWith(".sql")).sort();
  for(const file of files)db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
  const before=db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n;
  db.exec(schema);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,before+1);
  for(const view of ["pinoria_student_house_gift_subjects","pinoria_student_house_gift_candidates","pinoria_student_house_gift_authority"]) assert.equal(db.prepare("SELECT count(*) n FROM "+view).get().n,0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check(pinoria_student_house_gift_jobs)").all(),[]);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 }finally{db.close()}
});
