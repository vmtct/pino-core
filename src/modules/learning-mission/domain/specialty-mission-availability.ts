/** PAP-1494 / SPEC-UNLOCK S4.
 * Pure eligible-Mission projection for an already authorized classroom occurrence.
 * Caller must prove Staff/Center/roster/Path/localDate via existing TOS transport.
 * Grants come from PAP-1518, completed Result IDs from PAP-1204/PAP-1519.
 * No assignment, diary, result, commercial unlock or database writes.
 */
export type SpecialtyMissionLockCode =
  | "NO_EFFECTIVE_SPECIALTY_GRANT"
  | "FUTURE_START_DATE"
  | "PREREQUISITE_SPECIALTY_INCOMPLETE"
  | "MISSION_PREREQUISITE_INCOMPLETE";
export interface SpecialtyMissionLockReason {
  code: SpecialtyMissionLockCode;
  relatedId?: string;
}
export interface SpecialtyScopedMission {
  missionId: string;
  code: string;
  name: string;
  level: number;
  pathProgramId: string;
  status: "ACTIVE" | "INACTIVE";
  reconciliation: "READY" | "PENDING";
  assignmentId: string | null;
  linkedSpecialtyIds: readonly string[];
  prerequisiteMissionIds: readonly string[];
}
export interface AuthorizedSpecialtyGrant {
  specialtyId: string;
  startDate: string; // YYYY-MM-DD local occurrence date; source must be Center/Student-authorized
}
export interface ScopedMissionAvailability {
  missionId: string;
  code: string;
  name: string;
  level: number;
  assignmentId: string | null;
  available: boolean;
  lockReasons: SpecialtyMissionLockReason[];
}
export interface SpecialtyEligibilityEvidence {
  occurrencePathProgramId: string;
  occurrenceLocalDate: string;
  missions: readonly SpecialtyScopedMission[];
  grantsForVerifiedStudent: readonly AuthorizedSpecialtyGrant[];
  prerequisitesBySpecialty: ReadonlyMap<string, readonly string[]>;
  completedSpecialtyIdsForVerifiedStudent: ReadonlySet<string>;
  completedMissionIdsForVerifiedStudent: ReadonlySet<string>;
}
function validLocalDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const value = new Date(date + "T12:00:00Z");
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) === date;
}
/**
 * The authorized source must provide a complete evidence snapshot for one
 * Student/Center/occurrence. Any missing Specialty relationship fails closed.
 * A qualifying effective grant among multiple linked Specialties is sufficient;
 * Mission prerequisites remain an independent AND gate.
 */
export function projectSpecialtyMissionAvailability(
  evidence: SpecialtyEligibilityEvidence,
): ScopedMissionAvailability[] {
  if (!evidence.occurrencePathProgramId || !validLocalDate(evidence.occurrenceLocalDate))
    throw new TypeError("Verified classroom Path and localDate required");
  const grants = new Map(evidence.grantsForVerifiedStudent.map(g => [g.specialtyId, g]));
  const output: ScopedMissionAvailability[] = [];
  for (const mission of evidence.missions) {
    // Maintain existing TOS /eligible visibility: never reveal wrong-Path or
    // inactive/unreconciled Missions to the Staff.
    if (mission.pathProgramId !== evidence.occurrencePathProgramId ||
        mission.status !== "ACTIVE" || mission.reconciliation !== "READY") continue;
    if (!mission.missionId || !mission.code || !mission.name ||
        !Array.isArray(mission.linkedSpecialtyIds) || !Array.isArray(mission.prerequisiteMissionIds))
      throw new TypeError("Incomplete authorized Mission projection");
    const reasons: SpecialtyMissionLockReason[] = [];
    let qualifyingGrant = false;
    let anyFutureGrant = false;
    let blockedBySpecialtyPrerequisite = false;
    let missingGrant = false;
    for (const specialtyId of new Set(mission.linkedSpecialtyIds)) {
      const grant = grants.get(specialtyId);
      if (!grant) { missingGrant = true; continue; }
      if (!validLocalDate(grant.startDate)) throw new TypeError("Invalid authorized grant date");
      if (grant.startDate > evidence.occurrenceLocalDate) { anyFutureGrant = true; continue; }
      const prereqs = evidence.prerequisitesBySpecialty.get(specialtyId);
      if (!prereqs || !prereqs.every(id => evidence.completedSpecialtyIdsForVerifiedStudent.has(id))) {
        blockedBySpecialtyPrerequisite = true;
        continue;
      }
      qualifyingGrant = true;
      break;
    }
    if (!qualifyingGrant) {
      if (anyFutureGrant) reasons.push({ code: "FUTURE_START_DATE" });
      if (blockedBySpecialtyPrerequisite) reasons.push({ code: "PREREQUISITE_SPECIALTY_INCOMPLETE" });
      if (missingGrant || mission.linkedSpecialtyIds.length === 0 ||
          (!anyFutureGrant && !blockedBySpecialtyPrerequisite))
        reasons.push({ code: "NO_EFFECTIVE_SPECIALTY_GRANT" });
    }
    for (const prerequisiteId of new Set(mission.prerequisiteMissionIds)) {
      if (!evidence.completedMissionIdsForVerifiedStudent.has(prerequisiteId))
        reasons.push({ code: "MISSION_PREREQUISITE_INCOMPLETE", relatedId: prerequisiteId });
    }
    output.push({
      missionId: mission.missionId, code: mission.code, name: mission.name,
      level: mission.level, assignmentId: mission.assignmentId,
      available: reasons.length === 0, lockReasons: reasons,
    });
  }
  return output.sort((a, b) => Number(b.available) - Number(a.available) ||
    a.code.localeCompare(b.code, "vi") || a.missionId.localeCompare(b.missionId));
}
