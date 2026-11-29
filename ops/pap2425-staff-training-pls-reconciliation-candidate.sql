-- PAP-2425: local read-only Staff PLS coverage; not migration or activation.
-- Expected effects come from immutable assignment snapshots and lifecycle, not the ledger.
WITH history AS (
 SELECT e.*,a.person_id,a.center_id,a.staff_member_id,a.pls_value_snapshot,
 (SELECT MIN(c.version) FROM staff_mission_assignment_candidate_events c
   WHERE c.assignment_id=a.id AND c.action='COMPLETE') first_complete,
 (SELECT MIN(r.version) FROM staff_mission_assignment_candidate_events r
   WHERE r.assignment_id=a.id AND r.action='REOPEN') first_reopen
 FROM staff_mission_assignment_candidate_events e
 JOIN staff_mission_assignment_candidates a ON a.id=e.assignment_id
 WHERE e.action IN ('COMPLETE','REOPEN')
), audited AS (
 SELECT h.*,
 (SELECT COUNT(*) FROM audit_events q
  WHERE json_extract(q.payload_json,'$.eventId')=h.id) audit_count,
 (SELECT COUNT(*) FROM audit_events q
  WHERE json_extract(q.payload_json,'$.eventId')=h.id
  AND q.actor_type='user' AND q.actor_id=h.actor_user_id
  AND q.action=CASE h.action WHEN 'COMPLETE' THEN 'learning.staff_mission_complete' ELSE 'learning.staff_mission_reopen' END
  AND q.subject_type='staff_mission_assignment' AND q.subject_id=h.assignment_id
  AND q.outcome='succeeded' AND q.environment=$environment AND q.occurred_at=h.occurred_at
  AND json_extract(q.payload_json,'$.centerId')=h.center_id
  AND json_extract(q.payload_json,'$.staffMemberId')=h.staff_member_id
  AND json_extract(q.payload_json,'$.version')=h.version
  AND json_extract(q.payload_json,'$.reason') IS h.reason
  AND typeof(q.request_id)='text' AND length(trim(q.request_id))>0) exact_audit_count
 FROM history h
), expected AS (
 SELECT h.id source_id,h.person_id,h.center_id,h.actor_user_id actor_ref,h.occurred_at,
 CASE h.action WHEN 'COMPLETE' THEN 'STAFF_TRAINING' ELSE 'STAFF_TRAINING_REVERSAL' END source_kind,
 CASE h.action WHEN 'COMPLETE' THEN h.pls_value_snapshot ELSE -h.pls_value_snapshot END delta,
 CASE WHEN h.action='REOPEN' THEN (SELECT c.id FROM history c WHERE c.assignment_id=h.assignment_id AND c.version=h.first_complete) END original_source_id
 FROM audited h
 WHERE h.pls_value_snapshot>0 AND ((h.action='COMPLETE' AND h.version=h.first_complete)
 OR (h.action='REOPEN' AND h.version=h.first_reopen AND h.first_complete<h.version))
), actual AS (
 SELECT * FROM candidate_person_pls_events WHERE source_kind IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')
), matched AS (
 SELECT x.*,l.id ledger_id,l.person_id ledger_person,l.center_id ledger_center,
 l.actor_ref ledger_actor,l.delta ledger_delta,l.occurred_at ledger_at,l.reversal_of ledger_reversal,
 (SELECT a.id FROM actual a WHERE a.source_kind='STAFF_TRAINING' AND a.source_id=x.original_source_id) expected_reversal
 FROM expected x LEFT JOIN actual l ON l.source_kind=x.source_kind AND l.source_id=x.source_id
), persons_in_scope AS (
 SELECT person_id FROM expected UNION SELECT person_id FROM actual
)
SELECT
 (SELECT COUNT(*) FROM expected) expected_events,
 (SELECT COUNT(*) FROM audited h WHERE audit_count<>1 OR exact_audit_count<>1
 OR typeof(pls_value_snapshot)<>'integer' OR pls_value_snapshot NOT BETWEEN 0 AND 9007199254740991
 OR source<>'BO' OR first_complete IS NULL
 OR (action='COMPLETE' AND (status_before<>'ASSIGNED' OR status_after<>'COMPLETED' OR reason IS NOT NULL))
 OR (action='REOPEN' AND (status_before<>'COMPLETED' OR status_after<>'ASSIGNED' OR reason IS NULL
 OR length(trim(reason)) NOT BETWEEN 10 AND 500 OR first_complete>=version
 OR NOT EXISTS(SELECT 1 FROM history c WHERE c.assignment_id=h.assignment_id AND c.version=h.version-1 AND c.action='COMPLETE')))) unresolved_sources,
 (SELECT COUNT(*) FROM (SELECT source_kind,source_id FROM actual GROUP BY source_kind,source_id HAVING COUNT(*)<>1)) duplicate_events,
 (SELECT COUNT(*) FROM matched WHERE ledger_id IS NULL) missing_events,
 (SELECT COUNT(*) FROM actual l WHERE NOT EXISTS(SELECT 1 FROM expected x WHERE x.source_kind=l.source_kind AND x.source_id=l.source_id)) extra_events,
 (SELECT COUNT(*) FROM matched WHERE ledger_id IS NOT NULL AND
 (person_id IS NOT ledger_person OR center_id IS NOT ledger_center OR actor_ref IS NOT ledger_actor
 OR delta IS NOT ledger_delta OR occurred_at IS NOT ledger_at
 OR (source_kind='STAFF_TRAINING' AND ledger_reversal IS NOT NULL)
 OR (source_kind='STAFF_TRAINING_REVERSAL' AND (expected_reversal IS NULL OR ledger_reversal IS NOT expected_reversal)))) mismatched_events,
 (SELECT COUNT(*) FROM persons_in_scope p WHERE
 COALESCE((SELECT SUM(delta) FROM expected x WHERE x.person_id=p.person_id),0)
 <>COALESCE((SELECT SUM(delta) FROM actual l WHERE l.person_id=p.person_id),0)) net_mismatches;
