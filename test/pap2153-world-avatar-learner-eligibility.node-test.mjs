import {readAvatarWorld} from "../src/modules/pinoria/application/world-avatar-read-service.ts";
import {executeAvatarWorldCommand} from "../src/modules/pinoria/application/world-avatar-command-service.ts";
import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {resolveAvatarWorldLearner,prepareAvatarWorldScopeGuard} from "../src/modules/pinoria/application/world-avatar-learner-eligibility.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const [self,person,student,a,b,staff,staffPerson,staffSelf]=[5,4,3,11,12,6,7,8].map(id),now="2026-11-18T07:00:00Z";
/** Focused SQLite fixture: use the actual canonical identity DDL from the current migrations. */
function installCanonicalIdentityView(db){
 const migration=f=>readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8");
 const ddl=(source,pattern)=>{const match=source.match(pattern);assert.ok(match,"canonical migration fragment missing");return match[0]};
 db.exec("ALTER TABLE student_profiles ADD COLUMN source_registration_id TEXT; ALTER TABLE student_profiles ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1);");
 db.exec(ddl(migration("0197_person_parent_user_link.sql"),/CREATE TABLE person_student_profile_explicit_links \([\s\S]*?\n\);/));
 db.exec(ddl(migration("0199_person_mobile.sql"),/ALTER TABLE persons ADD COLUMN mobile TEXT[\s\S]*?;/));
 const canonical=migration("0202_person_canonical_demographics.sql");
 db.exec(ddl(canonical,/ALTER TABLE persons ADD COLUMN full_name TEXT[\s\S]*?\n(?=-- Retire Student-owned demographics)/));
 db.exec(ddl(canonical,/DROP TRIGGER IF EXISTS person_student_identity_cutover_insert_v0086;/));
 db.exec(ddl(canonical,/CREATE VIEW student_profile_identity_view AS[\s\S]*?;/));
 const links=migration("0197_person_parent_user_link.sql");
 for(const trigger of ["person_student_profile_link_exclusive_insert_guard","person_student_profile_explicit_link_exclusive_insert_guard"]){
  db.exec(ddl(links,new RegExp("CREATE TRIGGER "+trigger+"[\\s\\S]*?END;")));
 }
 db.prepare("UPDATE persons SET full_name='QA Learner' WHERE id=?").run(person);
}
test("PAP-2153 actual identity/Center migration constraints, learner-only eligibility and transfer revocation",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE pinoria_characters(student_profile_id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY);");
  db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE',?,?)").run(student,now,now);
  for(const f of ["0086_pinoria_self_identity.sql","0142_student_center_affiliations.sql"])db.exec(readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8"));
  installCanonicalIdentityView(db);
  for(const p of [staffPerson])db.prepare("INSERT INTO persons(id,created_at,updated_at) VALUES(?,?,?)").run(p,now,now);

  db.prepare("INSERT INTO workforce_staff_members VALUES(?)").run(staff);

  db.prepare("INSERT INTO person_staff_member_links VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").run(staff,staffPerson,now);
  for(const [s,p] of [[staffSelf,staffPerson]])db.prepare("INSERT INTO pinoria_selfs(id,person_id,created_at,updated_at) VALUES(?,?,?,?)").run(s,p,now,now);
  for(const c of [a,b])db.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','qa',?)").run(student,a,now);
  const executor={prepare(sql){return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)}}}}}}};
  const resolve=(s,c)=>resolveAvatarWorldLearner(executor,s,c),denied=(s,c)=>assert.rejects(()=>resolve(s,c),e=>e.httpStatus===403);
  assert.deepEqual(await resolve(self,a),{selfId:self,centerId:a,studentProfileId:student,personId:person,selfVersion:1,affiliationVersion:1});
  await denied(self,b);await denied(staffSelf,a);await denied(id(99),a);
  const [freshStudent,freshPerson,freshSelf,unlinkedPerson,unlinkedSelf]=[101,102,103,104,105].map(id);
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at) VALUES(?,'ACTIVE',?,?)").run(freshStudent,now,now);
  for(const p of [freshPerson,unlinkedPerson])db.prepare("INSERT INTO persons(id,created_at,updated_at) VALUES(?,?,?)").run(p,now,now);
  db.prepare("INSERT INTO person_student_profile_explicit_links VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").run(freshStudent,freshPerson,now);
  for(const [s,p] of [[freshSelf,freshPerson],[unlinkedSelf,unlinkedPerson]])db.prepare("INSERT INTO pinoria_selfs(id,person_id,created_at,updated_at) VALUES(?,?,?,?)").run(s,p,now,now);
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','qa',?)").run(freshStudent,a,now);
  assert.deepEqual(await resolve(freshSelf,a),{selfId:freshSelf,centerId:a,studentProfileId:freshStudent,personId:freshPerson,selfVersion:1,affiliationVersion:1});
  await denied(freshSelf,b);await denied(unlinkedSelf,a);
  assert.throws(()=>db.prepare("INSERT INTO person_student_profile_links VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").run(freshStudent,freshPerson,now),/PERSON_RELATIONSHIP_ALREADY_LINKED/);
  db.prepare("UPDATE student_center_affiliations SET center_id=?,version=2 WHERE student_profile_id=?").run(b,freshStudent);
  await denied(freshSelf,a);assert.equal((await resolve(freshSelf,b)).affiliationVersion,2);
  db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(freshStudent);await denied(freshSelf,b);
  db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(student);await denied(self,a);
  db.prepare("UPDATE student_profiles SET status='ACTIVE' WHERE id=?").run(student);
  db.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(a);await denied(self,a);
  db.prepare("UPDATE centers SET status='active' WHERE id=?").run(a);
  db.prepare("UPDATE student_center_affiliations SET center_id=?,version=2 WHERE student_profile_id=?").run(b,student);await denied(self,a);assert.equal((await resolve(self,b)).affiliationVersion,2);
  db.prepare("UPDATE pinoria_selfs SET status='ARCHIVED' WHERE id=?").run(self);await denied(self,b);
 }finally{db.close()}
});

