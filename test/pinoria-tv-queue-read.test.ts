import {describe, expect, it} from "vitest";
import {PinoriaTvPresentationService} from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

describe("PAP-665 operator queue read is side-effect free",()=>{
  it("returns active immutable snapshot and only queued metadata",async()=>{
    const sql:string[]=[];
    const active={id:"active-id",center_id:"center-id",event_kind:"EGG_HATCH",payload_json:JSON.stringify({kind:"EGG_HATCH",projection:{secret:"claimed-only"}}),claimed_at:"2026-10-19T01:00:00Z",completed_at:null};
    const db={
      prepare:(query:string)=>{
        sql.push(query);
        return {bind:()=>({
          first:async()=>active,
          all:async()=>({results:[{id:"queued-id",event_kind:"WISH_REVEAL"}]}),
        })};
      },
    } as unknown as D1Database;
    const service=new PinoriaTvPresentationService(db);
    const view=await service.inspect(createCanonicalId<"center">("00000000-0000-4000-8000-000000000001"));
    expect(view.current).toMatchObject({id:"active-id",projection:{secret:"claimed-only"}});
    expect(view.queued).toEqual([{id:"queued-id",kind:"WISH_REVEAL"}]);
    expect(sql).toHaveLength(2);
    expect(sql.every((query)=>query.trimStart().startsWith("SELECT"))).toBe(true);
    expect(sql[1]).toContain("LIMIT 50");
  });
  it("returns empty current/queue without touching completed presentations",async()=>{
    const db={prepare:()=>({bind:()=>({first:async()=>null,all:async()=>({results:[]})})})} as unknown as D1Database;
    const view=await new PinoriaTvPresentationService(db).inspect(createCanonicalId<"center">("00000000-0000-4000-8000-000000000001"));
    expect(view).toEqual({current:null,queued:[]});
  });
});