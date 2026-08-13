import { env,SELF } from "cloudflare:test";
import { describe,expect,it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { RegistrationService } from "../src/modules/delivery/application/registration-service";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { createCanonicalId,type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;const context=()=>createRequestContext("development");
async function path(code:string,name:string):Promise<CanonicalId<"path_program">>{const id=createCanonicalId<"path_program">();const at=new Date().toISOString();await db.prepare(`INSERT INTO path_programs(id,code,display_name,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id,code,name,at,at).run();return id;}

describe("public Open Studio schedule contract",()=>{
  it("returns the stable safe projection for multiple Paths in chronological order",async()=>{
    const now=new Date();const art=await path(`contract-art-${now.valueOf()}`,"Art");const piano=await path(`contract-piano-${now.valueOf()}`,"Piano");
    const create=async(pathProgramId:CanonicalId<"path_program">,hours:number,capacity:number,offers:Array<"explore"|"trial_premium">)=>new SessionService(db).createSession(context(),{pathProgramId,deliveryKind:"open_studio",offers,startsAt:new Date(now.valueOf()+hours*60*60*1000).toISOString(),endsAt:new Date(now.valueOf()+(hours+1)*60*60*1000).toISOString(),bookingOpensAt:new Date(now.valueOf()-60*60*1000).toISOString(),bookingClosesAt:new Date(now.valueOf()+(hours-1)*60*60*1000).toISOString(),capacity,status:"open"},now);
    const later=await create(piano,72,2,["explore"]);const earlier=await create(art,48,1,["explore","trial_premium"]);
    await new RegistrationService(db).submit(context(),{sessionId:earlier,contactName:"Contract Parent",phone:"0902345678",childName:"Contract Child"},`contract-full-${earlier}`,now);
    const response=await SELF.fetch("https://core.test/v1/open-studio/sessions");expect(response.status).toBe(200);const payload=await response.json<{sessions:Array<Record<string,unknown>>}>();const relevant=payload.sessions.filter((item)=>item.id===earlier||item.id===later);
    expect(relevant.map((item)=>item.id)).toEqual([earlier,later]);
    expect(relevant[0]).toEqual({id:earlier,path:{id:art,code:`contract-art-${now.valueOf()}`,displayName:"Art"},startsAt:new Date(now.valueOf()+48*60*60*1000).toISOString(),endsAt:new Date(now.valueOf()+49*60*60*1000).toISOString(),bookingClosesAt:new Date(now.valueOf()+47*60*60*1000).toISOString(),timezone:"Asia/Ho_Chi_Minh",availability:{remainingSeats:0,isFull:true},access:{kind:"explore",trialPremium:true}});
    expect(relevant[1]).toMatchObject({id:later,path:{id:piano,displayName:"Piano"},availability:{remainingSeats:2,isFull:false},access:{kind:"explore",trialPremium:false}});
    for(const item of relevant){expect(Object.keys(item).sort()).toEqual(["access","availability","bookingClosesAt","endsAt","id","path","startsAt","timezone"]);expect(JSON.stringify(item)).not.toMatch(/capacity|hold|subscription|enrollment|weekly|decision|running|audit|parent|student/i);}
    const detail=await SELF.fetch(`https://core.test/v1/open-studio/sessions/${earlier}`);expect(detail.status).toBe(200);expect((await detail.json<{session:unknown}>()).session).toEqual(relevant[0]);
  });

  it("excludes Sessions outside the public contract",async()=>{const now=new Date();const p=await path(`contract-filter-${now.valueOf()}`,"Filtered");const service=new SessionService(db);const beyond=await service.createSession(context(),{pathProgramId:p,offers:["explore"],startsAt:new Date(now.valueOf()+61*24*60*60*1000).toISOString(),endsAt:new Date(now.valueOf()+61*24*60*60*1000+60*60*1000).toISOString(),bookingOpensAt:new Date(now.valueOf()-60*1000).toISOString(),bookingClosesAt:new Date(now.valueOf()+60*24*60*60*1000).toISOString(),capacity:2,status:"open"},now);const noExplore=await service.createSession(context(),{pathProgramId:p,offers:["trial_premium"],startsAt:new Date(now.valueOf()+2*24*60*60*1000).toISOString(),endsAt:new Date(now.valueOf()+2*24*60*60*1000+60*60*1000).toISOString(),bookingOpensAt:new Date(now.valueOf()-60*1000).toISOString(),bookingClosesAt:new Date(now.valueOf()+24*60*60*1000).toISOString(),capacity:2,status:"open"},now);const payload=await (await SELF.fetch("https://core.test/v1/open-studio/sessions")).json<{sessions:Array<{id:string}>}>();expect(payload.sessions.some((item)=>item.id===beyond||item.id===noExplore)).toBe(false);});
});
