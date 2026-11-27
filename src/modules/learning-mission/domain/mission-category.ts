/** PAP-2394 / HO-MISSION-CRUD. Category is distinct from Path, eligibility and PLS. */
export const MISSION_CATEGORIES = ['Staff Training', 'PINO Afterschool', 'MyTime'] as const;
export type MissionCategory = typeof MISSION_CATEGORIES[number];

export function isMissionCategory(value: unknown): value is MissionCategory {
  return MISSION_CATEGORIES.some(category => category === value);
}

export type MissionCategoryDecision =
  | { readonly ok: true; readonly category: MissionCategory | null }
  | { readonly ok: false; readonly code: 'MISSION_CATEGORY_REQUIRED' | 'MISSION_CATEGORY_INVALID' };

/** Undefined means an older client omitted the field. Never silently classify history. */
export function decideMissionCategory(
  value: unknown,
  operation: { readonly kind: 'create' } | { readonly kind: 'update'; readonly existing: MissionCategory | null },
): MissionCategoryDecision {
  if (value === undefined) {
    return operation.kind === 'create'
      ? { ok: false, code: 'MISSION_CATEGORY_REQUIRED' }
      : { ok: true, category: operation.existing };
  }
  return isMissionCategory(value)
    ? { ok: true, category: value }
    : { ok: false, code: 'MISSION_CATEGORY_INVALID' };
}
