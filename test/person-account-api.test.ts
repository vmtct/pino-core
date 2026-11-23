// PAP-2271 · Core Person Accounts read/picker/eligibility API and PAP-2272 · ACTIVE Create Account.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const context = () => createRequestContext("development");
let access: AccessService;
let founder: AccessPrincipal;
let centerId: ReturnType<typeof createCanonicalId<"center">>;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), "pap2211-person-account-api@pino.invalid");
  access = new AccessService(db);
  founder = await access.validatePrincipal({
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  });
  centerId = createCanonicalId<"center">();
  const at = new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId, `pap2211-account-${centerId.slice(-8)}`, "PAP-2211 Account API QA", at, at).run();
});

async function seedStudentPerson(name: string) {
  const personId = createCanonicalId<"person">();
  const studentId = createCanonicalId<"student_profile">();
  const at = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO persons(id,mobile,created_at,updated_at,version,full_name,birth_precision) VALUES(?,NULL,?,?,1,?,'UNKNOWN')")
      .bind(personId, at, at, name),
    db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
      .bind(studentId, at, at),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
      .bind(studentId, personId, at),
    db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY',?, ?,NULL,1)")
      .bind(studentId, centerId, `PAP-2211-${studentId}`, at),
  ]);
  return personId;
}

describe("PAP-2211 M2 Person account API", () => {
  it("lists only persisted accounts and creates one ACTIVE account idempotently without issuing PIN/session", async () => {
    const personId = await seedStudentPerson("PAP-2211 QA Student");
    const scope = { centerId };
    const listPath = "identity/person-accounts?limit=10";
    const before = await executeBoAccessAsPrincipal(env, { method: "GET", path: listPath, resource: scope }, founder);
    expect(before.status).toBe(200);
    expect((before.body as { data: { items: unknown[] } }).data.items).toEqual([]);

    const key = `pap2211-account-${personId}`;
    const request = {
      method: "POST" as const,
      path: `identity/person-accounts/${personId}`,
      resource: scope,
      idempotencyKey: key,
      body: { expectedPersonVersion: 1 },
    };
    const first = await executeBoAccessAsPrincipal(env, request, founder);
    expect(first).toMatchObject({ status: 201, body: { data: { personId, status: "ACTIVE", version: 1, createdCenterId: centerId } } });
    expect(JSON.stringify(first.body)).not.toContain("temporaryPin");
    expect(JSON.stringify(first.body)).not.toContain("credentialVersion");

    const replay = await executeBoAccessAsPrincipal(env, request, founder);
    expect(replay.status).toBe(first.status);
    expect((replay.body as { data: unknown }).data).toEqual((first.body as { data: unknown }).data);

    // PAP-2272 · A fresh Create Account command returns the existing Account without duplicate audit.
    const duplicate = await executeBoAccessAsPrincipal(env, {
      ...request,
      idempotencyKey: `${key}-duplicate`,
    }, founder);
    expect(duplicate.status).toBe(201);
    expect((duplicate.body as { data: unknown }).data).toEqual((first.body as { data: unknown }).data);

    const after = await executeBoAccessAsPrincipal(env, { method: "GET", path: listPath, resource: scope }, founder);
    const rows = (after.body as { data: { items: Array<Record<string, unknown>> } }).data.items;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      personId,
      label: "PAP-2211 QA Student - — - —",
      roles: ["Student"],
      account: { status: "ACTIVE", version: 1, createdCenterId: centerId },
      loginReadiness: { mobileVerified: false, credentialReady: false, ready: false },
    });

    const pinRows = await db.prepare(`SELECT count(*) AS count FROM parent_pin_credentials credential
      JOIN person_parent_user_links link ON link.parent_user_id=credential.parent_user_id
      WHERE link.person_id=?`).bind(personId).first<{ count: number }>();
    const receiptRows = await db.prepare("SELECT count(*) AS count FROM command_receipts WHERE command_scope='identity.person_account.create' AND subject_id=?")
      .bind(personId).first<{ count: number }>();
    const auditRows = await db.prepare("SELECT count(*) AS count FROM audit_events WHERE action='identity.person_account_created' AND subject_id=?")
      .bind(personId).first<{ count: number }>();
    expect(pinRows?.count).toBe(0);
    expect(receiptRows?.count).toBe(2);
    expect(auditRows?.count).toBe(1);
  });

  it("PAP-2272 serializes concurrent Create Account commands for the same Person", async () => {
    const personId = await seedStudentPerson("PAP-2211 Concurrent QA Student");
    const request = (idempotencyKey: string) => executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: `identity/person-accounts/${personId}`,
      resource: { centerId },
      idempotencyKey,
      body: { expectedPersonVersion: 1 },
    }, founder);

    const [left, right] = await Promise.all([
      request(`pap2211-race-left-${personId}`),
      request(`pap2211-race-right-${personId}`),
    ]);
    expect(left.status).toBe(201);
    expect(right.status).toBe(201);
    expect((left.body as { data: unknown }).data).toEqual((right.body as { data: unknown }).data);

    const accountRows = await db.prepare("SELECT count(*) AS count FROM person_piner_accounts WHERE person_id=?")
      .bind(personId).first<{ count: number }>();
    const auditRows = await db.prepare("SELECT count(*) AS count FROM audit_events WHERE action='identity.person_account_created' AND subject_id=?")
      .bind(personId).first<{ count: number }>();
    const receiptRows = await db.prepare("SELECT count(*) AS count FROM command_receipts WHERE command_scope='identity.person_account.create' AND subject_id=?")
      .bind(personId).first<{ count: number }>();
    expect(accountRows?.count).toBe(1);
    expect(auditRows?.count).toBe(1);
    expect(receiptRows?.count).toBe(2);
  });

  it("denies Create Account when the Person has no eligible Student, Parent, or Guest link", async () => {
    const personId = createCanonicalId<"person">();
    const at = new Date().toISOString();
    await db.prepare("INSERT INTO persons(id,mobile,created_at,updated_at,version,full_name,birth_precision) VALUES(?,NULL,?,?,1,'Unlinked QA Person','UNKNOWN')")
      .bind(personId, at, at).run();

    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: `identity/person-accounts/${personId}`,
      resource: { centerId },
      idempotencyKey: `pap2211-unlinked-${personId}`,
      body: { expectedPersonVersion: 1 },
    }, founder);
    expect(response.status).toBe(422);
    const account = await db.prepare("SELECT 1 FROM person_piner_accounts WHERE person_id=?").bind(personId).first();
    expect(account).toBeNull();
  });

  it("denies account-list access to a BO principal without the account-view permission", async () => {
    const userId = createCanonicalId<"access_user">();
    const staffMemberId = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(staffMemberId, "PAP-2211 ACL QA", at, at),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(userId, staffMemberId, at, at),
    ]);
    const manager = await access.validatePrincipal({
      userId, staffMemberId, externalProvider: "local_password",
      externalSubject: `local-password:${userId}`, email: `pap2211-acl-${userId}@pino.invalid`,
    });
    const roleId = await access.createRole(context(), founder, {
      roleKey: `pap2211-account-acl-${userId.slice(-8)}`,
      displayName: "PAP-2211 BO entry without account access",
      permissionKeys: ["team.bo.access"],
    });
    await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });

    const response = await executeBoAccessAsPrincipal(env, {
      method: "GET", path: "identity/person-accounts", resource: { centerId },
    }, manager);
    expect(response.status).toBe(403);
  });
});
