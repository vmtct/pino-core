-- PAP-2029: offline native Wish source evidence census; never activation authority.
-- Keep historical legacy and Staff source reports independent. An unclassified Wish
-- ledger entry is deliberately unresolved, not silently excluded from reconciliation.
WITH draw_headers(event_id,kind) AS (
 SELECT event_id,'WISH_DRAW' FROM candidate_person_wish_native_settlements
 UNION SELECT event_id,'WISH_DRAW' FROM candidate_person_wish_native_commits
), reversal_headers(event_id,kind) AS (
 SELECT refund_id,'WISH_REFUND' FROM candidate_person_wish_native_reversals
 UNION SELECT refund_id,'WISH_REFUND' FROM candidate_person_wish_native_reversal_commits
), evidence_ids(event_id,kind) AS (
 SELECT subject_id,CASE action WHEN 'PINORIA_PLS_WISH_DRAW' THEN 'WISH_DRAW' ELSE 'WISH_REFUND' END
 FROM audit_events WHERE subject_type='person_pls_event' AND action IN ('PINORIA_PLS_WISH_DRAW','PINORIA_PLS_WISH_REVERSE')
 UNION SELECT e.id,e.source_kind FROM candidate_person_pls_events e
 WHERE (e.source_kind='WISH_DRAW' AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits d WHERE d.id=e.source_id))
 OR (e.source_kind='WISH_REFUND' AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds f WHERE f.debit_id=e.source_id))
), candidates(event_id,kind) AS (
 SELECT event_id,kind FROM draw_headers
 UNION SELECT event_id,kind FROM reversal_headers
 UNION SELECT event_id,kind FROM evidence_ids
), source_rows AS (
 SELECT k.event_id,k.kind,s.event_id draw_id,-s.unit_cost*s.draw_count expected_delta,e.delta actual_delta,
 CASE WHEN s.event_id IS NOT NULL AND c.event_id IS NOT NULL AND q.event_id IS NOT NULL AND p.event_id IS NOT NULL
 AND e.source_kind=k.kind AND e.source_id=k.event_id AND e.reversal_of IS NULL AND e.delta=-s.unit_cost*s.draw_count
 AND e.occurred_at=s.created_at AND s.balance_before-s.balance_after=-e.delta
 AND a.id IS NOT NULL AND a.request_id=c.request_id AND a.environment=c.environment AND a.environment=?1
 AND a.actor_type='user' AND a.actor_id=e.actor_ref AND a.action='PINORIA_PLS_WISH_DRAW'
 AND a.subject_type='person_pls_event' AND a.subject_id=k.event_id AND a.outcome='succeeded' AND a.schema_version=1
 AND a.occurred_at=e.occurred_at AND json_extract(a.payload_json,'$.personId')=e.person_id
 AND json_extract(a.payload_json,'$.centerId')=e.center_id AND json_extract(a.payload_json,'$.selfId')=s.self_id
 AND json_extract(a.payload_json,'$.policyRevisionId')=s.policy_revision_id AND json_extract(a.payload_json,'$.bannerRevisionId')=s.banner_revision_id
 AND json_extract(a.payload_json,'$.count')=s.draw_count AND json_extract(a.payload_json,'$.debit')=-e.delta
 AND json_extract(a.payload_json,'$.sourceType')=p.source_type AND json_extract(a.payload_json,'$.sourceId')=p.source_id
 AND json_extract(a.payload_json,'$.requestKeyHash')=q.request_key_hash AND json_extract(a.payload_json,'$.requestFingerprint')=q.request_fingerprint
 AND json_extract(a.payload_json,'$.supportSessionId') IS NULL
 AND (SELECT COUNT(*) FROM audit_events x WHERE x.subject_type='person_pls_event' AND x.subject_id=k.event_id AND x.action IN ('PINORIA_PLS_WISH_DRAW','PINORIA_PLS_WISH_REVERSE'))=1
 AND EXISTS(SELECT 1 FROM candidate_person_wish_pity_transitions t WHERE t.event_id=k.event_id AND t.action='DRAW' AND t.person_id=e.person_id AND t.center_id=e.center_id AND t.family_id=s.family_id)
 AND (SELECT COUNT(*) FROM candidate_person_wish_native_outcomes o WHERE o.event_id=k.event_id)=s.draw_count
 AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits l WHERE l.id=e.source_id)
 THEN 1 ELSE 0 END resolved
 FROM candidates k LEFT JOIN candidate_person_wish_native_settlements s ON s.event_id=k.event_id
 LEFT JOIN candidate_person_pls_events e ON e.id=k.event_id
 LEFT JOIN candidate_person_wish_native_commits c ON c.event_id=k.event_id
 LEFT JOIN candidate_person_wish_native_requests q ON q.event_id=k.event_id
 LEFT JOIN candidate_person_wish_draw_presence p ON p.event_id=k.event_id
 LEFT JOIN audit_events a ON a.id=c.audit_id WHERE k.kind='WISH_DRAW'
 UNION ALL
 SELECT k.event_id,k.kind,r.draw_id,s.unit_cost*s.draw_count,e.delta,
 CASE WHEN r.draw_id IS NOT NULL AND c.refund_id=k.event_id AND q.draw_id=r.draw_id AND dc.event_id=r.draw_id
 AND d.source_kind='WISH_DRAW' AND d.source_id=d.id AND d.delta=-s.unit_cost*s.draw_count
 AND e.source_kind=k.kind AND e.source_id=r.draw_id AND e.reversal_of=r.draw_id AND e.delta=-d.delta
 AND e.person_id=d.person_id AND e.center_id=d.center_id AND e.actor_ref=r.actor_id AND e.occurred_at=r.created_at
 AND a.id IS NOT NULL AND a.request_id=c.request_id AND a.environment=c.environment AND a.environment=?1
 AND a.actor_type='user' AND a.actor_id=e.actor_ref AND a.action='PINORIA_PLS_WISH_REVERSE'
 AND a.subject_type='person_pls_event' AND a.subject_id=k.event_id AND a.outcome='succeeded' AND a.schema_version=1
 AND a.occurred_at=e.occurred_at AND json_extract(a.payload_json,'$.drawId')=r.draw_id
 AND json_extract(a.payload_json,'$.personId')=e.person_id AND json_extract(a.payload_json,'$.centerId')=e.center_id
 AND json_extract(a.payload_json,'$.selfId')=s.self_id AND json_extract(a.payload_json,'$.refund')=e.delta
 AND json_extract(a.payload_json,'$.reason')=r.reason AND json_extract(a.payload_json,'$.requestKeyHash')=q.request_key_hash
 AND json_extract(a.payload_json,'$.requestFingerprint')=q.request_fingerprint AND json_extract(a.payload_json,'$.supportSessionId') IS NULL
 AND (SELECT COUNT(*) FROM audit_events x WHERE x.subject_type='person_pls_event' AND x.subject_id=k.event_id AND x.action IN ('PINORIA_PLS_WISH_DRAW','PINORIA_PLS_WISH_REVERSE'))=1
 AND EXISTS(SELECT 1 FROM candidate_person_wish_pity_transitions t JOIN candidate_person_wish_pity_transitions original ON original.event_id=r.draw_id AND original.action='DRAW'
 WHERE t.event_id=k.event_id AND t.action='REVERSE' AND t.person_id=e.person_id AND t.center_id=e.center_id AND t.family_id=s.family_id
 AND t.revision=original.revision+1 AND t.before4=original.after4 AND t.before5=original.after5 AND t.before_featured=original.after_featured
 AND t.after4=original.before4 AND t.after5=original.before5 AND t.after_featured=original.before_featured)
 AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds l WHERE l.debit_id=e.source_id)
 THEN 1 ELSE 0 END
 FROM candidates k LEFT JOIN candidate_person_wish_native_reversals r ON r.refund_id=k.event_id
 LEFT JOIN candidate_person_wish_native_reversal_commits c ON c.refund_id=k.event_id AND c.draw_id=r.draw_id
 LEFT JOIN candidate_person_wish_native_reverse_requests q ON q.draw_id=r.draw_id
 LEFT JOIN candidate_person_wish_native_settlements s ON s.event_id=r.draw_id
 LEFT JOIN candidate_person_wish_native_commits dc ON dc.event_id=r.draw_id
 LEFT JOIN candidate_person_pls_events d ON d.id=r.draw_id
 LEFT JOIN candidate_person_pls_events e ON e.id=k.event_id LEFT JOIN audit_events a ON a.id=c.audit_id
 WHERE k.kind='WISH_REFUND'
)
SELECT event_id,kind,draw_id,expected_delta,actual_delta,resolved FROM source_rows ORDER BY kind,event_id;