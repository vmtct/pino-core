/** PAP-1493 / SPEC-UNLOCK S1. Pure V2 catalog guards; no D1 writer or legacy Specialty V1 coupling. */
export type SpecialtyCatalogIssue =
  | "LEVELS_REQUIRED" | "LEVEL_INVALID" | "LEVEL_DUPLICATE"
  | "MISSION_NOT_FOUND" | "MISSION_DUPLICATE" | "MISSION_INACTIVE"
  | "MISSION_UNREADY" | "MISSION_PATH_MISMATCH"
  | "SPECIALTY_PREREQUISITE_MISSING" | "SPECIALTY_PREREQUISITE_DUPLICATE"
  | "SPECIALTY_PREREQUISITE_SELF" | "SPECIALTY_PREREQUISITE_PATH_MISMATCH"
  | "SPECIALTY_PREREQUISITE_CYCLE";

export class SpecialtyCatalogGuardError extends Error {
  constructor(readonly code: SpecialtyCatalogIssue) { super(code); this.name = "SpecialtyCatalogGuardError"; }
}
export interface SpecialtyLevelLink {
  id: string;
  order: number;
  missionIds: readonly string[];
}
export interface SpecialtyMissionRef {
  id: string;
  pathProgramId: string | null;
  status: "ACTIVE" | "INACTIVE";
  reconciliation: "READY" | "PENDING";
}
export interface SpecialtyPrerequisiteNode {
  id: string;
  pathProgramId: string;
  prerequisiteIds: readonly string[];
}
function reject(code: SpecialtyCatalogIssue): never { throw new SpecialtyCatalogGuardError(code); }

/**
 * All linked IDs resolve to the existing canonical Mission catalog, are ACTIVE+READY,
 * and belong to this Specialty's Path. Cross-Path policy is not yet authorized, so
 * this guard fails closed. Returns an independent copy; never edits catalog rows.
 */
export function validateSpecialtyMissionLinks(
  pathProgramId: string,
  levels: readonly SpecialtyLevelLink[],
  missionCatalog: ReadonlyMap<string, SpecialtyMissionRef>,
): SpecialtyLevelLink[] {
  if (!Array.isArray(levels) || !levels.length) reject("LEVELS_REQUIRED");
  const levelIds = new Set<string>(), positions = new Set<number>(), linked = new Set<string>();
  return levels.map(level => {
    if (!level || typeof level.id !== "string" || !level.id.trim() ||
        !Number.isSafeInteger(level.order) || level.order < 1 || !Array.isArray(level.missionIds))
      reject("LEVEL_INVALID");
    if (levelIds.has(level.id) || positions.has(level.order)) reject("LEVEL_DUPLICATE");
    levelIds.add(level.id); positions.add(level.order);
    const selected = level.missionIds.map(missionId => {
      if (typeof missionId !== "string" || !missionId.trim()) reject("MISSION_NOT_FOUND");
      if (linked.has(missionId)) reject("MISSION_DUPLICATE");
      const mission = missionCatalog.get(missionId);
      if (!mission || mission.id !== missionId) reject("MISSION_NOT_FOUND");
      if (mission.status !== "ACTIVE") reject("MISSION_INACTIVE");
      if (mission.reconciliation !== "READY") reject("MISSION_UNREADY");
      if (!pathProgramId || mission.pathProgramId !== pathProgramId) reject("MISSION_PATH_MISMATCH");
      linked.add(missionId);
      return missionId;
    });
    return { id: level.id, order: level.order, missionIds: selected };
  }).sort((a, b) => a.order - b.order);
}

/**
 * A proposed prerequisite update against a complete authoritative Specialty graph.
 * Validate every reachable edge, including one that would create a longer cycle.
 * The caller must load a consistent catalog version and enforce CAS before writing.
 */
export function validateSpecialtyPrerequisiteGraph(
  targetId: string,
  targetPathProgramId: string,
  nextPrerequisiteIds: readonly string[],
  catalog: ReadonlyMap<string, SpecialtyPrerequisiteNode>,
): string[] {
  const seen = new Set<string>();
  for (const id of nextPrerequisiteIds) {
    if (typeof id !== "string" || !id.trim()) reject("SPECIALTY_PREREQUISITE_MISSING");
    if (id === targetId) reject("SPECIALTY_PREREQUISITE_SELF");
    if (seen.has(id)) reject("SPECIALTY_PREREQUISITE_DUPLICATE");
    seen.add(id);
    const node = catalog.get(id);
    if (!node) reject("SPECIALTY_PREREQUISITE_MISSING");
    if (node.pathProgramId !== targetPathProgramId) reject("SPECIALTY_PREREQUISITE_PATH_MISMATCH");
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  // Iterative DFS prevents stack overflow on pathologically deep linked catalogs.
  const pending: Array<{ id: string; exit: boolean }> = [{ id: targetId, exit: false }];
  while (pending.length) {
    const current = pending.pop()!;
    if (current.exit) { visiting.delete(current.id); visited.add(current.id); continue; }
    if (visiting.has(current.id)) reject("SPECIALTY_PREREQUISITE_CYCLE");
    if (visited.has(current.id)) continue;
    visiting.add(current.id);
    pending.push({ id: current.id, exit: true });
    const node = current.id === targetId
      ? { id: targetId, pathProgramId: targetPathProgramId, prerequisiteIds: nextPrerequisiteIds }
      : catalog.get(current.id);
    if (!node) reject("SPECIALTY_PREREQUISITE_MISSING");
    if (node.pathProgramId !== targetPathProgramId) reject("SPECIALTY_PREREQUISITE_PATH_MISMATCH");
    for (let i = node.prerequisiteIds.length - 1; i >= 0; i--) {
      const id = node.prerequisiteIds[i]!;
      if (visiting.has(id)) reject("SPECIALTY_PREREQUISITE_CYCLE");
      pending.push({ id, exit: false });
    }
  }
  return [...nextPrerequisiteIds];
}
