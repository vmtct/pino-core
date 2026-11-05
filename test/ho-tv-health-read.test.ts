/** PAP-1416 / PNR-TV: Core Founder-only read plane and fail-closed Center truth. */
import {describe,it,expect} from "vitest";
import {env} from "cloudflare:test";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchFounderTvHealthRead} from "../src/transport/founder/founder-tv-health-read";

const c1=createCanonicalId<"center">(),c2=createCanonicalId<"center">();
const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,
  externalProvider:"local_password",externalSubject:"pap1416",email:"qa@example.invalid"};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Denied",
  category:"forbidden",httpStatus:403});

function fixture(){
  let founderAllowed=true,permissionAllowed=true;
  const sqls:string[]=[];const calls:unknown[][]=[];
  const records={
    display_definitions:[
      {id:createCanonicalId<"display_definition">(),display_key:"tv-ct",display_name:"TV CT",
        description:"Ambient",runtime_type:"PINORIA_HOUSE",scope_type:"CENTER",scope_id:c1,
        orientation:"LANDSCAPE",target_aspect_ratio:"16:9",definition_version:1,status:"ACTIVE",center_name:"Cần Thơ"},
      {id:createCanonicalId<"display_definition">(),display_key:"tv-other",display_name:"TV Other",
        description:null,runtime_type:"PINORIA_HOUSE",scope_type:"CENTER",scope_id:c2,
        orientation:"LANDSCAPE",target_aspect_ratio:"16:9",definition_version:1,status:"ACTIVE",center_name:"Other"},
    ],
    display_devices:[
      {id:createCanonicalId<"display_device">(),device_key:"tv-ct",display_name:"TV CT",
        center_id:c1,status:"ACTIVE",default_display_id:null,last_seen_at:null,actual_orientation:null,
        viewport_width:null,viewport_height:null,center_name:"Cần Thơ",default_display_name:null,
        metadata_json:'{"accessToken":"DO_NOT_LEAK"}'},
    ],
    display_runtime_sessions:[] as Record<string,unknown>[],
  };
  const db={prepare:(sql:string)=>{
    sqls.push(sql);
    const key=(Object.keys(records) as Array<keyof typeof records>).find(k=>sql.includes("FROM "+k));
    const rows=key?records[key]:[];
    return {all:()=>Promise.resolve({results:rows}),bind:()=>({all:()=>Promise.resolve({results:rows})})};
  }} as unknown as D1Database;
  const access={
    authorizeFounderHo:()=>{calls.push(["founder"]);return founderAllowed?Promise.resolve():Promise.reject(denied());},
    authorize:(_:unknown,key:string,scope:unknown)=>{calls.push(["permission",key,scope]);
      return !permissionAllowed || (scope as {centerId?:string}).centerId===c2
        ? Promise.reject(denied()):Promise.resolve();},
  };
  const run=(kind:string,body:unknown={},method="GET")=>
    dispatchFounderTvHealthRead(env,{method,path:"pinoria/tv-health/"+kind,body},principal,access,db);
  return {run,db,sqls,calls,records,denyFounder:()=>{founderAllowed=false},
    denyPermission:()=>{permissionAllowed=false}};
}

describe("PAP-1416 Founder TV read-only directory and health",()=>{
  it("uses exact namespaced routes and never reuses BO or wildcard dispatch",async()=>{
    const h=fixture();
    expect(await dispatchFounderTvHealthRead(env,{method:"GET",path:"tv/devices"},principal,
      {authorizeFounderHo:async()=>{},authorize:async()=>{}},h.db)).toBeNull();
    for(const path of ["pinoria/tv-health/devices/extra","pinoria/tv-health/%64evices",
      "/pinoria/tv-health/displays","pinoria/tv-health/displays?x=1"]){
      expect(await dispatchFounderTvHealthRead(env,{method:"GET",path},principal,
        {authorizeFounderHo:async()=>{},authorize:async()=>{}},h.db)).toBeNull();
    }
    expect(h.sqls).toHaveLength(0);
  });
  it("blocks non-Founder and write methods before any data lookup",async()=>{
    const h=fixture();h.denyFounder();
    await expect(h.run("displays")).rejects.toMatchObject({httpStatus:403});
    expect(h.sqls).toHaveLength(0);
    const x=fixture();
    for(const method of ["POST","PUT","DELETE","PATCH"])
      await expect(x.run("operator-health",{centerId:c1},method)).rejects.toMatchObject({httpStatus:405});
    expect(x.sqls).toHaveLength(0);
  });
  it("rejects injected query/invalid Center before database query",async()=>{
    const h=fixture();
    for(const [kind,body] of [["displays",{centerId:c1}],["devices",{debug:true}],
      ["operator-health",{}],["operator-health",{centerId:"wrong"}],
      ["operator-health",{centerId:c1,extra:true}],["operator-health",[]]] as const)
      await expect(h.run(kind,body)).rejects.toMatchObject({httpStatus:400});
    expect(h.sqls).toHaveLength(0);
  });
  it("filters each resource by Core tv.view, with no implicit display creation",async()=>{
    const h=fixture();const response=await h.run("displays");
    expect(response?.status).toBe(200);
    expect((response?.body as {data:unknown[]}).data).toHaveLength(1);
    expect(h.calls).toContainEqual(["permission","tv.view",{centerId:c1}]);
    expect(h.calls).toContainEqual(["permission","tv.view",{centerId:c2}]);
    expect(h.sqls.every(s=>/^\s*SELECT/i.test(s))).toBe(true);
    const disallowed=fixture();disallowed.denyPermission();
    expect((await disallowed.run("displays"))?.body).toEqual({data:[]});
  });
  it("devices expose only safe fields, never raw metadata or a credential",async()=>{
    const h=fixture();const response=await h.run("devices");
    const str=JSON.stringify(response?.body);
    expect((response?.body as {data:unknown[]}).data).toHaveLength(1);
    expect(str).not.toContain("DO_NOT_LEAK");
    expect(str).not.toContain("metadata");
    expect(h.sqls.every(s=>/^\s*SELECT/i.test(s))).toBe(true);
  });
  it("requires exact Center authorization for operator health, never fake ACK",async()=>{
    const h=fixture();await expect(h.run("operator-health",{centerId:c2}))
      .rejects.toMatchObject({httpStatus:403});
    expect(h.sqls).toHaveLength(0);
    const response=await h.run("operator-health",{centerId:c1});
    expect(response?.status).toBe(200);
    expect(response?.body).toEqual({data:{centerId:c1,deviceSessions:[]}});
    expect(h.sqls.every(s=>/^\s*SELECT/i.test(s))).toBe(true);
  });
});
