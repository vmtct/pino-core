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
  db.exec(migration); db.exec(readFileSync(new URL("../migrations/0233_pinoria_garden_lifecycle.sql",import.meta.url),"utf8"));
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
test("M2.1A requires eligible current LIVE World/Center/Self, initializes once",()=>{
 const db=setup();
 assert.throws(()=>write(db,{centerId:otherCenter}),/GARDEN_SCOPE/);
 assert.throws(()=>write(db,{selfId:otherSelf}),/GARDEN_SCOPE/);
 assert.throws(()=>write(db,{worldVersion:2}),/GARDEN_SCOPE/);
 db.prepare("UPDATE pinoria_world_instances SET status='INACTIVE'").run();
 assert.throws(()=>write(db),/GARDEN_SCOPE/);
 db.prepare("UPDATE pinoria_world_instances SET status='LIVE'").run();
 write(db); assert.equal(v(db),1);
 assert.throws(()=>write(db,{n:101}),/GARDEN_ALREADY_INITIALIZED/);
 assert.equal(count(db,"pinoria_garden_commands"),1);
 db.close();
});
test("B2.3 unlocks four lanes and twenty independent planting slots in sparse order",()=>{
 const db=setup();
 try {
  write(db);
  const expected=[];
  for(const lane of [3,1,4,2]){
   for(const slot of [0,5,2,4,1,3]){
    const version=expected.length+1;
    write(db,{n:100+version,kind:"UNLOCK",v:version,lane,slot});
    expected.push(lane*10+slot);
    const actual=db.prepare("SELECT lane*10+slot AS position FROM pinoria_garden_capacity WHERE world_instance_id=? ORDER BY lane,slot").all(instance);
    assert.deepEqual(actual.map(row=>row.position),[...expected].sort((a,b)=>a-b));
    assert.equal(v(db),version+1);
   }
  }
 } finally {db.close();}
});
test("capacity is bounded, lane-first, union-only; failed command rolls back receipt and version",()=>{
 const db=setup();write(db);
 assert.throws(()=>write(db,{n:101,kind:"UNLOCK",v:1,lane:1,slot:1}),/GARDEN_LANE_LOCKED/);
 assert.equal(v(db),1);assert.equal(count(db,"pinoria_garden_commands"),1);
 write(db,{n:101,kind:"UNLOCK",v:1,lane:1,slot:0});
 write(db,{n:102,kind:"UNLOCK",v:2,lane:1,slot:5});
 assert.throws(()=>write(db,{n:103,kind:"UNLOCK",v:3,lane:5,slot:0}),/CHECK/);
 assert.throws(()=>write(db,{n:104,kind:"UNLOCK",v:3,lane:1,slot:6}),/CHECK/);
 assert.throws(()=>write(db,{n:105,kind:"UNLOCK",v:2,lane:2,slot:0}),/GARDEN_STALE/);
 assert.throws(()=>db.exec("DELETE FROM pinoria_garden_capacity"),/IMMUTABLE/);
 assert.equal(count(db,"pinoria_garden_capacity"),2);assert.equal(v(db),3);
 db.close();
});
test("quantity grant, repeated pots, stale revision, idempotency and immutable receipt",()=>{
 const db=setup();write(db);
 write(db,{n:101,kind:"GRANT",v:1,item:seed,itemRevision:1,quantity:3});
 assert.equal(qty(db,seed),3);assert.equal(v(db),2);
 assert.throws(()=>write(db,{n:102,kind:"GRANT",v:2,item:seed,itemRevision:1,quantity:2,key:(101).toString(16).padStart(64,"0")}),/UNIQUE/);
 assert.equal(qty(db,seed),3);assert.equal(v(db),2);
 write(db,{n:102,kind:"GRANT",v:2,item:pot,itemRevision:1,quantity:1});
 assert.equal(qty(db,pot),1);
 write(db,{n:103,kind:"GRANT",v:3,item:pot,itemRevision:1,quantity:1});assert.equal(qty(db,pot),2);
 assert.throws(()=>write(db,{n:104,kind:"GRANT",v:4,item:seed,itemRevision:1,quantity:0}),/CHECK/);
 db.prepare("UPDATE pinoria_garden_item_heads SET enabled=0 WHERE item_id=?").run(seed);
 assert.throws(()=>write(db,{n:105,kind:"GRANT",v:4,item:seed,itemRevision:1,quantity:2}),/GARDEN_ITEM_NOT_ACTIVE/);
 assert.throws(()=>db.exec("UPDATE pinoria_garden_commands SET reason='changed'"),/IMMUTABLE/);
 assert.throws(()=>db.exec("UPDATE pinoria_garden_item_revisions SET display_name='changed'"),/IMMUTABLE/);
 assert.equal(count(db,"pinoria_garden_commands"),4);assert.equal(v(db),4);assert.equal(qty(db,seed),3);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 db.close();
});

