export const PLT_MERGE_RETIREMENT_REASON = 'PLT_MERGE_RETIRED_USE_CANONICAL_MERGE_GATE';

export function evaluateMergeReadiness() {
  return {
    state: 'RETIRED',
    mergeAllowed: false,
    reasons: [PLT_MERGE_RETIREMENT_REASON],
  };
}
