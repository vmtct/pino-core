// PAP-1768 — Parent Center multi-select F2 GET transport (Epic PAP-1384).
// Cloudflare local D1: no Staging registry/grant/Production mutations.
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchParentCenterMembershipTransport} from "../src/transport/bo/parent-center-membership-transport";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";

type CenterId=CanonicalId<"center">;
const principal={} as AccessPrincipal,ctx=createRequestContext("development");
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,
  message:"Denied by test effective Center grant",category:"forbidden",httpStatus:403});
const at="2026-11-12T08:00:00.000Z";
const perms=["identity.parent_directory.view","student.profile.view","membership.subscription.view"] as const;
async function center(label:string){
  const id=createCanonicalId<"center">();
  await env.DB.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,label+"-"+id.slice(-8),label,at,at).run();
  return id;
}
async function parent(initialCenter:CenterId){
  const id=createCanonicalId<"parent_user">();
  await env.DB.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)")
    .bind(id,"PAP1768 F2 Read Fixture",at,at).run();
  await env.DB.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)")
    .bind(id,initialCenter,"pap1768-f2-transport-fixture",at).run();
  return id;
}
function access(scopes:Record<string,{global:boolean;centerIds:CenterId[]}>,selected:CenterId,overrides:{
  deniedCenter?:CenterId; forbidPermission?:string; global?:boolean
}={}):AccessService{
  const selectedAllowed=(centerId:string)=>centerId!==overrides.deniedCenter &&
    Object.values(scopes).every(scope=>scope.global||scope.centerIds.includes(centerId as CenterId));
  return {
    authorizeSurface:async (_:unknown,surface:string,resource:{centerId:CenterId})=>{
      await Promise.resolve();
      if(surface!=="BO"||!selectedAllowed(resource.centerId))throw denied();
    },
    authorize:async (_:unknown,permission:string,resource:{centerId:CenterId})=>{
      await Promise.resolve();
      if(!perms.includes(permission as typeof perms[number])||
        permission===overrides.forbidPermission||!selectedAllowed(resource.centerId))throw denied();
    },
    getAuthorizedBoFeatureCenterScope:async (_:unknown,permission:string)=>{
      await Promise.resolve();
      if(!scopes[permission])throw denied();
      return scopes[permission];
    },
  } as unknown as AccessService;
}
function scopes(allowed:CenterId[]) {
  return Object.fromEntries(perms.map(key=>[key,{global:false,centerIds:allowed}]));
}
const get=(id:string,selected?:string,pathSuffix="")=>({
  method:"GET",path:"identity/parents/"+id+"/centers"+pathSuffix,
  ...(selected===undefined?{}:{resource:{centerId:selected}})
});
async function run(a:AccessService,r:BoAccessRequest){
  return dispatchParentCenterMembershipTransport(env,ctx,a,principal,r);
}
describe("PAP-1768 F2 read-only BO Parent Center projection transport",()=>{
  it("requires exact real Center grants and returns only authorized Center options, not PII",async()=>{
    const a=await center("PAP1768-SCOPED-A"),b=await center("PAP1768-SCOPED-B"),id=await parent(a);
    const s=scopes([a,b]),r=await run(access(s,a),get(id,a,"?centerId="+a));
    expect(r?.status).toBe(200);
    expect(r?.body).toEqual({data:{
      parentId:id,selectedCenterId:a,centers:[
        {centerId:a,centerName:"PAP1768-SCOPED-A",direct:true,inherited:false,selected:true},
        {centerId:b,centerName:"PAP1768-SCOPED-B",direct:false,inherited:false,selected:false},
      ]
    }});
    expect(JSON.stringify(r)).not.toMatch(/phone|contact|studentId|createdBy|linkedStudent/i);
    const count=await env.DB.prepare("SELECT count(*) AS n FROM parent_center_affiliations WHERE parent_user_id=?")
      .bind(id).first<{n:number}>();
    expect(count?.n).toBe(1); // GET has zero membership writes.
  });
  it("intersects parent, student, subscription BO grants; never reveals extra Centers",async()=>{
    const a=await center("PAP1768-ONLY-A"),b=await center("PAP1768-NEVER-B"),id=await parent(a);
    const s=scopes([a,b]);s["membership.subscription.view"]={global:false,centerIds:[a]};
    const r=await run(access(s,a),get(id,a));
    expect((r?.body as {data:{centers:{centerId:string}[]}}).data.centers.map(c=>c.centerId)).toEqual([a]);
    await expect(run(access(s,a),get(id,b))).rejects.toMatchObject({httpStatus:403});
  });
  it("denies missing, foreign, malformed selected Center and unknown/invisible Parent",async()=>{
    const a=await center("PAP1768-VALID"),b=await center("PAP1768-DENIED"),id=await parent(a);
    const s=scopes([a]),granted=access(s,a);
    const unrelated=createCanonicalId<"parent_user">();
    await expect(run(granted,get(id))).rejects.toMatchObject({httpStatus:400});
    await expect(run(granted,get(id,b))).rejects.toMatchObject({httpStatus:403});
    await expect(run(granted,get(id,"not-a-uuid"))).rejects.toMatchObject({httpStatus:400});
    await expect(run(granted,get(unrelated,a))).rejects.toMatchObject({httpStatus:404});
    await expect(run(granted,get(id,a,"?other=1"))).rejects.toMatchObject({httpStatus:400});
    await expect(run(granted,get(id,a,"?centerId="+a+"&centerId="+a))).rejects.toMatchObject({httpStatus:400});
    await expect(run(granted,get(id,a,"?centerId="+b))).rejects.toMatchObject({httpStatus:400});
    await expect(run(granted,{...get(id,a),body:{centerIds:[b]}})).rejects.toMatchObject({httpStatus:400});
    await expect(run(access(s,a,{forbidPermission:"identity.parent_directory.view"}),get(id,a)))
      .rejects.toMatchObject({httpStatus:403});
  });
  it("does not expose an active Parent visible only in a different granted Center",async()=>{
    const a=await center("PAP1768-FOREIGN-A"),b=await center("PAP1768-FOREIGN-B"),id=await parent(a);
    await expect(run(access(scopes([a,b]),b),get(id,b))).rejects.toMatchObject({httpStatus:404});
  });
});