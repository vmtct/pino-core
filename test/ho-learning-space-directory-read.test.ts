import {env} from "cloudflare:test";
import {describe,it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {RunningClassService} from "../src/modules/delivery/application/running-class-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {HoLearningSpaceDirectoryReadService,learningSpaceDirectoryQuery,learningSpaceRelatedQuery} from "../src/app/ho-learning-space-directory-read-service";
const db=env.DB;
async function center(label:string){const id=createCanonicalId<"center">(),at=new Date().toISOString();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,label,at,at).run();return id;}
describe("PAP-2370 canonical HO Learning Space projection",()=>{
 it("projects Center, exact audit names, version and scoped class relations without writing",async()=>{
  const a=await center("PAP2370 Center A"),b=await center("PAP2370 Center B"),actor=createCanonicalId<"access_user">(),at=new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at).run();
  const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actor,subject:"fixture"}};
  const spaces=new LearningSpaceService(db);
  const room=await spaces.create(context,{centerId:a,code:"pap2370-room",displayName:"PAP2370 Studio",optimalConcurrentCapacity:12,hardConcurrentCapacity:16});
  const other=await spaces.create(createRequestContext("development"),{centerId:b,code:"pap2370-room",displayName:"PAP2370 Other",optimalConcurrentCapacity:8});
  await spaces.update(context,room.id,{...room,displayName:"PAP2370 Updated",expectedVersion:1});
  const path=await new PathProgramService(db).create(context,{code:"pap2370-"+room.id.slice(-8),displayName:"PAP2370 Path"});
  const linked=await new RunningClassService(db).create(context,{centerId:a,pathProgramId:path.id,learningSpaceId:room.id,operationalName:"PAP2370 Class",weekdayIso:3,windowStartsLocal:"09:00",windowEndsLocal:"11:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:8,hardConcurrentCapacity:null});
  const before=await db.prepare("SELECT (SELECT count(*) FROM learning_spaces) spaces,(SELECT count(*) FROM audit_events) audits").first();
  const svc=new HoLearningSpaceDirectoryReadService(db,()=>Promise.resolve(new Map([[actor,"Verified Actor"]])));
  const found=await svc.page(learningSpaceDirectoryQuery({q:"PAP2370",centerId:a,status:"ACTIVE"}));
  expect(found.items).toHaveLength(1);
  expect(found.items[0]).toMatchObject({id:room.id,centerId:a,centerName:"PAP2370 Center A",displayName:"PAP2370 Updated",createdBy:"Verified Actor",updatedBy:"Verified Actor",version:2,activeClassCount:1,referenceCount:1});
  expect(await svc.detail(other.id)).toMatchObject({createdBy:null,updatedBy:null,referenceCount:0});
  expect(await svc.classes(room.id,{after:null,limit:25})).toMatchObject({items:[{id:linked.id,displayName:"PAP2370 Class",centerId:a}]});
  expect(await svc.classes(other.id,{after:null,limit:25})).toEqual({items:[],nextAfter:null});
  const history=await svc.history(room.id,{after:null,limit:1});
  expect(history?.items).toHaveLength(1);expect(history?.nextAfter).toBeTruthy();
  expect(history?.items[0]).toMatchObject({actorName:"Verified Actor"});
  expect(history?.items[0]).not.toHaveProperty("payload_json");
  expect((await svc.history(room.id,{after:history?.nextAfter??null,limit:1}))?.items[0]?.id).not.toBe(history?.items[0]?.id);
  const first=await svc.page(learningSpaceDirectoryQuery({q:"pap2370-room",limit:1}));
  const second=await svc.page(learningSpaceDirectoryQuery({q:"pap2370-room",limit:1,after:first.nextAfter}));
  expect(first.items[0]?.id).not.toBe(second.items[0]?.id);
  expect(await db.prepare("SELECT (SELECT count(*) FROM learning_spaces) spaces,(SELECT count(*) FROM audit_events) audits").first()).toEqual(before);
 });
 it("rejects malformed bounds and returns no relations for missing record",async()=>{
  for(const q of [{limit:0},{limit:101},{centerId:"global"},{status:"active"},{q:"x".repeat(121)},{q:"x\u0000"},{q:"x\u007f"},{after:"bad"},{unknown:true}])expect(()=>learningSpaceDirectoryQuery(q)).toThrow();
  expect(()=>learningSpaceRelatedQuery({q:"x"})).toThrow();
  const svc=new HoLearningSpaceDirectoryReadService(db),missing=createCanonicalId<"learning_space">();
  await expect(svc.detail("bad")).rejects.toMatchObject({httpStatus:400});
  expect(await svc.detail(missing)).toBeNull();
  expect(await svc.classes(missing,{after:null,limit:25})).toBeNull();
  expect(await svc.history(missing,{after:null,limit:25})).toBeNull();
 });
});