function commandFixture(){
 const db=setup();
 db.exec(`ALTER TABLE pinoria_selfs ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 ALTER TABLE student_center_affiliations ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 CREATE TABLE pinoria_world_write_assertions(write_token TEXT PRIMARY KEY,subject_kind TEXT,subject_id TEXT,expected_version INTEGER CHECK(expected_version>0));
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);`);
 const d1={
  prepare(sql){return {bind(...args){return {sql,args,async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}}}}}},
  async batch(stmts){db.exec("BEGIN");try{for(const s of stmts)db.prepare(s.sql).run(...s.args);db.exec("COMMIT");return []}catch(e){db.exec("ROLLBACK");throw e}}
 };
 return {db,d1};
}

test("PAP-2946 BO Center operations: Manager grants once and Founder reads the same garden",async t=>{
 const {dispatchPrivateGarden}=await import("../src/transport/bo/pinoria-garden-private.ts");
 const {db,d1}=commandFixture();
 t.after(()=>db.close());
 const route=(role,user,body,key,proof={})=>{
  const principal={externalProvider:"local_password",userId:user};
  const ctx={requestId:id(62),environment:"staging",actor:{actorType:"user",actorId:user}};
  const request={method:body?"POST":"GET",path:"pinoria/garden/learners/"+self+"/worlds/"+instance,
   resource:{centerId:center},body,idempotencyKey:key};
  const host={operations:async(p,c,action,target)=>{
   assert.equal(p.userId,user);assert.equal(c,center);assert.equal(target,self);
   assert.equal(action,body?.kind??"read");
   return {surface:"BO",role,actorId:user,centerId:center,...proof};
  }};
  return dispatchPrivateGarden(d1,ctx,principal,request,host,true);
 };
 const writeBo=(body,key)=>route("Manager",actor,{worldVersion:1,reason:"QA Center",...body},key);
 const init=await writeBo({kind:"INIT",expectedVersion:0},"qa-init");
 assert.equal(init.body.data.version,1);
 const grant={kind:"GRANT",expectedVersion:1,itemId:seed,itemRevision:1,quantity:3};
 const receipt=await writeBo(grant,"qa-seeds");
 assert.deepEqual(await writeBo(grant,"qa-seeds"),receipt);
 // Recheck the current BO authority even when the grant receipt already exists.
 for(const proof of [{centerId:otherCenter},{actorId:id(63)},{role:"Staff"},{surface:"TOS"}]){
  await assert.rejects(route("Manager",actor,undefined,undefined,proof),/Garden operation denied/);
  const body={worldVersion:1,reason:"QA Center",...grant};
  await assert.rejects(route("Manager",actor,body,"qa-seeds",proof),/Garden operation denied/);
  await assert.rejects(route("Manager",actor,{...body,expectedVersion:2},"qa-new",proof),/Garden operation denied/);
 }
 assert.equal(count(db,"pinoria_garden_commands"),2);
 await writeBo({kind:"UNLOCK",expectedVersion:2,lane:4,slot:0},"qa-lane");
 await writeBo({kind:"UNLOCK",expectedVersion:3,lane:4,slot:5},"qa-slot");
 const manager=await route("Manager",actor);
 assert.equal(manager.status,200);
 assert.deepEqual(await route("Founder",id(63)),manager);
 assert.equal(manager.body.data.version,4);
 assert.equal(manager.body.data.inventory[0].quantity,3);
 assert.deepEqual(manager.body.data.capacity,[{lane:4,slot:0},{lane:4,slot:5}]);
 assert.equal(count(db,"pinoria_garden_commands"),4);
});

