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
  for(const [item,key,kind,policy] of [[seed,"SEED-B01","SEED","QUANTITY"],[pot,"POT-01","POT","QUANTITY"],[id(92),"POT-02","POT","QUANTITY"],[id(70),"EX-01","EXPERT","UNIQUE"]]) {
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
const qty=(db,item)=>db.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=? AND item_id=?").get(self,item)?.quantity;
import {executeGardenLifecycle as execute} from "../src/modules/pinoria/application/pinoria-garden-lifecycle.ts";
test("B2.2 D1 batch: PA window, capacity, lock, swap, replace, final yield, replay and rollback",async t=>{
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
 const draft=await ho.write({action:"create",kind:"ACTIVITY",key:"class",name:"Class",config:{actions:["plant","replace","swap","harvest","formation","pot"]},reason:"qa",requestKey:"draft"});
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
 const {dispatchGardenOperations}=await import("../src/transport/bo/pinoria-garden-operations.ts");
 const principal={userId:actor,externalProvider:"local_password"};
 const activityRequest={method:"GET",path:"pinoria/garden/activities",resource:{centerId:center}};
 const proof={role:"Manager",surface:"BO",centerId:center,actorId:actor};
 const dispatch=(req,override={},enabled=true)=>dispatchGardenOperations(d1,context,principal,req,async()=>({...proof,...override}),enabled);
 assert.equal(await dispatch(activityRequest,{},false),null);
 await assert.rejects(dispatch(activityRequest,{role:"PA"}),/denied/);
 await assert.rejects(dispatch({...activityRequest,resource:{centerId:otherCenter}}),/denied/);
 assert.equal((await dispatch(activityRequest)).body.data[0].id,opened.id);
 const learnerRequest={...activityRequest,path:"pinoria/garden/learners/"+self+"/worlds/"+instance};
 const grant={...learnerRequest,method:"POST",idempotencyKey:"pot-bo",body:{kind:"GRANT",expectedVersion:v(db),worldVersion:1,itemId:pot,itemRevision:1,quantity:2,reason:"pilot"}};
 await assert.rejects(dispatch({...grant,body:{...grant.body,centerId:otherCenter}}));
 await assert.rejects(dispatch(grant,{role:"PA"}),/denied/);
 const granted=await dispatch(grant);
 assert.deepEqual(await dispatch(grant),granted);
 assert.equal((await dispatch(learnerRequest)).body.data.inventory.find(i=>i.itemId===pot).quantity,2);
 const openBody={...open};delete openBody.requestKey;
 assert.deepEqual((await dispatch({...activityRequest,method:"POST",body:openBody,idempotencyKey:"open"})).body.data,opened);
 await assert.rejects(dispatch({...activityRequest,method:"POST",body:{...openBody,endMs:999},idempotencyKey:"open"}),/Refresh Garden activity/);
 let windowId=opened.id;
 let time=100;
 const run=(cmd,access={})=>execute(d1,context,subject,{world:instance,worldVersion:1,version:v(db),key:String(v(db)),reason:"pilot",...cmd},async()=>({surface:"TOS",role:"PA",selfId:self,centerId:center,actorId:actor,activity:true,windowId,...access}),()=>time);
 const first={kind:"plant",slot:"1.1",seed,revision:2};
 await assert.rejects(run(first,{activity:false}));
 await assert.rejects(run({...first,slot:"1.3"}),/CAPACITY/);
 assert.equal(qty(db,seed),1);
 const {dispatchPaGarden}=await import("../src/transport/tos/pinoria-garden-execution.ts");
 const paRequest=(cmd,key)=>({path:learnerRequest.path+"/execute",method:"POST",resource:{centerId:center},idempotencyKey:key,body:{...cmd,version:v(db),worldVersion:1,reason:"class",windowId}});
 const pa=(req,override={},enabled=true)=>dispatchPaGarden(d1,context,principal,req,async(_,scope)=>({...scope,role:"PA",actorId:actor,surface:"TOS",assigned:true,...override}),enabled,()=>time);
 const equipPot={kind:"pot",slot:"1.1",potId:pot,revision:1};
 await assert.rejects(pa(paRequest({...equipPot,slot:"1.3"},"pot-locked")));
 await assert.rejects(pa(paRequest({...equipPot,potId:seed,revision:2},"pot-type")));
 await assert.rejects(pa(paRequest({...equipPot,revision:2},"pot-stale")));
 const mount=paRequest(equipPot,"pot-equip");
 const mounted=await pa(mount);
 assert.deepEqual(await pa(mount),mounted);
 assert.equal(qty(db,pot),1);
 assert.deepEqual((await dispatch(learnerRequest)).body.data.pots["1.1"],{itemId:pot,revision:1});
 // PAP-2947 TOS PA Execution: exchange both inventory balances and the slot atomically.
 const secondPot=id(92);
 await dispatch({...grant,idempotencyKey:"pot-two-bo",body:{...grant.body,expectedVersion:v(db),itemId:secondPot,quantity:1}});
 const exchange=paRequest({...equipPot,potId:secondPot},"pot-exchange");
 const balances=()=>[qty(db,pot),qty(db,secondPot)];
 const beforeExchange=v(db);
 db.exec("CREATE TRIGGER fail_pot_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'POT_AUDIT_FAILURE'); END;");
 await assert.rejects(pa(exchange),/POT_AUDIT_FAILURE/);
 db.exec("DROP TRIGGER fail_pot_audit");
 assert.equal(v(db),beforeExchange);
 assert.deepEqual(balances(),[1,1]);
 assert.equal((await dispatch(learnerRequest)).body.data.pots["1.1"].itemId,pot);
 const exchanged=await pa(exchange);
 assert.equal(exchanged.status,200);
 assert.deepEqual(await pa(exchange),exchanged);
 assert.equal(v(db),beforeExchange+1);
 assert.deepEqual(balances(),[2,0]);
 assert.deepEqual((await dispatch(learnerRequest)).body.data.pots,{"1.1":{itemId:secondPot,revision:1}});
 await assert.rejects(pa(paRequest({...equipPot,potId:secondPot,slot:"1.2"},"pot-exhausted")),{httpStatus:409});
 assert.equal(v(db),beforeExchange+1);
 assert.deepEqual(balances(),[2,0]);
 const remove=paRequest({...equipPot,potId:null,revision:null},"pot-remove");
 const removed=await pa(remove);
 assert.deepEqual(await pa(remove),removed);
 assert.deepEqual(balances(),[2,1]);
 assert.deepEqual((await dispatch(learnerRequest)).body.data.pots,{});
 const expert=id(70);
 db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,2,?,?,?,?)").run(expert,"Expert",JSON.stringify({levelCosts:[1,2]}),actor,now);
 db.prepare("UPDATE pinoria_garden_item_heads SET revision=2 WHERE item_id=?").run(expert);
 const formation={kind:"formation",expectedFormation:0,desired:[{lane:1,expertId:expert}]};
 await assert.rejects(pa(paRequest(formation,"unowned")));
 write(db,{kind:"GRANT",n:401,v:v(db),item:expert,itemRevision:2,quantity:3});
 const equip=paRequest(formation,"equip");
 const saved=await pa(equip);
 assert.deepEqual(await pa(equip),saved);
 assert.equal((await dispatch(learnerRequest)).body.data.formation.lanes[0].level,1);
 await assert.rejects(pa(paRequest(formation,"stale-formation")));
 await assert.rejects(pa(paRequest({...formation,expectedFormation:1,desired:[{lane:1,expertId:expert,level:9}]},"forged-level")));
 const planting=paRequest(first,"plant-pa");
 assert.equal(await pa(planting,{},false),null);
 for(const override of [{assigned:false},{role:"Staff"},{role:"Manager"},{centerId:otherCenter},{selfId:otherSelf},{windowId:id(88)},{world:id(89)},{kind:"swap"}]){
  await assert.rejects(pa(planting,override),/unavailable/);
 }
 for(const kind of ["GRANT","lock","arrival","UNLOCK","replace"]){
  await assert.rejects(pa(paRequest({...first,kind},"deny")),/Invalid garden/);
 }
 await assert.rejects(pa(paRequest({...first,role:"PA"},"body-role")),/Invalid garden/);
 // PAP-2947 TOS PA Execution: use the password route adapter and real SQLite shift and Garden queries.
 const {dispatchGardenPasswordRequest}=await import("../src/transport/tos/pinoria-garden-execution.ts");
 const {SessionFreeClassroomTodayService}=await import("../src/modules/participation/application/session-free-classroom-today-service.ts");
 const runningClassId=id(96),staffMemberId=id(97),teachingContextKey="garden-lesson";
 db.exec(`ALTER TABLE centers ADD COLUMN time_zone TEXT DEFAULT 'Asia/Ho_Chi_Minh';
 CREATE TABLE workforce_shift_templates(id,start_local_time,end_local_time);
 CREATE TABLE workforce_shift_assignments(id,shift_template_id,staff_member_id,center_id,work_date,status,effective_start_local,effective_end_local);
 CREATE TABLE workforce_running_class_responsibilities(shift_assignment_id,running_class_id,status,role_type);
 INSERT INTO workforce_shift_templates VALUES(1,'06:00','09:00');`);
 db.prepare("INSERT INTO workforce_shift_assignments VALUES(2,1,?,?,'1970-01-01','ACTIVE',NULL,NULL)").run(staffMemberId,center);
 db.prepare("INSERT INTO workforce_running_class_responsibilities VALUES(2,?,'ACTIVE','TEACHING_ASSISTANT')").run(runningClassId);
 const localDate="1970-01-01";
 const projection=t.mock.method(SessionFreeClassroomTodayService.prototype,"projectDay",async()=>({
  centerId:center,localDate,occurrences:[{runningClassId,teachingContextKey,
   occurrence:{status:"PROJECTED",runningClassId,centerId:center,localDate,pathProgramId:id(98),
    utcInterval:{startsAt:new Date(0).toISOString(),endsAt:new Date(60000).toISOString()}},
   roster:[{studentProfileId:learner,status:"CANDIDATE"}]}]
 }));
 const gardenAccess={authorizeGardenPaActor:async()=>{},getAuthorizedCenterScope:async()=>({global:false,centerIds:[center]}),
  authorize:async(_,key,scope)=>{assert.equal(key,"session.roster.view");assert.equal(scope.runningClassId,runningClassId);}};
 const submit=()=>dispatchGardenPasswordRequest(d1,context,gardenAccess,{...principal,staffMemberId},{active:true,staffMemberId},
  {method:"POST",path:planting.path,idempotencyKey:planting.idempotencyKey,body:{...planting.body,centerId:center,runningClassId,teachingContextKey}});
 t.mock.timers.enable({apis:["Date"],now:time});
 const planted=await submit();
 assert.equal(planted.status,200);
 const savedVersion=v(db), savedSeeds=qty(db,seed);
 assert.deepEqual(await submit(),planted);
 db.exec("UPDATE workforce_running_class_responsibilities SET status='CANCELLED'");
 await assert.rejects(submit(),{httpStatus:403});
 assert.equal(v(db),savedVersion);
 assert.equal(qty(db,seed),savedSeeds);
 projection.mock.restore();
 t.mock.timers.reset();
 const afterPlant={version:v(db),seeds:qty(db,seed)};
 // A receipt must not bypass current PA assignment or leak across actors/surfaces.
 for(const override of [{assigned:false},{actorId:id(999)},{surface:"BO"},{centerId:otherCenter},{selfId:otherSelf}]){
  await assert.rejects(pa(planting,override),/unavailable/);
  assert.deepEqual({version:v(db),seeds:qty(db,seed)},afterPlant);
 }
 assert.deepEqual(await pa(planting),planted);
 assert.deepEqual({version:v(db),seeds:qty(db,seed)},afterPlant);
 await assert.rejects(pa(planting,{assigned:false}),/unavailable/);
 assert.equal(qty(db,seed),0);
 const state=()=>JSON.parse(db.prepare("SELECT state FROM pinoria_garden_actions ORDER BY expected DESC LIMIT 1").get().state).plants;
 const plant=state()["1.1"].id;
 const {readGardenFoundation}=await import("../src/modules/pinoria/application/pinoria-garden-foundation-command-service.ts");
 const view=await readGardenFoundation(d1,context,subject,instance,async()=>({surface:"BO",role:"Manager",centerId:center,actorId:actor}));
 assert.equal(view.formation.version,1);assert.equal(view.placements["1.1"].id,plant);
 const lock={kind:"lock",slot:"1.1",locked:true},bo={surface:"BO",role:"Manager"};
 await assert.rejects(run(lock));await run(lock,bo);
 const swap={kind:"swap",slot:"1.1",to:"1.2"};
 await assert.rejects(run(swap));await run({...lock,locked:false},bo);await pa(paRequest(swap,"swap-pa"));
 assert.equal(state()["1.2"].id,plant);
 time=110;
 const visit={kind:"arrival",visit:"trusted"},auth={surface:"PRESENCE",visit:"trusted",arrivalMs:110};
 await assert.rejects(run(visit));
 const {settleGardenVisit,scheduleGardenVisit}=await import("../src/transport/tos/garden-arrival.ts");
 db.exec("CREATE TABLE student_visits(id TEXT,student_profile_id TEXT,center_id TEXT,recorded_by_user_id TEXT,checked_in_at TEXT,created_at TEXT,corrected_at TEXT,checked_out_at TEXT)");
 const visitKey=id(891);
 db.prepare("INSERT INTO student_visits VALUES(?,?,?,?,?,?,NULL,NULL)").run(visitKey,learner,center,actor,new Date(999).toISOString(),new Date(110).toISOString());
 assert.equal(await settleGardenVisit(d1,context,visitKey,otherCenter),undefined);
 assert.equal(await settleGardenVisit(d1,{...context,environment:"production"},visitKey,center),undefined);
 assert.equal(await settleGardenVisit(d1,{...context,actor:{...context.actor,actorId:id(888)}},visitKey,center),undefined);
 assert.equal(qty(db,crop),undefined);
 const paid=await settleGardenVisit(d1,context,visitKey,center);
 assert.equal(paid.outcomes[0].quantity,2);
 assert.deepEqual(await settleGardenVisit(d1,context,visitKey,center),paid);
 let pending;
 scheduleGardenVisit(d1,context,visitKey,center,task=>{pending=task});
 assert.ok(pending);await pending;
 assert.equal(qty(db,crop),2);
 const receipt=await run(visit,auth);
 assert.deepEqual(await run(visit,auth),receipt);assert.equal(qty(db,crop),2);
 time=200;
 const replace={...first,slot:"1.2",kind:"replace",confirmLoss:true};
 await assert.rejects(run(replace));assert.equal(qty(db,crop),2);assert.equal(state()["1.2"].id,plant);
 await pa(paRequest({...replace,seed:id(81)},"replace-pa"));
 assert.equal(qty(db,crop),6);assert.notEqual(state()["1.2"].id,plant);
 const harvest={kind:"harvest",slot:"1.2"};
 await assert.rejects(run(harvest));time=210;
 await assert.rejects(run(harvest),/ACTIVITY_DENIED/);
 // A PA receipt belongs to the original active window, even on retry.
 await assert.rejects(pa(planting),/unavailable/);
 const another=await ops(otherCenter).change({...open,endMs:null,requestKey:"other"});
 await assert.rejects(run(harvest,{windowId:another.id}),/ACTIVITY_DENIED/);
 windowId=(await ops().change({...open,expected:1,endMs:null,requestKey:"renew"})).id;
 const renewed={...planting,body:{...planting.body,windowId}};
 await assert.rejects(pa(renewed),/unavailable/);
 const swapped=paRequest({kind:"swap",slot:"1.2",to:"1.1"},"open-swap");
 const swapReceipt=await pa(swapped);
 assert.deepEqual(await pa(swapped),swapReceipt);
 await pa(paRequest({kind:"swap",slot:"1.1",to:"1.2"},"restore-swap"));
 await ops().change({rootId:draft.itemId,revision:2,expected:2,enabled:false,reason:"stop",requestKey:"stop"});
 await assert.rejects(run(harvest),/ACTIVITY_DENIED/);
 await assert.rejects(pa(swapped),/unavailable/);
 assert.equal(qty(db,crop),6);
 windowId=(await ops().change({...open,expected:3,endMs:null,requestKey:"resume"})).id;
 await assert.rejects(pa(swapped),/unavailable/);
 await pa(paRequest(harvest,"harvest-pa"));
 assert.equal(qty(db,crop),8);assert.deepEqual(state(),{});
 await assert.rejects(run(harvest));db.close();
});

