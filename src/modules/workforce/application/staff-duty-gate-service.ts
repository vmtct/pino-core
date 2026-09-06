import {
  STAFF_DUTY_OBLIGATION_TYPES,
  type StaffDutyGateBlocker,
  type StaffDutyGateContext,
  type StaffDutyGateEvaluation,
  type StaffDutyObligation,
  type StaffDutyObligationSnapshot,
  type StaffDutyObligationSource,
} from "../domain/staff-duty";

const KNOWN_TYPES = new Set<string>(STAFF_DUTY_OBLIGATION_TYPES);
const CANONICAL_TYPE_OWNER: Readonly<Record<string, string>> = {
  SHIFT_BRIEFING_ACKNOWLEDGEMENT: "WORKFORCE",
  SHIFT_ASSIGNMENT_ACKNOWLEDGEMENT: "WORKFORCE",
  START_OF_SHIFT_READINESS: "WORKFORCE",
  LEARNING_SESSION_ATTENDANCE_SETTLEMENT: "LEARNING",
  CLASSROOM_DIARY_COMPLETION: "LEARNING",
};

export class WorkforceStaffDutyGateService {
  constructor(
    private readonly sources: ReadonlyArray<StaffDutyObligationSource> = [],
    private readonly requiredSourceDomains: ReadonlyArray<string> = sources.map((source) => source.sourceDomain),
  ) {}

  async evaluate(context: StaffDutyGateContext): Promise<StaffDutyGateEvaluation> {
    const snapshots: StaffDutyObligationSnapshot[] = [];
    for (const source of this.sources) {
      try {
        snapshots.push({
          sourceAvailability: "AVAILABLE",
          sourceDomain: source.sourceDomain,
          obligations: await source.listForGate(context),
        });
      } catch {
        snapshots.push({
          sourceAvailability: "UNAVAILABLE",
          sourceDomain: source.sourceDomain,
          obligations: [],
        });
      }
    }
    return evaluateStaffDutyGate(context, snapshots, this.requiredSourceDomains);
  }
}

export function evaluateStaffDutyGate(
  context: StaffDutyGateContext,
  snapshots: ReadonlyArray<StaffDutyObligationSnapshot>,
  requiredSourceDomains: ReadonlyArray<string> = snapshots.map((snapshot) => snapshot.sourceDomain),
): StaffDutyGateEvaluation {
  const suppliedSourceDomains = new Set(snapshots.map((snapshot) => snapshot.sourceDomain));
  const unavailableSources = [...new Set([
    ...snapshots.filter((snapshot) => snapshot.sourceAvailability === "UNAVAILABLE").map((snapshot) => snapshot.sourceDomain),
    ...requiredSourceDomains.filter((sourceDomain) => !suppliedSourceDomains.has(sourceDomain)),
  ])].sort();

  const blockers: StaffDutyGateBlocker[] = [];
  if (!validGateContext(context)) blockers.push({ code: "INVALID_GATE_CONTEXT" });
  blockers.push(...unavailableSources.map((sourceDomain) => ({
    code: "SOURCE_UNAVAILABLE" as const,
    sourceDomain,
  })));

  const accepted: StaffDutyObligation[] = [];
  const byKey = new Map<string, StaffDutyObligation>();

  for (const snapshot of snapshots) {
    if (snapshot.sourceAvailability !== "AVAILABLE") continue;
    for (const obligation of snapshot.obligations) {
      const key = obligationKey(obligation);

      if (obligation.sourceDomain !== snapshot.sourceDomain || (CANONICAL_TYPE_OWNER[obligation.type] !== undefined && CANONICAL_TYPE_OWNER[obligation.type] !== obligation.sourceDomain)) {
        blockers.push(blocker("SOURCE_PROVENANCE_MISMATCH", key, obligation));
        continue;
      }
      if (!matchesGateScope(context, obligation)) {
        blockers.push(blocker("INVALID_OBLIGATION_SCOPE", key, obligation));
        continue;
      }
      if (!validTiming(obligation)) {
        blockers.push(blocker("INVALID_OBLIGATION_TIMING", key, obligation));
        continue;
      }
      if (!KNOWN_TYPES.has(obligation.type)) {
        blockers.push(blocker("UNKNOWN_OBLIGATION_TYPE", key, obligation));
        accepted.push(obligation);
        continue;
      }

      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, obligation);
        accepted.push(obligation);
        if (isUnresolvedBlocking(context, obligation)) {
          blockers.push(blocker("UNRESOLVED_OBLIGATION", key, obligation));
        }
        continue;
      }

      if (!equivalent(existing, obligation)) {
        blockers.push(blocker("CONFLICTING_OBLIGATION", key, obligation));
      }
    }
  }

  return {
    action: context.action,
    ...(context.timekeepingSessionId ? { timekeepingSessionId: context.timekeepingSessionId } : {}),
    ...(context.milestoneRef ? { milestoneRef: context.milestoneRef } : {}),
    mode: context.mode,
    allowed: context.mode === "ADVISORY" || blockers.length === 0,
    obligations: accepted.sort((a, b) => obligationKey(a).localeCompare(obligationKey(b))),
    blockers,
    unavailableSources,
  };
}

