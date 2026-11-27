import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {ArrivalDeskService} from "../src/modules/participation/application/arrival-desk-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

const at="2026-08-25T08:00:00.000Z";

describe("Pinoria Arrival Desk projection",()=>{
  it("keeps an open visitor visible even without today's roster",async()=>{
    const centerId=createCanonicalId<"center">(),studentId=createCanonicalId<"student_profile">(),visitId=createCanonicalId<"student_visit">();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,`arrival-${centerId.slice(-6)}`,"Arrival Center",at,at),
      env.DB.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,'Walk-in Learner',2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId,at,at),
      env.DB.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(visitId,studentId,centerId,"2026-09-01T01:45:00.000Z",at,at),
    ]);

    const result=await new ArrivalDeskService(env.DB).project(centerId,"2026-09-01");
    expect(result.sessions).toEqual([]);
    expect(result.learners).toHaveLength(1);
    expect(result.learners[0]).toMatchObject({studentProfileId:studentId,displayName:"Walk-in Learner",sessionIds:[],hasRosterConflict:false,openVisit:{id:visitId,version:1}});
  });
});

it("PAP-2431 retains actual closed visits and carryover in the Center-local day only",async()=>{
  const centerId=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">(),studentId=createCanonicalId<"student_profile">(),userId=createCanonicalId<"access_user">();
  const ids=Array.from({length:5},()=>createCanonicalId<"student_visit">());
  const rows=[
    [ids[0],centerId,"2026-08-31T16:00:00.000Z","2026-08-31T16:59:59.000Z"],
    [ids[1],centerId,"2026-08-31T16:59:59.000Z","2026-08-31T17:10:00.000Z"],
    [ids[2],centerId,"2026-09-01T10:00:00.000Z","2026-09-01T11:00:00.000Z"],
    [ids[3],centerId,"2026-09-01T17:00:00.000Z","2026-09-01T18:00:00.000Z"],
    [ids[4],otherCenter,"2026-09-01T10:00:00.000Z","2026-09-01T11:00:00.000Z"],
  ];
  await env.DB.batch([
    ...[centerId,otherCenter].map(id=>env.DB.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"arrival-"+id.slice(-8),"Center",at,at)),
    env.DB.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,'Day Learner',2018,6,'YEAR_MONTH','ACTIVE',?,?,1)").bind(studentId,at,at),
    env.DB.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at),
    ...rows.map(([id,center,checkIn,checkOut])=>env.DB.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,checked_out_at,checked_out_by_user_id,checkout_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,2)").bind(id,studentId,center,checkIn,checkOut,userId,"Synthetic handover evidence",at,at)),
  ]);
  const result=await new ArrivalDeskService(env.DB).project(centerId,"2026-09-01");
  expect(result.window).toEqual({startsAt:"2026-08-31T17:00:00.000Z",endsAt:"2026-09-01T17:00:00.000Z"});
  expect(result.dayVisitsComplete).toBe(true);
  expect(result.dayVisits.map(visit=>visit.id)).toEqual([ids[1],ids[2]]);
  expect(result.dayVisits.every(visit=>visit.studentProfileId===studentId&&visit.checkedOutAt)).toBe(true);
});