-- PAP-2029: independent native Toppi evidence; read-only rehearsal.
-- Six-column native evidence contract. No runtime authorization or transition.
WITH receipts AS (
 SELECT id,subject_id,idempotency_key_hash,request_fingerprint,completed_at,result_json,
 json_extract(result_json,'$.eventId') event_id,
 json_extract(result_json,'$.personId') person_id,
 json_extract(result_json,'$.auditId') audit_id,
 json_extract(result_json,'$.amount') amount, json_extract(result_json,'$.earnedAfter') earned_after
 FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1'
), proof AS (
 SELECT COALESCE(r.event_id,r.id) event_id,'TOPPI_PRACTICE' kind,NULL draw_id,
 r.amount expected_delta,e.delta actual_delta,
 CASE WHEN r.event_id IS NOT NULL AND r.person_id IS NOT NULL AND r.audit_id IS NOT NULL
 AND json_extract(r.result_json,'$.receiptId')=r.id
 AND json_extract(r.result_json,'$.studentProfileId')=r.subject_id
 AND json_extract(r.result_json,'$.rewardCode')='PLS'
 AND json_type(r.result_json,'$.amount') IN ('integer','real') AND r.amount BETWEEN 1 AND 1000 AND r.amount=CAST(r.amount AS INTEGER)
 AND json_type(r.result_json,'$.earnedAfter') IN ('integer','real')
 AND r.earned_after=CAST(r.earned_after AS INTEGER)
 AND r.earned_after BETWEEN r.amount AND 9007199254740991
 AND (SELECT COUNT(*) FROM receipts x WHERE x.subject_id=r.subject_id AND x.earned_after=r.earned_after)=1
 AND (SELECT COUNT(*) FROM receipts x WHERE x.subject_id=r.subject_id AND x.earned_after-x.amount=r.earned_after-r.amount)=1
 AND (r.earned_after=r.amount OR (SELECT COUNT(*) FROM receipts x WHERE x.subject_id=r.subject_id AND x.earned_after=r.earned_after-r.amount)=1)
 AND (SELECT MAX(x.earned_after) FROM receipts x WHERE x.subject_id=r.subject_id)=(SELECT SUM(x.amount) FROM receipts x WHERE x.subject_id=r.subject_id)
 AND json_type(r.result_json,'$.netBalanceAfter') IN ('integer','real')
 AND json_extract(r.result_json,'$.netBalanceAfter')=CAST(json_extract(r.result_json,'$.netBalanceAfter') AS INTEGER)
 AND json_extract(r.result_json,'$.netBalanceAfter') BETWEEN -9007199254740991 AND 9007199254740991
 AND typeof(json_extract(r.result_json,'$.sourceReceiptId'))='text'
 AND length(trim(json_extract(r.result_json,'$.sourceReceiptId'))) BETWEEN 1 AND 120
 AND typeof(json_extract(r.result_json,'$.sourceLearnerRef'))='text'
 AND length(trim(json_extract(r.result_json,'$.sourceLearnerRef'))) BETWEEN 1 AND 120
 AND julianday(json_extract(r.result_json,'$.earnedAt')) IS NOT NULL
 AND length(r.idempotency_key_hash)=64 AND r.idempotency_key_hash NOT GLOB '*[^0-9a-f]*'
 AND length(r.request_fingerprint)=64 AND r.request_fingerprint NOT GLOB '*[^0-9a-f]*'
 AND e.id=r.event_id AND e.person_id=r.person_id AND e.source_kind='TOPPI_PRACTICE'
 AND e.source_id=r.id AND e.delta=r.amount AND e.actor_ref='system'
 AND e.center_id IS NULL AND e.reversal_of IS NULL AND e.occurred_at=r.completed_at
 AND a.id=r.audit_id AND a.subject_id=e.id AND a.subject_type='person_pls_event'
 AND a.action='PINORIA_PERSON_PLS_EARNED' AND a.actor_type='system' AND a.actor_id IS NULL
 AND a.environment=?1 AND a.outcome='succeeded' AND a.schema_version=1 AND a.occurred_at=r.completed_at
 AND json_extract(a.payload_json,'$.receiptId')=r.id
 AND json_extract(a.payload_json,'$.studentProfileId')=r.subject_id
 AND json_extract(a.payload_json,'$.sourceReceiptId')=json_extract(r.result_json,'$.sourceReceiptId')
 AND json_extract(a.payload_json,'$.sourceLearnerRef')=json_extract(r.result_json,'$.sourceLearnerRef')
 AND json_extract(a.payload_json,'$.earnedAt')=json_extract(r.result_json,'$.earnedAt')
 AND json_extract(a.payload_json,'$.amount')=r.amount
 AND (SELECT COUNT(*) FROM audit_events x WHERE x.subject_type='person_pls_event' AND x.subject_id=e.id AND x.action='PINORIA_PERSON_PLS_EARNED')=1
 AND (SELECT COUNT(*) FROM receipts x WHERE x.event_id=r.event_id)=1
 AND (SELECT COUNT(*) FROM receipts x WHERE json_extract(x.result_json,'$.sourceReceiptId')=json_extract(r.result_json,'$.sourceReceiptId'))=1
 AND NOT EXISTS(SELECT 1 FROM command_receipts l WHERE l.command_scope='pinoria.pls.toppi_practice.v1' AND (l.idempotency_key_hash=r.idempotency_key_hash OR l.id=r.id OR json_extract(l.result_json,'$.sourceReceiptId')=json_extract(r.result_json,'$.sourceReceiptId')))
 AND EXISTS(SELECT 1 FROM (SELECT student_profile_id,person_id FROM person_student_profile_links UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links) l WHERE l.student_profile_id=r.subject_id AND l.person_id=r.person_id)
 AND (SELECT COUNT(*) FROM (SELECT student_profile_id FROM person_student_profile_links UNION ALL SELECT student_profile_id FROM person_student_profile_explicit_links) l WHERE l.student_profile_id=r.subject_id)=1
 THEN 1 ELSE 0 END resolved
 FROM receipts r LEFT JOIN candidate_person_pls_events e ON e.id=r.event_id
 LEFT JOIN audit_events a ON a.id=r.audit_id
), orphan_ids AS (
 SELECT e.id event_id FROM candidate_person_pls_events e
 WHERE e.source_kind='TOPPI_PRACTICE'
 AND NOT EXISTS(SELECT 1 FROM command_receipts l WHERE l.command_scope='pinoria.pls.toppi_practice.v1' AND l.id=e.source_id)
 AND NOT EXISTS(SELECT 1 FROM receipts r WHERE r.event_id=e.id)
 UNION SELECT a.subject_id FROM audit_events a WHERE a.action='PINORIA_PERSON_PLS_EARNED'
 AND NOT EXISTS(SELECT 1 FROM receipts r WHERE r.event_id=a.subject_id)
)
SELECT event_id,kind,draw_id,expected_delta,actual_delta,resolved FROM proof
UNION ALL SELECT o.event_id,'TOPPI_PRACTICE',NULL,NULL,e.delta,0
FROM orphan_ids o LEFT JOIN candidate_person_pls_events e ON e.id=o.event_id;
