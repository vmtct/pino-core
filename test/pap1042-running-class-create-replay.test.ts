import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {RunningClassService,type RunningClassInput} from "../src/modules/delivery/application/running-class-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,classes=new RunningClassService(db),spaces=new LearningSpaceService(db),paths=new PathProgramService(db);
function actor():RequestContext{return {...createRequestContext("development"),actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"local-synthetic-"+createCanonicalId()}};}
function attempt(){return {idempotencyKeyHash:crypto.randomUUID().replaceAll("-","").repeat(2),requestFingerprint:"b".repeat(64)};}
async function center(){const id=createCanonicalId<"center">(),at=new Date().toISOString();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"rc-"+id,"RC QA",at,at).run();return id;}
async function fixture(){const ctx=actor(),centerId=await center(),path=await paths.create(ctx,{code:"rc-"+createCanonicalId(),displayName:"RC Path"}),space=await spaces.create(ctx,{centerId,code:"rc-"+createCanonicalId(),displayName:"RC Space",optimalConcurrentCapacity:10});const input:RunningClassInput={centerId,pathProgramId:path.id,learningSpaceId:space.id,operationalName:"  RC QA  ",weekdayIso:3,windowStartsLocal:"18:00",windowEndsLocal:"19:30",deliveryTopology:"FIXED_COHORT",optimalConcurrentCapacity:8,status:"INACTIVE"};return {ctx,input,space,path};}
async function count(sql:string,...args:string[]){return Number((await db.prepare(sql).bind(...args).first<{count:number}>())?.count??0);}
describe("PAP-1042 Running Class replay contract (local D1)",()=>{
 it("persists one INACTIVE class/audit/receipt on concurrent and later exact retry",async()=>{
  const {ctx,input}=await fixture(),key=attempt();
  const [a,b]=await Promise.all([classes.create(ctx,input,key),classes.create(ctx,input,key)]);
  expect(a).toEqual(b);expect(a).toMatchObject({status:"INACTIVE",version:1,operationalName:"RC QA"});
  expect(await classes.get(a.id)).toEqual(a);
  expect(await count("SELECT count(*) count FROM running_classes WHERE center_id=?",input.centerId)).toBe(1);
  expect(await count("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='delivery.running_class_created'",a.id)).toBe(1);
  expect(await count("SELECT count(*) count FROM command_receipts WHERE subject_id=? AND command_scope='delivery.running_class.create'",a.id)).toBe(1);
  expect(await count("SELECT count(*) count FROM running_class_blocks WHERE running_class_id=?",a.id)).toBe(0);
  expect(await count("SELECT count(*) count FROM sessions WHERE running_class_id=?",a.id)).toBe(0);
  expect(await count("SELECT count(*) count FROM enrollments WHERE running_class_id=?",a.id)).toBe(0);
  await classes.update(ctx,a.id,{...input,operationalName:"Later",expectedVersion:1});
  expect(await classes.create({...ctx,requestId:createCanonicalId<"request">()},input,key)).toEqual(a);
  expect(await classes.get(a.id)).toMatchObject({version:2,operationalName:"Later"});
  await expect(classes.create(ctx,{...input,operationalName:"Different"},key)).rejects.toMatchObject({httpStatus:409});
  await expect(classes.create(ctx,input,{...key,requestFingerprint:"c".repeat(64)})).rejects.toMatchObject({httpStatus:409});
  await expect(classes.create(actor(),input,key)).rejects.toMatchObject({httpStatus:409});
 });
 it("denies inactive and foreign scope atomically and leaves key reusable after definitive failure",async()=>{
  const {ctx,input,space}=await fixture(),key=attempt(),other=await center();
  await expect(classes.create(ctx,{...input,centerId:other},key)).rejects.toMatchObject({httpStatus:409});
  await spaces.transitionStatus(ctx,space.id,{status:"INACTIVE",expectedVersion:1});
  await expect(classes.create(ctx,input,key)).rejects.toMatchObject({httpStatus:409});
  expect(await count("SELECT count(*) count FROM command_receipts WHERE idempotency_key_hash=?",key.idempotencyKeyHash)).toBe(0);
  expect(await count("SELECT count(*) count FROM running_classes WHERE center_id=?",input.centerId)).toBe(0);
 });
 it("rejects missing/active status, invalid evidence, no actor and invalid schedule",async()=>{
  const {ctx,input}=await fixture(),key=attempt();
  const {status: _status,...withoutStatus}=input; void _status;
  for(const bad of [withoutStatus,{...input,status:"ACTIVE" as const},{...input,weekdayIso:8},{...input,windowEndsLocal:"17:30"},{...input,hardConcurrentCapacity:1}]){
   await expect(classes.create(ctx,bad,key)).rejects.toMatchObject({httpStatus:400});
  }
  await expect(classes.create(ctx,input,{...key,idempotencyKeyHash:"bad"})).rejects.toMatchObject({httpStatus:400});
  await expect(classes.create(createRequestContext("development"),input,key)).rejects.toMatchObject({httpStatus:400});
  expect(await count("SELECT count(*) count FROM running_classes WHERE center_id=?",input.centerId)).toBe(0);
 });
 it("rejects inactive Path and Center at write time",async()=>{
  const {ctx,input,path}=await fixture();
  await paths.update(ctx,path.id,{code:path.code,displayName:path.displayName,status:"INACTIVE",expectedVersion:1});
  await expect(classes.create(ctx,input,attempt())).rejects.toMatchObject({httpStatus:409});
  const next=await fixture();
  await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(next.input.centerId).run();
  await expect(classes.create(next.ctx,next.input,attempt())).rejects.toMatchObject({httpStatus:409});
 });
});
