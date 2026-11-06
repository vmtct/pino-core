/** PAP-1519 / SPEC-UNLOCK S3. Pure read projection, NOT a StudentMissionResult source. */
export interface DerivedSpecialtyProgress {
  totalDistinctMissionCount: number;
  completedDistinctMissionCount: number;
  missingMissionIds: string[];
  completionStatus: "NOT_COMPLETED" | "COMPLETED";
}

/**
 * The caller MUST obtain completedMissionIds from PAP-1204's authorized, durable
 * StudentMissionResult reader for the SAME Student/Center. Assignment, Diary and
 * SpecialtyGrant records are not valid inputs. This function never writes truth.
 */
export function projectSpecialtyProgress(
  linkedMissionIdsAcrossLevels: readonly string[],
  completedMissionIdsForVerifiedStudent: ReadonlySet<string>,
): DerivedSpecialtyProgress {
  if (linkedMissionIdsAcrossLevels.some(id => typeof id !== "string" || !id.trim()))
    throw new TypeError("Canonical linked Mission IDs are required");
  const ids = [...new Set(linkedMissionIdsAcrossLevels)];
  const missingMissionIds = ids.filter(id => !completedMissionIdsForVerifiedStudent.has(id));
  const completedDistinctMissionCount = ids.length - missingMissionIds.length;
  return {
    totalDistinctMissionCount: ids.length,
    completedDistinctMissionCount,
    missingMissionIds,
    // Empty membership never certifies completion.
    completionStatus: ids.length > 0 && missingMissionIds.length === 0
      ? "COMPLETED" : "NOT_COMPLETED",
  };
}

/** All prerequisite Specialties must already have authoritative derived completion. */
export function areSpecialtyPrerequisitesComplete(
  prerequisiteSpecialtyIds: readonly string[],
  completedSpecialtyIdsForVerifiedStudent: ReadonlySet<string>,
): boolean {
  return prerequisiteSpecialtyIds.every(id => Boolean(id) && completedSpecialtyIdsForVerifiedStudent.has(id));
}