test("PAP-2947 TOS PA Execution requires active staff, PA and Garden grants in the same Center",async()=>{
 const {AccessService}=await import("../src/modules/access-control/application/access-service.ts");
 const user={userId:actor,staffMemberId:id(90),externalProvider:"local_password"};
 const proof={staffMemberId:user.staffMemberId,active:true};
 const pa={roleKey:"pa-staff",scopeType:"CENTER",scopeId:center,permissionKey:"team.tos.access"};
 const garden={...pa,roleKey:"garden-action",permissionKey:"pinoria.garden.execute"};
 const check=(grants,p=proof,active=true)=>AccessService.prototype.authorizeGardenPaActor.call({
  validatePrincipal:async principal=>assert.equal(principal,user),
  authorizeSurface:async(_,surface,scope)=>{assert.equal(surface,"TOS");assert.equal(scope.centerId,center);},
  authorize:async(_,key,scope)=>{assert.equal(key,garden.permissionKey);assert.equal(scope.centerId,center);},
  repository:{listEffectiveGrants:async()=>grants},
  db:{prepare:()=>({bind:c=>({first:async()=>active&&c===center?{present:1}:null})})}
 },user,center,p);
 await check([pa,garden]);
 for(const grants of [[pa],[garden],[{...pa,scopeId:otherCenter},garden],[pa,{...garden,scopeId:otherCenter}],[pa,{...garden,scopeType:"GLOBAL"}]]){
  await assert.rejects(check(grants),{httpStatus:403});
 }
 await assert.rejects(check([pa,garden],{...proof,active:false}),{httpStatus:403});
 await assert.rejects(check([pa,garden],{...proof,staffMemberId:id(91)}),{httpStatus:403});
 await assert.rejects(check([pa,garden],proof,false),{httpStatus:403});
});

