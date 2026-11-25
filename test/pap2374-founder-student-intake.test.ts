import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const context = () => createRequestContext("development");
const centerA = createCanonicalId<"center">(), centerB = createCanonicalId<"center">(), unknown = createCanonicalId<"center">();
const now = new Date().toISOString();
let founder: AccessPrincipal, manager: AccessPrincipal, noIntake: AccessPrincipal;

beforeAll(async () => {
  const init = await ensureFounderBootstrap(db, context(), "pap2374-founder@pino.invalid");
  await ensurePermissionRegistry(db, context());
  const access = new AccessService(db);
  founder = await access.validatePrincipal({ userId: init.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${init.founderUserId}`, email: init.normalizedEmail });
  for (const center of [centerA, centerB]) {
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center, `pap2374-${center.slice(-8)}`, "PAP2374 QA Center", now, now).run();
  }
  async function actor(tag: string, permissionKeys: string[]) {
    const userId = createCanonicalId<"access_user">(), staffMemberId = createCanonicalId<"staff_member">();
    const email = `pap2374-${tag}@pino.invalid`;
    await db.batch([
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffMemberId, email, now, now),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId, staffMemberId, now, now),
    ]);
    const principal = await access.validatePrincipal({ userId, staffMemberId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email });
    const roleId = await access.createRole(context(), founder, { roleKey: `pap2374-${tag}`, displayName: tag, permissionKeys });
    await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId: centerA });
    return principal;
  }
  manager = await actor("manager", ["team.bo.access", "identity.parent_directory.view", "student.intake.create_center"]);
  noIntake = await actor("no-intake", ["team.bo.access", "identity.parent_directory.view"]);
});

const search = (principal: AccessPrincipal, centerId?: string) => executeBoAccessAsPrincipal(env, { method: "GET", path: "identity/parents/center-search", resource: centerId ? { centerId } : {}, body: { query: "", limit: 20 } }, principal);
const create = (principal: AccessPrincipal, centerId: string, tag: string) => executeBoAccessAsPrincipal(env, { method: "POST", path: "student-intakes/center", resource: { centerId }, idempotencyKey: `pap2374-intake-${tag}`, body: { displayName: `PAP2374 ${tag}`, birthYear: 2018, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY", relationshipType: "PARENT", effectiveFrom: now, guardianDisplayName: `QA Parent ${tag}`, contactType: "EMAIL", contactValue: `pap2374-${tag}@example.test` } }, principal);

describe("PAP-2374 Founder Center Student Intake authorization", () => {
  it("allows Founder to search both active Centers", async () => {
    expect((await search(founder, centerA)).status).toBe(200);
    expect((await search(founder, centerB)).status).toBe(200);
  });
  it("allows Founder to create a canonical Center Student and replay exactly once", async () => {
    const response = await create(founder, centerB, "founder");
    expect(response.status).toBe(201);
    const payload = response.body as { data: { studentProfileId: string; parentUserId: string; guardianRelationshipId: string } };
    expect(payload.data.studentProfileId).toBeTruthy();
    expect(await db.prepare("SELECT center_id,assigned_by_user_id FROM student_center_affiliations WHERE student_profile_id=?").bind(payload.data.studentProfileId).first()).toMatchObject({ center_id: centerB, assigned_by_user_id: founder.userId });
    const person = await db.prepare("SELECT person_id FROM student_profile_identity_view WHERE id=?").bind(payload.data.studentProfileId).first<{ person_id: string | null }>();
    expect(typeof person?.person_id).toBe("string");
    expect(person?.person_id).toBeTruthy();
    expect(await db.prepare("SELECT parent_user_id,student_id FROM guardian_relationships WHERE id=?").bind(payload.data.guardianRelationshipId).first()).toMatchObject({ parent_user_id: payload.data.parentUserId, student_id: payload.data.studentProfileId });
    const replay = await create(founder, centerB, "founder");
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({ data: payload.data });
  });
  it("retains scoped Manager access and denies wrong Center or missing Intake grant", async () => {
    expect((await search(manager, centerA)).status).toBe(200);
    expect((await search(manager, centerB)).status).toBe(403);
    expect((await search(noIntake, centerA)).status).toBe(403);
    expect((await create(manager, centerA, "manager")).status).toBe(201);
    expect((await create(manager, centerB, "wrong-center")).status).toBe(403);
    expect((await create(noIntake, centerA, "no-intake")).status).toBe(403);
  });
  it("rejects missing, malformed and nonexistent Center even for Founder", async () => {
    expect((await search(founder)).status).toBe(400);
    expect((await search(founder, "bad")).status).toBe(400);
    expect([403, 404]).toContain((await search(founder, unknown)).status);
    expect([403, 404]).toContain((await create(founder, unknown, "unknown")).status);
  });
});
