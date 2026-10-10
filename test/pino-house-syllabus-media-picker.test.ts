import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { ProtectedMemberMediaIngestInput, ProtectedMemberMediaIngestStorage } from "../src/modules/media/application/protected-member-media-ingest-storage";
import type { ProtectedMemberMediaObject, ProtectedMemberMediaStorage } from "../src/modules/media/application/protected-member-media-storage";
import { SyllabusWorksheetMediaService } from "../src/modules/media/application/syllabus-worksheet-media-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB,bucket="pino-member-media-test",at="2026-09-05T10:00:00.000Z";
let actor:CanonicalId<"access_user">;

type Stored={bytes:ArrayBuffer;mimeType:string};
const objects=new Map<string,Stored>();
const put=vi.fn((input:ProtectedMemberMediaIngestInput)=>{objects.set(input.objectKey,{bytes:input.body.slice(0),mimeType:input.mimeType});return Promise.resolve();});
const ingestStorage:ProtectedMemberMediaIngestStorage={put};
const readStorage:ProtectedMemberMediaStorage={get:(objectKey:string):Promise<ProtectedMemberMediaObject|null>=>{
  const value=objects.get(objectKey);if(!value)return Promise.resolve(null);
  return Promise.resolve({body:new Blob([value.bytes],{type:value.mimeType}).stream(),byteSize:value.bytes.byteLength,mimeType:value.mimeType,etag:`etag-${objectKey}`,version:"1"});
}};

beforeAll(async()=>{actor=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at).run();});

