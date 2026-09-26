import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { CalendarClosureOpenStudioPlanner } from "../src/modules/open-studio/application/calendar-closure-open-studio-planner";
import { CalendarClosureParticipationPlanner } from "../src/modules/participation/application/calendar-closure-participation-planner";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const context=createRequestContext("development");
const sessionId=createCanonicalId<"session">();
const actorUserId=createCanonicalId<"access_user">();
const calendarExclusionId=createCanonicalId<"calendar_exclusion">();
const at="2030-01-01T00:00:00.000Z";

describe("Calendar closure bounded D1 guards",()=>{
  it("keeps Participation summary parameters bounded for large reservation sets",async()=>{
    const registrations=Array.from({length:120},()=>({id:createCanonicalId<"registration">(),version:1}));
    const bookings=Array.from({length:120},()=>({id:createCanonicalId<"booking">(),version:1}));
    const db=parameterCappedDb({registrations,bookings});
    const plan=await new CalendarClosureParticipationPlanner(db.database).plan(context,{sessionId,actorUserId,at,reason:"CENTER_CALENDAR_CLOSURE",calendarExclusionId});
    expect(plan.registrationsToCancel).toBe(120);
    expect(plan.bookingsToCancel).toBe(120);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(100);
  });

  it("keeps Open Studio summary parameters bounded for large claim sets",async()=>{
    const claims=Array.from({length:120},()=>({id:createCanonicalId<"open_studio_pass_claim">(),status:"RESERVED" as const}));
    const listings=Array.from({length:20},()=>({id:createCanonicalId<"open_studio_listing">(),status:"PUBLISHED" as const,version:1}));
    const db=parameterCappedDb({claims,listings});
    const plan=await new CalendarClosureOpenStudioPlanner(db.database).plan(context,{sessionId,actorUserId,at,reason:"CENTER_CALENDAR_CLOSURE",calendarExclusionId});
    expect(plan.openStudioClaimsToRelease).toBe(120);
    expect(plan.openStudioListingsToCancel).toBe(20);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(100);
  });
});

type Rows={registrations?:Array<{id:string;version:number}>;bookings?:Array<{id:string;version:number}>;claims?:Array<{id:string;status:"RESERVED"|"CONSUMED"}>;listings?:Array<{id:string;status:"DRAFT"|"PUBLISHED";version:number}>};
function parameterCappedDb(rows:Rows){
  let max=0;
  const database={prepare(sql:string){return{bind(...args:unknown[]){max=Math.max(max,args.length);if(args.length>100)throw new Error(`too many SQL variables: ${args.length}`);return{
    first(){return Promise.resolve(null);},
    all(){
      if(sql.includes("FROM registrations"))return Promise.resolve({results:rows.registrations??[]});
      if(sql.includes("FROM bookings"))return Promise.resolve({results:rows.bookings??[]});
      if(sql.includes("FROM open_studio_pass_claims c JOIN open_studio_listings"))return Promise.resolve({results:rows.claims??[]});
      if(sql.includes("FROM open_studio_listings WHERE"))return Promise.resolve({results:rows.listings??[]});
      return Promise.resolve({results:[]});
    },
  };}};}} as unknown as D1Database;
  return{database,maxBoundParameters:()=>max};
}
