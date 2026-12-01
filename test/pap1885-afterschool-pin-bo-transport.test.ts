// PAP-1885 — Afterschool BO Center-only first PIN (Epic PAP-1832 PNR-IDENTITY).
// Disposable local Cloudflare D1 fixtures. No Staging role or PIN writes.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
type CenterId = CanonicalId<"center">;
type ParentId = CanonicalId<"parent_user">;
type PersonId = CanonicalId<"person">;
const at = "2026-11-13T01:00:00.000Z";
const personByParent = new Map<ParentId, PersonId>();
const legacyIssuePathFor = (id: ParentId) => `identity/afterschool-users/${id}/pin/issue-initial`;
const pathFor = (id: ParentId) => {
  const personId = personByParent.get(id);
  if (!personId) throw new Error("Parent fixture has no canonical Person link");
  return `identity/afterschool-users/person/${personId}/pin/issue-initial`;
};
const resetPathFor = (id: ParentId) => `identity/afterschool-users/${id}/pin/reset`;
let access: AccessService, founder: AccessPrincipal, manager: AccessPrincipal, viewer: AccessPrincipal;
let a: CenterId, b: CenterId, seq = 40_000_000;
const context = () => createRequestContext("development");
async function center(label: string): Promise<CenterId> {
  const id = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id, "pap1885-s1d-" + id, label, at, at).run();
  return id;
}
async function parent(centerId: CenterId, verified = true) {
  const phone = `+849${seq++}`;
  const record = await new ParentUserService(db).create(context(), {
    displayName: "PAP1885 BO transport", contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?)")
    .bind(record.id, centerId, "pap1885-s1d", at).run();
  const linkedPerson = await db.prepare("SELECT person_id FROM person_parent_user_links WHERE parent_user_id=?")
    .bind(record.id).first<{ person_id: string }>();
  if (!linkedPerson) throw new Error("Parent fixture did not bootstrap its canonical Person");
  const personId = linkedPerson.person_id as PersonId;
  personByParent.set(record.id, personId);
  await db.prepare("UPDATE persons SET mobile=?,updated_at=?,version=version+1 WHERE id=?")
    .bind(phone, at, personId).run();
  if (verified) await db.prepare("UPDATE parent_contact_identifiers SET verified_at=created_at WHERE parent_user_id=? AND identifier_type='PHONE'")
    .bind(record.id).run();
  return { id: record.id, personId, phone };
}
async function user(label: string, issued: boolean, reset = false): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId, at, at).run();
  const roleId = await access.createRole(context(), founder, {
    roleKey: label + "-" + userId.slice(-8), displayName: label,
    permissionKeys: ["team.bo.access", "identity.parent_directory.view", ...(issued ? ["identity.afterschool_pin.issue"] : []), ...(reset ? ["identity.afterschool_pin.reset"] : [])],
  });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId: a });
  return { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: label, email: label + "@pino.invalid" };
}
function request(id: ParentId, centerId: CenterId, _phone: string, overrides: Partial<BoAccessRequest> = {}): BoAccessRequest {
  return { method: "POST", path: pathFor(id), resource: { centerId }, body: {}, ...overrides };
}
// The worker secret is injected by deployment in Staging; local test uses a disposable fixture only.
const localEnv: Env = { ...env, PARENT_PIN_PEPPER: "pap1885-s1d-local-only-pepper-never-staging-2026" };
const call = (p: AccessPrincipal, r: BoAccessRequest) => executeBoAccessAsPrincipal(localEnv, r, p);
const count = async (id: ParentId) => (await db.prepare("SELECT count(*) n FROM parent_pin_credentials WHERE parent_user_id=?")
  .bind(id).first<{ n: number }>())?.n ?? 0;
const audits = async (id: ParentId) => (await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='identity.parent_pin_issued'")
  .bind(id).first<{ n: number }>())?.n ?? 0;

async function pinAudit(id: ParentId, action: "issued" | "reset") {
  const event = await db.prepare(
    "SELECT payload_json FROM audit_events WHERE subject_type='parent_pin_credential' AND subject_id=? AND action=?",
  ).bind(id, "identity.parent_pin_" + action).first<{ payload_json: string }>();
  expect(event).not.toBeNull();
  return JSON.parse(event!.payload_json) as Record<string, unknown>;
}

beforeAll(async () => {
  const boot = await ensureFounderBootstrap(db, context(), "pap1885-s1d-founder@pino.invalid");
  await ensurePermissionRegistry(db, context());
  access = new AccessService(db);
  founder = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "pap1885-s1d-founder", email: boot.normalizedEmail };
  a = await center("Afterschool A");
  b = await center("Afterschool B");
  manager = await user("pap1885-s1d-manager", true);
  viewer = await user("pap1885-s1d-viewer", false);
});

