import {
  planNotionWave1A,
  type Wave1APlanItem,
  type Wave1ATargetSnapshot,
  type NotionWave1AInventory,
  type NotionWave1APlan,
  type Wave1AAction,
} from "./notion-wave1a-planner";
import type { CanonicalPathCode } from "./notion-wave1a-csv";

export interface CanonicalPathTargetSnapshot {
  code: CanonicalPathCode;
  canonicalId: string;
}

export interface Wave1AIdentityCommercialTargetSnapshot extends Wave1ATargetSnapshot {
  canonicalPaths: readonly CanonicalPathTargetSnapshot[];
}

const DISCARD_ENTITY_KINDS = new Set([
  "center",
  "learning_space",
  "running_class",
  "enrollment",
  "house_membership",
]);

const DISCARD_SUBSCRIPTION_ISSUES = new Set([
  "SUBSCRIPTION_WEEKDAY_INVALID",
  "SUBSCRIPTION_CADENCE_MISMATCH",
]);

/**
 * Narrows the existing Wave 1A planner to the Founder-approved identity and
 * commercial cutover boundary.
 *
 * Canonical direction is target-first:
 * - Notion never creates a canonical Path root.
 * - each mapped legacy Path must resolve to an already-canonical target Path;
 * - Running Class / Location / Studio / Enrollment topology is discarded;
 * - Notion schedule labels are not commercial cadence authority;
 * - Product Plan/reviewed cadence and date-derived cutover Service Units remain required.
 */
export function planNotionWave1AIdentityCommercialCutover(
  inventory: NotionWave1AInventory,
  target: Wave1AIdentityCommercialTargetSnapshot,
): NotionWave1APlan {
  const canonicalPaths = canonicalPathIndex(target.canonicalPaths);
  const base = planNotionWave1A(inventory, target);

  const items = base.items
    .filter((item) => !DISCARD_ENTITY_KINDS.has(item.entityKind))
    .map((item) => {
      if (item.entityKind === "path_program" && item.planKey.startsWith("path-root:")) {
        return retargetPathRoot(item, canonicalPaths);
      }
      if (item.entityKind === "catalog_source_variant") {
        return retargetPathVariant(item, canonicalPaths);
      }
      if (item.entityKind === "subscription") {
        return retargetSubscription(item, canonicalPaths);
      }
      return item;
    })
    .sort((left, right) => left.planKey.localeCompare(right.planKey));

  const summary: Record<Wave1AAction, number> = {
    CREATE: 0,
    REUSE: 0,
    DEFER: 0,
    BLOCKED: 0,
    CONFLICT: 0,
  };
  for (const item of items) summary[item.action] += 1;

  return {
    ...base,
    items,
    summary,
    blockers: summary.BLOCKED + summary.CONFLICT,
  };
}

function retargetPathRoot(
  item: Wave1APlanItem,
  canonicalPaths: ReadonlyMap<CanonicalPathCode, CanonicalPathTargetSnapshot>,
): Wave1APlanItem {
  const code = pathCodeFromPlanKey(item.planKey);
  const target = canonicalPaths.get(code);
  if (!target) {
    return {
      ...item,
      action: "BLOCKED",
      canonicalId: null,
      issues: [
        ...item.issues,
        issue(
          "CANONICAL_PATH_TARGET_REQUIRED",
          "Mapped Notion Path may not create a canonical Path; target D1 must already contain the approved Path code.",
        ),
      ],
    };
  }

  return {
    ...item,
    action: "REUSE",
    canonicalId: target.canonicalId,
    issues: item.issues.filter((value) => value.code !== "CANONICAL_PATH_TARGET_REQUIRED"),
    payload: {
      ...item.payload,
      canonicalPathProgramId: target.canonicalId,
    },
  };
}

function retargetPathVariant(
  item: Wave1APlanItem,
  canonicalPaths: ReadonlyMap<CanonicalPathCode, CanonicalPathTargetSnapshot>,
): Wave1APlanItem {
  const pathDependency = item.dependencies.find((value) => value.startsWith("path-root:"));
  if (!pathDependency) return item;
  const code = pathCodeFromPlanKey(pathDependency);
  const target = canonicalPaths.get(code);
  if (target) {
    return {
      ...item,
      payload: {
        ...item.payload,
        canonicalPathProgramId: target.canonicalId,
      },
    };
  }

  return {
    ...item,
    action: "BLOCKED",
    issues: [
      ...item.issues,
      issue(
        "PATH_CANONICAL_TARGET_REQUIRED",
        "Legacy Path variant has an approved mapping code but the canonical target Path is absent from the target snapshot.",
      ),
    ],
  };
}

function retargetSubscription(
  item: Wave1APlanItem,
  canonicalPaths: ReadonlyMap<CanonicalPathCode, CanonicalPathTargetSnapshot>,
): Wave1APlanItem {
  const historical = item.issues.some((value) => value.code === "HISTORICAL_SUBSCRIPTION_DEFERRED");
  let issues = item.issues.filter((value) => !DISCARD_SUBSCRIPTION_ISSUES.has(value.code));
  const pathDependency = item.dependencies.find((value) => value.startsWith("path-root:") && value !== "path-root:unresolved");
  let canonicalPathProgramId: string | null = null;

  if (pathDependency) {
    const code = pathCodeFromPlanKey(pathDependency);
    const path = canonicalPaths.get(code);
    canonicalPathProgramId = path?.canonicalId ?? null;
    if (!historical && !path) {
      issues = [
        ...issues,
        issue(
          "SUBSCRIPTION_CANONICAL_PATH_TARGET_REQUIRED",
          "Current Subscription cannot be cut over until its mapped canonical Path exists in target D1.",
        ),
      ];
    }
  }

  let action: Wave1AAction;
  if (historical) {
    action = "DEFER";
  } else if (issues.some((value) => value.severity === "BLOCKER")) {
    action = "BLOCKED";
  } else {
    action = item.canonicalId ? "REUSE" : "CREATE";
  }

  return {
    ...item,
    action,
    issues,
    payload: {
      ...item.payload,
      canonicalPathProgramId,
      sourceScheduleAuthority: "DISCARDED",
    },
  };
}

function canonicalPathIndex(
  paths: readonly CanonicalPathTargetSnapshot[],
): ReadonlyMap<CanonicalPathCode, CanonicalPathTargetSnapshot> {
  const result = new Map<CanonicalPathCode, CanonicalPathTargetSnapshot>();
  const canonicalIds = new Set<string>();
  for (const path of paths) {
    if (!path.canonicalId.trim()) throw new Error("NOTION_WAVE1A_CANONICAL_PATH_ID_REQUIRED");
    if (result.has(path.code)) throw new Error("NOTION_WAVE1A_CANONICAL_PATH_CODE_DUPLICATE");
    if (canonicalIds.has(path.canonicalId)) throw new Error("NOTION_WAVE1A_CANONICAL_PATH_ID_DUPLICATE");
    result.set(path.code, path);
    canonicalIds.add(path.canonicalId);
  }
  return result;
}

function pathCodeFromPlanKey(value: string): CanonicalPathCode {
  const code = value.replace(/^path-root:/, "");
  if (code === "little-piner-art" || code === "little-piner-piano" || code === "artchitect" || code === "pianohouse") return code;
  throw new Error("NOTION_WAVE1A_CANONICAL_PATH_CODE_INVALID");
}

function issue(code: string, detail: string) {
  return { code, severity: "BLOCKER" as const, detail };
}
