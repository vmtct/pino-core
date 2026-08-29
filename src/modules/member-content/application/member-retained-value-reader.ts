import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessibleStudentSummary } from "../../identity/domain/parent-auth";

export interface MemberRetainedValue {
  pathProgramId: CanonicalId<"path_program">;
  pathDisplayName: string;
  retainedItemCount: number;
}

interface SummaryPort {
  summary(student: AccessibleStudentSummary, effectiveAt: string): Promise<{
    paths: Array<{
      pathProgramId: CanonicalId<"path_program">;
      hasActiveSubscription: boolean;
      hasPriorSubscription: boolean;
    }>;
    piano: { inProgress: number; completed: number };
  }>;
}
interface PathPort {
  get(id: CanonicalId<"path_program">): Promise<{
    id: CanonicalId<"path_program">;
    code: string;
    displayName: string;
  } | null>;
}

export class MemberRetainedValueReader {
  constructor(private readonly summaries: SummaryPort, private readonly paths: PathPort) {}

  async forStudent(student: AccessibleStudentSummary, effectiveAt: string): Promise<MemberRetainedValue[]> {
    canonicalInstant(effectiveAt);
    const summary = await this.summaries.summary(student, effectiveAt);
    const retainedItemCount = summary.piano.inProgress + summary.piano.completed;
    if (retainedItemCount === 0) return [];
    const candidates: MemberRetainedValue[] = [];
    for (const row of summary.paths) {
      if (!row.hasPriorSubscription || row.hasActiveSubscription) continue;
      const path = await this.paths.get(row.pathProgramId);
      if (!path || path.code !== "pianohouse") continue;
      candidates.push({
        pathProgramId: path.id,
        pathDisplayName: path.displayName,
        retainedItemCount,
      });
    }
    return candidates.sort((left, right) => left.pathProgramId.localeCompare(right.pathProgramId));
  }
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new TypeError("effectiveAt must be a canonical UTC instant");
}
