import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaPresenceService} from "../src/modules/pinoria/application/pinoria-presence-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

/** PAP-1249: scoped operator may not enumerate or check-in an unassociated learner. */
const db=env.DB,at="2026-10-31T00:00:00.000Z",context=createRequestContext("development");
let centerA:CanonicalId<"center">,centerB:CanonicalId<"center">;
let studentA:CanonicalId<"student_profile">,studentB:CanonicalId<"student_profile">,actor:CanonicalId<"access_user">,personA:CanonicalId<"person">,personB:CanonicalId<"person">;
beforeAll(async()=>{
  centerA=createCanonicalId<"center">();centerB=createCanonicalId<"center">();
  studentA=createCanonicalId<"student_profile">();studentB=createCanonicalId<"student_profile">();
  actor=createCanonicalId<"access_user">();personA=createCanonicalId<"person">();personB=createCanonicalId<"person">();
  await db.batch([
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'CP1 Center A','Asia/Ho_Chi_Minh','active',?,?)").bind(centerA,"cp1-a-"+centerA.slice(-8),at,at),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'CP1 Center B','Asia/Ho_Chi_Minh','active',?,?)").bind(centerB,"cp1-b-"+centerB.slice(-8),at,at),
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
    db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(studentA,at,at),
    db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(studentB,at,at),
    db.prepare("INSERT INTO persons(id,full_name,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,'CP1 Scope Learner A',2019,'YEAR_ONLY',?,?,1)").bind(personA,at,at),
    db.prepare("INSERT INTO persons(id,full_name,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,'CP1 Scope Learner B',2019,'YEAR_ONLY',?,?,1)").bind(personB,at,at),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentA,personA,at),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentB,personB,at),
    db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-test',?,?,1)").bind(studentA,centerA,at,actor),
    db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-test',?,?,1)").bind(studentB,centerB,at,actor),
  ]);
});
describe("PAP-1249 Pinoria House Center-bound learner scope",()=>{
  it("search excludes names from other Center, including an authorized actor supplying B",async()=>{
    const house=new PinoriaHouseService(db,()=>new Date(at));
    const a=await house.search(centerA,"CP1 Scope Learner");
    const b=await house.search(centerB,"CP1 Scope Learner");
    expect(a.map(row=>row.studentProfileId)).toEqual([studentA]);
    expect(b.map(row=>row.studentProfileId)).toEqual([studentB]);
  });
  it("rejects wrong-Center House check-in before Person/Self or Visit side effects",async()=>{
    const house=new PinoriaHouseService(db,()=>new Date(at));
    await expect(house.checkIn(context,{
      studentProfileId:studentA,centerId:centerB,checkedInAt:at,actorUserId:actor,
      idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64),
    })).rejects.toMatchObject({httpStatus:404});
    const row=await db.prepare("SELECT COUNT(*) n FROM student_visits WHERE student_profile_id=? AND center_id=?").bind(studentA,centerB).first<{n:number}>();
    expect(row?.n).toBe(0);
    const person=await db.prepare("SELECT COUNT(*) n FROM person_student_profile_links WHERE student_profile_id=?").bind(studentA).first<{n:number}>();
    expect(person?.n).toBe(1);
    expect((await db.prepare("SELECT COUNT(*) n FROM pinoria_selfs WHERE person_id=?").bind(personA).first<{n:number}>())?.n).toBe(0);
  });
  it("PAP-1967 keeps check-in and check-out presence on the source Center",async()=>{
    const house=new PinoriaHouseService(db,()=>new Date(at));
    const presence=new PinoriaPresenceService(db);
    for(const [student,center,other,digit] of [[studentA,centerA,centerB,"1"],[studentB,centerB,centerA,"3"]] as const){
      const before=await presence.snapshot(center);
      const otherBefore=await presence.snapshot(other);
      const arrival=await house.checkIn(context,{
        studentProfileId:student,centerId:center,checkedInAt:at,actorUserId:actor,
        idempotencyKeyHash:digit.repeat(64),requestFingerprint:digit.repeat(64),
      });
      await house.checkOut(context,{
        studentProfileId:student,centerId:center,expectedVersion:arrival.visit.version,
        checkedOutAt:"2026-10-31T00:10:00.000Z",actorUserId:actor,reason:"QA isolation",
        idempotencyKeyHash:String(Number(digit)+1).repeat(64),requestFingerprint:digit.repeat(64),
      });
      const source=await presence.events(center,before.cursor);
      expect(source.events.filter(event=>event.sourceId===arrival.visit.id)).toHaveLength(2);
      expect((await presence.events(other,otherBefore.cursor)).events).toEqual([]);
    }
  });
  it("preserves valid Center A physical check-in and unified Presence with nullable Character",async()=>{
    const result=await new PinoriaHouseService(db,()=>new Date(at)).checkIn(context,{
      studentProfileId:studentA,centerId:centerA,checkedInAt:at,actorUserId:actor,
      idempotencyKeyHash:"c".repeat(64),requestFingerprint:"d".repeat(64),
    });
    expect(result.character).toBeNull();
    expect(result.visit.centerId).toBe(centerA);
    const person=await db.prepare("SELECT COUNT(*) n FROM person_student_profile_links WHERE student_profile_id=?").bind(studentA).first<{n:number}>();
    expect(person?.n).toBe(1);
    const pres=await db.prepare("SELECT COUNT(*) n FROM pinoria_presence_events WHERE center_id=? AND source_id=?").bind(centerA,result.visit.id).first<{n:number}>();
    expect(pres?.n).toBe(1);
  });
});
