import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import type { ProtectedMemberMediaIngestInput, ProtectedMemberMediaIngestStorage } from "../src/modules/media/application/protected-member-media-ingest-storage";
import { PianoPracticeCreateService } from "../src/modules/piano-practice/application/piano-practice-create-service";
import { PianoPracticeMediaIngestService } from "../src/modules/piano-practice/application/piano-practice-media-ingest-service";
import { PianoPracticeService } from "../src/modules/piano-practice/application/piano-practice-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchPianoPracticeTransport } from "../src/transport/bo/piano-practice-transport";

const db=env.DB,at="2026-08-31T15:20:00.000Z",context=()=>createRequestContext("development");

describe("PSP-PIANO/F0 authoring boundaries",()=>{
  it("replays resource creation for one logical idempotency key",async()=>{
    const fixture=await catalogFixture("create-replay"),actor=await makeUser(),practice=new PianoPracticeService(db,()=>new Date(at)),create=new PianoPracticeCreateService(db,practice,()=>new Date(at));
    const input={pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY" as const,title:"Always With Me",idempotencyKey:`practice-create-${createCanonicalId()}`};
    const first=await create.create(context(),actor,input),second=await create.create(context(),actor,input);
    expect(second.id).toBe(first.id);
    expect(await count(`SELECT count(*) count FROM practice_resources WHERE piano_repertoire_item_id=?`,fixture.item)).toBe(1);
    await expect(create.create(context(),actor,{...input,title:"Different payload"})).rejects.toMatchObject({code:ErrorCode.Conflict,httpStatus:409});
  });

  it("ingests protected image media once and replays the opaque asset id",async()=>{
    const actor=await makeUser(),path=(await new PathProgramService(db).create(context(),{code:unique("media-path"),displayName:"Media Path"})).id,put=vi.fn(()=>Promise.resolve()),storage:ProtectedMemberMediaIngestStorage={put},service=new PianoPracticeMediaIngestService(db,storage,"pino-member-media-test",()=>new Date(at));
    const key=`practice-media-${createCanonicalId()}`,bytes=new Uint8Array([1,2,3,4]).buffer,input={pathProgramId:path,fileName:"sheet.png",mimeType:"image/png",bytes,idempotencyKey:key};
    const first=await service.ingest(context(),actor,input),second=await service.ingest(context(),actor,input);
    expect(second.mediaAssetId).toBe(first.mediaAssetId);expect(put).toHaveBeenCalledTimes(1);
    expect(await db.prepare(`SELECT bucket,object_key objectKey,delivery_class deliveryClass,status FROM media_assets WHERE id=?`).bind(first.mediaAssetId).first()).toMatchObject({bucket:"pino-member-media-test",deliveryClass:"PROTECTED_MEMBER",status:"ready"});
    expect(await db.prepare(`SELECT path_program_id pathProgramId FROM practice_media_bindings WHERE media_asset_id=?`).bind(first.mediaAssetId).first()).toEqual({pathProgramId:path});
    await expect(service.ingest(context(),actor,{...input,bytes:new Uint8Array([9]).buffer})).rejects.toMatchObject({code:ErrorCode.Conflict,httpStatus:409});
  });

  it("isolates concurrent changed-payload media retries before receipt conflict",async()=>{
    const actor=await makeUser(),path=(await new PathProgramService(db).create(context(),{code:unique("media-race"),displayName:"Media Race"})).id,releases:Array<()=>void>=[],objectKeys:string[]=[];
    const storage:ProtectedMemberMediaIngestStorage={put:vi.fn((input:ProtectedMemberMediaIngestInput)=>new Promise<void>(resolve=>{objectKeys.push(input.objectKey);releases.push(resolve);}))};
    const service=new PianoPracticeMediaIngestService(db,storage,"pino-member-media-test",()=>new Date(at)),key=`practice-media-race-${createCanonicalId()}`;
    const first=service.ingest(context(),actor,{pathProgramId:path,fileName:"sheet.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:key});
    const changed=service.ingest(context(),actor,{pathProgramId:path,fileName:"sheet.png",mimeType:"image/png",bytes:new Uint8Array([9,8,7]).buffer,idempotencyKey:key});
    await vi.waitFor(()=>expect(releases).toHaveLength(2));
    expect(new Set(objectKeys).size).toBe(2);
    releases.forEach(resolve=>resolve());
    const outcomes=await Promise.allSettled([first,changed]);
    expect(outcomes.filter(value=>value.status==="fulfilled")).toHaveLength(1);
    const rejected=outcomes.find(value=>value.status==="rejected");
    expect(rejected?.status).toBe("rejected");
    if(rejected?.status==="rejected")expect(rejected.reason).toMatchObject({code:ErrorCode.Conflict,httpStatus:409});
  });
  it("fails media ingest closed for unsupported MIME and missing storage",async()=>{
    const actor=await makeUser(),path=(await new PathProgramService(db).create(context(),{code:unique("media-deny"),displayName:"Media Deny"})).id,bytes=new Uint8Array([1]).buffer;
    const storage:ProtectedMemberMediaIngestStorage={put:vi.fn(()=>Promise.resolve())};
    await expect(new PianoPracticeMediaIngestService(db,storage,"pino-member-media-test").ingest(context(),actor,{pathProgramId:path,fileName:"sheet.pdf",mimeType:"application/pdf",bytes,idempotencyKey:"pdf-key"})).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid,httpStatus:400});
    await expect(new PianoPracticeMediaIngestService(db,null,null).ingest(context(),actor,{pathProgramId:path,fileName:"sheet.png",mimeType:"image/png",bytes,idempotencyKey:"missing-storage"})).rejects.toMatchObject({code:ErrorCode.PracticeDependencyUnavailable,httpStatus:503});
  });

  it("blocks Path B media when actor can view B but only manage Path A",async()=>{
    const pathA=await catalogFixture("attach-a"),pathB=await catalogFixture("attach-b"),actor=await makeUser(),practice=new PianoPracticeService(db,()=>new Date(at));
    const ingest=new PianoPracticeMediaIngestService(db,{put:vi.fn(()=>Promise.resolve())},"pino-member-media-test",()=>new Date(at));
    const mediaB=await ingest.ingest(context(),actor,{pathProgramId:pathB.path,fileName:"b-sheet.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:`attach-b-${createCanonicalId()}`});
    const resourceB=await practice.createResource(context(),actor,{pathProgramId:pathB.path,pianoRepertoireItemId:pathB.item,family:"JOURNEY",title:"Path B"});
    await practice.replaceDraftPages(context(),actor,resourceB.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:mediaB.mediaAssetId}]});
    const resourceA=await practice.createResource(context(),actor,{pathProgramId:pathA.path,pianoRepertoireItemId:pathA.item,family:"JOURNEY",title:"Path A"});
    const denied=()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403}));
    const authorize=vi.fn((_principal:unknown,permission:string,scope:{pathId?:string})=>permission==="practice.resource.view"&&scope.pathId===pathB.path?Promise.resolve():permission==="practice.resource.manage"&&scope.pathId===pathA.path?Promise.resolve():denied());
    const access={authorizeSurfaceEntry:vi.fn(()=>Promise.resolve()),authorizeSurface:vi.fn(()=>Promise.resolve()),authorize};
    const read=await dispatchPianoPracticeTransport(env,context(),access as never,{userId:actor} as never,{method:"GET",path:`practice/resources/${resourceB.id}`});
    const foreignMedia=(read!.body.data as {draft:{pages:Array<{sheetMediaAssetId:string}>}}).draft.pages[0]!.sheetMediaAssetId;
    await expect(dispatchPianoPracticeTransport(env,context(),access as never,{userId:actor} as never,{method:"POST",path:`practice/versions/${resourceA.draft!.id}/pages`,body:{expectedRevision:1,pages:[{sheetMediaAssetId:foreignMedia}]}})).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
    expect(authorize).toHaveBeenCalledWith(expect.anything(),"practice.resource.view",{pathId:pathB.path});
    expect(authorize).toHaveBeenCalledWith(expect.anything(),"practice.resource.manage",{pathId:pathA.path});
    expect(authorize).not.toHaveBeenCalledWith(expect.anything(),"practice.resource.manage",{pathId:pathB.path});
  });

  it("projects authoring catalog only through Practice view authorization",async()=>{
    const allowed=await catalogFixture("context-allowed"),denied=await catalogFixture("context-denied"),authorize=vi.fn((_principal:unknown,permission:string,resource:{pathId?:string})=>permission==="practice.resource.view"&&resource.pathId===denied.path?Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403})):Promise.resolve());
    const access={authorizeSurfaceEntry:vi.fn(()=>Promise.resolve()),authorizeSurface:vi.fn(()=>Promise.resolve()),authorize};
    const result=await dispatchPianoPracticeTransport(env,context(),access as never,{userId:createCanonicalId<"access_user">()} as never,{method:"GET",path:"practice/authoring-context"});
    const paths=(result?.body.data as {paths:Array<{id:string;repertoireItems:Array<{id:string}>}>}).paths;
    expect(paths.some(path=>path.id===allowed.path&&path.repertoireItems.some(item=>item.id===allowed.item))).toBe(true);
    expect(paths.some(path=>path.id===denied.path)).toBe(false);
  });

  it("intersects Practice view with scoped BO surface entitlement for authoring context",async()=>{
    const allowed=await catalogFixture("surface-allowed"),denied=await catalogFixture("surface-denied");
    const authorizeSurface=vi.fn((_principal:unknown,_surface:string,resource:{pathId?:string})=>resource.pathId===denied.path?Promise.reject(new DomainError({code:ErrorCode.AccessSurfaceDenied,message:"denied",category:"forbidden",httpStatus:403})):Promise.resolve());
    const authorizeSurfaceEntry=vi.fn(()=>Promise.resolve()),access={authorizeSurfaceEntry,authorizeSurface,authorize:vi.fn(()=>Promise.resolve())};
    const result=await dispatchPianoPracticeTransport(env,context(),access as never,{userId:createCanonicalId<"access_user">()} as never,{method:"GET",path:"practice/authoring-context"});
    const paths=(result?.body.data as {paths:Array<{id:string;repertoireItems:Array<{id:string}>}>}).paths;
    expect(paths.some(path=>path.id===allowed.path&&path.repertoireItems.some(item=>item.id===allowed.item))).toBe(true);
    expect(paths.some(path=>path.id===denied.path)).toBe(false);
    expect(authorizeSurfaceEntry).toHaveBeenCalledWith(expect.anything(),"BO");
    expect(authorizeSurface).toHaveBeenCalledWith(expect.anything(),"BO",{pathId:allowed.path});
    expect(authorizeSurface).toHaveBeenCalledWith(expect.anything(),"BO",{pathId:denied.path});
  });
});

async function catalogFixture(prefix:string){
  const paths=new PathProgramService(db),catalog=new PianoCatalogService(db),path=(await paths.create(context(),{code:unique(prefix),displayName:prefix})).id,profile=(await catalog.profiles()).find(value=>value.code==="HANH_TRINH_V1")!;
  const item=(await catalog.createItem(context(),{pathProgramId:path,code:unique(`${prefix}-item`),title:prefix,repertoireClass:"HANH_TRINH",progressionProfileId:profile.id,status:"PUBLISHED"})).id;return{path,item};
}
async function makeUser(){const id=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(id,at,at).run();return id;}
async function count(sql:string,...values:unknown[]){return Number((await db.prepare(sql).bind(...values).first<{count:number}>())?.count??0);}
function unique(prefix:string){return`${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();}
