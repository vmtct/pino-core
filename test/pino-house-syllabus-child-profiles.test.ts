import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { LearningSyllabusService } from "../src/modules/catalog/application/learning-syllabus-service";
import { ArtSyllabusProfileService } from "../src/modules/catalog/application/art-syllabus-profile-service";
import { LittlePinerSyllabusProfileService } from "../src/modules/catalog/application/little-piner-syllabus-profile-service";
import { PianoSyllabusProfileService } from "../src/modules/catalog/application/piano-syllabus-profile-service";
import { MediaAssetService } from "../src/modules/media/application/media-asset-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
let actor:CanonicalId<"access_user">,pianoPath:CanonicalId<"path_program">,artPath:CanonicalId<"path_program">,littlePinerOwner:CanonicalId<"learning_curriculum_owner">;
let sequence=88000;
const replay=()=>{const value=sequence++;return{idempotencyKeyHash:value.toString(16).padStart(64,"0"),requestFingerprint:(value+1000).toString(16).padStart(64,"0")};};
const context=()=>({...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actor,subject:"piano-syllabus-test",email:"piano-syllabus@pino.invalid"}});

beforeAll(async()=>{
  actor=createCanonicalId<"access_user">();const at=new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at).run();
  const path=await db.prepare(`SELECT id FROM path_programs WHERE code='pianohouse'`).first<{id:string}>();
  pianoPath=parseCanonicalId<"path_program">(path!.id);
  artPath=parseCanonicalId<"path_program">((await db.prepare(`SELECT id FROM path_programs WHERE code='artchitect'`).first<{id:string}>())!.id);
  littlePinerOwner=parseCanonicalId<"learning_curriculum_owner">((await db.prepare(`SELECT id FROM learning_curriculum_owners WHERE code='little-piner'`).first<{id:string}>())!.id);
});

describe("PINO House composed child adapters",()=>{
  it("freezes an exact verified Piano Practice relation with the parent publication",async()=>{
    const {resourceId,versionId,pageId}=await seedPracticeForeignKeys("piano-valid");
    const practice={getResource:()=>Promise.resolve({id:resourceId}),version:()=>Promise.resolve({id:versionId,resourceId,status:"PUBLISHED",pages:[{id:pageId,versionId}]})} as never;
    const adapter=new PianoSyllabusProfileService(db,practice,()=>new Date("2026-09-04T00:00:00.000Z"));
    const syllabus=new LearningSyllabusService(db,()=>new Date("2026-09-04T00:00:00.000Z"),{PIANOHOUSE:adapter});
    const created=await syllabus.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pianoPath},code:`piano-child-${sequence}`,draft:{title:"Piano child"}});
    const exactVersion=created.currentDraft!.id;
    await syllabus.createProfileAttachment(exactVersion,{actorUserId:actor,profileKind:"PIANOHOUSE"});
    expect(await adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:versionId,practicePageId:pageId,expectedRevision:null})).toMatchObject({revision:1,practicePageId:pageId});
    const published=await syllabus.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1});
    expect(published.state).toBe("PUBLISHED");
    expect(await syllabus.profileAttachment(exactVersion)).toMatchObject({state:"FROZEN"});
    await expect(adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:versionId,practicePageId:pageId,expectedRevision:1})).rejects.toThrow();
  });

  it("rejects unpublished, cross-resource, wrong-page, and stale relations",async()=>{
    const seeded=await seedPracticeForeignKeys("piano-invalid"),resourceId=seeded.resourceId,practiceVersionId=seeded.versionId,pageId=seeded.pageId,otherResourceId=createCanonicalId<"practice_resource">(),wrongPageId=createCanonicalId<"practice_page">();
    let status:"DRAFT"|"PUBLISHED"="DRAFT";
    const practice={getResource:()=>Promise.resolve({id:resourceId}),version:()=>Promise.resolve({id:practiceVersionId,resourceId,status,pages:[{id:pageId,versionId:practiceVersionId}]})} as never;
    const adapter=new PianoSyllabusProfileService(db,practice);
    const syllabus=new LearningSyllabusService(db);
    const created=await syllabus.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pianoPath},code:`piano-invalid-${sequence}`,draft:{title:"Invalid relations"}});
    const exactVersion=created.currentDraft!.id;await syllabus.createProfileAttachment(exactVersion,{actorUserId:actor,profileKind:"PIANOHOUSE"});
    await expect(adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:null})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID"});
    status="PUBLISHED";
    await expect(adapter.save(exactVersion,{practiceResourceId:otherResourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:null})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID"});
    await expect(adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:wrongPageId,expectedRevision:null})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID"});
    await adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:null});
    await expect(adapter.save(exactVersion,{practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:99})).rejects.toMatchObject({code:"SYLLABUS_PROFILE_STALE_REVISION"});
  });

  it("saves ordered ArtChitect drafts, revalidates exact ready Media, and freezes atomically",async()=>{
    const first=await seedMedia("application/pdf"),second=await seedMedia("image/png"),media=new MediaAssetService(db),adapter=new ArtSyllabusProfileService(db,media),syllabus=new LearningSyllabusService(db,()=>new Date("2026-09-04T00:00:00.000Z"),{ARTCHITECT:adapter});
    const created=await syllabus.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:artPath},code:`art-child-${sequence}`,draft:{title:"Art child"}}),versionId=created.currentDraft!.id;
    await syllabus.createProfileAttachment(versionId,{actorUserId:actor,profileKind:"ARTCHITECT"});
    const draft=await adapter.save(versionId,{richContent:rich("Mix colour"),worksheetMediaIds:[second,first],toolTags:[" Brush ","Watercolor"],expectedRevision:null});
    expect(await adapter.get(versionId)).toMatchObject({revision:1,worksheetMediaIds:[second,first],toolTags:["Brush","Watercolor"]});
    await expect(adapter.save(versionId,{richContent:rich("stale"),worksheetMediaIds:[second,first],toolTags:["Brush"],expectedRevision:99})).rejects.toMatchObject({code:"SYLLABUS_PROFILE_STALE_REVISION"});
    await db.prepare(`UPDATE media_assets SET status='archived',archived_at=updated_at WHERE id=?`).bind(first).run();
    await expect(syllabus.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID"});
    expect((await syllabus.profileAttachment(versionId))?.state).toBe("DRAFT");
    await db.prepare(`UPDATE media_assets SET status='ready',archived_at=NULL WHERE id=?`).bind(first).run();
    expect((await syllabus.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).state).toBe("PUBLISHED");
    await expect(adapter.save(versionId,{...draft,expectedRevision:1})).rejects.toThrow();
  });

  it("publishes Little Piner A+B+C as one unit and preserves one canonical B collection",async()=>{
    const worksheet=await seedMedia("image/webp"),seeded=await seedPracticeForeignKeys("lp-valid"),resourceId=seeded.resourceId,practiceVersionId=seeded.versionId,pageId=seeded.pageId;
    const practice={getResource:()=>Promise.resolve({id:resourceId}),version:()=>Promise.resolve({id:practiceVersionId,resourceId,status:"PUBLISHED",pages:[{id:pageId,versionId:practiceVersionId}]})} as never;
    const adapter=new LittlePinerSyllabusProfileService(db,new MediaAssetService(db),practice),syllabus=new LearningSyllabusService(db,()=>new Date("2026-09-04T00:00:00.000Z"),{LITTLE_PINER:adapter});
    const created=await syllabus.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:littlePinerOwner},code:`lp-child-${sequence}`,draft:{title:"Little Piner child"}}),versionId=created.currentDraft!.id;
    await syllabus.createProfileAttachment(versionId,{actorUserId:actor,profileKind:"LITTLE_PINER"});
    await adapter.save(versionId,{richContent:rich("Block A"),worksheetMediaIds:[worksheet],toolTags:["Paper"],practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:null});
    await expect(adapter.save(versionId,{richContent:rich("duplicate B"),worksheetMediaIds:[worksheet,worksheet],toolTags:["Paper"],practiceResourceId:resourceId,practiceResourceVersionId:practiceVersionId,practicePageId:pageId,expectedRevision:1})).rejects.toMatchObject({code:"SYLLABUS_PUBLISH_INVALID"});
    expect((await syllabus.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).state).toBe("PUBLISHED");
    expect(await adapter.get(versionId)).toMatchObject({worksheetMediaIds:[worksheet],practiceResourceVersionId:practiceVersionId,practicePageId:pageId});
  });
});

