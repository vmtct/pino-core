import {beforeEach,describe,it,expect,vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext} from "../src/app/request-context";
import type {
  CreateParticipationCommand,
  ParticipationAuthority,
  ParticipationCaller,
  ParticipationDetail,
  ParticipationProjection,
  ParticipationReceipt,
  ParticipationStore,
  RecordUsageCommand,
} from "../src/modules/learning-mission/application/mytime-workshop-participation-service";
import {MyTimeWorkshopParticipationService} from "../src/modules/learning-mission/application/mytime-workshop-participation-service";
import type {WorkshopEvent} from "../src/modules/learning-mission/application/mytime-workshop-service";

const at="2026-11-21T12:00:00.000Z";
const centerId=createCanonicalId<"center">();
const otherCenterId=createCanonicalId<"center">();
const eventId=createCanonicalId<"mytime_workshop">();
const personId=createCanonicalId<"person">();
const actorId=createCanonicalId<"access_user">();
const guardianId=createCanonicalId<"parent_user">();
const event:WorkshopEvent={
  id:eventId,name:"QA Workshop",centerId,startAt:"2026-11-29T07:00:00.000Z",endAt:"2026-11-29T10:00:00.000Z",
  missionIds:[createCanonicalId<"learning_mission">()],specialtyId:null,capacity:null,note:null,eventLeadStaffId:null,
  academicLeadStaffId:null,otherStaffIds:[],facebookUrl:null,status:"SCHEDULED",version:1,
  createdAt:at,createdBy:actorId,updatedAt:at,updatedBy:actorId,
};
function caller(surface:"BO"|"HO"="BO"):ParticipationCaller{
  const context=createRequestContext("development");
  return surface==="BO"
    ?{surface,actorId,context:{...context,actor:{actorType:"user",actorId,subject:actorId}}}
    :{surface,actorId,context:{...context,actor:{actorType:"founder",subject:actorId}}};
}
class FakeStore implements ParticipationStore{
  rows=new Map<string,ParticipationProjection>();
  uses=new Map<string,ParticipationDetail["usages"]>();
  receipts=new Map<string,ParticipationReceipt>();
  guardian={requiresConsent:false,guardianParentUserIds:[] as string[]};
  get(id:string,center:string|null):Promise<ParticipationProjection|null>{const row=this.rows.get(id);return Promise.resolve(row&&(!center||row.centerId===center)?row:null);}
  async detail(id:string,center:string|null){const participation=await this.get(id,center);return participation?{participation,usages:this.uses.get(id)??[]}:null;}
  list(center:string|null,event:string|null,limit:number,before:string|null):Promise<ParticipationProjection[]>{
    return Promise.resolve([...this.rows.values()].filter(row=>(center===null||row.centerId===center)&&(event===null||row.eventId===event)&&(!before||row.id<before)).slice(0,limit));
  }
  receipt(actor:string,action:"CREATE_PARTICIPATION"|"RECORD_USAGE",key:string):Promise<ParticipationReceipt|null>{return Promise.resolve(this.receipts.get(actor+":"+action+":"+key)??null);}
  guardianEligibility(){return Promise.resolve(this.guardian);}
  async commitCreate(_context:Parameters<ParticipationStore["commitCreate"]>[0],command:CreateParticipationCommand){await Promise.resolve();
    if([...this.rows.values()].some(row=>row.eventId===command.participation.eventId&&row.personId===command.participation.personId))throw new Error("duplicate");
    const participation:ParticipationProjection={
      ...command.participation,person:"Piner",workshop:event.name,eventType:"WORKSHOP",center:"Can Tho",group:null,usageCount:0,
    };
    this.rows.set(participation.id,participation);this.uses.set(participation.id,[]);
    this.receipts.set(command.actorId+":CREATE_PARTICIPATION:"+command.keyHash,{
      fingerprint:command.fingerprint,participationId:participation.id,usageId:null,committedVersion:1,
    });
  }
  async commitUsage(_context:Parameters<ParticipationStore["commitUsage"]>[0],command:RecordUsageCommand){await Promise.resolve();
    const row=this.rows.get(command.participationId);
    if(!row||row.version!==command.expectedVersion)throw new Error("stale");
    const use:ParticipationDetail["usages"][number]={
      id:command.usageId,participationId:command.participationId,eventId:command.eventId,centerId:command.centerId,
      personId:command.personId,occurredAt:command.usage.occurredAt??command.recordedAt,group:command.usage.group,
      note:command.usage.note,createdAt:command.recordedAt,createdBy:"Manager",
    };
    const usages=this.uses.get(command.participationId)??[];
    this.uses.set(command.participationId,[use,...usages]);
    const updated={...row,status:"USED" as const,version:row.version+1,group:command.usage.group==="ART"?"Hội họa":command.usage.group==="PIANO"?"Piano":row.group,usageCount:usages.length+1,updatedAt:command.recordedAt,updatedBy:"Manager"};
    this.rows.set(updated.id,updated);
    this.receipts.set(command.actorId+":RECORD_USAGE:"+command.keyHash,{
      fingerprint:command.fingerprint,participationId:command.participationId,usageId:command.usageId,committedVersion:updated.version,
    });
  }
}
describe("PAP-2240 Participation application service",()=>{
  let store:FakeStore,service:MyTimeWorkshopParticipationService;
  const authorizeHoRead=vi.fn(),authorizeBoRead=vi.fn(),authorizeBoManage=vi.fn();
  beforeEach(()=>{
    store=new FakeStore();
    service=new MyTimeWorkshopParticipationService(store,{get:(id,center)=>Promise.resolve(id===eventId&&center===centerId?event:null)},
      {authorizeHoRead,authorizeBoRead,authorizeBoManage} satisfies ParticipationAuthority,()=>new Date(at));
    authorizeHoRead.mockClear();authorizeBoRead.mockClear();authorizeBoManage.mockClear();
  });
  const createInput=(key:string,body:unknown={personId})=>({eventId,centerId,idempotencyKey:key,body});
  it("creates one Person participation and replays the same idempotency key",async()=>{
    const first=await service.create(caller(),createInput("participation-create-key-0001"));
    const replay=await service.create(caller(),createInput("participation-create-key-0001"));
    expect(first.participation.id).toBe(replay.participation.id);
    expect(replay.replayed).toBe(true);
    expect(store.rows.size).toBe(1);
    expect(authorizeBoManage).toHaveBeenCalledWith(expect.objectContaining({surface:"BO"}),centerId);
  });
  it("requires an active linked guardian and explicit consent for a minor",async()=>{
    store.guardian={requiresConsent:true,guardianParentUserIds:[guardianId]};
    await expect(service.create(caller(),createInput("participation-create-key-0002"))).rejects.toThrow();
    await expect(service.create(caller(),createInput("participation-create-key-0003",{personId,guardianConsent:{
      guardianParentUserId:createCanonicalId<"parent_user">(),policyVersion:"workshop-consent.v1",confirmed:true,
    }}))).rejects.toThrow();
    const created=await service.create(caller(),createInput("participation-create-key-0004",{personId,guardianConsent:{
      guardianParentUserId:guardianId,policyVersion:"workshop-consent.v1",confirmed:true,
    }}));
    expect(created.participation.status).toBe("INVITED");
    expect(store.rows.size).toBe(1);
  });
  it("records a per-instance usage once and transitions Participation to USED",async()=>{
    const created=await service.create(caller(),createInput("participation-create-key-0005"));
    const input={participationId:created.participation.id,centerId,idempotencyKey:"usage-record-key-00001",body:{group:"ART",note:"Acrylic"}};
    const first=await service.recordUsage(caller(),input);
    const replay=await service.recordUsage(caller(),input);
    expect(first.usageId).toBe(replay.usageId);
    expect(replay.replayed).toBe(true);
    expect(first.participation).toMatchObject({status:"USED",usageCount:1,group:"Hội họa"});
    expect(first.usages).toHaveLength(1);
  });
  it("keeps BO queries bound to the requested Center and refuses HO writes",async()=>{
    const created=await service.create(caller(),createInput("participation-create-key-0006"));
    await expect(service.detail(caller(),created.participation.id,otherCenterId)).rejects.toThrow();
    const ho=caller("HO");
    await expect(service.create(ho,createInput("participation-create-key-0007"))).rejects.toThrow();
  });
});