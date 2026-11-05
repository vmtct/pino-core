import { describe, expect, it } from "vitest";
import {
  SpecialtyCatalogGuardError,
  validateSpecialtyMissionLinks,
  validateSpecialtyPrerequisiteGraph,
  type SpecialtyMissionRef,
  type SpecialtyPrerequisiteNode,
} from "../src/modules/catalog/domain/specialty-unlock-v2-guards";

const a = "path-art", b = "path-piano";
const missions = new Map<string, SpecialtyMissionRef>([
  ["m1", { id: "m1", pathProgramId: a, status: "ACTIVE", reconciliation: "READY" }],
  ["m2", { id: "m2", pathProgramId: a, status: "ACTIVE", reconciliation: "READY" }],
  ["inactive", { id: "inactive", pathProgramId: a, status: "INACTIVE", reconciliation: "READY" }],
  ["unready", { id: "unready", pathProgramId: a, status: "ACTIVE", reconciliation: "PENDING" }],
  ["piano", { id: "piano", pathProgramId: b, status: "ACTIVE", reconciliation: "READY" }],
]);
const oneLevel = (id: string) => [{ id: "level-1", order: 1, missionIds: [id] }];
function codeOf(fn: () => unknown): string {
  try { fn(); return "NOT_THROWN"; }
  catch (error) { expect(error).toBeInstanceOf(SpecialtyCatalogGuardError); return (error as SpecialtyCatalogGuardError).code; }
}
describe("PAP-1493 / SPEC-UNLOCK catalog Mission guards", () => {
  it("retains canonical existing Mission IDs, sorts levels, never mutates caller", () => {
    const input = [
      { id: "l2", order: 2, missionIds: ["m2"] },
      { id: "l1", order: 1, missionIds: ["m1"] },
    ];
    const result = validateSpecialtyMissionLinks(a, input, missions);
    expect(result.map(l => l.id)).toEqual(["l1", "l2"]);
    expect(result.map(l => l.missionIds)).toEqual([["m1"], ["m2"]]);
    (result[0]!.missionIds as string[]).push("m2");
    expect(input[1]!.missionIds).toEqual(["m1"]);
  });
  it.each([
    ["LEVELS_REQUIRED", [] as { id: string; order: number; missionIds: string[] }[]],
    ["LEVEL_DUPLICATE", [{ id: "l1", order: 1, missionIds: [] }, { id: "l2", order: 1, missionIds: [] }]],
    ["MISSION_DUPLICATE", [{ id: "l1", order: 1, missionIds: ["m1"] }, { id: "l2", order: 2, missionIds: ["m1"] }]],
    ["MISSION_NOT_FOUND", oneLevel("missing")],
    ["MISSION_INACTIVE", oneLevel("inactive")],
    ["MISSION_UNREADY", oneLevel("unready")],
    ["MISSION_PATH_MISMATCH", oneLevel("piano")],
  ])("fails closed on %s", (expected, input) => {
    expect(codeOf(() => validateSpecialtyMissionLinks(a, input, missions))).toBe(expected);
  });
});
describe("PAP-1493 / SPEC-UNLOCK prerequisite DAG guards", () => {
  const graph = new Map<string, SpecialtyPrerequisiteNode>([
    ["anime", { id: "anime", pathProgramId: a, prerequisiteIds: ["base"] }],
    ["base", { id: "base", pathProgramId: a, prerequisiteIds: [] }],
    ["gouache", { id: "gouache", pathProgramId: a, prerequisiteIds: ["anime"] }],
    ["piano", { id: "piano", pathProgramId: b, prerequisiteIds: [] }],
  ]);
  it("allows a same-Path acyclic dependency and returns an independent copy", () => {
    const source = ["base"];
    const next = validateSpecialtyPrerequisiteGraph("gouache", a, source, graph);
    next.push("anime");
    expect(source).toEqual(["base"]);
  });
  it.each([
    ["SPECIALTY_PREREQUISITE_SELF", ["gouache"]],
    ["SPECIALTY_PREREQUISITE_DUPLICATE", ["base", "base"]],
    ["SPECIALTY_PREREQUISITE_MISSING", ["absent"]],
    ["SPECIALTY_PREREQUISITE_PATH_MISMATCH", ["piano"]],
    ["SPECIALTY_PREREQUISITE_CYCLE", ["gouache"]],
  ])("rejects %s", (expected, prerequisites) => {
    const target = expected === "SPECIALTY_PREREQUISITE_CYCLE" ? "anime" : "gouache";
    expect(codeOf(() => validateSpecialtyPrerequisiteGraph(target, a, prerequisites, graph))).toBe(expected);
  });
  it("rejects a transitive cycle through existing nodes", () => {
    expect(codeOf(() => validateSpecialtyPrerequisiteGraph("base", a, ["gouache"], graph)))
      .toBe("SPECIALTY_PREREQUISITE_CYCLE");
  });
  it("does not rewrite the external map", () => {
    validateSpecialtyPrerequisiteGraph("gouache", a, ["base"], graph);
    expect(graph.get("gouache")!.prerequisiteIds).toEqual(["anime"]);
  });
});
