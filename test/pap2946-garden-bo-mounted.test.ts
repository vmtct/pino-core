import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderLocalPasswordBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {executeBoAccessPasswordSession} from "../src/transport/bo/bo-transport";

it("PAP-2946 BO Center Operations rechecks the selected Center on every Founder Garden read",async()=>{
  const db=env.DB, context=createRequestContext("development");
  const pepper="synthetic-PAP2946-local-fixture-pepper-32", password="QA-Garden-Synthetic-password!";
  const boot=await ensureFounderLocalPasswordBootstrap(db,context,"qa-garden-bo@pino.invalid",password,pepper);
  await ensurePermissionRegistry(db,context);
  const {token}=await new StaffPasswordService(db,pepper).login(context,{loginIdentifier:boot.normalizedEmail,password});
  const staging={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper} as Env;
  const centerId="019a0000-0000-7000-8000-000000002946", now=new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Garden QA','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,"qa-garden-2946",now,now).run();
  const read=()=>executeBoAccessPasswordSession(staging,{method:"GET",path:"pinoria/garden/activities",resource:{centerId}},token);
  expect(await read()).toMatchObject({status:200,body:{data:[]}});
  await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(centerId).run();
  expect((await read()).status).toBe(403);
});

it("PAP-2946 BO Center Operations restricts a Manager session to its assigned Center and rechecks grants",async()=>{
  const db=env.DB, context=createRequestContext("development");
  const pepper="synthetic-PAP2946-manager-fixture-pepper-32", password="QA-Garden-Synthetic-password!";
  await ensurePermissionRegistry(db,context);
  const staffMemberId=createCanonicalId<"staff_member">(), userId=createCanonicalId<"access_user">();
  const center=createCanonicalId<"center">(), other=createCanonicalId<"center">();
  const role="01a1813f-8cb2-7d42-98e8-0a6ba576af92", now=new Date().toISOString();
  const email="qa-garden-manager@pino.invalid";
  await db.batch([
    ...[center,other].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"qa-"+id.slice(-8),"QA "+id.slice(-8),now,now)),
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffMemberId,email,now,now),
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffMemberId,now,now),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'garden-manager','Garden Manager','custom','active',?,?)").bind(role,now,now),
    db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key IN ('team.bo.access','pinoria.garden.view')").bind(role,now),
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(createCanonicalId(),userId,role,center,now,now),
  ]);
  const passwords=new StaffPasswordService(db,pepper);
  await passwords.establishFromExternalIdentity(context,{userId,staffMemberId,email,externalProvider:"cloudflare_access",externalSubject:userId},password,{staffMemberId,active:true});
  const {token}=await passwords.login(context,{loginIdentifier:email,password});
  const staging={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper} as Env;
  const read=(centerId:string)=>executeBoAccessPasswordSession(staging,{method:"GET",path:"pinoria/garden/activities",resource:{centerId}},token);
  expect(await read(center)).toMatchObject({status:200,body:{data:[]}});
  expect((await read(other)).status).toBe(403);
  const {gardenCatalog}=await import("../src/modules/pinoria/application/pinoria-garden-catalog");
  const fixture={...context,environment:"staging" as const,actor:{actorType:"user" as const,actorId:userId,subject:"fixture"}};
  const ho=gardenCatalog(db,fixture,()=>Promise.resolve({surface:"HO",role:"Founder",actorId:userId} as const),"roots");
  const draft=await ho.write({action:"create",kind:"ACTIVITY",key:"class-bo",name:"Class",config:{actions:["pot","formation","plant","swap","replace","harvest"]},reason:"qa",requestKey:"draft-bo"});
  await ho.write({action:"publish",itemId:draft.itemId,expected:1,requestKey:"pub-bo",reason:"qa"});
  expect(await read(center)).toMatchObject({status:200,body:{data:[
    {root_id:draft.itemId,revision:2,version:0,enabled:0,published:1,id:null}
  ]}});
  expect((await read(other)).status).toBe(403);
  const open={rootId:draft.itemId,revision:2,expected:0,enabled:true,startMs:Date.now()-60000,endMs:Date.now()+60000,reason:"QA"};
  const close={rootId:draft.itemId,revision:2,expected:1,enabled:false,reason:"QA"};
  const change=(centerId:string,idempotencyKey:string,body:Record<string,unknown>)=>
    executeBoAccessPasswordSession(staging,{method:"POST",path:"pinoria/garden/activities",resource:{centerId},idempotencyKey,body},token);
  expect((await change(center,"denied-bo",open)).status).toBe(403);
  await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='pinoria.garden.window'").bind(role,now).run();
  expect((await change(other,"other-bo",open)).status).toBe(403);
  const opened=await change(center,"open-bo",open);
  expect(opened).toMatchObject({status:200,body:{data:{version:1}}});
  expect(await change(center,"open-bo",open)).toMatchObject({status:200,body:{data:(opened.body as {data:unknown}).data}});
  expect((await change(center,"open-bo",{...open,reason:"changed"})).status).toBe(409);
  await ho.write({action:"update",itemId:draft.itemId,expected:2,name:"Class revised",config:{actions:["plant","harvest"]},reason:"qa",requestKey:"update-bo"});
  await ho.write({action:"publish",itemId:draft.itemId,expected:3,reason:"qa",requestKey:"republish-bo"});
  expect(await read(center)).toMatchObject({status:200,body:{data:[{version:1,revision:2,name:"Class",enabled:1}]}});
  expect((await change(center,"close-bo",close)).status).toBe(200);
  expect(await read(center)).toMatchObject({status:200,body:{data:[{version:2,revision:4,name:"Class revised",enabled:0}]}});
  expect((await change(center,"reopen-bo",{...open,revision:4,expected:2})).status).toBe(200);
  expect(await read(center)).toMatchObject({status:200,body:{data:[{version:3,revision:4,enabled:1}]}});
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key='pinoria.garden.window')").bind(role).run();
  expect((await change(center,"close-bo",close)).status).toBe(403);
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key='pinoria.garden.view')").bind(role).run();
  expect((await read(center)).status).toBe(403);
});