describe("PSP-SYL/F1 bounded worksheet Media authority",()=>{
  it("ingests PDF/image through canonical Media and replays one logical upload",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket,()=>new Date(at));
    const key=`syllabus-media-${createCanonicalId()}`,bytes=new Uint8Array([37,80,68,70,45]).buffer,input={fileName:"worksheet.pdf",mimeType:"application/pdf",bytes,idempotencyKey:key};
    const first=await service.ingest(createRequestContext("development"),actor,input),second=await service.ingest(createRequestContext("development"),actor,input);
    expect(second.mediaAssetId).toBe(first.mediaAssetId);expect(put).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({fileName:"worksheet.pdf",mimeType:"application/pdf",byteSize:5});
    expect(first).not.toHaveProperty("objectKey");expect(first).not.toHaveProperty("bucket");
    expect(await db.prepare(`SELECT bucket,delivery_class deliveryClass,status,mime_type mimeType FROM media_assets WHERE id=?`).bind(first.mediaAssetId).first()).toEqual({bucket,deliveryClass:"PROTECTED_MEMBER",status:"ready",mimeType:"application/pdf"});
    await expect(service.ingest(createRequestContext("development"),actor,{...input,bytes:new Uint8Array([9]).buffer})).rejects.toMatchObject({code:"PLATFORM_CONFLICT",httpStatus:409});
  });

  it("serializes concurrent changed-payload retries through the platform receipt",async()=>{
    const releases:Array<()=>void>=[],raceObjects=new Map<string,Stored>();
    const raceIngest:ProtectedMemberMediaIngestStorage={put:vi.fn((input:ProtectedMemberMediaIngestInput)=>new Promise<void>(resolve=>{raceObjects.set(input.objectKey,{bytes:input.body.slice(0),mimeType:input.mimeType});releases.push(resolve);} ))};
    const raceRead:ProtectedMemberMediaStorage={get:()=>Promise.resolve(null)};
    const service=new SyllabusWorksheetMediaService(db,raceIngest,raceRead,bucket,()=>new Date(at)),key=`race-${createCanonicalId()}`;
    const first=service.ingest(createRequestContext("development"),actor,{fileName:"race.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:key});
    const changed=service.ingest(createRequestContext("development"),actor,{fileName:"race.png",mimeType:"image/png",bytes:new Uint8Array([9,8,7]).buffer,idempotencyKey:key});
    await vi.waitFor(()=>expect(releases).toHaveLength(2));releases.forEach(resolve=>resolve());
    const outcomes=await Promise.allSettled([first,changed]);
    expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    const rejected=outcomes.find(result=>result.status==="rejected");expect(rejected?.status).toBe("rejected");if(rejected?.status==="rejected")expect(rejected.reason).toMatchObject({code:"PLATFORM_CONFLICT",httpStatus:409});
    const keyHash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));const hash=Array.from(new Uint8Array(keyHash),b=>b.toString(16).padStart(2,"0")).join("");
    const receipts=await db.prepare(`SELECT count(*) count FROM command_receipts WHERE command_scope='syllabus.worksheet-media.ingest' AND idempotency_key_hash=?`).bind(hash).first<{count:number}>();expect(receipts?.count).toBe(1);
  });

  it("lists only Core-valid previewable worksheet candidates without storage authority",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket,()=>new Date(at));
    const valid=await service.ingest(createRequestContext("development"),actor,{fileName:"art.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:`valid-${createCanonicalId()}`});
    await seed("application/zip","PROTECTED_MEMBER",bucket,"ready");await seed("image/png","PUBLIC",bucket,"ready");await seed("image/png","PROTECTED_MEMBER","other-bucket","ready");await seed("image/png","PROTECTED_MEMBER",bucket,"archived");
    const listed=await service.listSelectable();
    expect(listed.some(item=>item.mediaAssetId===valid.mediaAssetId)).toBe(true);
    expect(listed.every(item=>["application/pdf","image/png","image/jpeg","image/webp"].includes(item.mimeType))).toBe(true);
    expect(listed.every(item=>!Object.hasOwn(item,"objectKey")&&!Object.hasOwn(item,"bucket"))).toBe(true);
  });

  it("binds selectable worksheet provenance to exact Path context and replay identity",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket,()=>new Date(at)),pathA=createCanonicalId<"path_program">(),pathB=createCanonicalId<"path_program">(),key=`path-media-${createCanonicalId()}`;
    const a=await service.ingest(createRequestContext("development"),actor,{fileName:"path-a.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:key,pathProgramId:pathA});
    const b=await service.ingest(createRequestContext("development"),actor,{fileName:"path-b.png",mimeType:"image/png",bytes:new Uint8Array([4,5,6]).buffer,idempotencyKey:`${key}-b`,pathProgramId:pathB});
    expect(a.pathProgramId).toBe(pathA);expect(b.pathProgramId).toBe(pathB);
    const scoped=await service.listSelectable(100,pathA);expect(scoped.some(item=>item.mediaAssetId===a.mediaAssetId)).toBe(true);expect(scoped.some(item=>item.mediaAssetId===b.mediaAssetId)).toBe(false);
    expect((await service.preview(a.mediaAssetId,pathA)).pathProgramId).toBe(pathA);
    await expect(service.preview(b.mediaAssetId,pathA)).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID",httpStatus:400});
    await expect(service.ingest(createRequestContext("development"),actor,{fileName:"path-a.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer,idempotencyKey:key,pathProgramId:pathB})).rejects.toMatchObject({code:"PLATFORM_CONFLICT",httpStatus:409});
  });

  it("excludes Practice-owned media from syllabus list and preview even in the same protected bucket",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket,()=>new Date(at)),practice=await seed("image/png","PROTECTED_MEMBER",bucket,"ready"),path=createCanonicalId<"path_program">();
    await db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,"ACTIVE",?,?,1)`).bind(path,`practice-${path.slice(-6)}`,"Practice Path",at,at).run();
    await db.prepare(`INSERT INTO practice_media_bindings(media_asset_id,path_program_id,created_by_user_id,created_at) VALUES(?,?,?,?)`).bind(practice,path,actor,at).run();
    const listed=await service.listSelectable();expect(listed.some(item=>item.mediaAssetId===practice)).toBe(false);
    await expect(service.preview(practice)).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID",httpStatus:400});
  });

  it("previews exact canonical image/PDF bytes and fails closed when unavailable",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket,()=>new Date(at)),bytes=new Uint8Array([3,1,4,1,5]).buffer;
    const uploaded=await service.ingest(createRequestContext("development"),actor,{fileName:"preview.webp",mimeType:"image/webp",bytes,idempotencyKey:`preview-${createCanonicalId()}`});
    const preview=await service.preview(uploaded.mediaAssetId);
    expect(Array.from(new Uint8Array(preview.bytes))).toEqual([3,1,4,1,5]);expect(preview.mimeType).toBe("image/webp");expect(preview).not.toHaveProperty("objectKey");
    const stored=await db.prepare(`SELECT object_key objectKey FROM media_assets WHERE id=?`).bind(uploaded.mediaAssetId).first<{objectKey:string}>();objects.delete(stored!.objectKey);
    await expect(service.preview(uploaded.mediaAssetId)).rejects.toMatchObject({code:"SYLLABUS_PROFILE_DEPENDENCY_UNAVAILABLE",httpStatus:503,retryable:true});
  });

  it("rejects unsupported or empty upload and missing protected storage configuration",async()=>{
    const service=new SyllabusWorksheetMediaService(db,ingestStorage,readStorage,bucket);
    await expect(service.ingest(createRequestContext("development"),actor,{fileName:"bad.txt",mimeType:"text/plain",bytes:new Uint8Array([1]).buffer,idempotencyKey:"bad-mime"})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID",httpStatus:400});
    await expect(service.ingest(createRequestContext("development"),actor,{fileName:"empty.pdf",mimeType:"application/pdf",bytes:new ArrayBuffer(0),idempotencyKey:"empty"})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID",httpStatus:400});
    await expect(new SyllabusWorksheetMediaService(db,null,null,null).listSelectable()).rejects.toMatchObject({code:"SYLLABUS_PROFILE_DEPENDENCY_UNAVAILABLE",httpStatus:503});
  });
});

async function seed(mimeType:string,deliveryClass:"PUBLIC"|"PROTECTED_MEMBER",assetBucket:string,status:"ready"|"archived"){
  const id=createCanonicalId<"media_asset">(),objectKey=`seed/${id}`,archived=status==="archived"?at:null;
  await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,status,delivery_class,created_at,updated_at,archived_at) VALUES(?,'r2',?,?,?,1,?,?,?,?,?)`).bind(id,assetBucket,objectKey,mimeType,status,deliveryClass,at,at,archived).run();
  if(assetBucket===bucket&&status==="ready")objects.set(objectKey,{bytes:new Uint8Array([1]).buffer,mimeType});
  return id;
}
