import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import type { OperatingCycleRepository } from "../src/modules/operating-cycle/domain/operating-cycle-repository";
import { parseRhythmKey, type Term, type TermWeek } from "../src/modules/operating-cycle/domain/operating-cycle";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, isCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const centerRepository = new D1CenterRepository(db);
const centerService = new CenterService(centerRepository);
const repository = new D1OperatingCycleRepository(db);
const service = new OperatingCycleService(repository, centerService, () => new Date("2026-08-21T00:00:00.000Z"));
let centerId: Awaited<ReturnType<typeof ensureInitialCenter>>["id"];

describe("Operating Cycle foundation", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(centerRepository)).id;
  });

  it("creates canonical UUIDv7 Terms and TermWeeks and lists weeks by ordinal", async () => {
    const term = await createTerm("2026-FALL-A", "2026-09-01", "2026-09-30");
    const second = await service.createTermWeek({ termId: term.id, code: "W02", ordinal: 2, startDate: "2026-09-08", endDate: "2026-09-14", rhythmKey: "BUILD" });
    const first = await service.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2026-09-01", endDate: "2026-09-07", rhythmKey: "OPENING" });

    expect(isCanonicalId(term.id)).toBe(true);
    expect(isCanonicalId(first.id)).toBe(true);
    expect(second.rhythmKey).toBe("BUILD");
    await expect(service.listTermWeeks(term.id)).resolves.toEqual([first, second]);
  });

  it("rejects non-positive ordinals and duplicate ordinal or code within one Term", async () => {
    const term = await createTerm("2026-FALL-B", "2026-10-01", "2026-10-31");
    await expect(service.createTermWeek({ termId: term.id, code: "W00", ordinal: 0, startDate: "2026-10-01", endDate: "2026-10-01", rhythmKey: "OPENING" }))
      .rejects.toMatchObject({ code: "OPERATING_CYCLE_INVALID_INPUT" });
    await service.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2026-10-01", endDate: "2026-10-02", rhythmKey: "OPENING" });
    await expect(service.createTermWeek({ termId: term.id, code: "W02", ordinal: 1, startDate: "2026-10-03", endDate: "2026-10-04", rhythmKey: "BUILD" }))
      .rejects.toMatchObject({ code: "TERM_WEEK_CONFLICT" });
    await expect(service.createTermWeek({ termId: term.id, code: "W01", ordinal: 2, startDate: "2026-10-05", endDate: "2026-10-06", rhythmKey: "BUILD" }))
      .rejects.toMatchObject({ code: "TERM_WEEK_CONFLICT" });
  });

  it("allows the same week code and ordinal in different Terms", async () => {
    const firstTerm = await createTerm("2026-CROSS-A", "2026-11-01", "2026-11-30");
    const secondTerm = await createTerm("2026-CROSS-B", "2026-11-01", "2026-11-30");
    await expect(service.createTermWeek({ termId: firstTerm.id, code: "W01", ordinal: 1, startDate: "2026-11-01", endDate: "2026-11-07", rhythmKey: "OPENING" })).resolves.toBeDefined();
    await expect(service.createTermWeek({ termId: secondTerm.id, code: "W01", ordinal: 1, startDate: "2026-11-01", endDate: "2026-11-07", rhythmKey: "OPENING" })).resolves.toBeDefined();
  });

  it("rejects weeks outside the parent range and overlapping weeks, while accepting adjacent ranges", async () => {
    const term = await createTerm("2027-SPRING", "2027-01-01", "2027-02-28");
    await expect(service.createTermWeek({ termId: term.id, code: "OUT", ordinal: 1, startDate: "2026-12-31", endDate: "2027-01-02", rhythmKey: "OPENING" }))
      .rejects.toMatchObject({ code: "TERM_WEEK_OUTSIDE_TERM" });
    await service.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2027-01-01", endDate: "2027-01-07", rhythmKey: "OPENING" });
    await expect(service.createTermWeek({ termId: term.id, code: "OVERLAP", ordinal: 2, startDate: "2027-01-07", endDate: "2027-01-10", rhythmKey: "BUILD" }))
      .rejects.toMatchObject({ code: "TERM_WEEK_OVERLAP" });
    const adjacent = await service.createTermWeek({ termId: term.id, code: "W02", ordinal: 2, startDate: "2027-01-08", endDate: "2027-01-14", rhythmKey: "BUILD" });
    await expect(db.prepare("UPDATE term_weeks SET start_date = '2027-01-07' WHERE id = ?").bind(adjacent.id).run()).rejects.toThrow(/TERM_WEEK_OVERLAP/);
    await expect(db.prepare("UPDATE term_weeks SET end_date = '2027-03-01' WHERE id = ?").bind(adjacent.id).run()).rejects.toThrow(/TERM_WEEK_OUTSIDE_TERM/);
  });

  it("keeps a thirteenth week schema-valid with no hidden 12-week cap", async () => {
    const term = await createTerm("LONG-TERM", "2027-03-01", "2027-03-31");
    for (let ordinal = 1; ordinal <= 13; ordinal += 1) {
      const day = String(ordinal).padStart(2, "0");
      await service.createTermWeek({ termId: term.id, code: `W${day}`, ordinal, startDate: `2027-03-${day}`, endDate: `2027-03-${day}`, rhythmKey: "BUILD" });
    }
    await expect(service.listTermWeeks(term.id)).resolves.toHaveLength(13);
  });

  it("treats rhythm_key as an extensible contextual key without downstream behavior", () => {
    expect(parseRhythmKey("SHOWCASE_PREP")).toBe("SHOWCASE_PREP");
    expect(parseRhythmKey("COMMUNITY_2027")).toBe("COMMUNITY_2027");
    expect(() => parseRhythmKey("staffing+1")).toThrowError(expect.objectContaining({ code: "OPERATING_CYCLE_INVALID_INPUT" }));
  });

  it("reports malformed persisted rhythm as a non-retryable internal invariant, not database unavailability", async () => {
    const term = await createTerm("PAP1052-INVALID-PERSISTED", "2027-07-01", "2027-07-31");
    const week = await service.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2027-07-01", endDate: "2027-07-07", rhythmKey: "BUILD" });
    await db.prepare("UPDATE term_weeks SET rhythm_key = 'staging-invalid-week' WHERE id = ?").bind(week.id).run();
    await expect(service.listTermWeeks(term.id)).rejects.toMatchObject({
      code: "PLATFORM_INTERNAL_ERROR", httpStatus: 500, retryable: false,
      message: "Operating Cycle stored data violates its contract",
    });
    await db.prepare("UPDATE term_weeks SET rhythm_key = 'BUILD' WHERE id = ?").bind(week.id).run();
    await expect(service.listTermWeeks(term.id)).resolves.toHaveLength(1);
  });

  it("resolves dates deterministically and fails closed for none and wrong-Center context", async () => {
    const term = await createTerm("RESOLUTION", "2027-04-01", "2027-04-30");
    const week = await service.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2027-04-01", endDate: "2027-04-07", rhythmKey: "OPENING" });
    await expect(service.resolveTermWeekForDate(term.id, centerId, "2027-04-05")).resolves.toEqual(week);
    await expect(service.resolveTermWeekForDate(term.id, centerId, "2027-04-08")).rejects.toMatchObject({ code: "TERM_WEEK_NOT_FOUND" });
    await expect(service.resolveTermWeekForDate(term.id, createCanonicalId<"center">(), "2027-04-05")).rejects.toMatchObject({ code: "TERM_NOT_FOUND" });
  });

  it("fails closed if a repository reports an ambiguous date resolution", async () => {
    const term = await createTerm("AMBIGUITY", "2027-05-01", "2027-05-31");
    const week: TermWeek = {
      id: createCanonicalId<"term-week">(), termId: term.id, code: "W01", ordinal: 1,
      startDate: "2027-05-01", endDate: "2027-05-07", rhythmKey: parseRhythmKey("BUILD"),
      createdAt: "2026-08-21T00:00:00.000Z", updatedAt: "2026-08-21T00:00:00.000Z",
    };
    const ambiguousRepository: OperatingCycleRepository = {
      insertTerm: () => Promise.resolve(),
      insertTermWithAuditAndReceipt: () => Promise.resolve(),
      findTermById: () => Promise.resolve(term),
      listTermsForCenter: () => Promise.resolve([term]),
      listGlobalTerms: () => Promise.resolve([]),
      listTermHistory: () => Promise.resolve([]),
      replayUpdatedGlobalTerm: () => Promise.resolve(null),
      updateGlobalTermWithAuditAndReceipt: () => Promise.resolve(),
      deleteGlobalTermWithAuditAndReceipt: () => Promise.resolve(),
      deleteTermWithAuditAndReceipt: () => Promise.resolve(),
      insertTermWeek: () => Promise.resolve(),
      insertTermWeekWithAudit: () => Promise.resolve(),
      insertTermWeekWithAuditAndReceipt: () => Promise.resolve(),
      replayCreatedTerm: () => Promise.resolve(null),
      replayDeletedTerm: () => Promise.resolve(null),
      replayCreatedTermWeek: () => Promise.resolve(null),
      replayUpdatedTermWeek: () => Promise.resolve(null),
      replayDeletedTermWeek: () => Promise.resolve(null),
      findTermWeekById: () => Promise.resolve(week),
      updateTermWeekWithAuditAndReceipt: () => Promise.resolve(),
      deleteTermWeekWithAuditAndReceipt: () => Promise.resolve(),
      listTermWeeks: () => Promise.resolve([week]),
      findTermWeeksForDate: () => Promise.resolve([week, { ...week, id: createCanonicalId<"term-week">() }]),
      findTermWeekContext: () => Promise.resolve({ id: week.id, centerId, startDate: week.startDate, endDate: week.endDate }),
    };
    const ambiguousService = new OperatingCycleService(ambiguousRepository, centerService);
    await expect(ambiguousService.resolveTermWeekForDate(term.id, centerId, "2027-05-02"))
      .rejects.toMatchObject({ code: "TERM_WEEK_AMBIGUOUS" });
  });

  it("lists Terms only inside their canonical Center scope", async () => {
    const otherCenterId = createCanonicalId<"center">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id, center_key, display_name, time_zone, status, created_at, updated_at) VALUES (?, 'other-center', 'Other', 'Asia/Ho_Chi_Minh', 'active', ?, ?)`)
      .bind(otherCenterId, at, at).run();
    const own = await createTerm("SCOPED-OWN", "2027-06-01", "2027-06-30");
    await new OperatingCycleService(repository, centerService).createTerm({ centerId: otherCenterId, code: "SCOPED-OTHER", displayName: "Other", startDate: "2027-06-01", endDate: "2027-06-30" });
    const listed = await service.listTermsForCenter(centerId);
    await expect(service.getTerm(own.id, centerId)).resolves.toEqual(own);
    await expect(service.getTerm(own.id, otherCenterId)).resolves.toBeNull();
    expect(listed.map((term) => term.id)).toContain(own.id);
    expect(listed.every((term) => term.centerId === centerId)).toBe(true);
  });
});

function createTerm(code: string, startDate: string, endDate: string): Promise<Term> {
  return service.createTerm({ centerId, code, displayName: code, startDate, endDate });
}
