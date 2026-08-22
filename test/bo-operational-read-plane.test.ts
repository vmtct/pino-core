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
let access: AccessService;
let founder: AccessPrincipal;
let fixture: Awaited<ReturnType<typeof createOperationalFixture>>;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-read-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = await access.resolvePrincipal(identity("bo-read-founder-subject", bootstrap.normalizedEmail));
  fixture = await createOperationalFixture();
});

describe("BO operational read plane", () => {
  it("allows the protected Founder to read every bounded canonical projection", async () => {
    const routes = ["path-programs", "running-classes", "syllabi", "sessions", `sessions/${fixture.sessionId}/registrations`];
    const responses = await Promise.all(routes.map((path) => executeBoAccessRequest(env, { method: "GET", path }, identity("bo-read-founder-subject", founder.email))));

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(responses.every((response) => typeof response.requestId === "string" && response.requestId.length > 0)).toBe(true);
    expect(responses[0]?.body).toMatchObject({ data: [{ id: fixture.pathId, displayName: "BO Read Path" }] });
    expect(responses[1]?.body).toMatchObject({ data: [{ id: fixture.runningClassId, pathProgramId: fixture.pathId }] });
    expect(responses[2]?.body).toMatchObject({ data: [{ id: fixture.syllabusId, pathProgramId: fixture.pathId }] });
    expect(responses[3]?.body).toMatchObject({ data: [{ id: fixture.sessionId, registrationCount: 1 }] });
    expect(responses[4]?.body).toMatchObject({ data: [{ id: fixture.registrationId, sessionId: fixture.sessionId }] });
  });

  it("denies a BO-entitled ordinary User without the operational feature permission", async () => {
    const user = await provisionUser("bo-read-entry-only", ["team.bo.access"]);

    const response = await executeBoAccessRequest(env, { method: "GET", path: "sessions" }, user.identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
  });

  it("denies an ordinary TOS Staff identity at the BO surface boundary", async () => {
    const user = await provisionUser("bo-read-tos-staff", ["workforce.availability.submit"]);

    const response = await executeBoAccessRequest(env, { method: "GET", path: "sessions" }, user.identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("does not let request selectors switch actor or widen the GLOBAL collection read", async () => {
    const response = await executeBoAccessRequest(env, {
      method: "GET",
      path: "running-classes",
      resource: { centerId: "forged", pathId: "forged", runningClassId: "forged" },
      body: {
        email: "attacker@example.com",
        userId: createCanonicalId<"access_user">(),
        staffMemberId: createCanonicalId<"staff_member">(),
        username: "founder",
      },
    }, identity("bo-read-founder-subject", founder.email));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: [{ id: fixture.runningClassId }] });
  });

  it("rejects non-read methods and unknown operations with structured errors", async () => {
    const verified = identity("bo-read-founder-subject", founder.email);
    const [mutation, unknown] = await Promise.all([
      executeBoAccessRequest(env, { method: "POST", path: "sessions", body: {} }, verified),
      executeBoAccessRequest(env, { method: "GET", path: "bookings" }, verified),
    ]);

    expect(mutation.status).toBe(405);
    expect(mutation.body).toMatchObject({ error: { code: "PLATFORM_METHOD_NOT_ALLOWED" } });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toMatchObject({ error: { code: "PLATFORM_NOT_FOUND" } });
  });
});

async function createOperationalFixture() {
  const pathId = createCanonicalId<"path_program">();
  const runningClassId = createCanonicalId<"running_class">();
  const syllabusId = createCanonicalId<"syllabus">();
  const sessionId = createCanonicalId<"session">();
  const registrationId = createCanonicalId<"public_registration">();
  const at = new Date().toISOString();
  const startsAt = new Date(Date.now() + 86_400_000).toISOString();
  const endsAt = new Date(Date.now() + 90_000_000).toISOString();
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,created_at,updated_at) VALUES(?,'bo-read-path','BO Read Path',?,?)`).bind(pathId, at, at),
    db.prepare(`INSERT INTO running_classes(id,operational_name,recurrence_rule,timezone,default_duration_minutes,status,created_at,updated_at,path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity) VALUES(?,'BO Read Class','FREQ=WEEKLY','Asia/Ho_Chi_Minh',60,'active',?,?,?,6,'09:00','10:00',8)`).bind(runningClassId, at, at, pathId),
    db.prepare(`INSERT INTO running_class_weekdays(running_class_id,weekday) VALUES(?,6)`).bind(runningClassId),
    db.prepare(`INSERT INTO syllabi(id,path_program_id,curriculum_week,title,publication_status,created_at,updated_at) VALUES(?, ?, 1, 'BO Read Syllabus', 'published', ?, ?)`).bind(syllabusId, pathId, at, at),
    db.prepare(`INSERT INTO sessions(id,running_class_id,path_program_id,delivery_kind,flexible_home,starts_at,ends_at,booking_opens_at,booking_closes_at,capacity,status,created_at,updated_at,syllabus_id,local_date) VALUES(?,?,?,'open_studio',0,?,?,?,?,8,'open',?,?,?,?)`).bind(sessionId, runningClassId, pathId, startsAt, endsAt, at, startsAt, at, at, syllabusId, startsAt.slice(0, 10)),
    db.prepare(`INSERT INTO lead_public_registrations(id,session_id,contact_name,contact_phone,contact_phone_normalized,contact_email,child_name,registration_status,student_association_type,submitted_at) VALUES(?,?,'BO Contact','0900000000','+84900000000','bo@example.com','BO Child','holding','none',?)`).bind(registrationId, sessionId, at),
  ]);
  return { pathId, runningClassId, syllabusId, sessionId, registrationId };
}

async function provisionUser(prefix: string, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: prefix,
    displayName: prefix,
    permissionKeys,
  });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { identity: identity(subject, email) };
}

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://pino.cloudflareaccess.com",
    audience: ["bo"],
    expiresAt: 4_102_444_800,
  };
}
