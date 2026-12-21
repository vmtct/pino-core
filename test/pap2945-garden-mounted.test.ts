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
});
