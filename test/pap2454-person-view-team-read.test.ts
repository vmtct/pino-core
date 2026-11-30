import {describe,it,expect,vi} from "vitest";
import {createPersonViewTeamRead} from "../src/app/person-view-team-read";
import type {PersonViewSessionControl} from "../src/modules/access-control/application/person-view-session-control";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
type Authority=Awaited<ReturnType<PersonViewSessionControl["requireRead"]>>;
const id=<T extends string>(n:number)=>parseCanonicalId<T>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const staff=id<"staff_member">(3),center=id<"center">(4),person=id<"person">(5);
const base={sessionId:id<"person_view_session">(1),actorUserId:id<"access_user">(2),expiresAt:"2026-11-29T07:00:00.000Z"};
const tos:Authority={...base,target:{selection:{personId:person,actorId:staff,actorKind:"STAFF",surface:"TOS",centerId:null},readScope:{kind:"TOS_SELF_PROFILE"},subjectAccessUserId:id<"access_user">(6)}};
const bo:Authority={...base,target:{selection:{personId:person,actorId:staff,actorKind:"MANAGER",surface:"BO",centerId:center},readScope:{kind:"BO_CENTER_STAFF_DIRECTORY",centerId:center},subjectAccessUserId:id<"access_user">(6)}};
const row={id:staff,display_label:"Synthetic Staff",status:"active",department:null,role_label:"Staff",government_id:"SYNTHETIC-DO-NOT-RETURN",mobile:"SYNTHETIC"};
const self={operation:"profile.get_self"},directory={operation:"directory.list_center"};
function harness(a:Authority=tos){
  const requireCurrent=vi.fn<()=>Promise<Authority>>().mockResolvedValue(a);
  const all=vi.fn().mockResolvedValue({results:[row]});
  const bind=vi.fn<(...args:unknown[])=>{all:typeof all}>(()=>({all}));
  const prepare=vi.fn<(sql:string)=>{bind:typeof bind}>(()=>({bind}));
  return {requireCurrent,all,bind,prepare,execute:createPersonViewTeamRead({prepare} as unknown as D1Database,requireCurrent)};
}
describe("PAP-2454 unmounted Team broad support read",()=>{
  it("TOS self only, no government ID, mobile or arbitrary fields",async()=>{
    const h=harness(),res=await h.execute("GET",self);
    expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{id:staff,displayLabel:"Synthetic Staff",status:"active",department:null,roleLabel:"Staff"}});
    expect(h.bind.mock.calls).toEqual([[staff],[staff]]);
    expect(h.requireCurrent).toHaveBeenCalledTimes(3);
    expect(h.prepare.mock.calls[0]?.[0]).toContain("WHERE id=? AND status='active'");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("BO only current exact Center membership",async()=>{
    const h=harness(bo),res=await h.execute("GET",directory);
    expect(res.status).toBe(200);expect(await res.json()).toMatchObject({data:[{id:staff}]});
    expect(h.bind.mock.calls).toEqual([[center],[center]]);
    expect(h.prepare.mock.calls[0]?.[0]).toContain("m.status='ACTIVE'");
    expect(h.prepare.mock.calls[0]?.[0]).toContain("c.status='active'");
  });
  it("rejects writes, document/export requests, overrides and wrong surface",async()=>{
    const h=harness();
    expect((await h.execute("POST",self)).status).toBe(405);
    for(const op of [directory,{...self,staffId:staff},{...self,centerId:center},{operation:"documents.list_self"},{operation:"export"}])expect((await h.execute("GET",op)).status).toBe(403);
    expect(h.prepare).not.toHaveBeenCalled();
    expect((await harness(bo).execute("GET",self)).status).toBe(403);
  });
  it("denies revoked or changed scope, changed records and foreign self",async()=>{
    const h=harness();h.requireCurrent.mockResolvedValueOnce(tos).mockResolvedValue(bo);expect((await h.execute("GET",self)).status).toBe(403);
    const late=harness();late.requireCurrent.mockResolvedValueOnce(tos).mockResolvedValueOnce(tos).mockRejectedValue(new Error("revoked"));expect((await late.execute("GET",self)).status).toBe(403);
    const changed=harness(bo);changed.all.mockResolvedValueOnce({results:[row]}).mockResolvedValueOnce({results:[]});expect((await changed.execute("GET",directory)).status).toBe(403);
    const wrong=harness();wrong.all.mockResolvedValue({results:[{...row,id:id(8)}]});expect((await wrong.execute("GET",self)).status).toBe(403);
    const duplicate=harness(bo);duplicate.all.mockResolvedValue({results:[row,row]});expect((await duplicate.execute("GET",directory)).status).toBe(403);
  });
});
