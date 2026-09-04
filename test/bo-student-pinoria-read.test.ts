import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,VerifiedAccessIdentity} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-09-02T14:00:00.000Z";
let access:AccessService,founder:AccessPrincipal;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"f3-pinoria-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"f3-founder",email:bootstrap.normalizedEmail};
});

describe("PLT-BO F3 Student Pinoria read",()=>{
  it("returns only the selected learner canonical readiness summary",async()=>{
    const student=await seedStudent("F3 Pinoria Learner");
    await seedCompanion(student,"mori-f3","Mori",3,"ACTIVE");
    await seedCompanion(student,"lumi-f3","Lumi",0,"RETIRED");
    await db.prepare(`INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at) VALUES(?,'FRUIT',4,1,NULL,?,?)`).bind(student,at,at).run();
    const reader=await boUser("pinoria-reader",["team.bo.access","student.profile.view"]);
    const response=await executeBoAccessRequest(env,{method:"GET",path:`students/${student}/pinoria`},reader.identity);
    expect(response.status).toBe(200);
    expect(data(response)).toMatchObject({fruitBalance:4,waterSigil:null,companions:[{species:{key:"mori-f3",displayName:"Mori"},materializationLevel:1,state:"READY_FOR_RITUAL",stageFeedCount:3,readinessRuleKey:"FEED_2"}]});
    expect((data(response) as {companions:unknown[]}).companions).toHaveLength(1);
  });

  it("requires Student read authority and fails closed for an unknown Student",async()=>{
    const student=await seedStudent("F3 Auth Learner");
    const denied=await boUser("pinoria-denied",["team.bo.access"]);
    expect((await executeBoAccessRequest(env,{method:"GET",path:`students/${student}/pinoria`},denied.identity)).status).toBe(403);
    const reader=await boUser("pinoria-known",["team.bo.access","student.profile.view"]);
    expect((await executeBoAccessRequest(env,{method:"GET",path:`students/${createCanonicalId<"student_profile">()}/pinoria`},reader.identity)).status).toBe(404);
    expect((await executeBoAccessRequest(env,{method:"POST",path:`students/${student}/pinoria`},reader.identity)).status).toBe(404);
  });
});

function data(response:Awaited<ReturnType<typeof executeBoAccessRequest>>){return(response.body as{data:unknown}).data;}
async function seedStudent(name:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();return id;}
async function seedCenter(prefix:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${prefix}-${id.slice(-6)}`,prefix,at,at).run();return id;}
async function seedVisit(student:CanonicalId<"student_profile">,center:CanonicalId<"center">){const id=createCanonicalId<"student_visit">();await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,student,center,at,at,at).run();return id;}
async function seedCompanion(student:CanonicalId<"student_profile">,key:string,name:string,feeds:number,status:"ACTIVE"|"RETIRED"){
  const center=await seedCenter(`center-${key}`),visit=await seedVisit(student,center),species=createCanonicalId<"pinoria_companion_species">(),egg=createCanonicalId<"pinoria_companion_egg">(),companion=createCanonicalId<"pinoria_companion">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'egg.png','companion.png',NULL,'f3','{}','ACTIVE',?,?,1)`).bind(species,key,name,at,at),
    db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,'F3_TEST',2)`).bind(egg,student,species,at,at,at,visit),
    db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,?)`).bind(companion,student,species,egg,at,status),
    db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,1,?,?,?, ?,1)`).bind(companion,feeds>=2?"READY_FOR_RITUAL":"GROWING",feeds,feeds>=2?"FEED_2":null,at),
  ]);
}

async function boUser(prefix:string,permissionKeys:string[]){
  const userId=createCanonicalId<"access_user">(),identityId=createCanonicalId<"access_external_identity">(),subject=`${prefix}-${userId}`,email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at),db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId,userId,subject,email,at,at)]);
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  return{identity:identity(subject,email)};
}
function identity(subject:string,email:string):VerifiedAccessIdentity{return{provider:"cloudflare_access",subject,email,issuer:"https://pino.cloudflareaccess.com",audience:["bo"],expiresAt:4_102_444_800};}
