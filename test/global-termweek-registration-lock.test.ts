import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterService } from "../src/modules/center/application/center-service";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { GlobalTermWeekRegistrationLockService } from "../src/modules/operating-cycle/application/global-termweek-registration-lock-service";
import { WorkforceWeekControlService } from "../src/modules/workforce/application/workforce-week-control-service";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db = env.DB;
const cycles = new OperatingCycleService(new D1OperatingCycleRepository(db), new CenterService(new D1CenterRepository(db)));
let globalWeek: CanonicalId<"term-week">;
let localWeek: CanonicalId<"term-week">;
let centerId: CanonicalId<"center">;
let actor: AccessPrincipal;
let canLock = true;
let sequence = 60000;
function replay() { return {
  idempotencyKeyHash: (++sequence).toString(16).padStart(64, "0"),
  requestFingerprint: (++sequence).toString(16).padStart(64, "0"),
};}
const auth = {
  authorizeSurface: async () => {},
  authorize: (_:AccessPrincipal, key:string): Promise<void> => {
    if (key === "operating_cycle.global_week.lock" && !canLock)
      return Promise.reject(new Error("ACCESS_PERMISSION_DENIED"));
    return Promise.resolve();
  },
};
const controls = new GlobalTermWeekRegistrationLockService(db, auth);

describe("PAP-1197 canonical Global TermWeek stop-switch", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
    const now = "2026-10-30T06:00:00.000Z";
    const userId = createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
      .bind(userId,now,now).run();
    actor = {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"global-lock",email:"global-lock@pino.invalid"};
    const suffix = globalThis.crypto.randomUUID().slice(0,8);
    const term = await cycles.createTerm({scopeType:"GLOBAL",centerId,code:"GLOCK-"+suffix,displayName:"Global Lock",startDate:"2026-11-01",endDate:"2026-12-31"});
    const week = await cycles.createTermWeek({termId:term.id,code:"GLOCK-W01",ordinal:1,startDate:"2026-11-30",endDate:"2026-12-06",rhythmKey:"BUILD"});
    globalWeek=week.id;
    const local = await cycles.createTerm({scopeType:"CENTER",centerId,code:"LLOCK-"+suffix,displayName:"Local Lock",startDate:"2027-01-01",endDate:"2027-01-31"});
    localWeek=(await cycles.createTermWeek({termId:local.id,code:"LLOCK-W01",ordinal:1,startDate:"2027-01-04",endDate:"2027-01-10",rhythmKey:"BUILD"})).id;
  });
  it("begins OFF and only accepts GLOBAL TermWeeks", async () => {
    expect(await controls.read(globalWeek)).toMatchObject({locked:false,version:0});
    await expect(controls.read(localWeek)).rejects.toMatchObject({httpStatus:404});
    await expect(controls.set(createRequestContext("development"),actor,{...replay(),termWeekId:localWeek,locked:true,reason:"No local switch",expectedVersion:0})).rejects.toMatchObject({httpStatus:404});
  });
  it("mutates with optimistic version + replay + reason/audit, never writes other week", async () => {
    const payload={...replay(),termWeekId:globalWeek,locked:true,reason:"Founder global stop",expectedVersion:0};
    expect(await controls.set(createRequestContext("development"),actor,payload)).toMatchObject({locked:true,version:1});
    expect(await controls.set(createRequestContext("development"),actor,payload)).toMatchObject({locked:true,version:1});
    await expect(controls.set(createRequestContext("development"),actor,{...replay(),termWeekId:globalWeek,locked:false,reason:"stale",expectedVersion:0})).rejects.toMatchObject({httpStatus:409});
    const active = await new WorkforceWeekControlService(db,auth,new PolicyResolver(db)).planning(centerId,globalWeek);
    expect(active).toMatchObject({state:"LOCKED",reason:"GLOBAL_WEEK_LOCK",globalWeekRegistrationLocked:true});
    const receipt = await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='WORKFORCE_GLOBAL_TERM_WEEK_REGISTRATION_LOCK_CHANGED'").bind(globalWeek).first<{n:number}>();
    expect(receipt?.n).toBe(1);
    expect(await controls.set(createRequestContext("development"),actor,{...replay(),termWeekId:globalWeek,locked:false,reason:"Founder restore",expectedVersion:1})).toMatchObject({locked:false,version:2});
    expect(await controls.read(globalWeek)).toMatchObject({locked:false,version:2});
  });
  it("requires GLOBAL authority for writes", async () => {
    canLock=false;
    await expect(controls.set(createRequestContext("development"),actor,{...replay(),termWeekId:globalWeek,locked:true,reason:"Manager cannot",expectedVersion:2})).rejects.toThrow(/ACCESS_PERMISSION_DENIED/);
    canLock=true;
  });
});
