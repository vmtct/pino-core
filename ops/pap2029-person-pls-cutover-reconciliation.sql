-- PAP-2029: local cutover reconciliation only, no activation or migration.
-- candidate_legacy_pls_source_projection must be the reviewed exact legacy SELECT,
-- enriched only by separately proven provenance. No unresolved source is admissible.
WITH legacy AS (
 SELECT * FROM candidate_legacy_pls_source_projection
), candidate AS (
 SELECT * FROM candidate_person_pls_events WHERE source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')
), matched AS (
 SELECT l.*,e.id event_id,e.person_id candidate_person,e.center_id candidate_center,
  e.actor_ref candidate_actor,e.delta candidate_delta,e.occurred_at candidate_at,
  e.reversal_of candidate_reversal,
  (SELECT d.id FROM candidate d WHERE d.source_kind='WISH_DRAW' AND d.source_id=l.reversal_of) expected_reversal
 FROM legacy l LEFT JOIN candidate e ON e.source_kind=l.source_kind AND e.source_id=l.source_id
), person_ids AS (
 SELECT person_id FROM legacy WHERE person_id IS NOT NULL
 UNION SELECT person_id FROM candidate
), nets AS (
 SELECT p.person_id,
 COALESCE((SELECT SUM(delta) FROM legacy l WHERE l.person_id=p.person_id AND l.committed=1),0) legacy_net,
 COALESCE((SELECT SUM(delta) FROM candidate e WHERE e.person_id=p.person_id),0) candidate_net
 FROM person_ids p
)
SELECT
 (SELECT COUNT(*) FROM legacy) source_rows,
 (SELECT COUNT(*) FROM legacy WHERE committed<>1 OR source_status<>'SOURCE_RESOLVED' OR person_id IS NULL OR link_count<>1) unresolved_sources,
 (SELECT COUNT(*) FROM (SELECT source_kind,source_id FROM legacy GROUP BY source_kind,source_id HAVING COUNT(*)<>1)) duplicate_sources,
 (SELECT COUNT(*) FROM matched WHERE event_id IS NULL) missing_events,
 (SELECT COUNT(*) FROM candidate e WHERE NOT EXISTS(SELECT 1 FROM legacy l WHERE l.source_kind=e.source_kind AND l.source_id=e.source_id)) extra_events,
 (SELECT COUNT(*) FROM matched WHERE event_id IS NOT NULL AND (
  person_id IS NOT candidate_person OR center_id IS NOT candidate_center OR actor_id IS NOT candidate_actor OR
  delta IS NOT candidate_delta OR occurred_at IS NOT candidate_at OR
  (source_kind='WISH_REFUND' AND (expected_reversal IS NULL OR candidate_reversal IS NOT expected_reversal)) OR
  (source_kind<>'WISH_REFUND' AND candidate_reversal IS NOT NULL)
 )) mismatched_events,
 (SELECT COUNT(*) FROM nets WHERE legacy_net<>candidate_net OR legacy_net<0 OR legacy_net>9007199254740991) net_mismatches,
 (SELECT COUNT(*) FROM candidate_person_pls_events WHERE source_kind IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')) training_events_not_covered;
