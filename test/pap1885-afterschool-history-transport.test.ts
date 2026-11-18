// PAP-1885 — disposable local History read fixtures only, no PIN commands.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { ParentCenterMembershipReadService } from "../src/modules/identity/application/parent-center-membership-read-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessRequest } from "../src/transport/bo/bo-transport";

type CenterId = CanonicalId<"center">;
type ParentId = CanonicalId<"parent_user">;
const db = env.DB, at = "2026-11-17T01:00:00.000Z";
const testEnv: Env = {...env, STAFF_PASSWORD_PEPPER: "local-history-cursor-fixture-only-32-characters"};
const context = () => createRequestContext("development");
let a: CenterId, b: CenterId, access: AccessService, founder: AccessPrincipal, manager: AccessPrincipal, second: AccessPrincipal, viewer: AccessPrincipal;
async function center(): Promise<CenterId> {
  const id = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id, "history-" + id, "History fixture", at, at).run();
  return id;
}
async function user(canRead: boolean): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId, at, at).run();
  const roleId = await access.createRole(context(), founder, {
    roleKey: "history-" + userId.slice(-12), displayName: "History fixture",
    permissionKeys: ["team.bo.access", "identity.parent_directory.view", ...(canRead ? ["identity.afterschool_pin.issue"] : [])],
  });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId: a });
  return { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: userId, email: userId + "@pino.invalid" };
}
async function parent(centers: CenterId[], account = true): Promise<ParentId> {
  const id = createCanonicalId();
  const record = await new ParentUserService(db).create(context(), { displayName: "History fixture", contacts: [{ identifierType: "EMAIL", value: id + "@pino.invalid", isPrimary: true }] });
  for (const c of centers) await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?)").bind(record.id,c,"history-test",at).run();
  if (account) {
    // Inert synthetic revoked row, not a usable credential; required only for directory existence.
    await db.prepare("INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,changed_at,updated_at) VALUES(?,1,?,?,1,0,'REVOKED',?,?,?)").bind(record.id,"a".repeat(43),"b".repeat(22),at,at,at).run();
  }
  return record.id;
}
async function event(parentId: ParentId, centerId: CenterId) {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,'identity.parent_pin_issued','parent_pin_credential',?,'succeeded',?,?,1)").bind(id,at,createCanonicalId(),founder.userId,parentId,env.APP_ENV,JSON.stringify({afterschoolCenterId:centerId,internalMarker:"not-public"})).run();
  return id;
}
function call(actor: AccessPrincipal, parentId: ParentId, centerId: CenterId, query = "", overrides: Partial<BoAccessRequest> = {}) {
  return executeBoAccessAsPrincipal(testEnv,{method:"GET",path:`identity/afterschool-users/${parentId}/history${query}`,resource:{centerId},...overrides},actor);
}
function data(response: Awaited<ReturnType<typeof call>>) {
  return (response.body as { data: { events: {id:string}[]; nextCursor: string|null } }).data;
}
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(db,context(),"history-founder@pino.invalid");
  await ensurePermissionRegistry(db,context());
  access = new AccessService(db);
  founder = {userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"history-founder",email:boot.normalizedEmail};
  a=await center(); b=await center();
  manager=await user(true); second=await user(true); viewer=await user(false);
});
describe("PAP-1885 private BO History", () => {
  it("returns selected Center only, even for Founder; rejects foreign parent/Center, missing account and malformed queries", async () => {
    const p=await parent([a,b]), pa=await event(p,a), pb=await event(p,b);
    const res=await call(manager,p,a);
    expect(res.status).toBe(200);
    expect(data(res).events.map(x=>x.id)).toEqual([pa]);
    expect(JSON.stringify(res.body)).not.toContain("not-public");
    const fb=await call(founder,p,b);
    expect(fb.status).toBe(200);
    expect(data(fb).events.map(x=>x.id)).toEqual([pb]);
    expect((await call(viewer,p,a)).status).toBe(403);
    expect((await call(manager,p,b)).status).toBe(403);
    expect((await call(manager,await parent([b]),a)).status).toBe(404);
    expect((await call(manager,await parent([a],false),a)).status).toBe(404);
    expect((await call(manager,p,a,"?limit=1&limit=1")).status).toBe(400);
    expect((await call(manager,p,a,"?afterParentId="+p)).status).toBe(400);
    expect((await call(manager,p,a,"",{method:"POST"})).status).toBe(400);
  });
  it("paginates with an opaque scope-bound cursor and fails closed on tampering", async () => {
    const p=await parent([a,b]), other=await parent([a]);
    const ids=[await event(p,a),await event(p,a)].sort().reverse();
    const first=await call(manager,p,a,"?limit=1");
    expect(first.status).toBe(200);
    const token=data(first).nextCursor;
    expect(token).not.toBeNull();
    expect(data(first).events.map(x=>x.id)).toEqual([ids[0]]);
    const query="?limit=1&cursor="+encodeURIComponent(token!);
    const next=await call(manager,p,a,query);
    expect(next.status).toBe(200);
    expect(data(next)).toMatchObject({events:[{id:ids[1]}],nextCursor:null});
    expect((await call(second,p,a,query)).status).toBe(400);
    expect((await call(manager,other,a,query)).status).toBe(400);
    const f=await call(founder,p,a,"?limit=1");
    expect(f.status).toBe(200);
    expect(data(f).nextCursor).not.toBeNull();
    expect((await call(founder,p,b,"?cursor="+encodeURIComponent(data(f).nextCursor!))).status).toBe(400);
    const tampered=(token![0]==="A"?"B":"A")+token!.slice(1);
    expect((await call(manager,p,a,"?cursor="+tampered)).status).toBe(400);
  });
  it("fails closed when current membership disappears during read", async () => {
    const p=await parent([a]); const id=await event(p,a);
    const service=new ParentCenterMembershipReadService(db);
    const original=service.read.bind(service);
    const spy=vi.spyOn(ParentCenterMembershipReadService.prototype,"read").mockImplementationOnce(input=>original(input)).mockResolvedValueOnce(null);
    try {
      const res=await call(manager,p,a);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(id);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally { spy.mockRestore(); }
  });
});
