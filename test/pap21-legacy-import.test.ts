import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { Pap21LegacyImportService, type Pap21ImportEnvelope, type Pap21ImportPayload } from "../src/modules/legacy-import/application/pap21-legacy-import-service";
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

  it("dry-runs, imports atomically, preserves provenance, and retries as a deterministic no-op", async () => {
    const envelope = await syntheticEnvelope();
    const service = new Pap21LegacyImportService(db, envelope.bundleDigest);

    const dry = await service.dryRun(envelope);
    expect(dry).toMatchObject({
      status: "READY",
      accepted: { parents: 92, students: 118, guardians: 117, pathRoots: 4, subscriptions: 20, openingServiceUnits: 111, mappings: 351 },
      blocked: { total: 137 },
      target: { existingMappings: 0, mode: "FRESH" },
    });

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

    const replay = await service.execute(createRequestContext("development"), founder, envelope);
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
