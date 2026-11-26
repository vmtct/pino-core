import {applyMissionCategoryRehearsal} from "./helpers/pap2394-mission-category-rehearsal";
// PAP-2169: actual local migrated Workers D1; access/reference ports deliberately not mounted.
import {env} from "cloudflare:test";
import {beforeAll,describe,it,expect} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {D1MyTimeWorkshopStore} from "../src/modules/learning-mission/application/mytime-workshop-store";
import {MyTimeWorkshopService,type WorkshopCaller} from "../src/modules/learning-mission/application/mytime-workshop-service";
const db=env.DB,store=new D1MyTimeWorkshopStore(db),at="2026-11-18T00:00:00.000Z";
let founder:WorkshopCaller,centerA:string,centerB:string,missionA:string,missionB:string,staffA:string,staffB:string;
const refs={requireActiveCenter:()=>Promise.resolve(),requireActiveMission:()=>Promise.resolve(),requireActiveSpecialty:()=>Promise.resolve(),requireActiveStaff:()=>Promise.resolve()};
const authority={authorizeHo:()=>Promise.resolve(),authorizeBoRead:()=>Promise.resolve()};
const service=new MyTimeWorkshopService(store,authority,refs);
const data=()=>({name:"QA Workshop",centerId:centerA,startAt:"2026-11-29T14:00:00+07:00",endAt:"2026-11-29T17:00:00+07:00",missionIds:[missionA],eventLeadStaffId:staffA,otherStaffIds:[staffB]});
const key=()=>createCanonicalId();
async function center(){const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"QA Workshop Center",at,at).run();return id;}
async function mission(){const id=createCanonicalId<"learning_mission">();await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?)").bind(id,id,"QA Mission",at,at,founder.actorId,founder.actorId).run();return id;}
async function staff(){const id=createCanonicalId<"staff_member">();await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,"Same Name",at,at).run();return id;}
async function counts(id:string){const row=await db.prepare(`SELECT (SELECT count(*) FROM audit_events WHERE subject_type='mytime_workshop' AND subject_id=?) audits,(SELECT count(*) FROM mytime_workshop_receipts WHERE event_id=?) receipts`).bind(id,id).first<{audits:number;receipts:number}>();return row;}
beforeAll(async()=>{await applyMissionCategoryRehearsal(db);const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"mytime-workshop-test@pino.invalid");founder={surface:"HO",actorId:boot.founderUserId,context:createFounderRequestContext("development",{actorType:"founder",subject:boot.founderUserId})};centerA=await center();centerB=await center();missionA=await mission();missionB=await mission();staffA=await staff();staffB=await staff();});
describe("PAP-2169 real migrated D1 Workshop adapter",()=>{
 it("create/replay/patch/cancel, canonical links and audit count",async()=>{
  const k=key(),first=await service.create(founder,{idempotencyKey:k,fields:data()}),id=first.event.id;
  expect(first.event).toMatchObject({version:1,missionIds:[missionA],otherStaffIds:[staffB],eventLeadStaffId:staffA});
  expect(await service.create(founder,{idempotencyKey:k,fields:data()})).toMatchObject({committedVersion:1,replayed:true,event:{id}});
  await expect(service.create(founder,{idempotencyKey:k,fields:{...data(),name:"different"}})).rejects.toThrow();
  const edit=await service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{missionIds:[missionB],otherStaffIds:[staffA,staffB],centerId:centerB,facebookUrl:"https://example.com/private?token=not-for-audit"}});
  expect(edit.event).toMatchObject({version:2,centerId:centerB,missionIds:[missionB]});
  expect(await store.get(id,centerA)).toBeNull();
  expect((await store.list(centerB,100,null)).some(r=>r.id===id)).toBe(true);
  await expect(service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name:"stale"}})).rejects.toThrow();
  expect(await counts(id)).toEqual({audits:2,receipts:2});
  const final=await service.cancel(founder,{eventId:id,expectedVersion:2,idempotencyKey:key()});
  expect(final.event).toMatchObject({version:3,status:"CANCELLED",missionIds:[missionB]});
  await expect(service.patch(founder,{eventId:id,expectedVersion:3,idempotencyKey:key(),fields:{name:"no"}})).rejects.toThrow();
  expect(await counts(id)).toEqual({audits:3,receipts:3});
  const audits=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND subject_type='mytime_workshop'").bind(id).all();
  expect(JSON.stringify(audits.results)).not.toContain("not-for-audit");
 });
 it("rolls back entire command on missing FK and competing same-version writes",async()=>{
  const initial=await service.create(founder,{idempotencyKey:key(),fields:data()}),id=initial.event.id;
  await expect(service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name:"rollback",missionIds:[createCanonicalId()]}})).rejects.toThrow();
  expect(await store.get(id,null)).toMatchObject({version:1,name:"QA Workshop",missionIds:[missionA]});
  expect(await counts(id)).toEqual({audits:1,receipts:1});
  const result=await Promise.allSettled(["A","B"].map(name=>service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name}})));
  expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  expect(await counts(id)).toEqual({audits:2,receipts:2});
  expect((await store.get(id,null))?.version).toBe(2);
 });
 it("one committed event for concurrent same-key create",async()=>{
  const k=key(),results=await Promise.all([service.create(founder,{idempotencyKey:k,fields:data()}),service.create(founder,{idempotencyKey:k,fields:data()})]);
  expect(results[0].event.id).toBe(results[1].event.id);
  expect(results.filter(r=>!r.replayed).length).toBe(1);
  expect(await counts(results[0].event.id)).toEqual({audits:1,receipts:1});
 });
 it("rejects inactive newly selected references at commit and preserves historical ones",async()=>{
  const initial=await service.create(founder,{idempotencyKey:key(),fields:data()}),id=initial.event.id;
  await db.prepare("UPDATE learning_missions SET status='INACTIVE' WHERE id=?").bind(missionB).run();
  try{
   await expect(service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{missionIds:[missionB]}})).rejects.toThrow();
   expect(await store.get(id,null)).toMatchObject({version:1,missionIds:[missionA]});
   expect(await counts(id)).toEqual({audits:1,receipts:1});
  }finally{await db.prepare("UPDATE learning_missions SET status='ACTIVE' WHERE id=?").bind(missionB).run();}
  await db.prepare("UPDATE workforce_staff_members SET status='inactive' WHERE id=?").bind(staffA).run();
  try{
   await expect(service.create(founder,{idempotencyKey:key(),fields:data()})).rejects.toThrow();
   const patch=await service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name:"Historical reference retained"}});
   expect(patch.event).toMatchObject({version:2,eventLeadStaffId:staffA});
  }finally{await db.prepare("UPDATE workforce_staff_members SET status='active' WHERE id=?").bind(staffA).run();}
 });

 it("PAP-2394 rejects new wrong-category links atomically and preserves retained history",async()=>{
  const staffMission=await mission(),mytimeMission=await mission(),afterMission=await mission();
  await db.batch([
   db.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").bind(staffMission),
   db.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").bind(mytimeMission),
   db.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").bind(afterMission)
  ]);
  for(const id of [staffMission,afterMission])await expect(service.create(founder,{idempotencyKey:key(),fields:{...data(),missionIds:[id]}})).rejects.toThrow();
  const k=key(),fields={...data(),missionIds:[mytimeMission]},first=await service.create(founder,{idempotencyKey:k,fields}),id=first.event.id;
  await db.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").bind(mytimeMission).run();
  expect(await service.create(founder,{idempotencyKey:k,fields})).toMatchObject({replayed:true,event:{id}});
  expect((await service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name:"Keep historical link",missionIds:[mytimeMission]}})).event.missionIds).toEqual([mytimeMission]);
  await expect(service.patch(founder,{eventId:id,expectedVersion:2,idempotencyKey:key(),fields:{missionIds:[mytimeMission,afterMission]}})).rejects.toThrow();
  expect(await store.get(id,null)).toMatchObject({version:2,missionIds:[mytimeMission]});
  expect(await counts(id)).toEqual({audits:2,receipts:2});
 });
 it("rolls back event and relations if success audit fails",async()=>{
  const initial=await service.create(founder,{idempotencyKey:key(),fields:data()}),id=initial.event.id;
  await db.exec("CREATE TRIGGER pap2169_qa_audit_failure BEFORE INSERT ON audit_events WHEN NEW.subject_type='mytime_workshop' BEGIN SELECT RAISE(ABORT,'QA audit failure'); END;");
  try{
   await expect(service.patch(founder,{eventId:id,expectedVersion:1,idempotencyKey:key(),fields:{name:"No partial write",missionIds:[missionB]}})).rejects.toThrow();
   expect(await store.get(id,null)).toMatchObject({version:1,name:"QA Workshop",missionIds:[missionA]});
   expect(await counts(id)).toEqual({audits:1,receipts:1});
  }finally{await db.exec("DROP TRIGGER pap2169_qa_audit_failure");}
 });
});
