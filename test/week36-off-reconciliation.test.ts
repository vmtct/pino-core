import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {SessionService} from "../src/modules/delivery/application/session-service";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {
  WEEK36,buildMutationSql,classify,preflightPayload,
  type ReadinessMetrics,type SessionVersion,
} from "../ops/week36-off-reconciliation";

const db=env.DB;
const at="2026-08-28T10:30:00.000Z";

describe("Week 36 OFF production reconciliation operator",()=>{
  it("fails closed on a stale fingerprint, then atomically applies and converges idempotently",async()=>{
    const founder=await seedTargetWeek();
    const before=await preflight();
    expect(classify(before.metrics,before.sessions)).toBe("READY");
    expect(before.sessions).toHaveLength(28);

    const staleSql=buildMutationSql(before.sessions,founder,at);
    await db.prepare(`UPDATE sessions SET version=version+1 WHERE id=?`).bind(before.sessions[0]!.id).run();
    await expect(db.exec(staleSql)).rejects.toThrow();
    expect(await statusCount("SCHEDULED")).toBe(28);
    expect(await exclusionCount()).toBe(0);

    const fresh=await preflight();
    expect(classify(fresh.metrics,fresh.sessions)).toBe("READY");
    const sql=buildMutationSql(fresh.sessions,founder,at);
    expect(sql).toContain("ACADEMIC_BREAK");
    expect(sql).toContain("delivery.week36_off_reconciled");
    await db.exec(sql);

    const after=await preflight();
    expect(classify(after.metrics,after.sessions)).toBe("ALREADY_APPLIED");
    expect(after.metrics).toMatchObject({scheduled_sessions:0,cancelled_sessions:28,exact_house_break:1});
    expect(await auditCount("delivery.session_cancelled")).toBe(28);
    expect(await auditCount("delivery.calendar_exclusion_published")).toBe(1);
    expect(await auditCount("delivery.week36_off_reconciled")).toBe(1);
  });
});

async function preflight():Promise<{metrics:ReadinessMetrics;sessions:SessionVersion[]}>{
  const payload=preflightPayload();
  const statements=payload.batch.map(query=>db.prepare(query.sql).bind(...(query.params??[])));
  const results=await db.batch(statements);
  return{
    metrics:results[0]!.results[0] as unknown as ReadinessMetrics,
    sessions:results[1]!.results as unknown as SessionVersion[],
  };
}

async function statusCount(status:string):Promise<number>{
  return (await db.prepare(`SELECT COUNT(*) n FROM sessions WHERE center_id=? AND local_date>=? AND local_date<? AND status=?`).bind(WEEK36.centerId,WEEK36.startsOnLocalDate,WEEK36.endsBeforeLocalDate,status).first<{n:number}>())?.n??0;
}
async function exclusionCount():Promise<number>{
  return (await db.prepare(`SELECT COUNT(*) n FROM calendar_exclusions WHERE center_id=?`).bind(WEEK36.centerId).first<{n:number}>())?.n??0;
}
async function auditCount(action:string):Promise<number>{
  return (await db.prepare(`SELECT COUNT(*) n FROM audit_events WHERE action=?`).bind(action).first<{n:number}>())?.n??0;
}

async function seedTargetWeek():Promise<CanonicalId<"access_user">>{
  const founder=createCanonicalId<"access_user">(),role=createCanonicalId<"access_role">(),path=createCanonicalId<"path_program">();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'week36-center','Week 36 Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(WEEK36.centerId,at,at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'week36-path','Week 36 Path','ACTIVE',?,?,1)`).bind(path,at,at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(founder,at,at),
    db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,'founder','Founder','system','active',NULL,?,?,NULL)`).bind(role,at,at),
    db.prepare(`INSERT INTO access_bootstrap_state(bootstrap_key,completed_at,founder_user_id,founder_role_id,normalized_email) VALUES('founder-v1',?,?,?,'founder@example.test')`).bind(at,founder,role),
  ]);

  const sessions=new SessionService(db);
  const context=createRequestContext("development");
  const dates=["2026-08-31","2026-09-01","2026-09-02","2026-09-03","2026-09-04","2026-09-05","2026-09-06"];
  for(const localDate of dates){
    for(let slot=0;slot<4;slot+=1){
      await sessions.createStandalone(context,{
        centerId:parseCanonicalId<"center">(WEEK36.centerId),pathProgramId:path,
        localDate,windowStartsLocal:"18:00",windowEndsLocal:"19:30",createdByUserId:founder,
      });
    }
  }
  return founder;
}
