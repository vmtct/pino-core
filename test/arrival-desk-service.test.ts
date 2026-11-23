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
