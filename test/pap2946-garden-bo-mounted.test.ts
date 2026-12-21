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
