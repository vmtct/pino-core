/// <reference types="vite/client" />
/** PAP-2439 / PAP-1993: isolated migrated local D1, no live ACL admission. */
import {applyD1Migrations,env} from "cloudflare:test";
import {expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {ensureFounderLocalPasswordBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {prepareStaffPasswordMaterial,prepareNewStaffPasswordCredential,StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {getPermissionDefinition} from "../src/modules/access-control/domain/permission-registry";
import {applicablePlatformsForKey} from "../src/modules/access-control/application/permission-platform-applicability";
import {executeHoChecklistPasswordSession} from "../src/transport/ho/ho-checklist-control-plane";
import {executeBoAccessPasswordSession,type BoAccessRequest} from "../src/transport/bo/bo-transport";
import {checklistPermissions as permissions} from "../src/transport/bo/checklist-configuration-transport";
import schema from "./fixtures/pap2439-checklist-configuration-schema.sql?raw";

it("separates actual Founder HO catalog and Center-only BO assignment through mounted local sessions",async()=>{
 const db=env.DB,context=createRequestContext("development"),pepper="synthetic-checklist-fixture-pepper",password="QA-Checklist-Fixture-password!",at=new Date().toISOString();
 const e={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper,CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1"} as Env;
 // The existing SQL-ready candidate is intentionally unnumbered; apply only inside this test DB.
 const queries=schema.replace(/^--.*$/gm,"").split(/(?=^CREATE )/m).map(s=>s.trim()).filter(Boolean);
 expect(queries).toHaveLength(10);
 await applyD1Migrations(db,[{name:"pap2439-checklist-configuration-test-fixture.sql",queries}]);
 const boot=await ensureFounderLocalPasswordBootstrap(db,context,"qa-checklist-founder@pino.invalid",password,pepper);
 await ensurePermissionRegistry(db,context);
 const auth=new StaffPasswordService(db,pepper),founder=await auth.login(context,{loginIdentifier:boot.normalizedEmail,password});
 const access=new AccessService(db);
 for(const [key,scope,accessKind] of [[permissions.catalogView,"GLOBAL","read"],[permissions.catalogManage,"GLOBAL","mutation"],[permissions.assignmentView,"CENTER","read"],[permissions.assignmentManage,"CENTER","mutation"]] as const){
  expect(getPermissionDefinition(key)).toMatchObject({domain:"delivery",surfaceApplicability:"BO",allowedScopes:[scope],accessKind});
  expect(applicablePlatformsForKey(key)).toBeNull();
  expect(await db.prepare("SELECT permission_key FROM access_permissions WHERE permission_key=?").bind(key).first()).toMatchObject({permission_key:key});
 }
 const center=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">(),path=createCanonicalId<"path_program">(),space=createCanonicalId<"learning_space">(),klass=createCanonicalId<"running_class">();
 await db.batch([
  ...[center,otherCenter].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"QA Checklist Center",at,at)),
  db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(path,path,"QA Checklist Path",at,at),
  db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,5,'ACTIVE',1,?,?)").bind(space,center,space,"QA Checklist Space",at,at),
  db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,3,'09:00','10:00','FIXED_COHORT',60,5,'ACTIVE',1,?,?)").bind(klass,center,path,space,"QA Checklist Class",at,at),
 ]);
 const userId=createCanonicalId<"access_user">(),email="qa-checklist-manager@pino.invalid";
 const material=await prepareStaffPasswordMaterial(email,password,pepper);
 await db.batch([db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at),prepareNewStaffPasswordCredential(db,userId,material,at)]);
 const role=await access.createRole(context,founder.principal,{roleKey:"qa-checklist-manager",displayName:"QA Checklist Manager",permissionKeys:["team.bo.access",permissions.assignmentView,permissions.assignmentManage]});
 const assignment=await access.assignRole(context,founder.principal,{userId,roleId:role,scopeType:"CENTER",scopeId:center});
 const roleRow=await db.prepare("SELECT updated_at FROM access_roles WHERE id=?").bind(role).first<{updated_at:string}>();
 expect(roleRow).toBeTruthy();
 for(const key of [permissions.catalogView,permissions.catalogManage]){
  await expect(access.createRole(context,founder.principal,{roleKey:"qa-checklist-invalid-"+createCanonicalId(),displayName:"Denied role",permissionKeys:[key]})).rejects.toThrow("HO Checklist permissions are reserved");
  await expect(access.updateRole(context,founder.principal,role,{permissionKeys:["team.bo.access",key],expectedUpdatedAt:roleRow!.updated_at})).rejects.toThrow("HO Checklist permissions are reserved");
 }
 const manager=await auth.login(context,{loginIdentifier:email,password});
 const ho=(request:BoAccessRequest,token=founder.token)=>executeHoChecklistPasswordSession(e,request,token);
 const bo=(request:BoAccessRequest,token=manager.token)=>executeBoAccessPasswordSession(e,request,token);
 const catalog={method:"GET",path:"ho/checklist"};
 const assignmentRequest={method:"GET",path:"running-classes/"+klass+"/checklist",resource:{centerId:center}};
 const create={method:"POST",path:"ho/checklist",body:{label:"Prepare learning space",mode:"CHECK",status:"PUBLISHED"},idempotencyKey:createCanonicalId()};
 expect((await ho(catalog,"invalid-synthetic-token")).status).toBe(401);
 expect((await ho(catalog,manager.token)).status).toBe(403);
 expect((await ho(create,manager.token)).status).toBe(403);
 expect((await bo(catalog,founder.token)).status).not.toBe(200);
 expect((await bo(create,founder.token)).status).not.toBe(201);
 expect((await ho(assignmentRequest)).status).toBe(404);
 expect(await ho(catalog)).toMatchObject({status:200,body:{data:[]}});
 const bridge={...e,CLASS_OPENING_CHECKLIST_MODE:"BRIDGE"} as Env;
 const hoCapabilities={method:"GET",path:"ho/checklist/capabilities"},boCapabilities={...assignmentRequest,path:assignmentRequest.path+"/capabilities"};
 const founderCapability={surface:"HO",actorId:founder.principal.userId,environment:"staging",mode:"CHECKLIST_V1",permissionKeys:[permissions.catalogView,permissions.catalogManage]};
 const managerCapability={surface:"BO",actorId:manager.principal.userId,environment:"staging",mode:"CHECKLIST_V1",permissionKeys:[permissions.assignmentView,permissions.assignmentManage],scope:{centerId:center,runningClassId:klass}};
 expect(await ho(hoCapabilities)).toMatchObject({status:200,body:{data:founderCapability}});
 expect(await executeHoChecklistPasswordSession(bridge,hoCapabilities,founder.token)).toMatchObject({status:200,body:{data:{...founderCapability,mode:"BRIDGE"}}});
 expect(await executeHoChecklistPasswordSession({...e,CLASS_OPENING_CHECKLIST_MODE:"invalid"} as Env,hoCapabilities,founder.token)).toMatchObject({status:200,body:{data:{...founderCapability,mode:"HOLD"}}});
 expect((await ho(hoCapabilities,manager.token)).status).toBe(403);
 expect((await ho({...hoCapabilities,method:"PATCH"})).status).toBe(404);
 expect((await ho({...hoCapabilities,body:{}})).status).toBe(400);
 expect(await bo(boCapabilities)).toMatchObject({status:200,body:{data:managerCapability}});
 expect((await bo({...boCapabilities,resource:{centerId:otherCenter}})).status).toBe(403);
 expect((await bo({...boCapabilities,idempotencyKey:createCanonicalId()})).status).toBe(400);
 expect((await ho(boCapabilities)).status).toBe(404);
 expect((await bo(hoCapabilities,founder.token)).status).not.toBe(200);
 expect(await executeHoChecklistPasswordSession(bridge,catalog,founder.token)).toMatchObject({status:200,body:{data:[]}});
 expect((await executeHoChecklistPasswordSession(bridge,create,founder.token)).status).toBe(409);
 expect((await executeHoChecklistPasswordSession(bridge,create,manager.token)).status).toBe(403);
 const made=await ho(create);
 expect(made).toMatchObject({status:201,body:{data:{version:1,label:"Prepare learning space"}}});
 const itemId=(made.body as {data:{itemId:string}}).data.itemId;
 expect(await ho(create)).toMatchObject({status:201,body:made.body});
 expect(await ho(catalog)).toMatchObject({status:200,body:{data:[{itemId,version:1}]}});
 expect((await bo({...assignmentRequest,resource:{centerId:otherCenter}})).status).toBe(403);
 expect(await bo(assignmentRequest)).toMatchObject({status:200,body:{data:{assignment:{version:0,itemIds:[]}}}});
 const patch={...assignmentRequest,method:"PATCH",body:{itemIds:[itemId],expectedVersion:0}};
 expect((await executeBoAccessPasswordSession(bridge,patch,manager.token)).status).toBe(409);
 expect(await bo(patch)).toMatchObject({status:200,body:{data:{version:1,itemIds:[itemId]}}});
 expect(await bo(assignmentRequest)).toMatchObject({status:200,body:{data:{assignment:{version:1,itemIds:[itemId]}}}});
 expect((await bo(patch)).status).toBe(409);
 await access.removeRoleAssignment(context,founder.principal,assignment);
 expect((await bo(assignmentRequest)).status).toBe(403);
 expect((await bo({...patch,body:{itemIds:[],expectedVersion:1}})).status).toBe(403);
 expect((await bo(boCapabilities)).status).toBe(403);
 const readRole=await access.createRole(context,founder.principal,{roleKey:"qa-checklist-reader",displayName:"QA Checklist Reader",permissionKeys:["team.bo.access",permissions.assignmentView]});
 const readAssignment=await access.assignRole(context,founder.principal,{userId,roleId:readRole,scopeType:"CENTER",scopeId:center});
 expect(await bo(boCapabilities)).toMatchObject({status:200,body:{data:{...managerCapability,permissionKeys:[permissions.assignmentView]}}});
 expect((await bo({...patch,body:{itemIds:[],expectedVersion:1}})).status).toBe(403);
 await access.removeRoleAssignment(context,founder.principal,readAssignment);
 expect((await bo(boCapabilities)).status).toBe(403);
 expect(await db.prepare("SELECT COUNT(*) n FROM delivery_running_class_checklist_revisions").first()).toEqual({n:1});
 expect((await executeHoChecklistPasswordSession({...e,APP_ENV:"production"},catalog,founder.token)).status).toBe(404);
 expect((await executeBoAccessPasswordSession({...e,APP_ENV:"production"},assignmentRequest,founder.token)).status).not.toBe(200);
 await auth.revoke(founder.token);
 expect((await ho(catalog)).status).toBe(401);
},120_000);