test("PAP-2947 TOS PA Execution binds learner to current Center, class, context and time",async()=>{
 const {matchesGardenRoster}=await import("../src/transport/tos/pinoria-garden-classroom.ts");
 const target={centerId:center,runningClassId:id(95),teachingContextKey:"lesson",selfId:self};
 const localDate="2026-12-20", instant=Date.parse(now);
 const occurrence={...target,localDate,status:"PROJECTED",utcInterval:{startsAt:now,endsAt:new Date(instant+60000).toISOString()}};
 const row={studentProfileId:learner,status:"CANDIDATE"};
 const item={...target,occurrence,roster:[row]};
 const check=(patch={},at=instant)=>matchesGardenRoster({...item,...patch},target,learner,localDate,at);
 assert.equal(check(),true);
 for(const at of [instant-1,instant+60000])assert.equal(check({},at),false);
 for(const patch of [{centerId:otherCenter},{runningClassId:id(96)},{status:"EXCLUDED"},{utcInterval:null},{localDate:"2026-12-19"}])
  assert.equal(check({occurrence:{...occurrence,...patch}}),false);
 for(const roster of [[],[row,row],[{...row,status:"CONFLICT"}],[{...row,studentProfileId:id(99)}]])
  assert.equal(check({roster}),false);
 assert.equal(check({teachingContextKey:"other"}),false);
});

