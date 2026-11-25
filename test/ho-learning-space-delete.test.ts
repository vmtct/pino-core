import {env} from "cloudflare:test";
import {describe,it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {RunningClassService} from "../src/modules/delivery/application/running-class-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {PinoriaTvSpatialConfigService} from "../src/modules/pinoria/application/pinoria-tv-spatial-config-service";
import {HoLearningSpaceDirectoryReadService} from "../src/app/ho-learning-space-directory-read-service";
const db=env.DB,ctx=createRequestContext("development"),spaces=new LearningSpaceService(db),read=new HoLearningSpaceDirectoryReadService(db);
async function center(){const id=createCanonicalId<"center">(),at=new Date().toISOString();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"PAP2370 Delete QA",at,at).run();return id;}
async function room(centerId:Awaited<ReturnType<typeof center>>,code="room-"+createCanonicalId().slice(-8)){return spaces.create(ctx,{centerId,code,displayName:"PAP2370 Room",optimalConcurrentCapacity:8});}
async function audit(id:string){return Number((await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_type='learning_space' AND subject_id=? AND action='delivery.learning_space_deleted'").bind(id).first<{n:number}>())?.n??0);}
describe("PAP-2370 reference-safe Learning Space deletion",()=>{
 it("deletes only the exact unused version and commits one audit, stale/replay never writes",async()=>{
  const s=await room(await center());
  await expect(spaces.deleteUnused(ctx,s.id,2)).rejects.toMatchObject({httpStatus:409});
  expect(await audit(s.id)).toBe(0);
  expect(await spaces.deleteUnused(ctx,s.id,1)).toEqual({id:s.id,deleted:true});
  expect(await spaces.get(s.id)).toBeNull();expect(await audit(s.id)).toBe(1);
  await expect(spaces.deleteUnused(ctx,s.id,1)).rejects.toMatchObject({httpStatus:404});
  expect(await audit(s.id)).toBe(1);
 });
 it("protects immutable legacy mappings, scoped TV drafts and DEFAULT versions",async()=>{
  const a=await center(),b=await center(),s=await room(a),t=await room(a),u=await room(b,t.code),v=await room(b),at=new Date().toISOString();
  await db.prepare("INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at) VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId(),"PAP2370","fixture",s.id,"learning_space",s.id,at).run();
  const tv=new PinoriaTvSpatialConfigService(db);
  await tv.draft({kind:"CENTER",centerId:a},0,{areas:[{learningSpaceCodes:[t.code]}]},"fixture",ctx);
  await tv.draft({kind:"DEFAULT"},0,{areas:[{learningSpaceCodes:[v.code]}]},"fixture",ctx);
  for(const x of [s,t,v]){
   expect((await read.detail(x.id))?.referenceCount).toBeGreaterThan(0);
   await expect(spaces.deleteUnused(ctx,x.id,1)).rejects.toMatchObject({httpStatus:409,message:"DELIVERY_LEARNING_SPACE_REFERENCED"});
   expect(await audit(x.id)).toBe(0);expect(await spaces.get(x.id)).not.toBeNull();
  }
  expect((await read.detail(u.id))?.referenceCount).toBe(0);
  await expect(spaces.deleteUnused(ctx,u.id,1)).resolves.toMatchObject({deleted:true});
 });
 it("retains referenced Running Classes, including inactive history",async()=>{
  const a=await center(),s=await room(a),path=await new PathProgramService(db).create(ctx,{code:"pap2370-"+s.id.slice(-8),displayName:"QA"});
  const classes=new RunningClassService(db);
  const r=await classes.create(ctx,{centerId:a,pathProgramId:path.id,learningSpaceId:s.id,operationalName:"QA",weekdayIso:3,windowStartsLocal:"09:00",windowEndsLocal:"11:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:8,hardConcurrentCapacity:null});
  await classes.transitionStatus(ctx,r.id,{status:"ARCHIVED",expectedVersion:1});
  expect(await read.detail(s.id)).toMatchObject({activeClassCount:0,referenceCount:1});
  await expect(spaces.deleteUnused(ctx,s.id,1)).rejects.toMatchObject({httpStatus:409});
  expect(await audit(s.id)).toBe(0);expect(await classes.get(r.id)).not.toBeNull();
 });
 it("serializes concurrent deletion against creation of a referencing class",async()=>{
  const a=await center(),s=await room(a),path=await new PathProgramService(db).create(ctx,{code:"pap2370-"+s.id.slice(-8),displayName:"QA"});
  const classes=new RunningClassService(db);
  const outcomes=await Promise.allSettled([spaces.deleteUnused(ctx,s.id,1),classes.create(ctx,{centerId:a,pathProgramId:path.id,learningSpaceId:s.id,operationalName:"QA race",weekdayIso:3,windowStartsLocal:"09:00",windowEndsLocal:"11:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:8,hardConcurrentCapacity:null})]);
  expect(outcomes.filter(x=>x.status==="fulfilled")).toHaveLength(1);
  expect(await audit(s.id)).toBe((await spaces.get(s.id))===null?1:0);
 });
});