test("PAP-2153 actual World assertion table rejects stale/moved/foreign/DRAFT/duplicate command scope within transaction",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE pinoria_characters(student_profile_id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY);");
  const actor=id(21),world=id(22),instance=id(23),token=id(24),other=id(25);
  db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE',?,?)").run(student,now,now);
  for(const f of ["0086_pinoria_self_identity.sql","0142_student_center_affiliations.sql","0102_pinoria_world_foundation_v1.sql"])db.exec(readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8"));
  installCanonicalIdentityView(db);
  db.prepare("INSERT INTO access_users(id) VALUES(?)").run(actor);
  for(const c of [a,b])db.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','qa',?)").run(student,a,now);
  db.prepare("INSERT INTO pinoria_worlds(id,world_key,display_name,world_type,status,created_by_user_id,created_at,updated_at) VALUES(?,'qa','QA','CORE','DRAFT',?,?,?)").run(world,actor,now,now);
  const executor={prepare(sql){return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)}},run(){return db.prepare(sql).run(...args)}}}}}};
  const subject=await resolveAvatarWorldLearner(executor,self,a);
  const grant={kind:"grant",worldId:world,expectedVersion:1},configure={kind:"configure",instanceId:instance,expectedVersion:1};
  const guard=(s,target,mutation=()=>{})=>{const [check,clear]=prepareAvatarWorldScopeGuard(executor,s,target,token);db.exec("BEGIN");try{check.run();mutation();clear.run();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}};
  assert.throws(()=>guard(subject,grant));
  db.prepare("UPDATE pinoria_worlds SET status='ACTIVE' WHERE id=?").run(world);
  assert.throws(()=>guard(subject,{...grant,expectedVersion:2}));
  db.prepare("UPDATE student_center_affiliations SET center_id=?,version=2 WHERE student_profile_id=?").run(b,student);
  assert.throws(()=>guard(subject,grant));
  db.prepare("UPDATE student_center_affiliations SET center_id=?,version=3 WHERE student_profile_id=?").run(a,student);
  assert.throws(()=>guard(subject,grant));const fresh=await resolveAvatarWorldLearner(executor,self,a);
  const insert=()=>db.prepare("INSERT INTO pinoria_world_instances(id,student_profile_id,world_id,display_label,granted_by_user_id,granted_at,created_at,updated_at) VALUES(?,?,?,'QA',?,?,?,?)").run(instance,student,world,actor,now,now,now);
  assert.throws(()=>guard(fresh,grant,()=>{insert();throw Error("rollback")}));assert.equal(db.prepare("SELECT count(*) n FROM pinoria_world_instances").get().n,0);
  guard(fresh,grant,insert);
  assert.throws(()=>guard(fresh,grant));
  assert.throws(()=>guard({...fresh,studentProfileId:other},configure));
  assert.throws(()=>guard(fresh,{...configure,expectedVersion:2}));
  guard(fresh,configure);
  assert.equal(db.prepare("SELECT count(*) n FROM pinoria_world_write_assertions").get().n,0);
  db.prepare("UPDATE pinoria_world_instances SET status='REVOKED',revoked_at=? WHERE id=?").run(now,instance);
  assert.throws(()=>guard(fresh,configure));
 }finally{db.close()}
});

