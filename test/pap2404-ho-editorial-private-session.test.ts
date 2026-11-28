/// <reference types="vite/client" />
/** PAP-2404: isolated Workers D1 session and route aperture, not live G4. */
import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {ensureFounderLocalPasswordBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {prepareStaffPasswordMaterial,prepareNewStaffPasswordCredential,StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {executeHoEditorialPasswordSession} from "../src/transport/ho/ho-editorial-control-plane";
import {executeBoAccessPasswordSession,type BoAccessRequest} from "../src/transport/bo/bo-transport";

it("admits only real isolated Founder password session through the private Editorial control plane",async()=>{
 const db=env.DB,context=createRequestContext("development"),pepper="synthetic-PAP2404-isolated-fixture-pepper",password="QA-Editorial-Synthetic-password!",at=new Date().toISOString();
 const e={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper} as Env;
 const boot=await ensureFounderLocalPasswordBootstrap(db,context,"qa-editorial-founder@pino.invalid",password,pepper);
 await ensurePermissionRegistry(db,context);
 const auth=new StaffPasswordService(db,pepper),founder=await auth.login(context,{loginIdentifier:boot.normalizedEmail,password});
 const access=new AccessService(db),userId=createCanonicalId<"access_user">(),email="qa-editorial-manager@pino.invalid";
 const material=await prepareStaffPasswordMaterial(email,password,pepper);
 await db.batch([db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at),prepareNewStaffPasswordCredential(db,userId,material,at)]);
 const role=await access.createRole(context,founder.principal,{roleKey:"qa-editorial-manager",displayName:"QA Editorial Manager",permissionKeys:["team.bo.access"]});
 await access.assignRole(context,founder.principal,{userId,roleId:role,scopeType:"GLOBAL",scopeId:null});
 const manager=await auth.login(context,{loginIdentifier:email,password});
 const center=createCanonicalId<"center">(),post=createCanonicalId();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,center,"QA Editorial Center",at,at).run();
 const root="ho/learning/piner-posts/editorial",list={method:"GET",path:root+"?centerId="+center+"&status=PENDING_APPROVAL"};
 const ho=(r:BoAccessRequest,token=founder.token)=>executeHoEditorialPasswordSession(e,r,token);
 const decision={method:"POST",path:root+"/decision",idempotencyKey:"synthetic-editorial-0001",body:{action:"HIDE",centerId:center,postId:post,expectedVersion:2}};
 expect((await ho(list,"invalid-synthetic-token")).status).toBe(401);
 expect((await ho(list,manager.token)).status).toBe(403);
 expect((await ho(decision,manager.token)).status).toBe(403);
 expect(await ho(list)).toMatchObject({status:200,body:{data:{rows:[],hasMore:false}}});
 expect((await ho(decision)).status).toBe(404);
 expect((await ho({...list,path:list.path+"&surface=HO"})).status).toBe(400);
 expect((await ho({method:"GET",path:"learning/piner-posts/editorial"})).status).toBe(404);
 expect((await executeBoAccessPasswordSession(e,list,founder.token)).status).not.toBe(200);
 expect((await executeBoAccessPasswordSession(e,decision,founder.token)).status).not.toBe(200);
 expect((await executeHoEditorialPasswordSession({...e,APP_ENV:"production"},list,founder.token)).status).toBe(404);
 const count=()=>db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action IN ('piner.post.returned','piner.post.published','piner.post.hidden','piner.post.republished')").first<{n:number}>();
 expect(await count()).toEqual({n:0});
 await auth.revoke(founder.token);
 expect((await ho(list)).status).toBe(401);
 expect((await ho(decision)).status).toBe(401);
 expect(await count()).toEqual({n:0});
},120_000);
