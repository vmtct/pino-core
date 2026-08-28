import { env } from "cloudflare:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import sourceSnapshot from "../docs/migrations/notion-syllabus-26c-source.json";
import { createRequestContext } from "../src/app/request-context";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { buildMutationStatements as buildIdentityStatements } from "../ops/notion-syllabus-26c-prod-reconciliation-v2";
import {
  buildSessionLinkageMutationStatements,
  buildSessionLinkagePreflightSql,
  classifySessionLinkage,
  loadExpectedSyllabusDeliveryWindows,
  type SyllabusDeliveryWindowPreflightRow,
} from "../ops/syllabus-26c-session-linkage-reconciliation";

const db = env.DB;
const occurredAt = "2026-08-29T00:00:00.000Z";
const coreSha = "1111111111111111111111111111111111111111";
const roots: string[] = [];

async function sourceFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "syllabus-linkage-"));
  roots.push(root);
  const path = join(root, "source.json");
  await writeFile(path, JSON.stringify(sourceSnapshot), "utf8");
  return path;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Syllabus 26C Session linkage reconciliation", () => {
  it("maps reviewed sequence around the Founder-confirmed OFF gap", async () => {
    const sourcePath = await sourceFixture();
    const expected = await loadExpectedSyllabusDeliveryWindows(sourcePath);
    const art = expected.filter((row) => row.pathCode === "artchitect");
    expect(art).toHaveLength(12);
    expect(art[0]).toMatchObject({ sequence: 1, startsOnLocalDate: "2026-08-24", endsBeforeLocalDate: "2026-08-31" });
    expect(art[1]).toMatchObject({ sequence: 2, startsOnLocalDate: "2026-09-07", endsBeforeLocalDate: "2026-09-14" });
    expect(art[11]).toMatchObject({ sequence: 12, startsOnLocalDate: "2026-11-16", endsBeforeLocalDate: "2026-11-23" });
  });

  it("seeds 36 windows, backfills eligible SCHEDULED Sessions, and leaves PianoHouse untouched", async () => {
    const sourcePath = await sourceFixture();
    const identity = await buildIdentityStatements("2026-08-28T14:00:00.000Z", coreSha, sourcePath);
    await db.batch(identity.map((statement) => db.prepare(statement)));
    const expected = await loadExpectedSyllabusDeliveryWindows(sourcePath);
    const target = expected.find((row) => row.pathCode === "artchitect" && row.sequence === 2)!;
    const pianoPath = await db.prepare(`SELECT id FROM path_programs WHERE code='pianohouse'`).first<{ id: string }>();
    if (!pianoPath) throw new Error("missing PianoHouse path");
    const centerId = createCanonicalId<"center">();
    const userId = createCanonicalId<"access_user">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Linkage Test','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, `linkage-${centerId.slice(-8)}`, at, at),
      db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId, at, at),
    ]);
    const service = new SessionService(db);
    const eligible = await service.createStandalone(createRequestContext("development"), {
      centerId,
      pathProgramId: parseCanonicalId<"path_program">(target.pathProgramId),
      localDate: "2026-09-08",
      windowStartsLocal: "09:00",
      windowEndsLocal: "10:00",
      createdByUserId: userId,
    });
    const blocked = await service.createStandalone(createRequestContext("development"), {
      centerId,
      pathProgramId: parseCanonicalId<"path_program">(pianoPath.id),
      localDate: "2026-09-08",
      windowStartsLocal: "10:00",
      windowEndsLocal: "11:00",
      createdByUserId: userId,
    });

    const preflightSql = buildSessionLinkagePreflightSql(expected);
    const before = await db.prepare(preflightSql).all<SyllabusDeliveryWindowPreflightRow>();
    expect(classifySessionLinkage(before.results)).toBe("READY");

    const statements = await buildSessionLinkageMutationStatements(occurredAt, coreSha, sourcePath);
    expect(statements).toHaveLength(38);
    expect(statements.filter((statement) => statement.includes("INSERT INTO syllabus_delivery_windows"))).toHaveLength(36);
    expect(statements.filter((statement) => statement.includes("UPDATE sessions"))).toHaveLength(1);
    expect(statements.join("\n")).not.toMatch(/session_learning_owners|attendance_records|classroom_diaries|visits/i);
    const results = await db.batch(statements.map((statement) => db.prepare(statement)));
    expect(results.every((result) => result.success)).toBe(true);

    const after = await db.prepare(preflightSql).all<SyllabusDeliveryWindowPreflightRow>();
    expect(classifySessionLinkage(after.results)).toBe("ALREADY_APPLIED");
    expect((await service.get(eligible.id))?.primarySyllabusId).toBe(target.syllabusId);
    expect((await service.get(blocked.id))?.primarySyllabusId).toBeNull();
    const audit = await db.prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE action='delivery.syllabus_26c_session_linkage_reconciled'`).first<{ n: number }>();
    expect(audit?.n).toBe(1);
  });
});
