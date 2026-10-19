import {describe,it,expect} from "vitest";
import {PinoriaTvReplayOutbox} from "../src/modules/pinoria/application/pinoria-tv-replay-outbox";
describe("PAP-665 authenticated runtime replay delivery read",()=>{
  it("binds exact center, display and session and returns only instruction metadata",async()=>{
    let sql="",bindings:unknown[]=[];
    const db={prepare:(query:string)=>{sql=query;return {bind:(...args:unknown[])=>{bindings=args;return {first:async()=>({id:"command",center_id:"center",display_id:"display",session_id:"session",presentation_id:"presentation",command_revision:8})};}};}} as unknown as D1Database;
    const result=await new PinoriaTvReplayOutbox(db).pendingForRuntime("center","display","session");
    expect(bindings).toEqual(["center","display","session"]);
    expect(sql).toContain("s.status='ACTIVE'");
    expect(sql).toContain("p.completed_at IS NULL");
    expect(sql).toContain("d.scope_id=r.center_id");
    expect(result).toEqual({id:"command",centerId:"center",displayId:"display",sessionId:"session",presentationId:"presentation",revision:8});
  });
  it("fails closed without authenticated session scope",async()=>{
    const db={prepare:()=>{throw new Error("must not query")}} as unknown as D1Database;
    expect(await new PinoriaTvReplayOutbox(db).pendingForRuntime("center","display","")).toBeNull();
  });
});
