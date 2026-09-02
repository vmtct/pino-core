import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { LearningSyllabusService } from "../src/modules/catalog/application/learning-syllabus-service";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
let actor:CanonicalId<"access_user">;
let ownerId:CanonicalId<"learning_curriculum_owner">;
let artPath:CanonicalId<"path_program">;
let pianoPath:CanonicalId<"path_program">;
let artchitectPath:CanonicalId<"path_program">;
let seq=7000;
const context=()=>({...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actor,subject:"syllabus-f1",email:"syllabus-f1@pino.invalid"}});
const replay=()=>{const n=seq++;return{idempotencyKeyHash:n.toString(16).padStart(64,"0"),requestFingerprint:(n+20000).toString(16).padStart(64,"0")};};
const draft=(title:string)=>({title,tags:["f1"]});

beforeAll(async()=>{
 actor=createCanonicalId<"access_user">();const at=new Date().toISOString();
 await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at).run();
 const owner=await db.prepare(`SELECT id FROM learning_curriculum_owners WHERE code='little-piner'`).first<{id:string}>();
 const art=await db.prepare(`SELECT id FROM path_programs WHERE code='little-piner-art'`).first<{id:string}>();
 const piano=await db.prepare(`SELECT id FROM path_programs WHERE code='little-piner-piano'`).first<{id:string}>();
 const artchitect=await db.prepare(`SELECT id FROM path_programs WHERE code='artchitect'`).first<{id:string}>();
 ownerId=parseCanonicalId<"learning_curriculum_owner">(owner!.id);artPath=parseCanonicalId<"path_program">(art!.id);pianoPath=parseCanonicalId<"path_program">(piano!.id);artchitectPath=parseCanonicalId<"path_program">(artchitect!.id);
 await db.exec(`CREATE TABLE IF NOT EXISTS syllabus_f1_adapter_effects(effect_key TEXT PRIMARY KEY,effect_value TEXT NOT NULL)`);
});
describe("PLT-SYLLABUS F1 profiles substrate",()=>{
 it("maps both Little Piner delivery Paths to one neutral curriculum owner",async()=>{
  const service=new LearningSyllabusService(db);
  expect(await service.curriculumOwnerForPath(artPath)).toEqual({id:ownerId,code:"little-piner"});
  expect(await service.curriculumOwnerForPath(pianoPath)).toEqual({id:ownerId,code:"little-piner"});
  const catalog=await service.ownerCatalog();
  expect(catalog.housePaths.map(x=>x.id)).not.toEqual(expect.arrayContaining([artPath,pianoPath]));
  expect(catalog.houseCurricula).toContainEqual({id:ownerId,code:"little-piner",lifecycle:"ACTIVE"});
 });

 it("rejects mapped Little Piner Paths as direct syllabus owners",async()=>{
  const service=new LearningSyllabusService(db);
  await expect(service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:artPath},code:"mapped-path-denied",draft:draft("Denied")})).rejects.toMatchObject({code:"SYLLABUS_OWNER_INVALID"});
 });

 it("keeps profile-bearing Path applicability stable once syllabus history exists",async()=>{
  const service=new LearningSyllabusService(db),paths=new PathProgramService(db);
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:artchitectPath},code:"art-applicability-stable",draft:draft("Art applicability")});
  const current=await paths.get(artchitectPath);expect(current?.code).toBe("artchitect");
  await expect(paths.update(context(),artchitectPath,{code:"artchitect-renamed",displayName:current!.displayName,status:current!.status,expectedVersion:current!.version})).rejects.toThrow(/SYLLABUS_PROFILE_APPLICABILITY_IMMUTABLE/);
  expect((await paths.get(artchitectPath))?.code).toBe("artchitect");
  await expect(service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).rejects.toMatchObject({code:"SYLLABUS_PROFILE_REQUIRED"});
 });

 it("fails closed with zero writes when the child adapter is absent",async()=>{
  const service=new LearningSyllabusService(db);
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:ownerId},code:"lp-no-adapter",draft:draft("LP no adapter")});
  const attachment=await service.createProfileAttachment(created.currentDraft!.id,{actorUserId:actor,profileKind:"LITTLE_PINER"});
  await expect(service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).rejects.toMatchObject({code:"SYLLABUS_PROFILE_DEPENDENCY_UNAVAILABLE"});
  expect(await service.publishedVersion(created.currentDraft!.id)).toBeNull();
  expect(await service.profileAttachment(created.currentDraft!.id)).toEqual(attachment);
 });
 it("publishes parent and freezes platform attachment atomically with a registered adapter",async()=>{
  let validations=0;
  const service=new LearningSyllabusService(db,()=>new Date("2026-09-02T03:30:00.000Z"),{LITTLE_PINER:{preparePublication:()=>{validations+=1;return Promise.resolve({statements:[db.prepare(`INSERT INTO syllabus_f1_adapter_effects(effect_key,effect_value) VALUES(?,?)`).bind("success-effect","committed")],auditMetadata:{testMarker:"bounded"}});}}});
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:ownerId},code:"lp-adapter-ok",draft:draft("LP adapter ok")});
  await service.createProfileAttachment(created.currentDraft!.id,{actorUserId:actor,profileKind:"LITTLE_PINER"});
  const published=await service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1});
  expect(validations).toBe(1);expect(published.state).toBe("PUBLISHED");
  expect(await service.profileAttachment(created.currentDraft!.id)).toMatchObject({profileKind:"LITTLE_PINER",state:"FROZEN",revision:2});
  expect(await db.prepare(`SELECT effect_value value FROM syllabus_f1_adapter_effects WHERE effect_key=?`).bind("success-effect").first<{value:string}>()).toEqual({value:"committed"});
 });

 it("keeps parent and attachment draft when a registered adapter rejects",async()=>{
  const service=new LearningSyllabusService(db,()=>new Date("2026-09-02T03:31:00.000Z"),{LITTLE_PINER:{preparePublication:()=>Promise.reject(new Error("adapter rejected"))}});
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:ownerId},code:"lp-adapter-reject",draft:draft("LP adapter reject")});
  await service.createProfileAttachment(created.currentDraft!.id,{actorUserId:actor,profileKind:"LITTLE_PINER"});
  await expect(service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).rejects.toThrow("adapter rejected");
  expect(await service.publishedVersion(created.currentDraft!.id)).toBeNull();
  expect(await service.profileAttachment(created.currentDraft!.id)).toMatchObject({state:"DRAFT",revision:1});
 });

 it("rolls back platform freeze when an adapter finalization statement fails inside the batch",async()=>{
  await db.prepare(`INSERT OR IGNORE INTO syllabus_f1_adapter_effects(effect_key,effect_value) VALUES('duplicate-effect','existing')`).run();
  const service=new LearningSyllabusService(db,()=>new Date("2026-09-02T03:32:00.000Z"),{LITTLE_PINER:{preparePublication:()=>Promise.resolve({statements:[db.prepare(`INSERT INTO syllabus_f1_adapter_effects(effect_key,effect_value) VALUES('duplicate-effect','should-fail')`)],auditMetadata:null})}});
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:ownerId},code:"lp-adapter-batch-fail",draft:draft("LP adapter batch fail")});
  await service.createProfileAttachment(created.currentDraft!.id,{actorUserId:actor,profileKind:"LITTLE_PINER"});
  await expect(service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})).rejects.toThrow();
  expect(await service.publishedVersion(created.currentDraft!.id)).toBeNull();
  expect(await service.profileAttachment(created.currentDraft!.id)).toMatchObject({state:"DRAFT",revision:1});
 });

 it("rolls back the losing adapter finalization under concurrent publish",async()=>{
  let calls=0;const waiting:Array<()=>void>=[];
  const service=new LearningSyllabusService(db,()=>new Date("2026-09-02T03:33:00.000Z"),{LITTLE_PINER:{preparePublication:async()=>{const n=++calls;await new Promise<void>(resolve=>{waiting.push(resolve);if(waiting.length===2)waiting.splice(0).forEach(done=>done());});return{statements:[db.prepare(`INSERT INTO syllabus_f1_adapter_effects(effect_key,effect_value) VALUES(?,?)`).bind(`race-effect-${n}`,"committed")],auditMetadata:null};}}});
  const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_CURRICULUM",id:ownerId},code:"lp-adapter-race",draft:draft("LP adapter race")});
  await service.createProfileAttachment(created.currentDraft!.id,{actorUserId:actor,profileKind:"LITTLE_PINER"});
  const outcomes=await Promise.allSettled([service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1}),service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1})]);
  expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
  expect(outcomes.filter(result=>result.status==="rejected")).toHaveLength(1);
  const effects=await db.prepare(`SELECT effect_key FROM syllabus_f1_adapter_effects WHERE effect_key LIKE 'race-effect-%' ORDER BY effect_key`).all<{effect_key:string}>();
  expect(effects.results).toHaveLength(1);
 });
});
