import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createPersonViewTargetHttp} from "../src/transport/support/person-view-target-http";
import {parsePersonViewReadRoute} from "../src/transport/support/person-view-read-route";
import type {PersonViewBoundSessionControl} from "../src/modules/access-control/application/person-view-bound-session-control";
const id=createCanonicalId<"person_view_session">(),launch="a".repeat(64),secret="b".repeat(64);
const origin="https://support.example.invalid",ctx=createRequestContext("development"),now=new Date("2026-11-29T10:00:00.000Z");
const cookie="__Host-pino-person-view="+id+"."+secret;
function fixture(){
  const activate=vi.fn<PersonViewBoundSessionControl["activate"]>().mockResolvedValue({sessionId:id,secret,surface:"TOS",expiresAt:"2026-11-29T10:15:00.000Z"});
  const exit=vi.fn<PersonViewBoundSessionControl["exit"]>().mockResolvedValue(undefined);
  const requireRead=vi.fn<PersonViewBoundSessionControl["requireRead"]>();
  const read=vi.fn().mockResolvedValue(Response.json({data:"synthetic"}));
  const handler=createPersonViewTargetHttp({origin,surface:"TOS"},{activate,exit,requireRead},read,()=>now);
  return {handler,activate,exit,requireRead,read};
}
function post(path:string,body?:string,extra:Record<string,string>={}){
  return new Request(origin+path,{method:"POST",headers:{origin,"sec-fetch-site":"same-origin","x-pino-person-view":"1",...(body?{"content-type":"application/json"}:{}),...extra},body:body??null});
}
describe("isolated target HTTP contract",()=>{
  it("activates through same-origin POST only, returns only dedicated hardened cookie",async()=>{
    const f=fixture(),r=await f.handler(post("/support/view/activate",JSON.stringify({sessionId:id,launch})),ctx);
    expect(r.status).toBe(204);expect(await r.text()).toBe("");
    expect(r.headers.get("set-cookie")).toBe(cookie+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=900");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(f.activate).toHaveBeenCalledWith(ctx,"TOS",id,launch);
  });
  it("denies foreign origin, missing CSRF, URL token, ordinary bearer, extra DTO, duplicate cookie and oversized body",async()=>{
    const f=fixture(),body=JSON.stringify({sessionId:id,launch});
    for(const request of [
      post("/support/view/activate",body,{origin:"https://evil.invalid"}),
      post("/support/view/activate",body,{"x-pino-person-view":""}),
      post("/support/view/activate?launch="+launch,body),
      post("/support/view/activate",body,{authorization:"Bearer ordinary"}),
      post("/support/view/activate",JSON.stringify({sessionId:id,launch,actorId:id})),
      post("/support/view/activate",body,{cookie:cookie+"; "+cookie}),
      post("/support/view/activate","x".repeat(513)),
    ])expect((await f.handler(request,ctx)).status).toBeGreaterThanOrEqual(400);
    expect(f.activate).not.toHaveBeenCalled();
  });
  it("allows scoped read and exit only, never forwards other cookie or upstream Set-Cookie",async()=>{
    const f=fixture();f.read.mockResolvedValue(new Response("ok",{headers:{"set-cookie":"ordinary=bad","content-type":"text/plain"}}));
    const r=await f.handler(new Request(origin+"/support/view/profile",{headers:{cookie:"ordinary=opaque; "+cookie,"sec-fetch-site":"same-origin"}}),ctx);
    expect(r.status).toBe(200);expect(r.headers.get("set-cookie")).toBeNull();expect(f.requireRead).toHaveBeenCalledTimes(2);
    expect((await f.handler(new Request(origin+"/support/view/directory",{headers:{cookie,"sec-fetch-site":"same-origin"}}),ctx)).status).toBe(403);
    expect((await f.handler(new Request(origin+"/support/view/profile",{headers:{cookie:cookie+"; "+cookie,"sec-fetch-site":"same-origin"}}),ctx)).status).toBe(403);
    const done=await f.handler(post("/support/view/exit",undefined,{cookie}),ctx);
    expect(done.status).toBe(204);expect(done.headers.get("set-cookie")).toContain("Max-Age=0");expect(f.exit).toHaveBeenCalledWith(ctx,"TOS",id,secret);
  });
});

describe("strict support operation routes",()=>{
  it("allows only exact immutable scoped operation shapes",()=>{
    const url=(suffix:string)=>new URL(origin+suffix);
    expect(parsePersonViewReadRoute("TOS",url("/support/view/profile"))).toEqual({kind:"profile.get_self"});
    expect(parsePersonViewReadRoute("BO",url("/support/view/directory"))).toEqual({kind:"directory.list_center"});
    const list=parsePersonViewReadRoute("PINER",url("/support/view/portfolio?kind=list&limit=10"));
    expect(list).toEqual({kind:"list",limit:10,cursor:null});
    expect(Object.isFrozen(list)).toBe(true);
    expect(parsePersonViewReadRoute("PINER",url("/support/view/portfolio?kind=detail&postId="+id))).toEqual({kind:"detail",postId:id});
    expect(parsePersonViewReadRoute("PINER",url("/support/view/portfolio?kind=media&postId="+id+"&attachmentId="+id+"&editorialVersion=2"))).toEqual({kind:"media",postId:id,attachmentId:id,editorialVersion:2});
    const cursor=parsePersonViewReadRoute("PINER",url("/support/view/portfolio?kind=list&limit=1&cursorPostId="+id+"&cursorOccurredAt=2026-11-29T10%3A00%3A00.000Z&cursorEditorialVersion=2"));
    expect(cursor).toEqual({kind:"list",limit:1,cursor:{postId:id,occurredAt:"2026-11-29T10:00:00.000Z",editorialVersion:2}});
    if(cursor?.kind!=="list")throw new Error("Missing cursor");
    expect(Object.isFrozen(cursor.cursor)).toBe(true);
  });
  it("rejects duplicate keys, target selection, malformed cursor and unlisted operations",()=>{
    for(const query of ["kind=list&limit=1&limit=2","kind=list&limit=01","kind=list&limit=11","kind=list&limit=1&studentId="+id,
      "kind=list&limit=1&program=MYTIME","kind=detail&postId="+id+"&centerId="+id,"kind=detail&postId=no",
      "kind=list&limit=1&cursorPostId="+id,"kind=media&postId="+id+"&attachmentId="+id+"&editorialVersion=1",
      "kind=media&postId="+id+"&attachmentId="+id+"&editorialVersion=9007199254740992","kind=export","kind=list&limit=1&"+ "x".repeat(1024)])
      expect(parsePersonViewReadRoute("PINER",new URL(origin+"/support/view/portfolio?"+query))).toBeNull();
    expect(parsePersonViewReadRoute("BO",new URL(origin+"/support/view/profile"))).toBeNull();
  });
  it("rejects malformed portfolio query before invoking control or data reader",async()=>{
    const f=fixture();
    const handle=createPersonViewTargetHttp({origin,surface:"PINER"},f,f.read,()=>now);
    const request=new Request(origin+"/support/view/portfolio?kind=list&limit=1&personId="+id,{headers:{cookie,"sec-fetch-site":"same-origin"}});
    expect((await handle(request,ctx)).status).toBe(400);
    expect(f.requireRead).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });
});