test("PAP-2947 TOS PA Execution reads one active classroom shift using effective local hours",async t=>{
 const {activeGardenShift}=await import("../src/transport/tos/pinoria-garden-classroom.ts");
 const db=new DatabaseSync(":memory:");
 t.after(()=>db.close());
 db.exec(`
 CREATE TABLE workforce_shift_templates(id,start_local_time,end_local_time);
 CREATE TABLE workforce_shift_assignments(id,shift_template_id,staff_member_id,center_id,work_date,status,effective_start_local,effective_end_local);
 CREATE TABLE workforce_running_class_responsibilities(shift_assignment_id,running_class_id,status,role_type);
 INSERT INTO workforce_shift_templates VALUES(1,'09:00','11:00');
 INSERT INTO workforce_shift_assignments VALUES(2,1,'staff','center','2026-12-21','ACTIVE',NULL,NULL);
 INSERT INTO workforce_running_class_responsibilities VALUES(2,'class','ACTIVE','TEACHING_ASSISTANT');`);
 const d1={prepare:sql=>({bind:(...args)=>({all:async()=>({results:db.prepare(sql).all(...args)})})})};
 const date="2026-12-21", role="TEACHING_ASSISTANT";
 const check=(time,patch={},staff="staff")=>activeGardenShift(d1,{centerId:"center",runningClassId:"class",...patch},staff,date,date+"T"+time);
 assert.equal(await check("09:00"),role);
 assert.equal(await check("11:00"),null);
 assert.equal(await check("10:00",{centerId:"other"}),null);
 assert.equal(await check("10:00",{runningClassId:"other"}),null);
 assert.equal(await check("10:00",{},"other"),null);
 db.exec("UPDATE workforce_shift_assignments SET effective_start_local='2026-12-21T10:30',effective_end_local='2026-12-21T12:00'");
 assert.equal(await check("10:29"),null);
 assert.equal(await check("11:59"),role);
 assert.equal(await check("12:00"),null);
 db.exec("INSERT INTO workforce_running_class_responsibilities VALUES(2,'class','ACTIVE','TEACHER')");
 assert.equal(await check("11:00"),null);
 db.exec("UPDATE workforce_running_class_responsibilities SET status='CANCELLED' WHERE role_type='TEACHER'");
 assert.equal(await check("11:00"),role);
 db.exec("UPDATE workforce_shift_assignments SET status='CANCELLED'");
 assert.equal(await check("11:00"),null);
});

