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

describe("PAP-665 runtime replay ACK",()=>{
  it("requires exact command and authenticated session fields for CAS",async()=>{
    let query="",args:unknown[]=[];
    const db={prepare:(sql:string)=>{query=sql;return {bind:(...values:unknown[])=>{args=values;return {run:async()=>({meta:{changes:1}})};}};}} as unknown as D1Database;
    expect(await new PinoriaTvReplayOutbox(db).acknowledgeForRuntime("center","display","session","command",8)).toBe(true);
    expect(query).toContain("resolution='PENDING'");
    expect(query).toContain("p.completed_at IS NULL");
    expect(query).toContain("s.status='ACTIVE'");
    expect(args.slice(1,6)).toEqual(["command","center","display","session",8 ]);
    expect(args[0]).toBe(args[6]);
  });
  it("fails closed on malformed revisions and lost CAS",async()=>{
    const noQuery={prepare:()=>{throw new Error("never query")}} as unknown as D1Database;
    expect(await new PinoriaTvReplayOutbox(noQuery).acknowledgeForRuntime("center","display","session","command",0)).toBe(false);
    const lost={prepare:()=>({bind:()=>({run:async()=>({meta:{changes:0}})})})} as unknown as D1Database;
    expect(await new PinoriaTvReplayOutbox(lost).acknowledgeForRuntime("center","display","session","command",3)).toBe(false);
  });
});
describe("PAP-665 prepared replay command CAS",()=>{
  it("prepares an active unique-device/session/presentation fenced write without executing it",()=>{
    let sql="",bindings:unknown[]=[];
    const db={prepare:(q:string)=>{sql=q;return{bind:(...values:unknown[])=>{bindings=values;return {sql:q};}};}} as unknown as D1Database;
    const result=new PinoriaTvReplayOutbox(db).prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),"2026-10-19T13:53:00.000Z");
    expect(result.commandId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sql).toContain("INSERT INTO pinoria_tv_replay_commands");
    expect(sql).toContain("s.last_seen_at>=?");
    expect(sql).toContain("device.status='ACTIVE'");
    expect(sql).toContain("p.completed_at IS NULL");
    expect(sql).toContain("pending.resolution='PENDING'");
    expect(sql).toContain("COALESCE(MAX(r.command_revision),0)+1");
    expect(bindings.slice(4,8)).toEqual(["presentation","session","display","center"]);
  });
  it("rejects malformed idempotency and clock evidence before preparing",()=>{
    const db={prepare:()=>{throw Error("unexpected query")}} as unknown as D1Database;
    const outbox=new PinoriaTvReplayOutbox(db);
    expect(()=>outbox.prepareDispatch("c","d","s","p","bad","b".repeat(64),"2026-10-19T13:53:00Z")).toThrow();
    expect(()=>outbox.prepareDispatch("c","d","s","p","a".repeat(64),"b".repeat(64),"invalid")).toThrow();
  });
});