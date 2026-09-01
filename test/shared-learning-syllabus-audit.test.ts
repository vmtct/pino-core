import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { LearningSyllabusService } from "../src/modules/catalog/application/learning-syllabus-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;const service=new LearningSyllabusService(db);let actor:CanonicalId<"access_user">;let pathId:CanonicalId<"path_program">;let sequence=70000;
const context=()=>({...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actor,subject:"syllabus-audit",email:"syllabus-audit@pino.invalid"}});
const replay=()=>{const n=sequence++;return{idempotencyKeyHash:n.toString(16).padStart(64,"0"),requestFingerprint:(n+10000).toString(16).padStart(64,"0")};};

beforeAll(async()=>{actor=createCanonicalId<"access_user">();pathId=createCanonicalId<"path_program">();const at=new Date().toISOString();await db.batch([
  db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at),
  db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'Audit Path','ACTIVE',?,?,1)`).bind(pathId,`audit-path-${pathId.slice(-6)}`,at,at),
]);});

describe("shared Learning Syllabus audit provenance",()=>{
  it("records owner, material state transition, version, reason, and source provenance",async()=>{
    const created=await service.createSyllabus(context(),{...replay(),actorUserId:actor,owner:{type:"HOUSE_PATH",id:pathId},code:"audit-payload",draft:{title:"Audit payload",sourceType:"FOUNDER_AUTHORED",sourceRef:"audit-source",provenance:{source:"test"}}});
    await service.publishSyllabusDraft(context(),created.syllabus.id,{...replay(),actorUserId:actor,expectedRevision:1});
    await service.archiveSyllabus(context(),created.syllabus.id,{actorUserId:actor,expectedRevision:1,reason:"Audit complete"});
    const rows=(await db.prepare(`SELECT action,payload_json FROM audit_events WHERE subject_id IN (?,?) AND action LIKE 'catalog.syllabus.%'`).bind(created.syllabus.id,created.currentDraft!.id).all<{action:string;payload_json:string}>()).results;
    const payload=(action:string)=>JSON.parse(rows.find(row=>row.action===action)!.payload_json) as Record<string,unknown>;
    expect(payload("catalog.syllabus.created")).toMatchObject({ownerType:"HOUSE_PATH",ownerId:pathId,versionNumber:1,resultingLifecycle:"ACTIVE",resultingVersionState:"DRAFT",sourceType:"FOUNDER_AUTHORED",sourceRef:"audit-source",provenance:{source:"test"}});
    expect(payload("catalog.syllabus.version_published")).toMatchObject({ownerType:"HOUSE_PATH",ownerId:pathId,versionNumber:1,beforeVersionState:"DRAFT",resultingVersionState:"PUBLISHED",sourceType:"FOUNDER_AUTHORED",sourceRef:"audit-source",provenance:{source:"test"}});
    expect(payload("catalog.syllabus.archived")).toMatchObject({ownerType:"HOUSE_PATH",ownerId:pathId,beforeLifecycle:"ACTIVE",resultingLifecycle:"ARCHIVED",reason:"Audit complete"});
  });
});
