import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { TOPPI_PROGRAM_DEFINITIONS } from "../src/modules/toppi/domain/toppi-enrollment";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchLearningSyllabusTransport } from "../src/transport/bo/learning-syllabus-transport";

const db=env.DB;const access=new AccessService(db);let pathA:CanonicalId<"path_program">;let pathB:CanonicalId<"path_program">;let curriculumOwner:CanonicalId<"learning_curriculum_owner">;let seq=0;
const ctx=()=>createRequestContext("development");

beforeAll(async()=>{await ensurePermissionRegistry(db,ctx());pathA=createCanonicalId<"path_program">();pathB=createCanonicalId<"path_program">();const at=new Date().toISOString();await db.batch([
  db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'Access A','ACTIVE',?,?,1)`).bind(pathA,`access-a-${pathA.slice(-6)}`,at,at),
  db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'Access B','ACTIVE',?,?,1)`).bind(pathB,`access-b-${pathB.slice(-6)}`,at,at),
]);const row=await db.prepare(`SELECT id FROM learning_curriculum_owners WHERE code='little-piner'`).first<{id:string}>();curriculumOwner=row!.id as CanonicalId<"learning_curriculum_owner">;});
describe("shared Learning Syllabus authorization",()=>{
  it("allows PATH House authoring and denies another owner",async()=>{const principal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"PATH",pathA);const allowed=await create(principal,"HOUSE_PATH",pathA,"allowed-house");expect(allowed?.status).toBe(201);await expect(create(principal,"HOUSE_PATH",pathB,"denied-house")).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});});

  it("keeps publish separate from manage",async()=>{const principal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"PATH",pathA);const created=await create(principal,"HOUSE_PATH",pathA,"manage-no-publish");const id=((created!.body.data as {syllabus:{id:string}}).syllabus.id);await expect(dispatchLearningSyllabusTransport(env,ctx(),access,principal,{method:"POST",path:`learning/syllabi/${id}/publish`,idempotencyKey:`publish-${++seq}`,body:{expectedRevision:1}})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});});

  it("requires GLOBAL feature authority for Toppi Program authoring",async()=>{const pathPrincipal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"PATH",pathA);await expect(create(pathPrincipal,"TOPPI_PROGRAM",TOPPI_PROGRAM_DEFINITIONS[0].id,"toppi-path-denied")).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});const globalPrincipal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"GLOBAL",null);expect((await create(globalPrincipal,"TOPPI_PROGRAM",TOPPI_PROGRAM_DEFINITIONS[0].id,"toppi-global"))?.status).toBe(201);});

  it("requires GLOBAL authority for neutral House curriculum authoring",async()=>{const pathPrincipal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"PATH",pathA);await expect(create(pathPrincipal,"HOUSE_CURRICULUM",curriculumOwner,"curriculum-path-denied")).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});const globalPrincipal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"GLOBAL",null);expect((await create(globalPrincipal,"HOUSE_CURRICULUM",curriculumOwner,"curriculum-global"))?.status).toBe(201);});

  it("exposes canonical owner choices to GLOBAL catalog viewers",async()=>{const principal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.view"],"GLOBAL",null);const result=await dispatchLearningSyllabusTransport(env,ctx(),access,principal,{method:"GET",path:"learning/syllabi/owners"});expect(result?.status).toBe(200);const data=result!.body.data as {housePaths:Array<{id:string}>;houseCurricula:Array<{id:string;code:string}>;toppiPrograms:Array<{id:string;code:string}>};expect(data.housePaths.map(item=>item.id)).toEqual(expect.arrayContaining([pathA,pathB]));expect(data.houseCurricula).toContainEqual(expect.objectContaining({id:curriculumOwner,code:"little-piner"}));expect(data.toppiPrograms).toEqual(TOPPI_PROGRAM_DEFINITIONS.map(program=>({id:program.id,code:program.code})));});

  it("limits the owner catalog to canonically authorized PATH scope",async()=>{const principal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.view"],"PATH",pathA);const result=await dispatchLearningSyllabusTransport(env,ctx(),access,principal,{method:"GET",path:"learning/syllabi/owners"});const data=result!.body.data as {housePaths:Array<{id:string}>;houseCurricula:Array<{id:string}>;toppiPrograms:Array<{id:string}>};expect(data.housePaths.map(item=>item.id)).toEqual([pathA]);expect(data.houseCurricula).toEqual([]);expect(data.toppiPrograms).toEqual([]);});

  it("accepts the bounded BO POST draft-save facade without widening publish authority",async()=>{const principal=await principalWith(["team.bo.access"],"GLOBAL",null,["catalog.learning.manage"],"PATH",pathA);const created=await create(principal,"HOUSE_PATH",pathA,"post-draft");const id=(created!.body.data as {syllabus:{id:string}}).syllabus.id;const saved=await dispatchLearningSyllabusTransport(env,ctx(),access,principal,{method:"POST",path:`learning/syllabi/${id}/draft`,body:{expectedRevision:1,title:"Edited through BO"}});expect(saved?.status).toBe(200);expect(saved?.body.data).toMatchObject({title:"Edited through BO",revision:2,state:"DRAFT"});});
});

async function create(principal:AccessPrincipal,ownerType:"HOUSE_PATH"|"TOPPI_PROGRAM"|"HOUSE_CURRICULUM",ownerId:string,code:string){return dispatchLearningSyllabusTransport(env,ctx(),access,principal,{method:"POST",path:"learning/syllabi",idempotencyKey:`create-${++seq}`,body:{ownerType,ownerId,code,title:code}});}
async function principalWith(entryKeys:string[],entryScope:"GLOBAL"|"PATH",entryScopeId:CanonicalId|null,featureKeys:string[],featureScope:"GLOBAL"|"PATH",featureScopeId:CanonicalId|null):Promise<AccessPrincipal>{const userId=createCanonicalId<"access_user">(),entryRole=createCanonicalId<"access_role">(),featureRole=createCanonicalId<"access_role">(),at=new Date(Date.now()-1000).toISOString();await db.batch([
  db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at),
  db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)`).bind(entryRole,`syllabus-entry-${userId.slice(-8)}`,"Syllabus entry",at,at),
  db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)`).bind(featureRole,`syllabus-feature-${userId.slice(-8)}`,"Syllabus feature",at,at),
  ...entryKeys.map(key=>db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?`).bind(entryRole,at,key)),
  ...featureKeys.map(key=>db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?`).bind(featureRole,at,key)),
  db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,?,?,?,'active',?)`).bind(createCanonicalId<"access_role_assignment">(),userId,entryRole,entryScope,entryScopeId,at,at),
  db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,?,?,?,'active',?)`).bind(createCanonicalId<"access_role_assignment">(),userId,featureRole,featureScope,featureScopeId,at,at),
]);return{userId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:`syllabus-${userId}`,email:`syllabus-${userId.slice(-8)}@pino.invalid`};}
