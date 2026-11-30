import {describe,it,expect,vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {beginTargetLifecycle} from "../src/transport/support/person-view-target-lifecycle";
const hoOrigin="https://ho.example.invalid",targetOrigin="https://bo-support.example.invalid",surface="BO" as const;
const opener={},other={};
const config={hoOrigin,targetOrigin,surface};
const now=()=>Date.parse("2026-11-29T11:00:00.000Z");
const sessionId=createCanonicalId<"person_view_session">(),launch="a".repeat(64),expiresAt="2026-11-29T11:15:00.000Z";
type Event=Parameters<Parameters<typeof beginTargetLifecycle>[1]["listen"]>[0] extends (event:infer E)=>void?E:never;
function fixture(){
  let receive:(event:Event)=>void=()=>{},expire=()=>{};
  const cleanup=vi.fn(),clear=vi.fn(),detachOpener=vi.fn(()=>true),complete=vi.fn();
  const send=vi.fn<Parameters<typeof beginTargetLifecycle>[1]["send"]>(),fetch=vi.fn().mockResolvedValue(new Response(null,{status:204}));
  const ports={href:targetOrigin+"/support/view/launch",opener,send,fetch,detachOpener,
    listen:(fn:(event:Event)=>void)=>{receive=fn;return cleanup;},
    schedule:(fn:()=>void,ms:number)=>{expect(ms).toBe(30000);expire=fn;return clear;}};
  const start=()=>beginTargetLifecycle(config,ports,complete,now);
  const message=()=>{const nonce=send.mock.calls[0]?.[1].nonce;if(typeof nonce!=="string")throw new Error("Missing ready nonce");return {type:"PINO_VIEW_LAUNCH",nonce,surface,sessionId,launch,expiresAt};};
  return {ports,start,send,fetch,detachOpener,complete,cleanup,clear,message,
    receive:(event:Event)=>receive(event),expire:()=>expire()};
}
describe("isolated target browser lifecycle",()=>{
  it("detaches opener before a single same-origin activation and removes listener",async()=>{
    const f=fixture();f.start();
    const data=f.message();f.receive({origin:hoOrigin,source:opener,data});
    f.receive({origin:hoOrigin,source:opener,data});
    await vi.waitFor(()=>expect(f.complete).toHaveBeenCalledWith("ACTIVE"));
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.detachOpener.mock.invocationCallOrder[0]).toBeLessThan(f.fetch.mock.invocationCallOrder[0]!);
    expect(f.fetch).toHaveBeenCalledWith(targetOrigin+"/support/view/activate",expect.objectContaining({
      method:"POST",mode:"same-origin",credentials:"same-origin",redirect:"error",cache:"no-store",
      body:JSON.stringify({sessionId,launch}),headers:{"content-type":"application/json","x-pino-person-view":"1"},
    }));
    expect(f.cleanup).toHaveBeenCalled();expect(f.clear).toHaveBeenCalled();
  });
  it("ignores foreign windows/origins and cancels on timeout without activation",()=>{
    const f=fixture();f.start();const data=f.message();
    f.receive({origin:hoOrigin,source:other,data});
    f.receive({origin:targetOrigin,source:opener,data});
    f.expire();f.receive({origin:hoOrigin,source:opener,data});
    expect(f.fetch).not.toHaveBeenCalled();expect(f.complete).toHaveBeenCalledExactlyOnceWith("CANCELLED");
  });
  it("fails closed if opener cannot detach or activation is denied",async()=>{
    const f=fixture();f.detachOpener.mockReturnValue(false);f.start();
    f.receive({origin:hoOrigin,source:opener,data:f.message()});
    expect(f.complete).toHaveBeenCalledExactlyOnceWith("DENIED");expect(f.fetch).not.toHaveBeenCalled();
    const g=fixture();g.fetch.mockResolvedValue(new Response(null,{status:403}));g.start();
    g.receive({origin:hoOrigin,source:opener,data:g.message()});
    await vi.waitFor(()=>expect(g.complete).toHaveBeenCalledExactlyOnceWith("DENIED"));
  });
  it("rejects URL tokens and missing opener before any handshake",()=>{
    const f=fixture();f.ports.href+="?launch="+launch;f.start();
    expect(f.send).not.toHaveBeenCalled();expect(f.complete).toHaveBeenCalledExactlyOnceWith("DENIED");
  });
});