describe("PAP-1885 S1-D guarded BO first PIN service-binding", () => {
  it("Center-granted Manager first-issues once and replay is 409 without secret in audit", async () => {
    const p = await parent(a);
    expect((await call(manager, {
      method: "POST", path: legacyIssuePathFor(p.id), resource: { centerId: a },
      body: { confirmedPhone: p.phone },
    })).status).toBe(404);
    const one = await call(manager, request(p.id, a, p.phone));
    expect(one.status).toBe(201);
    const data = (one.body as { data: { temporaryPin: string; personId: string; centerId: string } }).data;
    expect(data).toMatchObject({ personId: p.personId, centerId: a });
    expect(data.temporaryPin).toMatch(/^\d{6}$/);
    const audit = await pinAudit(p.id, "issued");
    expect(audit).toMatchObject({ afterschoolCenterId: a, credentialVersion: 1 });
    expect(audit).not.toHaveProperty("temporaryPin");
    expect(audit).not.toHaveProperty("confirmedPhone");
    expect(await count(p.id)).toBe(1);
    expect(await audits(p.id)).toBe(1);
    expect((await call(manager, request(p.id, a, p.phone))).status).toBe(409);
    expect(await count(p.id)).toBe(1);
    expect(await audits(p.id)).toBe(1);
  });
  it("Founder can issue within an active Center without a synthetic Manager role", async () => {
    const p = await parent(b);
    expect((await call(founder, request(p.id, b, p.phone))).status).toBe(201);
    expect(await count(p.id)).toBe(1);
  });
  it("ungranted BO Viewer, wrong Center and Center mismatch are denied without PIN", async () => {
    const p = await parent(a), foreign = await parent(b);
    expect((await call(viewer, request(p.id, a, p.phone))).status).toBe(403);
    expect((await call(manager, request(p.id, b, p.phone))).status).toBe(403);
    expect((await call(manager, request(foreign.id, a, foreign.phone))).status).toBe(404);
    expect(await count(p.id)).toBe(0);
    expect(await count(foreign.id)).toBe(0);
  });
  it("first issue accepts an unverified phone without verifying it; reset and client overrides remain guarded", async () => {
    const p = await parent(a, false);
    expect((await call(manager, request(p.id, a, p.phone))).status).toBe(201);
    expect(await count(p.id)).toBe(1);
    const contact = await db.prepare(
      "SELECT verified_at FROM parent_contact_identifiers WHERE parent_user_id=? AND identifier_type='PHONE'",
    ).bind(p.id).first<{ verified_at: string | null }>();
    expect(contact?.verified_at).toBeNull();

    const reset = request(p.id, a, p.phone, {
      path: resetPathFor(p.id), body: { confirmedPhone: p.phone },
    });
    expect((await call(founder, reset)).status).toBe(409);
    expect(await count(p.id)).toBe(1);
    const resetAudits = await db.prepare(
      "SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='identity.parent_pin_reset'",
    ).bind(p.id).first<{ n: number }>();
    expect(resetAudits?.n ?? 0).toBe(0);

    const other = await parent(a);
    expect((await call(manager, request(other.id, a, other.phone, {
      body: { confirmedPhone: "+84999999999" },
    }))).status).toBe(400);
    expect(await count(other.id)).toBe(0);
    expect(await audits(other.id)).toBe(0);
  });
  it("absent Center, extra body fields and invalid HTTP method are rejected before writes", async () => {
    const p = await parent(a);
    expect((await call(manager, request(p.id, a, p.phone, { resource: {} }))).status).toBe(400);
    expect((await call(manager, request(p.id, a, p.phone, { body: { confirmedPhone: p.phone, reset: true } }))).status).toBe(400);
    expect((await call(manager, request(p.id, a, p.phone, { method: "GET" }))).status).toBe(400);
    expect(await count(p.id)).toBe(0);
  });
});

describe("PAP-1885 guarded BO PIN reset service-binding", () => {

  it("PAP-2185: Founder resets in selected active Center without a synthetic Manager assignment, but contact and membership remain required", async () => {
    const p = await parent(b);
    const reset = (centerId: CenterId, phone = p.phone) => request(p.id, centerId, phone, {
      path: resetPathFor(p.id), body: { confirmedPhone: phone },
    });
    expect((await call(founder, reset(b))).status).toBe(409);
    expect((await call(founder, request(p.id, b, p.phone))).status).toBe(201);
    expect((await call(founder, reset(a))).status).toBe(404);
    expect((await call(founder, reset(b, "+84999999999"))).status).toBe(409);
    const result = await call(founder, reset(b));
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ data: { parentId: p.id, centerId: b, credentialVersion: 2 } });
    expect(await pinAudit(p.id, "reset")).toMatchObject({ afterschoolCenterId: b, credentialVersion: 2 });
  });
  it("requires a separate Center reset grant and an existing account", async () => {
    const resetter = await user("pap1885-s1d-resetter", false, true);
    const p = await parent(a);
    const reset = (centerId: CenterId) => request(p.id, centerId, p.phone, {
      path: resetPathFor(p.id), body: { confirmedPhone: p.phone },
    });
    expect((await call(resetter, reset(a))).status).toBe(409);
    expect(await count(p.id)).toBe(0);
    expect((await call(manager, request(p.id, a, p.phone))).status).toBe(201);
    expect((await call(manager, reset(a))).status).toBe(403);
    expect((await call(resetter, reset(b))).status).toBe(403);
    const response = await call(resetter, reset(a));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { parentId: p.id, centerId: a, credentialVersion: 2 } });
    const audit = await pinAudit(p.id, "reset");
    expect(audit).toMatchObject({ afterschoolCenterId: a, credentialVersion: 2 });
    expect(audit).not.toHaveProperty("temporaryPin");
    expect(audit).not.toHaveProperty("confirmedPhone");
    expect(await count(p.id)).toBe(1);
    expect(await audits(p.id)).toBe(1);
  });
});

