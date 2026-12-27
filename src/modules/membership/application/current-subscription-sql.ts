// PAP-3087. Both learner projections use the same as-of instant in Vietnam.
// A missing count is unknown. It must never be inferred from a legacy schedule.
export const currentSubscriptionSql = `(
  s.lifecycle='ACTIVE'
  AND (s.service_starts_on IS NULL OR s.service_starts_on <= date(?, '+7 hours'))
  AND (s.contractual_ends_on IS NULL OR s.contractual_ends_on >= date(?, '+7 hours'))
  AND (s.purchased_sessions IS NULL OR EXISTS (
    SELECT 1 FROM subscription_diary_usage usage
    WHERE usage.id=s.id AND usage.remaining_sessions>0
  ))
)`;
