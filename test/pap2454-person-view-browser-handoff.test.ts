import {describe,it,expect,vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createHoHandoff,createTargetHandoff} from "../src/transport/support/person-view-browser-handoff";
const ho="https://ho.example.invalid",targetOrigin="https://bo-support.example.invalid",surface="BO" as const;
const hoWindow={},targetWindow={},otherWindow={};
const now=()=>Date.parse("2026-11-29T11:00:00.000Z");
const issued={sessionId:createCanonicalId<"person_view_session">(),launch:"a".repeat(64),expiresAt:"2026-11-29T11:15:00.000Z",surface,targetOrigin,targetPath:"/support/view/launch"};
function fixture(){
  const hoSend=vi.fn(),targetSend=vi.fn();
  const sender=createHoHandoff(ho,targetOrigin,surface,targetWindow,hoSend,now);
  const receiver=createTargetHandoff(ho,targetOrigin,surface,hoWindow,targetSend,now);
  expect(receiver.announce()).toBe(true);
  const ready=targetSend.mock.calls[0]![1] as Record<string,unknown>;
  return {sender,receiver,hoSend,targetSend,ready};
}
describe("isolated browser handoff message protocol",()=>{
  it("pins both source windows and exact target origins; consumes once",()=>{
    const f=fixture();
    expect(f.targetSend).toHaveBeenCalledWith(hoWindow,f.ready,ho);
    expect(f.receiver.announce()).toBe(false);
    expect(f.sender.ready({origin:targetOrigin,source:targetWindow,data:f.ready})).toBe(true);
    expect(f.sender.deliver(issued)).toBe(true);
    const message=f.hoSend.mock.calls[0]![1] as Record<string,unknown>;
    expect(f.hoSend).toHaveBeenCalledWith(targetWindow,message,targetOrigin);
    expect(f.receiver.receive({origin:ho,source:hoWindow,data:message})).toEqual({sessionId:issued.sessionId,launch:issued.launch,expiresAt:issued.expiresAt,surface});
    expect(f.sender.deliver(issued)).toBe(false);
    expect(f.receiver.receive({origin:ho,source:hoWindow,data:message})).toBeNull();
  });
  it("rejects false ready source/origin, wrong target/surface, extra fields and expiry",()=>{
    const f=fixture();
    expect(f.sender.ready({origin:targetOrigin,source:otherWindow,data:f.ready})).toBe(false);
    expect(f.sender.ready({origin:"https://evil.invalid",source:targetWindow,data:f.ready})).toBe(false);
    expect(f.sender.ready({origin:targetOrigin,source:targetWindow,data:{...f.ready,surface:"PINER"}})).toBe(false);
    expect(f.sender.ready({origin:targetOrigin,source:targetWindow,data:f.ready})).toBe(true);
    for(const value of [{...issued,targetOrigin:"https://evil.invalid"},{...issued,targetPath:"/other"},{...issued,surface:"TOS" as const},{...issued,expiresAt:"2026-11-29T10:59:59.000Z"},{...issued,ordinarySession:"synthetic"}])
      expect(f.sender.deliver(value)).toBe(false);
    expect(f.hoSend).not.toHaveBeenCalled();
  });
  it("rejects false sender, nonce, extra data and cancellation",()=>{
    const f=fixture();
    expect(f.sender.ready({origin:targetOrigin,source:targetWindow,data:f.ready})).toBe(true);
    expect(f.sender.deliver(issued)).toBe(true);
    const message=f.hoSend.mock.calls[0]![1] as Record<string,unknown>;
    for(const event of [{origin:ho,source:otherWindow,data:message},{origin:targetOrigin,source:hoWindow,data:message},{origin:ho,source:hoWindow,data:{...message,nonce:"b".repeat(64)}},{origin:ho,source:hoWindow,data:{...message,session:"unexpected"}}])
      expect(f.receiver.receive(event)).toBeNull();
    f.receiver.cancel();
    expect(f.receiver.receive({origin:ho,source:hoWindow,data:message})).toBeNull();
  });
});