function validGateContext(context: StaffDutyGateContext): boolean {
  if (!validTimestamp(context.now)) return false;
  if (context.action === "CHECK_IN") return context.timekeepingSessionId == null && context.milestoneRef == null;
  if (context.timekeepingSessionId == null) return false;
  return context.action === "TIMED_MILESTONE" || context.milestoneRef == null;
}

function matchesGateScope(context: StaffDutyGateContext, obligation: StaffDutyObligation): boolean {
  if (context.action === "CHECK_IN") {
    return obligation.action === "CHECK_IN" && obligation.timekeepingSessionId == null && obligation.milestoneRef == null;
  }
  if (context.timekeepingSessionId == null || obligation.timekeepingSessionId !== context.timekeepingSessionId) return false;
  if (context.action === "TIMED_MILESTONE") {
    if (obligation.action !== "TIMED_MILESTONE") return false;
    return context.milestoneRef == null || obligation.milestoneRef === context.milestoneRef;
  }
  return obligation.action === "CHECK_OUT" || obligation.action === "TIMED_MILESTONE";
}

function validTiming(obligation: StaffDutyObligation): boolean {
  const requiredAt = parseOptionalTimestamp(obligation.requiredAt);
  const dueAt = parseOptionalTimestamp(obligation.dueAt);
  const blockingAt = parseOptionalTimestamp(obligation.blockingAt);
  if (requiredAt === false || dueAt === false || blockingAt === false) return false;
  if (requiredAt != null && dueAt != null && dueAt < requiredAt) return false;
  if (requiredAt != null && blockingAt != null && blockingAt < requiredAt) return false;
  if (dueAt != null && blockingAt != null && blockingAt < dueAt) return false;
  return true;
}

function parseOptionalTimestamp(value: string | null | undefined): number | null | false {
  if (value == null) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? false : parsed;
}

function validTimestamp(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

function obligationKey(obligation: StaffDutyObligation): string {
  return `${obligation.action}::${obligation.type}::${obligation.sourceDomain}::${obligation.sourceRef}`;
}

function blocker(code: StaffDutyGateBlocker["code"], key: string, obligation: StaffDutyObligation): StaffDutyGateBlocker {
  return {
    code,
    obligationKey: key,
    obligationType: obligation.type,
    sourceDomain: obligation.sourceDomain,
    sourceRef: obligation.sourceRef,
  };
}

function isUnresolvedBlocking(context: StaffDutyGateContext, obligation: StaffDutyObligation): boolean {
  if (!obligation.blocking || (obligation.status !== "PENDING" && obligation.status !== "BLOCKED")) return false;
  if (context.action === "CHECK_IN" && obligation.kind === "ACKNOWLEDGEMENT") return true;
  if (obligation.blockingAt == null) return true;
  return Date.parse(context.now) >= Date.parse(obligation.blockingAt);
}

function equivalent(left: StaffDutyObligation, right: StaffDutyObligation): boolean {
  return left.status === right.status
    && left.kind === right.kind
    && left.blocking === right.blocking
    && left.requiredBy === right.requiredBy
    && (left.requiredAt ?? null) === (right.requiredAt ?? null)
    && (left.dueAt ?? null) === (right.dueAt ?? null)
    && (left.blockingAt ?? null) === (right.blockingAt ?? null)
    && (left.milestoneRef ?? null) === (right.milestoneRef ?? null)
    && (left.resolvedAt ?? null) === (right.resolvedAt ?? null)
    && (left.resolutionRef ?? null) === (right.resolutionRef ?? null)
    && (left.timekeepingSessionId ?? null) === (right.timekeepingSessionId ?? null);
}