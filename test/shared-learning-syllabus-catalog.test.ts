import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { LearningSyllabusService } from "../src/modules/catalog/application/learning-syllabus-service";
import { TOPPI_PROGRAM_DEFINITIONS } from "../src/modules/toppi/domain/toppi-enrollment";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;const service=new LearningSyllabusService(db);let actor:CanonicalId<"access_user">;let pathA:CanonicalId<"path_program">;let pathB:CanonicalId<"path_program">;let sequence=1;
const context=()=>({...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actor,subject:"syllabus-test",email:"syllabus@pino.invalid"}});

beforeAll(async()=>{actor=createCanonicalId<"access_user">();pathA=createCanonicalId<"path_program">();pathB=createCanonicalId<"path_program">();const at=new Date().toISOString();await db.batch([
  db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at),
  db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'Syllabus A','ACTIVE',?,?,1)`).bind(pathA,`syllabus-a-${pathA.slice(-6)}`,at,at),
  db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'Syllabus B','ACTIVE',?,?,1)`).bind(pathB,`syllabus-b-${pathB.slice(-6)}`,at,at),
]);});

function replay(){const n=sequence++;return{idempotencyKeyHash:n.toString(16).padStart(64,'0'),requestFingerprint:(n+10000).toString(16).padStart(64,'0')};}
function draft(title:string){return{title,shortDescription:`${title} short`,publicDescription:`${title} public`,tags:["foundation","f0"]};}
describe("shared Learning Syllabus catalog",()=>{
  it("creates House Path and Toppi Program identities with independent opaque owners",async()=>{
    const house=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"color-harmony",draft:draft("Color Harmony")});
    const toppi=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"TOPPI_PROGRAM",id:TOPPI_PROGRAM_DEFINITIONS[0].id},code:"presentation-101",draft:draft("Presentation 101")});
    expect(house.syllabus.owner).toEqual({type:"HOUSE_PATH",id:pathA});expect(house.currentDraft?.versionNumber).toBe(1);
    expect(toppi.syllabus.owner).toEqual({type:"TOPPI_PROGRAM",id:TOPPI_PROGRAM_DEFINITIONS[0].id});expect(toppi.syllabus.owner.id).not.toBe(TOPPI_PROGRAM_DEFINITIONS[0].code);
  });

  it("enforces owner/code uniqueness while allowing the same code under another owner",async()=>{
    await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"shared-code",draft:draft("A")});
    await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"shared-code",draft:draft("Duplicate")})).rejects.toMatchObject({code:"SYLLABUS_CODE_CONFLICT"});
    await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathB},code:"shared-code",draft:draft("B")})).resolves.toMatchObject({syllabus:{owner:{id:pathB}}});
  });

  it("rejects unresolved owner identity",async()=>{
    const missing=createCanonicalId<"path_program">();
    await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:missing},code:"missing-owner",draft:draft("Missing")})).rejects.toMatchObject({code:"SYLLABUS_OWNER_INVALID"});
    const missingToppi=createCanonicalId<"toppi_program">();
    await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"TOPPI_PROGRAM",id:missingToppi},code:"missing-toppi",draft:draft("Missing Toppi")})).rejects.toMatchObject({code:"SYLLABUS_OWNER_INVALID"});
  });
  it("protects draft revision, publishes immutably, replays safely, and creates the next draft",async()=>{
    const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"version-flow",draft:draft("Version One")}),id=created.syllabus.id;
    await expect(service.saveSyllabusDraft(id,{expectedRevision:99,draft:draft("Stale")})).rejects.toMatchObject({code:"SYLLABUS_STALE_REVISION"});
    const saved=await service.saveSyllabusDraft(id,{expectedRevision:1,draft:draft("Version One Edited")});expect(saved.revision).toBe(2);
    const publishReplay=replay(),published=await service.publishSyllabusDraft(context(),id,{...publishReplay,actorUserId:actor,expectedRevision:2});expect(published).toMatchObject({state:"PUBLISHED",versionNumber:1,revision:3,title:"Version One Edited"});
    expect(await service.publishSyllabusDraft(context(),id,{...publishReplay,actorUserId:actor,expectedRevision:2})).toEqual(published);
    await expect(service.publishSyllabusDraft(context(),id,{...publishReplay,requestFingerprint:'f'.repeat(64),actorUserId:actor,expectedRevision:2})).rejects.toMatchObject({code:"SYLLABUS_IDEMPOTENCY_CONFLICT"});
    await expect(db.prepare(`UPDATE learning_syllabus_versions SET title='Mutated' WHERE id=?`).bind(published.id).run()).rejects.toThrow(/SYLLABUS_PUBLISHED_IMMUTABLE/);
    const nextReplay=replay(),next=await service.createNextSyllabusDraft(id,{...nextReplay,actorUserId:actor});expect(next).toMatchObject({state:"DRAFT",versionNumber:2,revision:1,title:"Version One Edited"});
    await expect(service.createNextSyllabusDraft(id,{...replay(),actorUserId:actor})).rejects.toMatchObject({code:"SYLLABUS_DRAFT_CONFLICT"});
  });

  it("archives without deleting history and excludes archived/draft data from published catalog selection",async()=>{
    const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathB},code:"archive-flow",draft:draft("Archive Me")}),id=created.syllabus.id;
    const published=await service.publishSyllabusDraft(context(),id,{...replay(),actorUserId:actor,expectedRevision:1});
    await service.createNextSyllabusDraft(id,{...replay(),actorUserId:actor});
    expect((await service.publishedCatalog({type:"HOUSE_PATH",id:pathB})).some(v=>v.id===published.id)).toBe(true);
    const archived=await service.archiveSyllabus(context(),id,{actorUserId:actor,expectedRevision:1,reason:"Retired unit"});expect(archived.lifecycle).toBe("ARCHIVED");
    const detail=await service.detail(id);expect(detail.versions).toHaveLength(2);expect(await service.publishedVersion(published.id)).toEqual(published);
    expect((await service.publishedCatalog({type:"HOUSE_PATH",id:pathB})).some(v=>v.id===published.id)).toBe(false);
    await expect(service.createNextSyllabusDraft(id,{...replay(),actorUserId:actor})).rejects.toMatchObject({code:"SYLLABUS_ARCHIVED"});
  });
  it("keeps legacy syllabi untouched and records only governed material audit events",async()=>{
    const legacyId=createCanonicalId<"syllabus">(),at=new Date().toISOString();await db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(legacyId,pathA,"Legacy stays",at,at).run();
    const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"audit-flow",draft:draft("Audit Flow")});
    await service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1});
    await service.archiveSyllabus(context(),created.syllabus.id,{actorUserId:actor,expectedRevision:1,reason:"Audit close"});
    expect(await db.prepare(`SELECT title FROM syllabi WHERE id=?`).bind(legacyId).first()).toEqual({title:"Legacy stays"});
    const audits=(await db.prepare(`SELECT action FROM audit_events WHERE subject_id IN (?,?) ORDER BY occurred_at,action`).bind(created.syllabus.id,created.currentDraft!.id).all<{action:string}>()).results.map(row=>row.action);
    expect(audits).toEqual(expect.arrayContaining(["catalog.syllabus.created","catalog.syllabus.version_published","catalog.syllabus.archived"]));
    expect(audits).not.toContain("catalog.syllabus.legacy_mapped");
  });

  it("rejects protected or unavailable media references",async()=>{
    const mediaId=createCanonicalId<"media_asset">(),at=new Date().toISOString();await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','test','protected.png','image/png','ready','PROTECTED_MEMBER',?,?)`).bind(mediaId,at,at).run();
    await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathA},code:"bad-media",draft:{...draft("Bad Media"),thumbnailMediaId:mediaId}})).rejects.toMatchObject({code:"CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH"});
  });
});