const rich=(text:string)=>({type:"doc" as const,content:[{type:"paragraph",content:[{type:"text",text}]}]});
async function seedMedia(mimeType:string){const id=createCanonicalId<"media_asset">(),at=new Date().toISOString();await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','test',?,?,'ready','PROTECTED_MEMBER',?,?)`).bind(id,`worksheets/${id}`,mimeType,at,at).run();return id;}

async function seedPracticeForeignKeys(label:string){
  const at=new Date().toISOString(),itemId=createCanonicalId<"piano_repertoire_item">(),resourceId=createCanonicalId<"practice_resource">(),versionId=createCanonicalId<"practice_resource_version">(),pageId=createCanonicalId<"practice_page">(),mutationToken=createCanonicalId<"practice_mutation">(),sheet=await seedMedia("image/png");
  const profile=await db.prepare(`SELECT id FROM piano_progression_profiles WHERE repertoire_class='HANH_TRINH' LIMIT 1`).first<{id:string}>();if(!profile)throw new Error("Missing progression profile fixture");
  await db.prepare(`INSERT INTO piano_repertoire_items(id,path_program_id,code,title,repertoire_class,specialty_module_id,progression_profile_id,status,sort_order,version,created_at,updated_at) VALUES(?,?,?,?,'HANH_TRINH',NULL,?,'DRAFT',0,1,?,?)`).bind(itemId,pianoPath,`${label}-${sequence++}`,label,profile.id,at,at).run();
  await db.prepare(`INSERT INTO practice_resources(id,path_program_id,piano_repertoire_item_id,family,title,current_published_version_id,last_publish_token,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'JOURNEY',?,NULL,NULL,1,?,?,?)`).bind(resourceId,pianoPath,itemId,label,actor,at,at).run();
  await db.prepare(`INSERT INTO practice_resource_versions(id,resource_id,version_number,title,format_definition,status,revision,last_mutation_token,created_by_user_id,created_at,updated_at,published_at,published_by_user_id,publish_audit_event_id,publish_request_id,publish_environment) VALUES(?,?,1,?,'PIANO_SHEET_176X250_8ROW_V1','DRAFT',1,?,?,?, ?,NULL,NULL,NULL,NULL,NULL)`).bind(versionId,resourceId,label,mutationToken,actor,at,at).run();
  await db.prepare(`INSERT INTO practice_media_bindings(media_asset_id,path_program_id,created_by_user_id,created_at) VALUES(?,?,?,?)`).bind(sheet,pianoPath,actor,at).run();
  await db.prepare(`INSERT INTO practice_pages(id,version_id,page_order,sheet_media_asset_id,worksheet_media_asset_id,revision,created_at,updated_at) VALUES(?,?,1,?,NULL,1,?,?)`).bind(pageId,versionId,sheet,at,at).run();
  return{resourceId,versionId,pageId};
}