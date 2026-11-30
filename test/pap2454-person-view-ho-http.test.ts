import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createPersonViewHoHttp} from "../src/transport/support/person-view-ho-http";
import type {PersonViewBoundSessionIssuer} from "../src/modules/access-control/application/person-view-bound-session-issuer";
const personId=createCanonicalId<"person">(),actorId=createCanonicalId<"staff_member">(),id=createCanonicalId<"person_view_session">();
const ho="https://ho.example.invalid",targets={BO:"https://bo-support.example.invalid",TOS:"https://tos-support.example.invalid",PINER:"https://piner-support.example.invalid"};
const selection={personId,actorId,actorKind:"STAFF",surface:"TOS",centerId:null},password="Synthetic-test-only",reason="Synthetic support";
const body={selection,password,reason},token="a".repeat(43),launch="b".repeat(64),expiresAt="2026-11-29T11:15:00.000Z",now=new Date("2026-11-29T11:00:00.000Z");
const ctx=createRequestContext("development"),path="/support/persons/"+personId+"/issue";
function fixture(){
  const issue=vi.fn<PersonViewBoundSessionIssuer["issue"]>().mockResolvedValue({sessionId:id,launch,expiresAt,surface:"TOS"});
  const session=vi.fn().mockResolvedValue(token);
  return {issue,session,handle:createPersonViewHoHttp({origin:ho,targets},{issue},session,()=>now)};
}
function req(data:unknown=body,extra:Record<string,string>={},url=ho+path,method="POST"){
  return new Request(url,{method,headers:{origin:ho,"sec-fetch-site":"same-origin","x-pino-person-view":"1","content-type":"application/json",...extra},body:method==="POST"?JSON.stringify(data):null});
}
describe("isolated HO issue boundary",()=>{
  it("binds exact Person, returns one-use credential only to trusted HO client",async()=>{
    const f=fixture(),r=await f.handle(req(),ctx);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({data:{sessionId:id,launch,expiresAt,surface:"TOS",targetOrigin:targets.TOS,targetPath:"/support/view/launch"}});
    expect(f.issue).toHaveBeenCalledWith(ctx,token,{selection,password,reason});
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("set-cookie")).toBeNull();expect(r.headers.get("location")).toBeNull();
  });
  it("denies wrong origin, method, query, path, CSRF, session override and extra input",async()=>{
    const f=fixture();
    for(const request of [
      req(body,{origin:targets.TOS}),req(body,{"sec-fetch-site":"cross-site"}),req(body,{"x-pino-person-view":""}),
      req(body,{authorization:"Bearer "+token}),req(body,{},ho+path+"?token="+token),
      req(body,{},ho+"/support/persons/"+createCanonicalId()+"/issue"),req(body,{},ho+path,"GET"),
      req({...body,founderSession:token}),req({...body,targetOrigin:"https://evil.invalid"}),req({...body,password:"x".repeat(4096)}),
    ])expect((await f.handle(request,ctx)).status).toBeGreaterThanOrEqual(400);
    expect(f.issue).not.toHaveBeenCalled();
  });
  it("fails closed without ordinary HO session or on mismatched issuance",async()=>{
    const f=fixture();f.session.mockResolvedValueOnce(null);
    expect((await f.handle(req(),ctx)).status).toBe(403);expect(f.issue).not.toHaveBeenCalled();
    f.issue.mockResolvedValueOnce({sessionId:id,launch,expiresAt,surface:"BO"});
    const r=await f.handle(req(),ctx);expect(r.status).toBe(403);expect(await r.text()).not.toContain(launch);
  });
  it("rejects same-origin target aliases and non-HTTPS configuration",()=>{
    const f=fixture();
    expect(()=>createPersonViewHoHttp({origin:ho,targets:{...targets,BO:ho}},{issue:f.issue},f.session)).toThrow();
    expect(()=>createPersonViewHoHttp({origin:ho,targets:{...targets,BO:targets.TOS}},{issue:f.issue},f.session)).toThrow();
    expect(()=>createPersonViewHoHttp({origin:ho,targets:{...targets,BO:"http://bo.invalid"}},{issue:f.issue},f.session)).toThrow();
  });
});
