import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { handleRequest } from "../src/app/create-app";
import { FamilyProgramSummaryService } from "../src/modules/family-program-summary/application/family-program-summary-service";
import type { MemberJourneyProjection } from "../src/modules/learner-journey/domain/member-journey";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const at = "2026-09-10T10:00:00.000Z";
const studentId = createCanonicalId<"student_profile">();
const pathId = createCanonicalId<"path_program">();
const repertoireId = createCanonicalId<"piano_repertoire_item">();
const progressId = createCanonicalId<"student_repertoire_progress">();
const profileId = createCanonicalId<"piano_progression_profile">();

function readyJourney(): MemberJourneyProjection {
  const summary = {
    journeyId: progressId,
    path: { id: pathId, key: "pianohouse", displayName: "Piano House" },
    definition: { owner: "PIANO_PROGRESSION_PROFILE" as const, id: profileId, version: 1 },
    track: null,
    grammar: "REPERTOIRE_PIECE" as const,
    focus: { id: repertoireId, label: "Always With Me", note: null },
    progress: {
      kind: "REPERTOIRE_PIECE" as const,
      repertoireItem: { id: repertoireId, title: "Always With Me", repertoireClass: "HANH_TRINH" as const },
      achievedMilestoneCount: 3,
      totalMilestoneCount: 10,
      currentMilestone: { number: 4, code: "M4", label: "Hai tay trọn bài" },
    },
    lastRecognizedAt: "2026-09-09T10:00:00.000Z",
  };
  return { state: "READY", student: { id: studentId, displayName: "Chây" }, paths: [{ path: summary.path, support: "SUPPORTED", unsupportedReason: null, journeys: [summary] }], journeys: [summary], asOf: at };
}

function service(journey: MemberJourneyProjection, status: "ACTIVE" | "INACTIVE" = "ACTIVE") {
  return new FamilyProgramSummaryService({
    students: { get: vi.fn(() => Promise.resolve({ id: studentId, displayName: "Chây", birthYear: null, birthMonth: null, birthDay: null, birthPrecision: "UNKNOWN" as const, status, sourceRegistrationId: null, createdAt: at, updatedAt: at, version: 1 })) },
    journey: { readForStudent: vi.fn(() => Promise.resolve(journey)) },
  });
}

describe("Family Program Summary", () => {
  it("projects the current PianoHouse item and recognized milestones without source identifiers", async () => {
    const result = await service(readyJourney()).readForStudent(studentId, at);
    expect(result).toEqual({
      state: "AVAILABLE",
      programs: [{
        programKey: "pianohouse",
        programLabel: "Piano House",
        currentItemLabel: "Always With Me",
        achievedMilestoneCount: 3,
        totalMilestoneCount: 10,
        currentMilestoneLabel: "Hai tay trọn bài",
        lastRecognizedAt: "2026-09-09T10:00:00.000Z",
      }],
      asOf: at,
    });
    const serialized = JSON.stringify(result);
    for (const forbidden of [studentId, pathId, repertoireId, progressId, profileId, "assessment", "evidence", "token", "href", "percentage", "globalLevel"]) {
      expect(serialized.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });

  it("returns a canonical empty summary when there is no current supported Journey", async () => {
    const empty: MemberJourneyProjection = { state: "NO_ACTIVE_JOURNEY", student: { id: studentId, displayName: "Chây" }, paths: [], journeys: [], asOf: at };
    await expect(service(empty).readForStudent(studentId, at)).resolves.toEqual({ state: "EMPTY", programs: [], asOf: at });
  });

  it("fails closed for an inactive Student before projecting learner state", async () => {
    const instance = service(readyJourney(), "INACTIVE");
    try {
      await instance.readForStudent(studentId, at);
      throw new Error("expected read to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe(ErrorCode.NotFound);
    }
  });

  it("excludes unsupported non-Piano Journeys from the family projection", async () => {
    const journey = readyJourney();
    journey.journeys[0]!.path.key = "toppi-english";
    const result = await service(journey).readForStudent(studentId, at);
    expect(result).toEqual({ state: "EMPTY", programs: [], asOf: at });
  });

  it("preserves canonical Journey ordering when multiple Piano pieces are active", async () => {
    const journey = readyJourney();
    const second = structuredClone(journey.journeys[0]!);
    second.journeyId = createCanonicalId<"student_repertoire_progress">();
    second.focus.id = createCanonicalId<"piano_repertoire_item">();
    second.focus.label = "Merry Go Round";
    second.progress.repertoireItem.id = second.focus.id;
    second.progress.repertoireItem.title = second.focus.label;
    journey.journeys.push(second);
    const result = await service(journey).readForStudent(studentId, at);
    expect(result.programs.map((program) => program.currentItemLabel)).toEqual(["Always With Me", "Merry Go Round"]);
  });
  it("is not exposed through the default public Core HTTP router", async () => {
    const response = await handleRequest(new Request("https://core.example/v1/family-program-summary"), env);
    expect(response.status).toBe(404);
  });

});
