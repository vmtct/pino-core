import {describe,expect,it} from "vitest";
import {PinoriaTvPresentationService} from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

describe("PAP-665 internal operator close CAS",()=>{
  for(const kind of ["EGG_HATCH","WISH_REVEAL"] as const){
    it("rejects "+kind+" lost-update race without reporting successful close",async()=>{
      const center=createCanonicalId<"center">();
      const presentationId=createCanonicalId<"pinoria_tv_presentation_event">();
      const claimedAt="2026-10-19T05:00:00.000Z";
      const row={id:presentationId,center_id:center,event_kind:kind,
        payload_json:JSON.stringify({kind,projection:{snapshot:"original"}}),
        claimed_at:claimedAt,completed_at:null};
      const sql:string[]=[],bindings:unknown[][]=[];
      let read=0,batchCount=0;
      const db={
        prepare:(statement:string)=>{
          sql.push(statement);
          return{bind:(...values:unknown[])=>{
            bindings.push(values);
            return{first:()=>Promise.resolve(++read<=2?row:null)};
          }};
        },
        batch:(statements:D1PreparedStatement[])=>{
          batchCount++;
          expect(statements).toHaveLength(kind==="WISH_REVEAL"?2:1);
          return Promise.resolve(statements.map(()=>({meta:{changes:0}})));
        },
      } as unknown as D1Database;
      const service=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T05:01:00.000Z"));
      await expect(service.closeActiveWithClaimToken(center,presentationId,claimedAt)).rejects.toMatchObject({httpStatus:409});
      expect(batchCount).toBe(1);
      expect(sql.some(query=>query.includes("claimed_at=? AND completed_at IS NULL"))).toBe(true);
      expect(bindings.some(values=>values.includes(center)&&values.includes(claimedAt))).toBe(true);
      expect(sql.filter(query=>query.includes("UPDATE pinoria_wish_outbox_events"))).toHaveLength(kind==="WISH_REVEAL"?1:0);
      const tvUpdate=sql.find(query=>query.includes("UPDATE pinoria_tv_presentation_events"));
      expect(tvUpdate?.includes("EXISTS (SELECT 1 FROM pinoria_wish_outbox_events")).toBe(kind==="WISH_REVEAL");
    });
  }
});