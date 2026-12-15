import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { deterministicId, Pap21LegacyImportService, type Pap21ImportEnvelope, type Pap21ImportPayload } from "../src/modules/legacy-import/application/pap21-legacy-import-service";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "pap21-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
});

describe("PAP-21 governed legacy import", () => {
  it("accepts the Founder route but rejects an unattested envelope", async () => {
    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "legacy-imports/pap21/dry-run",
      body: {},
    }, founder);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT" } });
  });

  it("rolls back canonical Person and actor-link rows when a Person fact violates the schema", async () => {
    const envelope = await syntheticEnvelope();
    const failedStudent = envelope.payload.students[0]!;
    failedStudent.displayName = "x".repeat(161);
    envelope.bundleDigest = await digest(envelope.payload);
    const service = new Pap21LegacyImportService(db, envelope.bundleDigest);

    await expect(service.execute(createRequestContext("development"), founder, envelope)).rejects.toThrow(/CHECK constraint failed/);

    const parentLegacyId = envelope.payload.parents[0]!.legacyId;
    const parentId = await deterministicId("parent", parentLegacyId);
    const parentPersonId = await deterministicId("person-parent", parentLegacyId);
    const studentId = await deterministicId("student", failedStudent.legacyId);
    const studentPersonId = await deterministicId("person-student", failedStudent.legacyId);
    const rollback = await db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM parent_users WHERE id=?) parent_actors,
        (SELECT COUNT(*) FROM student_profiles WHERE id=?) student_actors,
        (SELECT COUNT(*) FROM persons WHERE id IN (?,?)) persons,
        (SELECT COUNT(*) FROM person_parent_user_links WHERE parent_user_id=? AND person_id=?) parent_links,
        (SELECT COUNT(*) FROM person_student_profile_links WHERE student_profile_id=? AND person_id=?) student_links,
        (SELECT COUNT(*) FROM legacy_id_mappings WHERE source_scope='pino-crm-pap21-2026-09-23' OR source_scope LIKE 'pino-crm-pap21-2026-09-23/%') mappings,
        (SELECT COUNT(*) FROM audit_events WHERE action='PAP21_LEGACY_IMPORT_APPLIED') receipts
    `).bind(parentId,studentId,parentPersonId,studentPersonId,parentId,parentPersonId,studentId,studentPersonId)
      .first<{parent_actors:number;student_actors:number;persons:number;parent_links:number;student_links:number;mappings:number;receipts:number}>();
    expect(rollback).toEqual({ parent_actors: 0, student_actors: 0, persons: 0, parent_links: 0, student_links: 0, mappings: 0, receipts: 0 });
  });

  it("dry-runs, imports atomically, preserves provenance, and retries as a deterministic no-op", async () => {
    const envelope = await syntheticEnvelope();
    const service = new Pap21LegacyImportService(db, envelope.bundleDigest);

    const retired = new Pap21LegacyImportService(db, envelope.bundleDigest, "RETIRED");
    await expect(retired.dryRun(envelope)).rejects.toThrow("PAP21_LEGACY_SERVICE_UNIT_IMPORT_RETIRED");
    await expect(retired.execute(createRequestContext("development"), founder, envelope)).rejects.toThrow("PAP21_LEGACY_SERVICE_UNIT_IMPORT_RETIRED");
    const dry = await service.dryRun(envelope);
    expect(dry).toMatchObject({
      status: "READY",
      accepted: { parents: 92, students: 118, guardians: 117, pathRoots: 4, subscriptions: 20, openingServiceUnits: 111, mappings: 351 },
      blocked: { total: 137 },
      target: { existingMappings: 0, mode: "FRESH" },
    });
    const dryRunState = await db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM parent_users) parents,
        (SELECT COUNT(*) FROM student_profiles) students,
        (SELECT COUNT(*) FROM persons) persons,
        (SELECT COUNT(*) FROM person_parent_user_links) parentLinks,
        (SELECT COUNT(*) FROM person_student_profile_links) studentLinks,
        (SELECT COUNT(*) FROM legacy_id_mappings WHERE source_scope='pino-crm-pap21-2026-09-23' OR source_scope LIKE 'pino-crm-pap21-2026-09-23/%') mappings,
        (SELECT COUNT(*) FROM audit_events WHERE action='PAP21_LEGACY_IMPORT_APPLIED') receipts
    `).first<{parents:number;students:number;persons:number;parentLinks:number;studentLinks:number;mappings:number;receipts:number}>();
    expect(dryRunState).toEqual({ parents: 0, students: 0, persons: 0, parentLinks: 0, studentLinks: 0, mappings: 0, receipts: 0 });

    const applied = await service.execute(createRequestContext("development"), founder, envelope);
    expect(applied.imported).toBe(true);
    expect(applied.receipt).toContain(envelope.bundleDigest);

    const snapshot = await db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM parent_users) parents,
        (SELECT COUNT(*) FROM student_profiles) students,
        (SELECT COUNT(*) FROM guardian_relationships) guardians,
        (SELECT COUNT(*) FROM subscriptions WHERE commercial_reference LIKE 'PAP21:%') subscriptions,
        (SELECT COALESCE(SUM(quantity_delta),0) FROM service_unit_movements m JOIN subscriptions s ON s.id=m.subscription_id WHERE s.commercial_reference LIKE 'PAP21:%' AND m.movement_type='PURCHASED') units,
        (SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND (source_scope='pino-crm-pap21-2026-09-23' OR source_scope LIKE 'pino-crm-pap21-2026-09-23/%')) mappings,
        (SELECT COUNT(*) FROM audit_events WHERE action='PAP21_LEGACY_IMPORT_APPLIED') receipts
    `).first<{parents:number;students:number;guardians:number;subscriptions:number;units:number;mappings:number;receipts:number}>();
    expect(snapshot).toMatchObject({ parents: 92, students: 118, guardians: 117, subscriptions: 20, units: 111, mappings: 351, receipts: 1 });

    const parent = envelope.payload.parents[0]!;
    const parentId = await deterministicId("parent", parent.legacyId);
    const parentPersonId = await deterministicId("person-parent", parent.legacyId);
    const parentIdentity = await db.prepare(`
      SELECT parent.status,link.person_id,link.link_source,person.full_name,person.gender,person.birth_year,
        person.birth_month,person.birth_day,person.birth_precision,person.mobile
      FROM parent_users parent
      JOIN person_parent_user_links link ON link.parent_user_id=parent.id
      JOIN persons person ON person.id=link.person_id
      WHERE parent.id=?
    `).bind(parentId).first<{status:string;person_id:string;link_source:string;full_name:string;gender:string|null;birth_year:number|null;birth_month:number|null;birth_day:number|null;birth_precision:string;mobile:string|null}>();
    expect(parentIdentity).toEqual({
      status: "ACTIVE", person_id: parentPersonId, link_source: "PARENT_PINORIA_PROVISIONING",
      full_name: "Parent 1", gender: null, birth_year: null, birth_month: null, birth_day: null,
      birth_precision: "UNKNOWN", mobile: "+84900000000",
    });

    const student = envelope.payload.students[0]!;
    const studentId = await deterministicId("student", student.legacyId);
    const studentPersonId = await deterministicId("person-student", student.legacyId);
    const studentIdentity = await db.prepare(`
      SELECT student.status,link.person_id,link.link_source,person.full_name,person.gender,person.birth_year,
        person.birth_month,person.birth_day,person.birth_precision,person.mobile
      FROM student_profiles student
      JOIN person_student_profile_links link ON link.student_profile_id=student.id
      JOIN persons person ON person.id=link.person_id
      WHERE student.id=?
    `).bind(studentId).first<{status:string;person_id:string;link_source:string;full_name:string;gender:string|null;birth_year:number|null;birth_month:number|null;birth_day:number|null;birth_precision:string;mobile:string|null}>();
    expect(studentIdentity).toEqual({
      status: "ACTIVE", person_id: studentPersonId, link_source: "STUDENT_PINORIA_PROVISIONING",
      full_name: "Student 1", gender: null, birth_year: 2010, birth_month: null, birth_day: null,
      birth_precision: "YEAR_ONLY", mobile: null,
    });

    const retiredDry = await retired.dryRun(envelope);
    expect(retiredDry).toMatchObject({ status: "IDEMPOTENT_RETRY", target: { existingMappings: 351, mode: "REPLAY" } });
    const replay = await retired.execute(createRequestContext("development"), founder, envelope);
    expect(replay).toMatchObject({ imported: false, status: "IDEMPOTENT_RETRY", target: { existingMappings: 351, mode: "REPLAY" } });
    const receipts = await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='PAP21_LEGACY_IMPORT_APPLIED'`).first<{count:number}>();
    expect(Number(receipts?.count)).toBe(1);
  });
});

