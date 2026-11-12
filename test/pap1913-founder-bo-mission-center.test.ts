// PAP-1913 — MISSION ASSIGNMENT; validate selected-Center existence before Founder BO G4.
// SOP PAP-1057 / PAP-1808; no Founder global grant for a nonexistent Center.
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

let founder:AccessPrincipal;
let centerId:string;
let unknownId:string;
beforeAll(async()=>{
  const init=await ensureFounderBootstrap(env.DB,createRequestContext("development"),"pap1913-founder@pino.invalid");
  await ensurePermissionRegistry(env.DB,createRequestContext("development"));
  founder={
    userId:init.founderUserId,
    staffMemberId:null,
    externalProvider:"local_password",
    externalSubject:`local-password:${init.founderUserId}`,
    email:init.normalizedEmail,
  };
  centerId=createCanonicalId<"center">();
  unknownId=createCanonicalId<"center">();
  const now=new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(centerId,"pap1913-"+centerId.slice(-8),"PAP-1913 QA Center",now,now).run();
});
describe("PAP-1913 BO Founder selected-Center identity guard",()=>{
  it("permits an existing active Center but bounded-denies unknown in BO context",async()=>{
    const valid=await executeBoAccessAsPrincipal(env,{method:"GET",path:"context",resource:{centerId}},founder);
    const unknown=await executeBoAccessAsPrincipal(env,{method:"GET",path:"context",resource:{centerId:unknownId}},founder);
    const malformed=await executeBoAccessAsPrincipal(env,{method:"GET",path:"context",resource:{centerId:"not-uuid"}},founder);
    expect(valid.status).toBe(200);
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(400);
  });
  it("permits valid empty Mission list; unknown Center returns 404 rather than 200 []",async()=>{
    const valid=await executeBoAccessAsPrincipal(env,{method:"GET",path:`learning/mission-assignments?centerId=${centerId}`},founder);
    const unknown=await executeBoAccessAsPrincipal(env,{method:"GET",path:`learning/mission-assignments?centerId=${unknownId}`},founder);
    const malformed=await executeBoAccessAsPrincipal(env,{method:"GET",path:"learning/mission-assignments?centerId=bad"},founder);
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({data:[]});
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(400);
  });
});