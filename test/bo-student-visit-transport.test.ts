import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

let founder: AccessPrincipal;
const centerId = createCanonicalId<"center">();
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(env.DB, createRequestContext("development"), "bo-visit-guard-founder@pino.invalid");
  await ensurePermissionRegistry(env.DB, createRequestContext("development"));
  founder = { userId:boot.founderUserId, staffMemberId:null, externalProvider:"local_password", externalSubject:`local-password:${boot.founderUserId}`, email:boot.normalizedEmail };
});
describe("BO Student Visit transport safety", () => {
  it("rejects missing Center scope before returning Visit records", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:"student-visits"},founder);
    expect(result.status).toBe(400);
  });
  it("returns 404 rather than leaking an unknown or foreign Center Visit", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:`student-visits/${createCanonicalId<"student_visit">()}`,body:{centerId}},founder);
    expect(result.status).toBe(404);
  });
  it("denies a non-privileged principal before returning Center Visit data", async () => {
    const userId = createCanonicalId<"access_user">();
    const now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,?,?,?)`)
      .bind(userId,"active",now,now).run();
    const visitor: AccessPrincipal = { userId, staffMemberId:null, externalProvider:"local_password", externalSubject:`local-password:${userId}`, email:"bo-visit-unprivileged@pino.invalid" };
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:"student-visits",body:{centerId}},visitor);
    expect(result.status).toBe(403);
  });  it("isolates list, detail, and mutations across Center boundaries", async () => {
    const at="2026-09-02T14:00:00.000Z";
    const ownCenter=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">();
    const studentId=createCanonicalId<"student_profile">(),visitId=createCanonicalId<"student_visit">();
    for(const id of [ownCenter,otherCenter]) await env.DB.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`bo-visit-${id.slice(-6)}`,"BO Visit Center",at,at).run();
    await env.DB.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Visit Isolation Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentId,at,at).run();
    await env.DB.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(visitId,studentId,ownCenter,at,at,at).run();
    const listed=await executeBoAccessAsPrincipal(env,{method:"GET",path:"student-visits",body:{centerId:otherCenter}},founder);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain(visitId);
    const detail=await executeBoAccessAsPrincipal(env,{method:"GET",path:`student-visits/${visitId}`,body:{centerId:otherCenter}},founder);
    expect(detail.status).toBe(404);
    const mutation=await executeBoAccessAsPrincipal(env,{method:"POST",path:`student-visits/${visitId}/check-out`,body:{centerId:otherCenter,expectedVersion:1,checkedOutAt:"2026-09-02T15:00:00.000Z",reason:"Center isolation check"}},founder);
    expect(mutation.status).toBe(404);
    const stale=await executeBoAccessAsPrincipal(env,{method:"POST",path:`student-visits/${visitId}/check-out`,idempotencyKey:"pap738-stale-visit-checkout",body:{centerId:ownCenter,expectedVersion:2,checkedOutAt:"2026-09-02T15:00:00.000Z",reason:"Stale version must reject"}},founder);
    expect(stale.status).toBe(409);
    const unchanged=await env.DB.prepare(`SELECT version,checked_out_at FROM student_visits WHERE id=?`).bind(visitId).first<{version:number;checked_out_at:string|null}>();
    expect(unchanged).toEqual({version:1,checked_out_at:null});
    const checkoutRequest={method:"POST",path:`student-visits/${visitId}/check-out`,idempotencyKey:"pap738-successful-checkout",body:{centerId:ownCenter,expectedVersion:1,checkedOutAt:"2026-09-02T15:00:00.000Z",reason:"Parent collected student"}};
    const first=await executeBoAccessAsPrincipal(env,checkoutRequest,founder);
    expect(first.status).toBe(200);
    const repeated=await executeBoAccessAsPrincipal(env,checkoutRequest,founder);
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual(first.body);
    const saved=await env.DB.prepare(`SELECT version,checked_out_at FROM student_visits WHERE id=?`).bind(visitId).first<{version:number;checked_out_at:string|null}>();
    expect(saved).toEqual({version:2,checked_out_at:"2026-09-02T15:00:00.000Z"});
const correctionRequest={method:"POST",path:`student-visits/${visitId}/correct`,idempotencyKey:"pap738-correct-checkout",body:{centerId:ownCenter,expectedVersion:2,checkedInAt:"2026-09-02T14:10:00.000Z",checkedOutAt:"2026-09-02T15:10:00.000Z",checkInReason:"Arrival time corrected",checkoutReason:"Departure time corrected",reason:"Correct parent arrival and departure time"}};
    const corrected=await executeBoAccessAsPrincipal(env,correctionRequest,founder);
    expect(corrected.status).toBe(200);
    const correctionReplay=await executeBoAccessAsPrincipal(env,correctionRequest,founder);
    expect(correctionReplay.status).toBe(200);
    expect(correctionReplay.body).toEqual(corrected.body);
    const finalVisit=await env.DB.prepare(`SELECT version,checked_in_at,checked_out_at,correction_reason FROM student_visits WHERE id=?`).bind(visitId).first<{version:number;checked_in_at:string;checked_out_at:string;correction_reason:string}>();
    expect(finalVisit).toEqual({version:3,checked_in_at:"2026-09-02T14:10:00.000Z",checked_out_at:"2026-09-02T15:10:00.000Z",correction_reason:"Correct parent arrival and departure time"});
  });
  it("does not admit manual check-in without enrollment authority", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"POST",path:"student-visits/check-in",body:{centerId}},founder);
    expect(result.status).toBe(501);
    expect(JSON.stringify(result.body)).toContain("STUDENT_VISIT_BO_CHECK_IN_NOT_READY");
  });
});
