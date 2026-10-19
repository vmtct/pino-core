import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
import {callTosLearningCoreWithCredential} from "../../fc1-pap665-presentation-command/lib/tos-learning-core";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

const db=env.DB;
const at="2026-10-20T01:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,center:string,operator:AccessPrincipal;

beforeAll(async()=>{
 const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap665-integration-founder@pino.invalid");
 await ensurePermissionRegistry(db,createRequestContext("development"));
 access=new AccessService(db);
 founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap665-integration-founder",email:bootstrap.normalizedEmail};
 center=createCanonicalId<"center">();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap665-integration','PAP665 Integration','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at).run();
 const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
 await db.batch([
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,'Integration Operator','active','pap665-operator@pino.invalid',?,?)").bind(staffId,at,at),
 db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffId,at,at),
 ]);
 const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:"pap665-integration-view",displayName:"PAP665 Integration View",permissionKeys:["pinoria.presentation.view"]});
 await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId:center});
 operator={userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:"pap665-operator@pino.invalid"};
});

describe("PAP-665 real Team OS credential adapter to Core transport to durable local D1",()=>{
 it("passes exact Team credential and verifies Core response plus D1 audit",async()=>{
  const token="local-only-fixture-token";
  let bindingCalls=0;
  const binding={
   executeWithStaffPassword:async(request:{method:string;path:string;body?:unknown;idempotencyKey?:string},received:string)=>{
    bindingCalls++;
    expect(received).toBe(token);
    return executeTosLearningAsPrincipal(env,request,operator);
   }
  };
  const response=await callTosLearningCoreWithCredential(binding,{method:"GET",path:"pinoria/presentations/queue",body:{centerId:center}},{kind:"password",token});
  expect(bindingCalls).toBe(1);
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({data:{current:null,queued:[],hasMore:false,revision:0}});
  const audit=await db.prepare("SELECT actor_id,subject_id FROM audit_events WHERE action='PINORIA_PRESENTATION_QUEUE_INSPECTED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind(center).first<{actor_id:string;subject_id:string}>();
  expect(audit).toMatchObject({actor_id:operator.userId,subject_id:center});
 });
});
