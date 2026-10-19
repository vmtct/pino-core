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
          first:()=>Promise.reject(new Error("inspection must use transactional batch")),
          all:()=>Promise.reject(new Error("inspection must use transactional batch")),
        })};
      },
      batch:(queries:D1PreparedStatement[])=>{
        expect(queries).toHaveLength(3);
        return Promise.resolve([{results:[active]},{results:[{id:"queued-id",event_kind:"WISH_REVEAL"}]},{results:[{revision:3}]}]);
      },
    } as unknown as D1Database;
    const service=new PinoriaTvPresentationService(db);
    const view=await service.inspect(createCanonicalId<"center">());
    expect(view.current).toMatchObject({id:"active-id",projection:{secret:"claimed-only"}});
    expect(view.queued).toEqual([{id:"queued-id",kind:"WISH_REVEAL"}]);
    expect(view.hasMore).toBe(false);
    expect(sql).toHaveLength(3);
    expect(sql.every((query)=>query.trimStart().startsWith("SELECT"))).toBe(true);
    expect(sql[0]).toContain("claimed_at IS NOT NULL AND completed_at IS NULL");
    expect(sql[1]).toContain("claimed_at IS NULL AND completed_at IS NULL");
    expect(sql[1]).toContain("ORDER BY sequence");
    expect(sql[1]).toContain("LIMIT 51");
    expect(sql[1]).not.toContain("payload_json");
    expect(sql[2]).toContain(" AS revision ");
    expect(view.revision).toBe(3);
  });
  it("returns empty current/queue without touching completed presentations",async()=>{
    const db={prepare:()=>({bind:()=>({})}),batch:()=>Promise.resolve([{results:[]},{results:[]}])} as unknown as D1Database;
    const view=await new PinoriaTvPresentationService(db).inspect(createCanonicalId<"center">());
    expect(view).toEqual({current:null,queued:[],hasMore:false,revision:0});
  });

  it("signals truncation without exposing a fifty-first queued record",async()=>{
    const records=Array.from({length:51},(_,index)=>({id:`queued-${index}`,event_kind:"WISH_REVEAL"}));
    const db={prepare:()=>({bind:()=>({})}),batch:()=>Promise.resolve([{results:[]},{results:records}])} as unknown as D1Database;
    const view=await new PinoriaTvPresentationService(db).inspect(createCanonicalId<"center">());
    expect(view.queued).toHaveLength(50);
    expect(view.queued[49]?.id).toBe("queued-49");
    expect(view.hasMore).toBe(true);
  });
  it("binds the authorized center to both transactional SELECT reads",async()=>{
    const bound:string[]=[];
    const center=createCanonicalId<"center">();
    const db={prepare:(query:string)=>{
      if (!query.trimStart().startsWith("SELECT") || !query.includes("center_id=?")) throw new Error("unsafe query");
      return {bind:(id:string)=>{bound.push(id);return {
        first:()=>Promise.resolve(null),
        all:()=>Promise.resolve({results:[]}),
      };}};
    },batch:()=>Promise.resolve([{results:[]},{results:[]}])} as unknown as D1Database;
    await new PinoriaTvPresentationService(db).inspect(center);
    expect(bound).toEqual([center,center,center]);
  });});