describe("PAP-1885 S3 Afterschool directory", () => {
  it("returns the selected Center verified phone and PIN status only, with a stable cursor", async () => {
    const local = await parent(a);
    const unissued = await parent(a);
    const foreign = await parent(b);
    expect((await call(manager, request(local.id, a, local.phone))).status).toBe(201);
    expect((await call(founder, request(foreign.id, b, foreign.phone))).status).toBe(201);

    const result = await call(manager, { method: "GET", path: "identity/afterschool-users", resource: { centerId: a } });
    expect(result.status).toBe(200);
    const directory = (result.body as { data: {
      scopeCenterId: string;
      items: { parentId: string; maskedPhone: string | null; phoneDisplay?:string; pinStatus: string; centerName: string }[];
    } }).data;
    expect(directory.scopeCenterId).toBe(a);
    const account = directory.items.find(item => item.parentId === local.id);
    expect(account?.maskedPhone).toContain("••••");
    expect(account?.phoneDisplay).toBe(local.phone);
    expect(account?.pinStatus).toBe("TEMPORARY");
    expect(account?.centerName).toBe("Afterschool A");
    expect(directory.items.every(item => item.centerName === "Afterschool A")).toBe(true);
    const serialized = JSON.stringify(result.body);
    for (const excluded of [foreign.id, unissued.id, foreign.phone, unissued.phone, "Afterschool B", "pin_hash", "pin_salt", '"temporaryPin"']) {
      expect(serialized).not.toContain(excluded);
    }

    const first = await call(manager, { method: "GET", path: "identity/afterschool-users?limit=1", resource: { centerId: a } });
    const firstPage = (first.body as { data: { nextParentId: string } }).data;
    expect(first.status).toBe(200);
    expect(firstPage.nextParentId).toBeTruthy();
    const second = await call(manager, {
      method: "GET", path: "identity/afterschool-users?limit=1&afterParentId=" + firstPage.nextParentId,
      resource: { centerId: a },
    });
    const secondPage = (second.body as { data: { items: { parentId: string }[] } }).data;
    expect(second.status).toBe(200);
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.parentId).not.toBe(firstPage.nextParentId);
  });

  it("PAP-2479 existing authorized scoped picker displays canonical mobile without exposing credentials",async()=>{
    const local=await parent(a),foreign=await parent(b);
    const read={method:"GET",path:"identity/afterschool-users/person-options?limit=50&search="+local.phone.slice(-4),resource:{centerId:a}};
    const result=await call(manager,read);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({data:{scopeCenterId:a,items:[{personId:local.personId,mobileDisplay:local.phone,mobileLastFour:local.phone.slice(-4),roles:["Parent"]}]}});
    const serialized=JSON.stringify(result.body);
    for(const excluded of [foreign.personId,foreign.phone,"pin_hash","pin_salt",'"temporaryPin"'])expect(serialized).not.toContain(excluded);
    const out=await call(manager,{...read,path:"identity/afterschool-users/person-options?limit=50&search="+foreign.phone.slice(-4)});
    expect(out.status).toBe(200);expect(out.body).toMatchObject({data:{items:[]}});
    expect((await call(viewer,read)).status).toBe(403);
    expect((await call(manager,{...read,resource:{centerId:b}})).status).toBe(403);
    expect(await count(local.id)).toBe(0);
    const unverified=await parent(a,false);
    expect((await call(manager,request(unverified.id,a,unverified.phone))).status).toBe(201);
    const directory=await call(manager,{method:"GET",path:"identity/afterschool-users?limit=50",resource:{centerId:a}});
    const rows=(directory.body as {data:{items:{parentId:string;phoneDisplay?:string}[]}}).data.items;
    expect(rows.find(r=>r.parentId===unverified.id)?.phoneDisplay).toBeUndefined();
  });
  it("rejects the BO directory-only Viewer, a foreign Center and ambiguous pagination", async () => {
    const read = { method: "GET", path: "identity/afterschool-users", resource: { centerId: a } };
    expect((await call(viewer, read)).status).toBe(403);
    expect((await call(manager, { ...read, resource: { centerId: b } })).status).toBe(403);
    expect((await call(manager, { ...read, resource: {} })).status).toBe(400);
    expect((await call(manager, { ...read, path: read.path + "?limit=1&limit=2" })).status).toBe(400);
  });
});