test("PAP-2153 atomic commands: locked grant, one LIVE, scene relock cascade, stale and transfer rejection, audit rollback",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE pinoria_characters(student_profile_id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY);");
  db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE',?,?)").run(student,now,now);
  for(const f of ["0001_platform_foundation.sql","0086_pinoria_self_identity.sql","0142_student_center_affiliations.sql","0102_pinoria_world_foundation_v1.sql"])db.exec(readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8"));
  installCanonicalIdentityView(db);
    const receiptDdl=readFileSync(new URL("../migrations/0003_open_studio_delivery_foundation.sql",import.meta.url),"utf8").match(/CREATE TABLE command_receipts \([\s\S]*?\n\);/)[0];
  db.exec(receiptDdl);
  assert.match(readFileSync(new URL("../migrations/0004_membership_enrollment_access_booking.sql",import.meta.url),"utf8"),/DROP INDEX idx_command_receipts_one_subject_command/);
  db.exec("ALTER TABLE student_profiles ADD COLUMN display_name TEXT NOT NULL DEFAULT 'QA'; ALTER TABLE workforce_staff_members ADD COLUMN status TEXT; ALTER TABLE access_users ADD COLUMN staff_member_id TEXT; ALTER TABLE access_users ADD COLUMN status TEXT; CREATE TABLE access_roles(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);");
  for(const f of ["0148_pinoria_items_v1.sql","0154_pinoria_item_variant_relation.sql","0155_pinoria_set_item_and_members.sql","0162_pinoria_self_item_ownership.sql","0164_pinoria_self_item_loadout.sql","0169_pinoria_self_active_set_overlay.sql"])db.exec(readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8"));
  const actor=id(31),w1=id(32),w2=id(33),scene=id(34),layer=id(35),w3=id(37),draft=id(38);
  db.prepare("INSERT INTO access_users(id) VALUES(?)").run(actor);
  for(const c of [a,b])db.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','qa',?)").run(student,a,now);
  for(const w of [w1,w2,w3,draft])db.prepare("INSERT INTO pinoria_worlds(id,world_key,display_name,world_type,status,created_by_user_id,created_at,updated_at) VALUES(?,?,'QA','CORE','ACTIVE',?,?,?)").run(w,w,actor,now,now);
  db.exec("BEGIN");
  db.prepare("INSERT INTO pinoria_world_scenes(id,world_id,character_layer_id,scene_key,display_name,sort_order,canvas_width,canvas_height,base_asset_key,created_at,updated_at) VALUES(?,?,?,'scene','Scene',0,1920,1080,'qa.png',?,?)").run(scene,w1,scene,now,now);
  db.prepare("INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,anchor,created_at,updated_at) VALUES(?,?,'character','Character','CHARACTER','BOTTOM_CENTER',?,?)").run(scene,scene,now,now);
  db.prepare("INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,media_type,asset_key,created_at,updated_at) VALUES(?,?,'media','Media','MEDIA','PNG','qa.png',?,?)").run(layer,scene,now,now);
  db.exec("COMMIT");
  const executor={prepare(sql){const bound=(args)=>({async all(){return {results:db.prepare(sql).all(...args)}},async first(){return db.prepare(sql).get(...args)??null},run(){return db.prepare(sql).run(...args)}});return {...bound([]),bind(...args){return bound(args)}}},async batch(statements){db.exec("BEGIN");try{const result=statements.map(s=>s.run());db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e}}};
  db.prepare("UPDATE pinoria_worlds SET status='DRAFT' WHERE id=?").run(draft);
  db.prepare("INSERT INTO pinoria_self_loadouts(self_id,version,updated_at,updated_by_user_id) VALUES(?,0,?,?)").run(self,now,actor);
  const context={environment:"development",requestId:id(36),actor:{actorType:"user",actorId:actor,subject:"qa"}};
  const subject=await resolveAvatarWorldLearner(executor,self,a),run=(c,key=JSON.stringify(c))=>executeAvatarWorldCommand(executor,context,subject,c,key,()=>new Date(now));
  const denied=c=>assert.rejects(()=>run(c),e=>e.httpStatus===409);
  const first=await run({kind:"grant",worldId:w1,expectedVersion:1,label:"One"}),second=await run({kind:"grant",worldId:w2,expectedVersion:1,label:"Two"});
    const i=first.instanceId,j=second.instanceId;
  assert.deepEqual(await run({kind:"grant",worldId:w1,expectedVersion:1,label:"One"}),first);
  await assert.rejects(()=>run({kind:"grant",worldId:w1,expectedVersion:1,label:"changed"},JSON.stringify({kind:"grant",worldId:w1,expectedVersion:1,label:"One"})),e=>e.httpStatus===409);
  assert.equal(db.prepare("SELECT accessible FROM pinoria_world_instance_scene_states WHERE world_instance_id=?").get(i).accessible,0);
  await denied({kind:"grant",worldId:w1,expectedVersion:1,label:"duplicate"});
  await denied({kind:"layer",instanceId:i,expectedVersion:1,layerId:layer,unlocked:true});
  await run({kind:"scene",instanceId:i,expectedVersion:1,sceneId:scene,accessible:true});
  await denied({kind:"layer",instanceId:i,expectedVersion:2,layerId:scene,unlocked:true});
  await run({kind:"layer",instanceId:i,expectedVersion:2,layerId:layer,unlocked:true});
  assert.equal(db.prepare("SELECT count(*) n FROM pinoria_world_instance_layer_unlocks").get().n,1);
  await run({kind:"scene",instanceId:i,expectedVersion:3,sceneId:scene,accessible:false});
  assert.equal(db.prepare("SELECT count(*) n FROM pinoria_world_instance_layer_unlocks").get().n,0);
  await denied({kind:"scene",instanceId:i,expectedVersion:3,sceneId:scene,accessible:true});
  await run({kind:"live",instanceId:i,expectedVersion:4});
  db.prepare("UPDATE pinoria_worlds SET status='ARCHIVED' WHERE id=?").run(w2);
  await denied({kind:"live",instanceId:j,expectedVersion:1});
  assert.deepEqual(db.prepare("SELECT id FROM pinoria_world_instances WHERE status='LIVE'").all().map(x=>x.id),[i]);
  db.prepare("UPDATE pinoria_worlds SET status='ACTIVE' WHERE id=?").run(w2);
  await run({kind:"live",instanceId:j,expectedVersion:1});
  assert.deepEqual(db.prepare("SELECT id FROM pinoria_world_instances WHERE status='LIVE'").all().map(x=>x.id),[j]);
  let authChecks=0;
  const readback=await readAvatarWorld(executor,subject,async()=>{authChecks++});
  assert.equal(authChecks,2);
  assert.deepEqual(readback.grantableWorlds.map(w=>w.id),[w3]);
  assert.deepEqual(readback.instances.map(w=>w.id),[j,i]);
  assert.equal(readback.instances[0].status,"LIVE");
  assert.ok(readback.instances.every(w=>Date.parse(w.createdAt)===Date.parse(now)&&Date.parse(w.updatedAt)===Date.parse(now)&&w.createdByUser===null&&w.updatedByUser===null));
  assert.equal(readback.instances[1].sceneAccess[scene],false);
  assert.deepEqual(readback.instances[1].unlockedLayerIds,[]);
  assert.ok(readback.instances.every(w=>!Object.hasOwn(w,"character")));
  assert.equal(readback.loadout.selfId,self);
  assert.equal(Object.hasOwn(readback,"composition"),false);
  assert.ok(Number.isSafeInteger(readback.loadout.version));
  assert.deepEqual(Object.keys(readback.loadout).sort(),["ready","selfId","version"]);assert.equal(typeof readback.loadout.ready,"boolean");
  await assert.rejects(()=>readAvatarWorld(executor,subject,async()=>{throw Error("ACL_DENIED")}),/ACL_DENIED/);
  let late=0;await assert.rejects(()=>readAvatarWorld(executor,subject,async()=>{if(++late===2)throw Error("LATE_ACL_DENIED")}),/LATE_ACL_DENIED/);
  const auditCount=db.prepare("SELECT count(*) n FROM audit_events").get().n;
  assert.equal(auditCount,7);assert.equal(db.prepare("SELECT count(*) n FROM command_receipts").get().n,7);
  db.prepare("UPDATE student_center_affiliations SET center_id=?,version=2 WHERE student_profile_id=?").run(b,student);
    await assert.rejects(()=>run({kind:"live",instanceId:i,expectedVersion:6}),e=>e.httpStatus===403||e.httpStatus===409);
  await assert.rejects(()=>run({kind:"grant",worldId:w1,expectedVersion:1,label:"One"}),e=>e.httpStatus===403||e.httpStatus===409);
  await assert.rejects(()=>readAvatarWorld(executor,subject,async()=>{}),e=>e.httpStatus===403||e.httpStatus===409); assert.equal(db.prepare("SELECT count(*) n FROM audit_events").get().n,auditCount);
  assert.equal(db.prepare("SELECT count(*) n FROM pinoria_world_write_assertions").get().n,0);
 }finally{db.close()}
});
