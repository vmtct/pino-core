import {applyMissionCategoryRehearsal} from "./helpers/pap2394-mission-category-rehearsal";
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,it,expect} from "vitest";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {D1MyTimeWorkshopStore} from "../src/modules/learning-mission/application/mytime-workshop-store";
import {MyTimeWorkshopService,type WorkshopCaller} from "../src/modules/learning-mission/application/mytime-workshop-service";
import {D1MyTimeWorkshopParticipationStore} from "../src/modules/learning-mission/application/mytime-workshop-participation-store";
import {MyTimeWorkshopParticipationService,type ParticipationCaller} from "../src/modules/learning-mission/application/mytime-workshop-participation-service";

const db=env.DB;
const at="2026-11-21T12:00:00.000Z";
let founderUserId:string;
let founder:WorkshopCaller;
let bo:ParticipationCaller;
let centerId:string;
let otherCenterId:string;
let missionId:string;
let staffId:string;
let eventId:string;

const workshopStore=new D1MyTimeWorkshopStore(db);
const participationStore=new D1MyTimeWorkshopParticipationStore(db);
const workshopAuthority={authorizeHo:async()=>{},authorizeBoRead:async()=>{}};
const workshopRefs={
  requireActiveCenter:async()=>{},
  requireActiveMission:async()=>{},
  requireActiveSpecialty:async()=>{},
  requireActiveStaff:async()=>{},
};
const workshopService=new MyTimeWorkshopService(workshopStore,workshopAuthority,workshopRefs);
const participationAuthority={
  authorizeHoRead:async()=>{},
  authorizeBoRead:async()=>{},
  authorizeBoManage:async()=>{},
};
const participationService=new MyTimeWorkshopParticipationService(
  participationStore,
  workshopStore,
  participationAuthority,
  ()=>new Date(at),
);

async function createCenter(name:string):Promise<string>{
  const id=createCanonicalId<"center">();
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(id,id,name,at,at).run();
  return id;
}
async function createMission():Promise<string>{
  const id=createCanonicalId<"learning_mission">();
  await db.prepare(
    "INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?)"
  ).bind(id,id,"QA Mission",at,at,founderUserId,founderUserId).run();
  return id;
}
async function createStaff():Promise<string>{
  const id=createCanonicalId<"staff_member">();
  await db.prepare(
    "INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)"
  ).bind(id,"QA Event Lead",at,at).run();
  return id;
}
async function createParent():Promise<string>{
  const id=createCanonicalId<"parent_user">();
  await db.prepare(
    "INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)"
  ).bind(id,"QA Guardian",at,at).run();
  return id;
}
async function createStudentPerson(parentId:string,birthYear:number,birthMonth:number,birthDay:number|null):Promise<{personId:string;studentId:string}>{
  const personId=createCanonicalId<"person">();
  const studentId=createCanonicalId<"student_profile">();
  const precision=birthDay===null?"YEAR_MONTH":"FULL_DATE";
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)")
    .bind(personId,at,at).run();
  // PAP-2273 · Core migration verification: this helper writes the canonical Person link explicitly below.
  await db.prepare(
    "INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version,fixture_person_linked) "+
    "VALUES(?,?,?,?,?,?,'ACTIVE',NULL,?,?,1,0)"
  ).bind(studentId,"PAP-2240 QA Student",birthYear,birthMonth,birthDay,precision,at,at).run();
  await db.prepare(
    "INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)"
  ).bind(studentId,personId,at).run();
  await db.prepare(
    "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-2240-QA',?,?,1)"
  ).bind(studentId,centerId,at,founderUserId).run();
  await db.prepare(
    "INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,effective_until_exclusive,source_registration_id,created_at,updated_at,version) "+
    "VALUES(?,?,?,'PARENT',1,'ACTIVE','2026-11-01T00:00:00.000Z',NULL,NULL,?,?,1)"
  ).bind(createCanonicalId(),studentId,parentId,at,at).run();
  return {personId,studentId};
}
function participationKey():string{return createCanonicalId();}
function caller(actorId:string,surface:"BO"|"HO"="BO"):ParticipationCaller{
  const context=createRequestContext("development");
  return surface==="BO"
    ?{surface,actorId,context:{...context,actor:{actorType:"user",actorId:parseCanonicalId<"access_user">(actorId),subject:"qa"}}}
    :{surface,actorId,context:{...context,actor:{actorType:"founder",subject:actorId}}};
}

beforeAll(async()=>{await applyMissionCategoryRehearsal(db);
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap2240-participation@pino.invalid");
  founderUserId=bootstrap.founderUserId;
  founder={surface:"HO",actorId:founderUserId,context:createFounderRequestContext("development",{actorType:"founder",subject:founderUserId})};
  bo=caller(founderUserId);
  centerId=await createCenter("PAP-2240 QA Center");
  otherCenterId=await createCenter("PAP-2240 Other Center");
  missionId=await createMission();
  staffId=await createStaff();
  const created=await workshopService.create(founder,{
    idempotencyKey:participationKey(),
    fields:{
      name:"PAP-2240 QA Workshop",
      centerId,
      startAt:"2026-11-29T14:00:00+07:00",
      endAt:"2026-11-29T15:30:00+07:00",
      missionIds:[missionId],
      eventLeadStaffId:staffId,
      academicLeadStaffId:null,
      otherStaffIds:[],
    },
  });
  eventId=created.event.id;
});