async function syntheticEnvelope(): Promise<Pap21ImportEnvelope> {
  const parents = Array.from({ length: 92 }, (_, index) => ({
    legacyId: legacy(0x1n, index), displayName: `Parent ${index + 1}`, status: "ACTIVE",
    normalizedPhone: index < 74 ? `+849${String(index).padStart(8, "0")}` : null,
  }));
  const students = Array.from({ length: 118 }, (_, index) => ({
    legacyId: legacy(0x2n, index), displayName: `Student ${index + 1}`, birthYear: 2010 + (index % 10), birthPrecision: "YEAR_ONLY", status: "ACTIVE",
  }));
  const guardians = Array.from({ length: 117 }, (_, index) => ({
    legacyKey: `${students[index]!.legacyId}#${parents[index % parents.length]!.legacyId}`,
    studentLegacyId: students[index]!.legacyId,
    parentLegacyId: parents[index % parents.length]!.legacyId,
    relationshipType: "GUARDIAN", isPrimary: 0,
  }));
  const pathCodes = ["artchitect", "little-piner-art", "little-piner-piano", "pianohouse"] as const;
  const paths = pathCodes.map((code, index) => ({ code, sourceLegacyIds: [legacy(0x4n, index)] }));
  const subscriptions = Array.from({ length: 20 }, (_, index) => ({
    legacyKey: legacy(0x3n, index), sourcePageId: legacy(0x3n, index), displayName: `Subscription ${index + 1}`,
    studentLegacyId: students[index]!.legacyId, pathCode: pathCodes[index % pathCodes.length]!, weeklySessionCommitment: 2,
    serviceStartsOn: "2026-09-23", sourceStartDate: "2026-09-23", sourceEndDate: "2026-12-16",
    openingServiceUnits: index === 19 ? 16 : 5, cadenceBasis: "FOUNDER_LEGACY_12_WEEK_POLICY",
    movementProvenance: "Synthetic deterministic PAP-21 integration fixture",
  }));
  const blocked = [
    ...blockedRows("AMBIGUOUS_CADENCE", 11),
    ...blockedRows("COMMERCIAL_SNAPSHOT_DEFERRED", 10),
    ...blockedRows("PATH_VARIANT_DEFERRED", 6),
    ...blockedRows("PAYMENT_HISTORY_DEFERRED", 90),
    ...blockedRows("RUNNING_CLASS_PLACEMENT_DEFERRED", 20),
  ];
  const payload: Pap21ImportPayload = {
    schemaVersion: "pap21-legacy-import/v1", issueKey: "PAP-21", batchId: "PAP-LEGACY-IMPORT-20260923", contractVersion: 1,
    sourceScope: "pino-crm-pap21-2026-09-23", sourceDigest: "fd0d69c8e6026ddaf2909fc379c435efd19408d09697f29fa6972c0765348220", asOfLocalDate: "2026-09-23",
    parents, students, guardians, paths, subscriptions, blocked, sourceEvidence: [], reconstructionEvidence: { fixture: true },
  };
  return { bundleDigest: await digest(payload), payload };
}

function blockedRows(code: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({ sourceKind: "fixture", legacyId: `${code}-${index}`, code, detail: "Explicitly blocked fixture row" }));
}
function legacy(namespace: bigint, index: number): string {
  return ((namespace << 124n) + BigInt(index + 1)).toString(16).padStart(32, "0");
}
function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const row = value as Record<string, unknown>;
  return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${stable(row[key])}`).join(",")}}`;
}
async function digest(value: unknown): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stable(value))));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
