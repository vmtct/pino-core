import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";

const db=env.DB, at="2026-10-23T00:00:00.000Z";
let access:AccessService, founder:AccessPrincipal;
beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"student-patch-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"student-patch-founder",email:bootstrap.normalizedEmail};
});

describe("PAP-891 BO student profile PATCH",()=>{
  it("denies read-only actors, requires valid input, audits authorized update and rejects stale versions",async()=>{
    const id=createCanonicalId<"student_profile">();
    await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,"Before",at,at).run();
    const reader=await boUser("student-patch-reader",["team.bo.access","student.profile.view"]);
    const editor=await boUser("student-patch-editor",["team.bo.access","student.profile.manage"]);
    const body={displayName:"After",status:"ACTIVE",expectedVersion:1};
    expect((await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`students/${id}`,body},reader)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`students/${id}`,body:{...body,status:"UNKNOWN"}},editor)).status).toBe(400);
    const updated=await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`students/${id}`,body},editor);
    expect(updated).toMatchObject({status:200,body:{data:{id,displayName:"After",status:"ACTIVE",version:2}}});
    expect((await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`students/${id}`,body},editor)).status).toBe(409);
    const audit=await db.prepare(`SELECT count(*) AS count FROM audit_events WHERE subject_id=? AND action='identity.student_updated'`).bind(id).first<{count:number}>();
    expect(audit?.count).toBe(1);
  });
});

async function boUser(prefix:string,permissionKeys:string[]):Promise<AccessPrincipal>{
  const userId=createCanonicalId<"access_user">(),email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at).run();
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`${prefix}-${userId}`,email};
}