describe("PAP-2240 migrated D1 Participation and Usage",()=>{
  it("records guardian evidence, replays idempotently, and appends multiple usage instances",async()=>{
    const parentId=await createParent();
    const {personId}=await createStudentPerson(parentId,2018,4,20);
    await expect(participationService.create(bo,{
      eventId,centerId,idempotencyKey:participationKey(),body:{personId},
    })).rejects.toThrow();

    const createKey=participationKey();
    const first=await participationService.create(bo,{
      eventId,centerId,idempotencyKey:createKey,
      body:{personId,guardianConsent:{guardianParentUserId:parentId,policyVersion:"workshop-consent.v1",confirmed:true}},
    });
    const replay=await participationService.create(bo,{
      eventId,centerId,idempotencyKey:createKey,
      body:{personId,guardianConsent:{guardianParentUserId:parentId,policyVersion:"workshop-consent.v1",confirmed:true}},
    });
    expect(first.participation).toMatchObject({status:"INVITED",version:1,eventType:"WORKSHOP",centerId,personId});
    expect(replay).toMatchObject({participation:{id:first.participation.id},replayed:true});
    expect(await db.prepare(
      "SELECT count(*) AS count FROM mytime_workshop_participation_guardian_consents WHERE participation_id=?"
    ).bind(first.participation.id).first<{count:number}>()).toEqual({count:1});

    const usageKeys=[participationKey(),participationKey(),participationKey()];
    const one=await participationService.recordUsage(bo,{
      participationId:first.participation.id,centerId,idempotencyKey:usageKeys[0]!,body:{group:"ART",note:"Acrylic"},
    });
    const two=await participationService.recordUsage(bo,{
      participationId:first.participation.id,centerId,idempotencyKey:usageKeys[1]!,body:{group:"PIANO"},
    });
    const three=await participationService.recordUsage(bo,{
      participationId:first.participation.id,centerId,idempotencyKey:usageKeys[2]!,body:{group:"ART"},
    });
    const usageReplay=await participationService.recordUsage(bo,{
      participationId:first.participation.id,centerId,idempotencyKey:usageKeys[1]!,body:{group:"PIANO"},
    });
    expect(one.usages).toHaveLength(1);
    expect(two.usages).toHaveLength(2);
    expect(three).toMatchObject({participation:{status:"USED",version:4,usageCount:3},replayed:false});
    expect(usageReplay).toMatchObject({usageId:two.usageId,replayed:true});
    expect(await participationStore.get(first.participation.id,otherCenterId)).toBeNull();
    const usageCount=await db.prepare(
      "SELECT count(*) AS count FROM mytime_workshop_usage_instances WHERE participation_id=?"
    ).bind(first.participation.id).first<{count:number}>();
    expect(usageCount?.count).toBe(3);

    await expect(db.prepare(
      "UPDATE mytime_workshop_events SET event_type='OPEN_STUDIO',version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=?"
    ).bind(at,founderUserId,createCanonicalId(),eventId).run()).rejects.toThrow();
  });

  it("requires an effective guardian for a partial-birth-date Student and keeps BO reads Center scoped",async()=>{
    const parentId=await createParent();
    const {personId}=await createStudentPerson(parentId,2010,1,null);
    await expect(participationService.create(bo,{
      eventId,centerId,idempotencyKey:participationKey(),body:{personId},
    })).rejects.toThrow();
    const created=await participationService.create(bo,{
      eventId,centerId,idempotencyKey:participationKey(),
      body:{personId,guardianConsent:{guardianParentUserId:parentId,policyVersion:"workshop-consent.v1",confirmed:true}},
    });
    expect(created.participation.personId).toBe(personId);
    expect(await participationService.list(bo,otherCenterId,{eventId})).toMatchObject({participations:[]});
    await expect(participationService.detail(bo,created.participation.id,otherCenterId)).rejects.toThrow();
  });
});

describe("PAP-2240 unknown guest age boundary",()=>{
  it("uses the local Event date to decide whether UNKNOWN birth dates need guardian consent",()=>{
    const isBirthDateMinor=(participationStore as unknown as {
      isBirthDateMinor:(birthDate:string,eventDate:string)=>boolean;
    }).isBirthDateMinor;
    expect(isBirthDateMinor.call(participationStore,"2008-11-21","2026-11-21")).toBe(false);
    expect(isBirthDateMinor.call(participationStore,"2008-11-22","2026-11-21")).toBe(true);
    expect(isBirthDateMinor.call(participationStore,"not-a-date","2026-11-21")).toBe(true);
  });
});
