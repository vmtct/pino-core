import {describe,expect,it} from "vitest";
import {canDispatchReplayToSession} from "../src/modules/pinoria/application/pinoria-tv-replay-session-fence";
const ready={requestedSessionId:"session-a",presentationId:"presentation-a",activePresentationId:"presentation-a",target:{sessionId:"session-a",deviceId:"device-a"}};
describe("PAP-665 replay runtime admission",()=>{
  it("accepts exact active, uniquely addressable device session",()=>{
    expect(canDispatchReplayToSession(ready)).toBe(true);
  });
  it("rejects anonymous, missing, replaced sessions and inactive presentations",()=>{
    for(const bad of [
      {...ready,target:null},
      {...ready,target:{sessionId:"session-a",deviceId:null}},
      {...ready,target:{sessionId:"session-b",deviceId:"device-a"}},
      {...ready,requestedSessionId:""},
      {...ready,activePresentationId:null},
      {...ready,activePresentationId:"presentation-b"},
    ])expect(canDispatchReplayToSession(bad)).toBe(false);
  });
});
