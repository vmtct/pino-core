import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchStagingCenterAffiliationFixture } from "../src/transport/bo/staging-center-affiliation-fixture-transport";

const db = env.DB;
const hash = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
const at = () => new Date().toISOString();
const context = () => createRequestContext("staging");
const command = (studentId: string, centerId: string, expectedStudentVersion = 1, idempotencyKey = hash()) => ({
  method: "POST", path: "staging-fixtures/center-affiliations", idempotencyKey,
  body: { studentId, centerId, expectedStudentVersion },
});
async function center() {
  const id = createCanonicalId<"center">(), now = at();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id, "pap1181-qa-" + id.slice(-12), "PAP-1181 local QA Center", now, now).run();
  return id;
}
async function actor(centerId: string, global = false) {
  await ensurePermissionRegistry(db, context());
  const id = createCanonicalId<"access_user">(), roleId = createCanonicalId<"access_role">(), now = at();
  const roleKey = "pap1181-test-" + id.slice(-12);
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id, now, now),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)")
      .bind(roleId, roleKey, "PAP-1181 QA-only Center role", now, now),
  ]);
  for (const key of ["team.bo.access","student.profile.view","identity.staging_affiliation_fixture.manage"]) {
    const p = await db.prepare("SELECT id FROM access_permissions WHERE permission_key=?").bind(key).first<{id: string}>();
    expect(p?.id).toBeTruthy();
    await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)")
      .bind(roleId,p!.id,now).run();
  }
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,?,?,?,'active',?)")
    .bind(createCanonicalId<"access_role_assignment">(),id,roleId,global?"GLOBAL":"CENTER",global?null:centerId,now,now).run();
  return {
    userId: id, staffMemberId: null, email: "pap1181@example.invalid",
    externalProvider: "local_password", externalSubject: "local-pap1181",
  } satisfies AccessPrincipal;
}
async function student(name = "[QA PAP-1232] Student") {
  const suffix = createCanonicalId<"student_profile">().slice(-12);
  const now = at();
  const result = await new StudentIntakeService(db).create(context(), {
    displayName: name + " " + suffix,
    birthYear: 2018, birthMonth: 8, birthDay: 12, birthPrecision: "FULL_DATE",
    relationshipType: "PARENT", effectiveFrom: now,
    guardianDisplayName: "[QA PAP-1232] Parent " + suffix,
    contactType: "EMAIL", contactValue: "pap1232-" + suffix + "@example.invalid",
    idempotencyKeyHash: hash(), requestFingerprint: hash(),
  });
  return result.studentProfileId;
}
async function write(principal: AccessPrincipal, request: ReturnType<typeof command>, environment: "staging" | "production" = "staging") {
  return dispatchStagingCenterAffiliationFixture({ ...env, APP_ENV: environment },
    createRequestContext(environment), new AccessService(db), principal, request);
}
async function count(table: string, clause: string, subjectId: string): Promise<number> {
  const result = await db.prepare("SELECT COUNT(*) n FROM " + table + " WHERE " + clause).bind(subjectId).first<{n:number}>();
  return result?.n ?? 0;
}
describe("PAP-1181 Staging-only Center affiliation fixture safety", () => {
  it("creates a single authentic Intake-linked QA affiliation with exactly one audit and receipt; exact-key replay", async () => {
    const centerA = await center(), user = await actor(centerA), studentId = await student();
    const idempotencyKey = hash(), req = command(studentId, centerA, 1, idempotencyKey);
    const first = await write(user, req);
    expect(first?.status).toBe(201);
    expect(first?.body.data).toMatchObject({studentId,centerId:centerA,version:1,reused:false});
    const replay = await write(user, req);
    expect(replay?.status).toBe(200);
    expect(replay?.body.data).toMatchObject({studentId,centerId:centerA,reused:true});
    expect(await count("student_center_affiliations","student_profile_id=?",studentId)).toBe(1);
    expect(await count("audit_events","subject_id=? AND action='identity.staging_center_affiliation_fixture_created'",studentId)).toBe(1);
    expect(await count("command_receipts","subject_id=? AND command_scope='identity.staging_affiliation'",studentId)).toBe(1);
    await expect(write(user, command(studentId, centerA))).rejects.toThrow();
    await expect(write(user, command(studentId, centerA, 2, idempotencyKey))).rejects.toThrow(/idempotency/);
  });

  it("refuses non-QA Student and stale expectedVersion without partial audit or affiliation", async () => {
    const centerA = await center(), user = await actor(centerA), nonQa = await student("Normal student");
    await expect(write(user, command(nonQa, centerA))).rejects.toThrow();
    expect(await count("student_center_affiliations","student_profile_id=?",nonQa)).toBe(0);
    expect(await count("audit_events","subject_id=? AND action='identity.staging_center_affiliation_fixture_created'",nonQa)).toBe(0);
    const qa = await student();
    await expect(write(user, command(qa, centerA, 2))).rejects.toThrow();
    expect(await count("student_center_affiliations","student_profile_id=?",qa)).toBe(0);
  });

  it("denies wrong Center and GLOBAL-only grants for mutation even with valid read permission", async () => {
    const centerA = await center(), centerB = await center(), user = await actor(centerA), qa = await student();
    await expect(write(user,command(qa,centerB))).rejects.toThrow(/not permitted|permission/i);
    const global = await actor(centerA, true);
    await expect(write(global,command(qa,centerA))).rejects.toThrow(/not permitted|permission/i);
    expect(await count("student_center_affiliations","student_profile_id=?",qa)).toBe(0);
  });

  it("fails closed in Production without mutating DB", async () => {
    const centerA = await center(), user = await actor(centerA), qa = await student();
    await expect(write(user, command(qa, centerA), "production")).rejects.toThrow(/Staging/);
    expect(await count("student_center_affiliations","student_profile_id=?",qa)).toBe(0);
  });

  it("rejects concurrent competing writes, leaving one audited owner and one receipt", async () => {
    const centerA = await center(), user = await actor(centerA), qa = await student();
    const results = await Promise.allSettled([
      write(user, command(qa, centerA)), write(user, command(qa, centerA)),
    ]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(await count("student_center_affiliations","student_profile_id=?",qa)).toBe(1);
    expect(await count("audit_events","subject_id=? AND action='identity.staging_center_affiliation_fixture_created'",qa)).toBe(1);
    expect(await count("command_receipts","subject_id=? AND command_scope='identity.staging_affiliation'",qa)).toBe(1);
  });
});
