import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12,"0");
const [world, instance, self, person, learner, center, actor, seed, pot, otherCenter, otherSelf] = Array.from({length:11}, (_,i)=>id(i+1));
const now = "2026-12-20T01:20:00.000Z";
const migration = readFileSync(new URL("../migrations/0232_pinoria_garden_manual_foundation.sql", import.meta.url), "utf8");
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE pinoria_worlds(id TEXT PRIMARY KEY);
    CREATE TABLE pinoria_world_instances(id TEXT PRIMARY KEY,world_id TEXT,student_profile_id TEXT,status TEXT,version INTEGER);
    CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT);
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
    CREATE TABLE student_profile_identity_view(id TEXT PRIMARY KEY,person_id TEXT,status TEXT);
  `);
  db.prepare("INSERT INTO pinoria_worlds VALUES(?)").run(world);
  db.prepare("INSERT INTO pinoria_world_instances VALUES(?,?,?,'LIVE',1)").run(instance,world,learner);
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE')").run(self,person);
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE')").run(otherSelf,id(30));
  db.prepare("INSERT INTO access_users VALUES(?)").run(actor);
  for(const c of [center,otherCenter]) db.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
  db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(learner,center);
  db.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,'ACTIVE')").run(learner,person);
  db.exec(migration);
  db.prepare("INSERT INTO pinoria_garden_templates VALUES(?,1,'ACTIVE','GARDEN-4X5','{}',?,?)").run(world,actor,now);
  for(const [item,key,kind,policy] of [[seed,"SEED-B01","SEED","QUANTITY"],[pot,"POT-01","POT","QUANTITY"],[id(70),"EX-01","EXPERT","UNIQUE"]]) {
    db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,?,?)").run(item,key,kind,policy);
    db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,1,?,'{}',?,?)").run(item,key,actor,now);
    db.prepare("INSERT INTO pinoria_garden_item_heads VALUES(?,1,1)").run(item);
  }
  return db;
}
const write=(db,opts={})=>{
  const o={n:100,kind:"INIT",v:0,worldVersion:1,item:null,itemRevision:null,quantity:null,lane:null,slot:null,centerId:center,selfId:self,key:null,...opts};
  const key=o.key??o.n.toString(16).padStart(64,"0");
  return db.prepare("INSERT INTO pinoria_garden_commands(id,world_instance_id,self_id,center_id,actor_user_id,kind,expected_version,world_version,item_id,item_revision,quantity,lane,slot,reason,key_hash,fingerprint,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id(o.n),instance,o.selfId,o.centerId,actor,o.kind,o.v,o.worldVersion,o.item,o.itemRevision,o.quantity,o.lane,o.slot,"fixture",key,key,now);
};
const v=db=>db.prepare("SELECT version FROM pinoria_garden_instances WHERE world_instance_id=?").get(instance)?.version;
const count=(db,t)=>db.prepare("SELECT count(*) n FROM "+t).get().n;
const qty=(db,item)=>db.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=? AND item_id=?").get(self,item)?.quantity;
test("Creation consent, replay, fixed recipe, fusion and atomic rollback",async()=>{
 const {resolveAvatarWorldLearner}=await import("../src/modules/pinoria/application/world-avatar-learner-eligibility.ts");
 const db=setup();
 db.exec(`ALTER TABLE pinoria_selfs ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 ALTER TABLE student_center_affiliations ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 CREATE TABLE pinoria_world_write_assertions(write_token TEXT PRIMARY KEY,subject_kind TEXT,subject_id TEXT,expected_version INTEGER CHECK(expected_version>0));
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);`);
 const d1={
  prepare(sql){return {bind(...args){return {sql,args,async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}}}}}},
  async batch(stmts){db.exec("BEGIN");try{for(const s of stmts)db.prepare(s.sql).run(...s.args);db.exec("COMMIT");return []}catch(e){db.exec("ROLLBACK");throw e}}
 };
 const subject=await resolveAvatarWorldLearner(d1,self,center);
 const context={requestId:id(61),environment:"staging",actor:{actorType:"user",actorId:actor,subject:"test"}};
 db.exec(readFileSync(new URL("../migrations/0233_pinoria_garden_lifecycle.sql",import.meta.url),"utf8"));
 write(db);
 for(const slot of [0,1,2])write(db,{kind:"UNLOCK",n:200+slot,v:v(db),lane:1,slot});
 const crop=id(80);
 db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,?,?)").run(crop,"fruit","CROP","QUANTITY");
 for(const item of [seed,id(81)]){
  if(item!==seed)db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,?,?)").run(item,"root","SEED","QUANTITY");
  const config={crop,units:2,lifecycle:item===seed?"recurring":"single",growthMs:10,firstDelayMs:0,intervalMs:10,maxCycles:3,nextPhaseKey:"ANCIENT"};
  db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,2,?,?,?,?)").run(item,"test",JSON.stringify(config),actor,now);
  db.prepare("INSERT OR REPLACE INTO pinoria_garden_item_heads VALUES(?,2,1)").run(item);
  write(db,{kind:"GRANT",n:item===seed?300:301,v:v(db),item,itemRevision:2,quantity:1});
 }
 for(const file of ["0234_pinoria_garden_catalog","0235_pinoria_garden_roots","0236_pinoria_garden_activity","0237_pinoria_garden_formation"])
  db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 const {gardenCatalog}=await import("../src/modules/pinoria/application/pinoria-garden-catalog.ts");
 const {gardenActivities}=await import("../src/modules/pinoria/application/pinoria-garden-activity.ts");
 const ho=gardenCatalog(d1,context,async()=>({surface:"HO",role:"Founder",actorId:actor}),"roots");
 const draft=await ho.write({action:"create",kind:"ACTIVITY",key:"class",name:"Class",config:{actions:["recipe","fusion"]},reason:"qa",requestKey:"draft"});
 const ops=(centerId=center,role="Manager")=>gardenActivities(d1,context,async()=>({surface:"BO",role,actorId:actor,centerId}));
 const open={rootId:draft.itemId,expected:0,revision:2,enabled:true,startMs:100,endMs:210,requestKey:"open",reason:"qa"};
 await assert.rejects(ops().change(open),/ACTIVITY_REQUIRED/);
 await ho.write({action:"publish",itemId:draft.itemId,expected:1,requestKey:"pub",reason:"qa"});
 await assert.rejects(ops(center,"PA").change(open),/DENIED/);
 const opened=await ops().change(open);
 assert.deepEqual(await ops().change(open),opened);
 assert.deepEqual((await ops(otherCenter).list()).map(({root_id,id,version,enabled,start_ms,end_ms})=>
   [root_id,id,version,enabled,start_ms,end_ms]),[[open.rootId,null,0,0,null,null]]);
 assert.equal((await ops().list())[0].id,opened.id);
 await assert.rejects(ops().change({...open,requestKey:"stale"}),/STALE_WINDOW/);
 db.exec(readFileSync(new URL("../migrations/0239_pinoria_garden_creation.sql",import.meta.url),"utf8"));
 const {confirmGardenCreation}=await import("../src/modules/pinoria/application/pinoria-garden-creation.ts");
 db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,1,?,?,?,?)").run(crop,"Fruit","{}",actor,now);
 db.prepare("INSERT INTO pinoria_garden_item_heads VALUES(?,1,1)").run(crop);
 write(db,{kind:"GRANT",n:450,v:v(db),item:crop,itemRevision:1,quantity:5});
 const input={item:crop,units:2};
 for(const [key,inputs] of [["recipe",[input]],["fusion",[input]],["bad",[input,input]]]){
  db.prepare("INSERT INTO pinoria_garden_recipes VALUES(?,1,?,?,?,1)").run(key,key==="fusion"?"fusion":"recipe",JSON.stringify(inputs),pot);
  db.prepare("INSERT INTO pinoria_garden_recipe_heads VALUES(?,1,1)").run(key);
 }
 const order={world:instance,worldVersion:1,expected:v(db),windowId:opened.id,recipe:"recipe",revision:1,key:"workshop"};
 const run=(cmd,proof={},at=120)=>confirmGardenCreation(d1,context,subject,cmd,async()=>({surface:"TOS",role:"PA",assigned:true,selfId:self,centerId:center,actorId:actor,consentRef:"qa",...proof}),()=>at);
 await assert.rejects(run(order,{assigned:false}),/DENIED/);
 await assert.rejects(run(order,{consentRef:""}),/DENIED/);
 await assert.rejects(run(order,{},210),/WORKSHOP_DENIED/);
 await assert.rejects(run({...order,recipe:"bad"}),/INPUT_INVALID/);
 const receipt=await run(order);assert.deepEqual(await run(order),receipt);
 await assert.rejects(run({...order,recipe:"fusion"}),/CONFLICT/);
 assert.equal(qty(db,crop),3);assert.equal(qty(db,pot),1);
 const second={...order,expected:v(db),recipe:"fusion",key:"second"};
 db.exec("CREATE TRIGGER audit_error BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'audit_fail'); END;");
 await assert.rejects(run(second),/audit_fail/);
 assert.equal(qty(db,crop),3);assert.equal(qty(db,pot),1);
 db.exec("DROP TRIGGER audit_error");
 await run(second);assert.equal(qty(db,crop),1);assert.equal(qty(db,pot),2);
 await assert.rejects(run({...second,key:"third",expected:v(db)}),/INPUT_INVALID/);
 assert.equal(count(db,"pinoria_garden_creations"),2);
 const {dispatchGardenWorkshop}=await import("../src/transport/bo/pinoria-garden-workshop.ts");
 for(const file of ["0238_pinoria_garden_environment","0240_pinoria_garden_journal","0241_pinoria_garden_showcase"])
  db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 const region=await ho.write({action:"create",kind:"REGION",key:"CHROMIA",name:"Chromia",config:{},reason:"qa",requestKey:"region"});
 await ho.write({action:"publish",itemId:region.itemId,expected:1,requestKey:"pubregion",reason:"qa"});
 db.prepare("INSERT INTO pinoria_garden_events VALUES(?,?,1,'SEASON',?,2,?,100,200,NULL,?,'season','qa',90)").run(id(98),center,region.itemId,id(98),actor);
 const scope={centerId:center,selfId:self,seasonId:id(98)};
 let revision=2;
 const host={
  authorize:async()=>({...scope,role:"Manager",surface:"BO",actorId:actor}),
  confirm:async()=>"qa",
  scene:async()=>({theme:{key:"CHROMIA",revision},plots:[],experts:[],privateId:self})
 };
 const call=(action,body,centerId=center,enabled=true,seasonId=id(98))=>dispatchGardenWorkshop(d1,context,{userId:actor,externalProvider:"local_password"},
  {method:body?"POST":"GET",path:"pinoria/garden/learners/"+self+"/"+action,resource:action==="create"?{centerId}:{centerId,seasonId},body},host,enabled,()=>201);
 assert.equal(await call("journal",undefined,center,false),null);
 assert.deepEqual((await call("journal")).body.data.discoveries,[]);
 assert.deepEqual((await call("create",order)).body.data,receipt);
 for(const old of ["submit","withdraw","display"])assert.equal(await call(old,{}),null);
 assert.equal((await call("legacy")).body.data,null);
 await assert.rejects(call("snapshot",{scene:{}}));
 await assert.rejects(call("snapshot",{},otherCenter));
 await assert.rejects(call("snapshot",{},center,true,id(99)),/LEGACY_SEASON/);
 const snap=await call("snapshot",{});
 assert.equal(snap.body.data.scene.theme.revision,2);
 assert.ok(!JSON.stringify(snap).includes(self));
 revision=3;
 assert.deepEqual(await call("snapshot",{}),snap);
 assert.deepEqual(await call("legacy"),snap);
 assert.equal(count(db,"pinoria_garden_legacy"),1);
 await assert.rejects(call("legacy",undefined,otherCenter));
 host.authorize=async()=>({...scope,role:"PA",surface:"TOS",actorId:actor});
 await assert.rejects(call("snapshot",{}));
 assert.throws(()=>db.exec("UPDATE pinoria_garden_legacy SET captured_ms=202"),/FROZEN/);
 assert.throws(()=>db.exec("DELETE FROM pinoria_garden_legacy"),/FROZEN/);
 db.close();
});