test("PAP-2947 TOS PA Execution rejects forged authority and missing class before writes",async()=>{
 const {dispatchGardenPasswordRequest}=await import("../src/transport/tos/pinoria-garden-execution.ts");
 const ctx={environment:"staging",actor:{actorType:"user",actorId:actor}};
 const principal={userId:actor,externalProvider:"local_password"};
 const body={centerId:center,runningClassId:id(96),teachingContextKey:"lesson",kind:"harvest",
  windowId:id(95),version:1,worldVersion:1,slot:"1.1",reason:"lesson"};
 const request={method:"POST",path:"pinoria/garden/learners/"+self+"/worlds/"+instance+"/execute",idempotencyKey:"qa"};
 const db={prepare:()=>assert.fail("unexpected database access")};
 const access={authorizeGardenPaActor:async()=>{throw new Error("PA check reached");}};
 const call=(patch={},context=ctx)=>dispatchGardenPasswordRequest(db,context,access,principal,null,{...request,body:{...body,...patch}});
 assert.equal(await call({},{...ctx,environment:"production"}),null);
 for(const patch of [{assigned:true},{role:"PA"},{actorId:actor},{kind:"GRANT"},{runningClassId:null},{teachingContextKey:""}]){
  await assert.rejects(call(patch),{httpStatus:400});
 }
 await assert.rejects(call(),/PA check reached/);
});