test("application command verifies scope and authority, replays without regrant, and rolls back failed audit", async()=>{
 const {executeGardenFoundationCommand,readGardenFoundation}=await import("../src/modules/pinoria/application/pinoria-garden-foundation-command-service.ts");
 const {resolveAvatarWorldLearner}=await import("../src/modules/pinoria/application/world-avatar-learner-eligibility.ts");
 const {db,d1}=commandFixture();
 const subject=await resolveAvatarWorldLearner(d1,self,center);
 const context={requestId:id(61),environment:"staging",actor:{actorType:"user",actorId:actor,subject:"test"}};
 const target={worldInstanceId:instance,worldVersion:1,expectedVersion:0,reason:"pilot"};
 const admission={surface:"BO",role:"Manager",actorId:actor,centerId:center}; const call=(command,key,authorize=async()=>admission)=>executeGardenFoundationCommand(d1,context,subject,command,key,authorize,()=>new Date(now));
 await assert.rejects(call({...target,kind:"INIT"},"init",async()=>{throw new Error("DENIED")}),/DENIED/);
 assert.equal(count(db,"pinoria_garden_commands"),0);
 const init=await call({...target,kind:"INIT"},"init");
 assert.equal(init.version,1);
 for(const override of [{role:"Staff"},{role:"PA"},{surface:"HO"},{surface:"TOS"},{centerId:otherCenter},{actorId:id(99)}]){
  await assert.rejects(call({...target,kind:"INIT"},"init",async()=>({...admission,...override})),/Garden access denied/);
 }
 assert.deepEqual(await call({...target,kind:"INIT"},"init",async()=>({...admission,role:"Founder"})),init);
 const grant={...target,kind:"GRANT",expectedVersion:1,itemId:seed,itemRevision:1,quantity:3};
 const receipt=await call(grant,"grant");
 assert.deepEqual(await call(grant,"grant"),receipt);
 assert.equal(qty(db,seed),3);
 await assert.rejects(call({...grant,quantity:4},"grant"),/changed or command/);
 await assert.rejects(call(grant,"stale"),/changed or command/);
 const read=(scope=subject,override={})=>readGardenFoundation(d1,context,scope,instance,async()=>({...admission,...override}));
 const garden=await read();
 assert.equal(garden.version,2);assert.equal(garden.inventory[0].quantity,3);
 assert.deepEqual(garden.capacity,[]);
 await assert.rejects(read(subject,{role:"PA"}),/denied/);
 await assert.rejects(read({...subject,centerId:otherCenter},{centerId:otherCenter}),/denied/);
 await assert.rejects(read({...subject,selfVersion:99}),/denied/);
 assert.equal(count(db,"audit_events"),2);
 db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAILURE'); END;");
 await assert.rejects(call({...grant,expectedVersion:2},"audit-fail"),/AUDIT_FAILURE/);
 assert.equal(qty(db,seed),3);assert.equal(v(db),2);
 assert.equal(count(db,"pinoria_garden_commands"),2);
 assert.equal(count(db,"pinoria_world_write_assertions"),0);
 db.exec("UPDATE student_center_affiliations SET version=2");
 await assert.rejects(call({...grant,expectedVersion:2},"scope-stale"),/Garden access denied/);
 db.close();
});
test("B2.2 duplicate experts bank constellation credits exactly once",()=>{
 const db=setup(); write(db);
 const item=id(70), grant={kind:"GRANT",item,itemRevision:1,quantity:2};
 write(db,{...grant,n:111,v:1});
 write(db,{...grant,n:112,v:2});
 assert.throws(()=>write(db,{...grant,n:112,v:3}),/UNIQUE/);
 assert.equal(qty(db,item),1);
 assert.equal(db.prepare("SELECT duplicate_credits FROM pinoria_garden_expert_credits").get().duplicate_credits,3);
 assert.equal(v(db),3); db.close();
});

