import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createPersonViewTargetComposition} from "../src/transport/support/person-view-target-composition";
import type {PersonViewBoundSessionControl} from "../src/modules/access-control/application/person-view-bound-session-control";
const id=createCanonicalId<"person_view_session">(),secret="b".repeat(64);
const actorUserId=createCanonicalId<"access_user">(),subjectAccessUserId=createCanonicalId<"access_user">(),personId=createCanonicalId<"person">(),staffId=createCanonicalId<"staff_member">();
const origin="https://support.example.invalid",ctx=createRequestContext("development");
const cookie="__Host-pino-person-view="+id+"."+secret;
function fixture(){
  const authority={sessionId:id,actorUserId,expiresAt:"2026-11-29T11:00:00.000Z",target:{selection:{surface:"TOS" as const,actorKind:"STAFF" as const,actorId:staffId,personId,centerId:null},readScope:{kind:"TOS_SELF_PROFILE" as const},subjectAccessUserId}};
  const requireRead=vi.fn<PersonViewBoundSessionControl["requireRead"]>().mockResolvedValue(authority);
  const control={requireRead,activate:vi.fn<PersonViewBoundSessionControl["activate"]>(),exit:vi.fn<PersonViewBoundSessionControl["exit"]>()};
  const all=vi.fn().mockResolvedValue({results:[{id:staffId,display_label:"Synthetic staff",status:"active",department:null,role_label:null}]});
  const bind=vi.fn().mockReturnValue({all}),prepare=vi.fn().mockReturnValue({bind});
  const db={prepare} as unknown as D1Database;
  const request=(path:string)=>new Request(origin+path,{headers:{cookie,"sec-fetch-site":"same-origin"}});
  return {authority,control,all,bind,prepare,db,request};
}
describe("target composition",()=>{
  it("maps exact TOS operation to real scoped adapter and only broad projection",async()=>{
    const f=fixture(),handle=createPersonViewTargetComposition({origin,surface:"TOS"},{db:f.db,control:f.control});
    const r=await handle(f.request("/support/view/profile"),ctx);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({data:{id:staffId,displayLabel:"Synthetic staff",status:"active",department:null,roleLabel:null}});
    expect(f.bind).toHaveBeenCalledTimes(2);expect(f.bind).toHaveBeenCalledWith(staffId);
    expect(f.control.requireRead).toHaveBeenCalledWith(ctx,"TOS",id,secret,"TOS_SELF_PROFILE");
    expect(r.headers.get("cache-control")).toContain("no-store");
  });
  it("rejects wrong surface, arbitrary query and later authority loss without releasing data",async()=>{
    const f=fixture(),handle=createPersonViewTargetComposition({origin,surface:"TOS"},{db:f.db,control:f.control});
    expect((await handle(f.request("/support/view/directory"),ctx)).status).toBe(403);
    expect((await handle(f.request("/support/view/profile?personId="+personId),ctx)).status).toBe(403);
    expect(f.prepare).not.toHaveBeenCalled();
    f.control.requireRead.mockResolvedValueOnce(f.authority).mockResolvedValueOnce(f.authority).mockRejectedValue(new Error("Revoked"));
    const denied=await handle(f.request("/support/view/profile"),ctx);
    expect(denied.status).toBe(403);expect(await denied.text()).not.toContain("Synthetic staff");
  });
  it("does not fall back to ordinary reader when Piner storage is not configured",async()=>{
    const f=fixture(),handle=createPersonViewTargetComposition({origin,surface:"PINER"},{db:f.db,control:f.control});
    expect((await handle(f.request("/support/view/portfolio?kind=list&limit=1"),ctx)).status).toBe(403);
    expect(f.prepare).not.toHaveBeenCalled();
  });
});
