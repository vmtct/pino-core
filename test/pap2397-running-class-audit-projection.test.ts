import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-10-20T00:00:00.000Z",later="2026-10-21T00:00:00.000Z";
const center=createCanonicalId<"center">(),other=createCanonicalId<"center">(),path=createCanonicalId<"path_program">(),space=createCanonicalId<"learning_space">();
const access=new AccessService(db);
let founder:AccessPrincipal;
function principal(userId:AccessPrincipal["userId"],email:string):AccessPrincipal{
 return {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+userId,email};
}
async function reader(schedule:boolean){
 const id=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id,at,at).run();
 const role=await access.createRole(createRequestContext("development"),founder,{roleKey:"audit-reader-"+id.slice(-12),displayName:"Audit reader",permissionKeys:["team.bo.access","membership.subscription.view",...(schedule?["delivery.schedule.view"]:[])]});
 await access.assignRole(createRequestContext("development"),founder,{userId:id,roleId:role,scopeType:"CENTER",scopeId:center});
 return principal(id,id+"@pino.invalid");
}
async function verified(label:string){
 const staff=createCanonicalId<"staff_member">(),actor=createCanonicalId<"access_user">(),registration=createCanonicalId<"staff_registration_request">();
 await db.batch([
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staff,label,at,at),
 db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actor,staff,at,at),
 db.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,government_id_last4,submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,consent_recorded_at,consent_version) VALUES(?,'APPROVED',?,?,?,?,?,?,?,?,?,'staff-registration-v1')").bind(registration,label,registration+"@pino.invalid","1234",at,at,founder.userId,staff,actor,at)
 ]);
 for(const side of ["front","back"])await db.prepare("INSERT INTO workforce_staff_registration_documents(id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,sha256,etag,created_at) VALUES(?,?,'government_id',?,?,'image/png',10,?,'fixture',?)").bind(createCanonicalId<"document">(),registration,side,registration+"/"+side,"a".repeat(64),at).run();
 return actor;
}
async function row(version=1){
 const id=createCanonicalId<"running_class">();
 await db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,4,'18:00','19:30','FIXED_COHORT',90,6,8,'INACTIVE',?,?,?)").bind(id,center,path,space,"Synthetic audit class",version,at,version===1?at:later).run();
 return id;
}
async function event(id:string,actor:string,update=false,payload:Record<string,unknown>={centerId:center,...(update?{beforeCenterId:center,beforeVersion:1}:{})},environment="development",outcome="succeeded"){
 await db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?,'running_class',?,?,?,?,1)").bind(createCanonicalId<"audit_event">(),update?later:at,createCanonicalId<"request">(),actor,update?"delivery.running_class_updated":"delivery.running_class_created",id,outcome,environment,JSON.stringify(payload)).run();
}
beforeAll(async()=>{
 const b=await ensureFounderBootstrap(db,createRequestContext("development"),"pap2397-founder@pino.invalid");
 await ensurePermissionRegistry(db,createRequestContext("development"));
 founder=principal(b.founderUserId,b.normalizedEmail);
 await db.batch([
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'audit-a','Audit A','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at),
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'audit-b','Audit B','Asia/Ho_Chi_Minh','active',?,?)").bind(other,at,at),
 db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'audit-path','Audit Path','ACTIVE',?,?,1)").bind(path,at,at),
 db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,'audit-room','Audit Room',6,8,'ACTIVE',1,?,?)").bind(space,center,at,at)
 ]);
});
it("projects verified names only from exact successful scoped provenance and never exposes actor IDs",async()=>{
 const a=await verified("Synthetic Creator"),b=await verified("Synthetic Modifier");
 const v1=await row(),v2=await row(2),legacy=await row(2),foreign=await row(),ambiguous=await row(),wrongEnv=await row(),failed=await row(),support=await row(),unverified=await row();
 await event(v1,a);await event(v2,a);await event(v2,b,true);
 await event(legacy,a);await event(legacy,b,true,{beforeVersion:1});
 await event(foreign,a,false,{centerId:other});
 await event(ambiguous,a);await event(ambiguous,b);
 await event(wrongEnv,a,false,{centerId:center},"staging");
 await event(failed,a,false,{centerId:center},"development","failed");
 await event(support,a,false,{centerId:center,supportSessionId:"synthetic"});
 await event(unverified,founder.userId);
 const allowed=await reader(true),restricted=await reader(false);
 const get=(p:AccessPrincipal,c=center)=>executeBoAccessAsPrincipal(env,{method:"GET",path:"delivery/bootstrap-state",resource:{centerId:c}},p);
 const result=await get(allowed);expect(result.status).toBe(200);
 const records=(result.body as {data:{runningClasses:Record<string,unknown>[]}}).data.runningClasses;
 const find=(id:string)=>records.find(r=>r.id===id);
 expect(find(v1)).toMatchObject({createdAt:at,updatedAt:at,createdByName:"Synthetic Creator",updatedByName:"Synthetic Creator"});
 expect(find(v2)).toMatchObject({createdAt:at,updatedAt:later,createdByName:"Synthetic Creator",updatedByName:"Synthetic Modifier"});
 expect(find(legacy)).toMatchObject({createdByName:"Synthetic Creator",updatedByName:null});
 for(const id of [foreign,ambiguous,wrongEnv,failed,support,unverified])expect(find(id)).toMatchObject({createdByName:null,updatedByName:null});
 expect(JSON.stringify(records)).not.toContain(a);expect(JSON.stringify(records)).not.toContain(b);
 const limited=await get(restricted);expect(limited.status).toBe(200);
 const limitedRows=(limited.body as {data:{runningClasses:Record<string,unknown>[]}}).data.runningClasses;
 expect(limitedRows.find(r=>r.id===v2)).toMatchObject({createdAt:at,updatedAt:later,createdByName:null,updatedByName:null});
 expect((await get(allowed,other)).status).toBe(403);
});