test("PAP-2946 BO Center Operations and PAP-2947 TOS PA Execution reject invalid sessions before host or storage access",async()=>{
 const {dispatchPrivateGarden}=await import("../src/transport/bo/pinoria-garden-private.ts");
 const {dispatchPaGarden}=await import("../src/transport/tos/pinoria-garden-execution.ts");
 const principal={externalProvider:"local_password",userId:actor};
 const ctx={environment:"staging",actor:{actorType:"user",actorId:actor}};
 const path="pinoria/garden/learners/"+self+"/worlds/"+instance;
 const resource={centerId:center};
 const unexpected=()=>assert.fail("Invalid session reached host or database");
 const db=new Proxy({},{get:unexpected});
 const bo=(context,user,enabled)=>dispatchPrivateGarden(db,context,user,
  {method:"GET",path,resource},{operations:unexpected},enabled);
 const tos=(context,user,enabled)=>dispatchPaGarden(db,context,user,
  {method:"POST",path:path+"/execute",resource},unexpected,enabled);
 for(const dispatch of [bo,tos]){
  assert.equal(await dispatch(ctx,principal,false),null);
  assert.equal(await dispatch({...ctx,environment:"production"},principal,true),null);
  for(const [context,user] of [
   [ctx,{...principal,externalProvider:"other"}],
   [{...ctx,actor:undefined},principal],
   [{...ctx,actor:{...ctx.actor,actorId:id(999)}},principal],
   [{...ctx,actor:{...ctx.actor,support:true}},principal],
   [{...ctx,actor:{...ctx.actor,actorType:"system"}},principal]
  ]){
   await assert.rejects(dispatch(context,user,true),{httpStatus:403});
  }
 }
});

test("PAP-2946 BO Center Operations requires a matching Manager action and active Center",async()=>{
 const {AccessService}=await import("../src/modules/access-control/application/access-service.ts");
 const principal={userId:actor,staffMemberId:id(88)};
 const grant={roleId:"01a1813f-8cb2-7d42-98e8-0a6ba576af92",roleType:"custom",scopeType:"CENTER",scopeId:center,permissionKey:"pinoria.garden.grant"};
 const check=(override={},active=true,founder=false)=>AccessService.prototype.authorizeGardenOperation.call({
  validatePrincipal:async p=>assert.equal(p,principal),
  authorizeSurface:async(p,s,r)=>{assert.equal(s,"BO");assert.equal(r.centerId,center);},
  hasFounderCenterAuthority:async()=>founder,
  authorize:async(p,key,r)=>{assert.equal(key,grant.permissionKey);assert.equal(r.centerId,center);},
  repository:{listEffectiveGrants:async()=>[{...grant,...override}]},
  db:{prepare:()=>({bind:c=>({first:async()=>active&&c===center?{present:1}:null})})}
 },principal,center,"grant");
 assert.equal(await check(),"Manager");
 assert.equal(await check({},true,true),"Founder");
 for(const change of [{scopeId:otherCenter},{scopeType:"GLOBAL"},{permissionKey:"pinoria.garden.view"},{roleId:id(99)}]){
  await assert.rejects(check(change),{httpStatus:403});
 }
 await assert.rejects(check({},false),{httpStatus:403});
});
