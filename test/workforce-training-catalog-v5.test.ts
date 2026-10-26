import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import type { InternalTrainingAuthorizer } from "../src/modules/workforce/application/internal-training-service";
import { TrainingCatalogV5Service, normalizeTrainingCatalogV5 } from "../src/modules/workforce/application/training-catalog-v5-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";

const db = env.DB;
let manager: AccessPrincipal;
let granted = new Set<string>();
let serial = 0;
const access: InternalTrainingAuthorizer = {
  authorize: (_principal, permission) => granted.has(permission) ? Promise.resolve() :
    Promise.reject(new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Denied", category: "forbidden", httpStatus: 403 })),
};
const svc = () => new TrainingCatalogV5Service(db, access, () => new Date("2026-10-21T08:00:00.000Z"));
const base = (code: string) => ({
  code, title: "Training " + code, summary: "PINO OJT", description: "Thực hành trực tiếp tại PINO",
  path: "Reception", track: "FD", minHours: 25, popular: true, popularityRank: 2,
  guideUrl: "/guides/fd2-demo.html", active: true,
});
const key = () => {
  const n = ++serial;
  return { idempotencyKeyHash: n.toString(16).padStart(64, "0"), requestFingerprint: (1000 + n).toString(16).padStart(64, "0") };
};

describe("PAP-848 Training Catalog V5 metadata overlay", () => {
  beforeAll(async () => {
    const staffId = createCanonicalId<"staff_member">(), userId = createCanonicalId<"access_user">();
    const t = "2026-10-21T08:00:00.000Z";
    await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
      .bind(staffId, "BO Manager", t, t).run();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
      .bind(userId, staffId, t, t).run();
    manager = {userId, staffMemberId: staffId, externalProvider:"local_password", externalSubject:userId, email:"manager@pino.test"};
  });
  beforeEach(() => {granted = new Set(["workforce.training.view","workforce.training.manage"]);});
  it("shares canonical F0 module identity and stores only metadata (no lesson or quiz)", async () => {
    const c = await svc().create(createRequestContext("development"), manager, {catalog:base("FDMETA"+serial), replay:key()});
    expect(c.revision).toBe(1);
    expect(c.minHours).toBe(25);
    expect(c.guideUrl).toBe("/guides/fd2-demo.html");
    const legacy = await db.prepare("SELECT module_key,status FROM workforce_training_modules WHERE id=?").bind(c.moduleId).first<{module_key:string;status:string}>();
    expect(legacy?.module_key).toMatch(/^v5-/);
    expect(legacy?.status).toBe("DRAFT");
    const versions = await db.prepare("SELECT COUNT(*) n FROM workforce_training_module_versions WHERE module_id=?").bind(c.moduleId).first<{n:number}>();
    expect(versions?.n).toBe(0);
    const page = await svc().list(manager,{query:c.code,popularOnly:true});
    expect(page.total).toBe(1);
    expect(page.items[0]?.moduleId).toBe(c.moduleId);
  });
  it("applies validated metadata and bounded popular ordering", async () => {
    const a = await svc().create(createRequestContext("development"),manager,{catalog:{...base("PA"+serial),popularityRank:2},replay:key()});
    const b = await svc().create(createRequestContext("development"),manager,{catalog:{...base("PB"+serial),popularityRank:1},replay:key()});
    const all = await svc().list(manager, {limit:100, popularOnly:true});
    expect(all.items.findIndex(x=>x.moduleId===b.moduleId)).toBeLessThan(all.items.findIndex(x=>x.moduleId===a.moduleId));
    expect(all.items.some(x=>x.code===a.code)).toBe(true);
    expect(all.items.some(x=>x.code===b.code)).toBe(true);
  });
  it("enforces prerequisites as references and disallows cycles", async () => {
    const b = await svc().create(createRequestContext("development"),manager,{catalog:base("PREB"+serial),replay:key()});
    const a = await svc().create(createRequestContext("development"),manager,{catalog:{...base("PREA"+serial),prerequisiteModuleIds:[b.moduleId]},replay:key()});
    expect(a.prerequisiteModuleIds).toEqual([b.moduleId]);
    await expect(svc().update(createRequestContext("development"),manager,b.moduleId,{
      catalog:{...base(b.code),prerequisiteModuleIds:[a.moduleId]},expectedRevision:1,replay:key(),
    })).rejects.toMatchObject({httpStatus:400});
    await expect(svc().update(createRequestContext("development"),manager,a.moduleId,{
      catalog:{...base(a.code),prerequisiteModuleIds:[a.moduleId]},expectedRevision:1,replay:key(),
    })).rejects.toMatchObject({httpStatus:400});
  });
  it("updates revision, detects stale optimistic writes and retains audit", async () => {
    const c = await svc().create(createRequestContext("development"),manager,{catalog:base("UPD"+serial),replay:key()});
    const result = await svc().update(createRequestContext("development"),manager,c.moduleId,{
      catalog:{...base(c.code),title:"Updated via BO",minHours:70,popular:false,guideUrl:null},expectedRevision:1,replay:key(),
    });
    expect(result.revision).toBe(2);
    expect(result.minHours).toBe(70);
    expect(result.popular).toBe(false);
    expect(result.guideUrl).toBeNull();
    await expect(svc().update(createRequestContext("development"),manager,c.moduleId,{catalog:base(c.code),expectedRevision:1,replay:key()}))
      .rejects.toMatchObject({httpStatus:409});
    const audit=await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action LIKE 'WORKFORCE_TRAINING_V5_%'")
      .bind(c.moduleId).first<{n:number}>();
    expect(audit?.n).toBe(2);
  });
  it("replays identical create/update and rejects fingerprint change", async () => {
    const r=key(), catalog=base("REPLAY"+serial);
    const a=await svc().create(createRequestContext("development"),manager,{catalog,replay:r});
    const b=await svc().create(createRequestContext("development"),manager,{catalog,replay:r});
    expect(b.moduleId).toBe(a.moduleId);
    await expect(svc().create(createRequestContext("development"),manager,{catalog,replay:{...r,requestFingerprint:"f".repeat(64)}}))
      .rejects.toMatchObject({httpStatus:409});
    const update=key();
    const result=await svc().update(createRequestContext("development"),manager,a.moduleId,{catalog:{...catalog,title:"Rev2"},expectedRevision:1,replay:update});
    expect(result.revision).toBe(2);
    const repeated=await svc().update(createRequestContext("development"),manager,a.moduleId,{catalog:{...catalog,title:"Rev2"},expectedRevision:1,replay:update});
    expect(repeated.revision).toBe(2);
  });
  it("rejects unsafe URLs, incorrect integers, duplicate prerequisite IDs and invalid codes", () => {
    expect(()=>normalizeTrainingCatalogV5({...base("ABC"),guideUrl:"javascript:alert(1)"})).toThrow();
    expect(()=>normalizeTrainingCatalogV5({...base("ABC"),minHours:-1})).toThrow();
    expect(()=>normalizeTrainingCatalogV5({...base("ABC"),code:"Hài"})).toThrow();
    expect(()=>normalizeTrainingCatalogV5({...base("ABC"),prerequisiteModuleIds: ["bad-id" as CanonicalId<"workforce_training_module">]})).toThrow();
  });
  it("denies unauthorized reads/writes without surfacing metadata", async () => {
    granted.clear();
    await expect(svc().list(manager,{})).rejects.toMatchObject({httpStatus:403});
    await expect(svc().create(createRequestContext("development"),manager,{catalog:base("DENY"+serial),replay:key()}))
      .rejects.toMatchObject({httpStatus:403});
  });
});
