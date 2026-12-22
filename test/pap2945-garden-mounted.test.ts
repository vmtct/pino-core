import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderLocalPasswordBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {executeHoWorldPasswordSession} from "../src/transport/ho/ho-world-control-plane";

it("loads Garden items and roots through the private HO Founder session",async()=>{
  const db=env.DB, context=createRequestContext("development");
  const pepper="synthetic-PAP2945-local-fixture-pepper-32", password="QA-Garden-Synthetic-password!";
  const boot=await ensureFounderLocalPasswordBootstrap(db,context,"qa-garden-founder@pino.invalid",password,pepper);
  await ensurePermissionRegistry(db,context);
  const {token}=await new StaffPasswordService(db,pepper).login(context,{loginIdentifier:boot.normalizedEmail,password});
  const staging={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper} as Env;
  for(const path of ["pinoria/garden/items","pinoria/garden/roots"]){
    const result=await executeHoWorldPasswordSession(staging,{method:"GET",path},token);
    expect(result.status).toBe(200);
    const body: unknown = result.body;
    if (!body || typeof body !== "object" || !("data" in body)) {
      throw new Error("Missing Garden data for " + path);
    }
    expect(Array.isArray(body.data)).toBe(true);
  }
  const world="01991234-4567-7123-8123-0123456789ab";
  const at=new Date().toISOString();
  const actor=await new StaffPasswordService(db,pepper).resolve(token);
  await db.prepare("INSERT INTO pinoria_worlds(id,world_key,display_name,world_type,status,created_by_user_id,created_at,updated_at) VALUES(?,'qa-garden-template','QA Garden','OTHER','ACTIVE',?,?,?)").bind(world,actor.userId,at,at).run();
  const path="pinoria/garden/templates/"+world;
  const activate=(worldVersion:number,reason="QA Garden")=>executeHoWorldPasswordSession(staging,{
    method:"POST",path,idempotencyKey:"qa-garden-template",body:{worldVersion,reason}
  },token);
  expect((await activate(2)).status).toBe(409);
  expect((await activate(1)).status).toBe(200);
  expect((await activate(1)).status).toBe(200);
  expect((await activate(1,"changed")).status).toBe(409);
  const result=await executeHoWorldPasswordSession(staging,{method:"GET",path},token);
  expect(result.body).toMatchObject({data:{worldId:world,revision:1,status:"ACTIVE",layoutKey:"GARDEN-4X5"}});
});
