import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
const at = "2026-08-27T00:00:00.000Z";
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "f3-bootstrap-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "f3-bootstrap-founder",
    email: bootstrap.normalizedEmail,
  };

});

describe("F3 BO delivery bootstrap read projection", () => {
  it("returns canonical non-PII delivery state and retry-safe materialization policy state", async () => {
    const centerId = createCanonicalId<"center">();
    const pathId = createCanonicalId<"path_program">();
    const spaceId = createCanonicalId<"learning_space">();
    const classId = createCanonicalId<"running_class">();
    const termId = createCanonicalId<"term">();
    const weekId = createCanonicalId<"term-week">();
    const sessionId = createCanonicalId<"session">();
    const streamId = createCanonicalId<"policy_stream">();
    const versionId = createCanonicalId<"policy_version">();
    const mutationId = createCanonicalId<"policy_mutation">();

    await db.batch([
      db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'f3-center','F3 Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, at, at),
      db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'f3-path','F3 Path','ACTIVE',?,?,1)`).bind(pathId, at, at),
      db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,'f3-room','F3 Room',6,8,'ACTIVE',1,?,?)`).bind(spaceId, centerId, at, at),
      db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,4,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`).bind(classId, centerId, pathId, spaceId, "F3 Thursday", at, at),
      db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,'F3-H2','F3 H2','2026-08-01','2026-12-31',?,?)`).bind(termId, centerId, at, at),
      db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,'W01',1,'2026-08-24','2026-08-30','BUILD',?,?)`).bind(weekId, termId, at, at),
      db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,'2030-08-29','2030-08-29T18:00','2030-08-29T19:30','2030-08-29T11:00:00.000Z','2030-08-29T12:30:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'F3_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(sessionId, centerId, pathId, spaceId, classId, founder.userId, at, at),
      db.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','materialization.v1','CENTER',?,1,?,?)`).bind(streamId, centerId, at, founder.userId),
      db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED','2020-01-01T00:00:00.000Z',NULL,'{"horizonDays":14}',?,?,'F3 fixture',?)`).bind(versionId, streamId, founder.userId, at, mutationId),
    ]);

    const reader = await user("f3-reader", ["team.bo.access", "bo.operations.view"]);
    const response = await executeBoAccessRequest(env, { method: "GET", path: "delivery/bootstrap-state" }, reader);
    expect(response.status).toBe(200);
    const state = (response.body as { data: Record<string, unknown> }).data as {
      centers: Array<{ id: string }>;
      paths: Array<{ id: string }>;
      learningSpaces: Array<{ id: string }>;
      runningClasses: Array<{ id: string }>;
      terms: Array<{ id: string; weekCount: number }>;
      termWeeks: Array<{ id: string }>;
      upcomingSessions: Array<{ id: string }>;
      materializationPolicyStreams: Array<{ streamId: string; targetId: string; revision: number; publishedVersionId: string; publishedValue: { horizonDays: number }; draftVersionId: string | null }>;
    };
    expect(state.centers.some((row) => row.id === centerId)).toBe(true);
    expect(state.paths.some((row) => row.id === pathId)).toBe(true);
    expect(state.learningSpaces.some((row) => row.id === spaceId)).toBe(true);
    expect(state.runningClasses.some((row) => row.id === classId)).toBe(true);
    expect(state.terms.find((row) => row.id === termId)?.weekCount).toBe(1);
    expect(state.termWeeks.some((row) => row.id === weekId)).toBe(true);
    expect(state.upcomingSessions.some((row) => row.id === sessionId)).toBe(true);
    expect(state.materializationPolicyStreams).toContainEqual(expect.objectContaining({
      streamId,
      targetId: centerId,
      revision: 1,
      publishedVersionId: versionId,
      publishedValue: { horizonDays: 14 },
      draftVersionId: null,
    }));
  });

  it("denies a BO principal without bo.operations.view", async () => {
    const entryOnly = await user("f3-entry", ["team.bo.access"]);
    const response = await executeBoAccessRequest(env, { method: "GET", path: "delivery/bootstrap-state" }, entryOnly);
    expect(response.status).toBe(403);
  });

  it("does not widen PATH-scoped BO entry into a global bootstrap read", async () => {
    const pathId = createCanonicalId<"path_program">();
    const identity = await user("f3-scoped-entry", ["team.bo.access"], "PATH", pathId);
    const principal = await access.resolvePrincipal(identity);
    const featureRole = await access.createRole(createRequestContext("development"), founder, {
      roleKey: `f3-global-feature-${principal.userId.slice(-8)}`, displayName: "F3 global feature", permissionKeys: ["bo.operations.view"],
    });
    await access.assignRole(createRequestContext("development"), founder, { userId: principal.userId, roleId: featureRole, scopeType: "GLOBAL", scopeId: null });
    expect((await executeBoAccessRequest(env, { method: "GET", path: "context" }, identity)).status).toBe(200);
    expect((await executeBoAccessRequest(env, { method: "GET", path: "delivery/bootstrap-state" }, identity)).status).toBe(403);
  });
});

async function user(prefix: string, permissionKeys: string[], scopeType: "GLOBAL" | "PATH" = "GLOBAL", scopeId: ReturnType<typeof createCanonicalId> | null = null): Promise<VerifiedAccessIdentity> {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType, scopeId: scopeType === "GLOBAL" ? null : scopeId });
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 };
}
