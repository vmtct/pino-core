import {describe,it,expect,vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {beginHoLifecycle} from "../src/transport/support/person-view-ho-lifecycle";
const hoOrigin="https://ho.example.invalid",targets={BO:"https://bo-support.example.invalid",TOS:"https://tos-support.example.invalid",PINER:"https://piner-support.example.invalid"};
const popup={},foreign={},surface="BO" as const,nonce="a".repeat(64);
const personId=createCanonicalId<"person">(),actorId=createCanonicalId<"staff_member">(),centerId=createCanonicalId<"center">();
const selection={personId,actorId,actorKind:"MANAGER",surface,centerId};
const input={selection,password:"Synthetic only",reason:"Synthetic support"};
const issued={sessionId:createCanonicalId<"person_view_session">(),launch:"b".repeat(64),surface,expiresAt:"2026-11-29T11:15:00.000Z",targetOrigin:targets.BO,targetPath:"/support/view/launch"};
const now=()=>Date.parse("2026-11-29T11:00:00.000Z");
type Ports=Parameters<typeof beginHoLifecycle>[2];
type Event=Parameters<Parameters<Ports["listen"]>[0]>[0];
function fixture(){
  let receive:(event:Event)=>void=()=>{},expire=()=>{};
  const cleanup=vi.fn(),clear=vi.fn(),complete=vi.fn(),send=vi.fn<Ports["send"]>();
  const openOwnedBlank=vi.fn<Ports["openOwnedBlank"]>().mockReturnValue(popup),navigateOwned=vi.fn<Ports["navigateOwned"]>(),closeOwned=vi.fn<Ports["closeOwned"]>();
  const fetch=vi.fn<Ports["fetch"]>().mockResolvedValue(Response.json({data:issued}));
  const ports={origin:hoOrigin,openOwnedBlank,navigateOwned,closeOwned,send,fetch,
    listen:vi.fn((callback:(event:Event)=>void)=>{receive=callback;return cleanup;}),
    schedule:(callback:()=>void,ms:number)=>{expect(ms).toBe(30000);expire=callback;return clear;}};
  const start=()=>beginHoLifecycle({hoOrigin,targets},input,ports,complete,now);
  const ready={origin:targets.BO,source:popup,data:{type:"PINO_VIEW_READY",nonce,surface}};
  return {ports,start,ready,receive:(event:Event)=>receive(event),expire:()=>expire(),complete,cleanup,clear};
}
describe("HO browser lifecycle",()=>{
  it("opens owned blank synchronously and pins listener before fixed navigation; delivers only once",async()=>{
    const f=fixture();f.start();
    expect(f.ports.openOwnedBlank).toHaveBeenCalledExactlyOnceWith();
    expect(f.ports.listen.mock.invocationCallOrder[0]).toBeLessThan(f.ports.navigateOwned.mock.invocationCallOrder[0]!);
    expect(f.ports.navigateOwned).toHaveBeenCalledExactlyOnceWith(popup,targets.BO+"/support/view/launch");
    f.receive({...f.ready,source:foreign});f.receive({...f.ready,origin:targets.TOS});f.receive(f.ready);f.receive(f.ready);
    await vi.waitFor(()=>expect(f.complete).toHaveBeenCalledExactlyOnceWith("HANDOFF_SENT"));
    expect(f.ports.send).toHaveBeenCalledExactlyOnceWith(popup,{type:"PINO_VIEW_LAUNCH",nonce,sessionId:issued.sessionId,launch:issued.launch,expiresAt:issued.expiresAt,surface},targets.BO);
    expect(f.ports.fetch).toHaveBeenCalledExactlyOnceWith(hoOrigin+"/support/persons/"+personId+"/issue",expect.objectContaining({method:"POST",credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",body:JSON.stringify(input)}));
    expect(f.ports.closeOwned).not.toHaveBeenCalled();expect(f.cleanup).toHaveBeenCalled();expect(f.clear).toHaveBeenCalled();
  });
  it("does not send until ready and cancels only owned popup",async()=>{
    const f=fixture();f.start();
    await vi.waitFor(()=>expect(f.ports.fetch).toHaveBeenCalledTimes(1));
    expect(f.ports.send).not.toHaveBeenCalled();f.expire();f.receive(f.ready);
    expect(f.complete).toHaveBeenCalledExactlyOnceWith("CANCELLED");expect(f.ports.closeOwned).toHaveBeenCalledExactlyOnceWith(popup);expect(f.ports.send).not.toHaveBeenCalled();
  });
  it("denies bad issued origin and popup block",async()=>{
    const f=fixture();f.ports.fetch.mockResolvedValueOnce(Response.json({data:{...issued,targetOrigin:targets.TOS}}));f.start();f.receive(f.ready);
    await vi.waitFor(()=>expect(f.complete).toHaveBeenCalledExactlyOnceWith("DENIED"));
    expect(f.ports.send).not.toHaveBeenCalled();expect(f.ports.closeOwned).toHaveBeenCalledExactlyOnceWith(popup);
    const g=fixture();g.ports.openOwnedBlank.mockReturnValue(null);g.start();
    expect(g.complete).toHaveBeenCalledExactlyOnceWith("DENIED");expect(g.ports.fetch).not.toHaveBeenCalled();
  });
});
