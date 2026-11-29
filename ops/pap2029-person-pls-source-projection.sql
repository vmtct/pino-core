-- PAP-2029: read-only legacy source projection; never a runtime wallet or import.
WITH links AS (
 SELECT student_profile_id,person_id FROM person_student_profile_links
 UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links
), link_counts AS (
 SELECT l.student_profile_id,COUNT(*) link_count,MIN(l.person_id) person_id
 FROM links l JOIN persons p ON p.id=l.person_id GROUP BY l.student_profile_id
), events AS (
 SELECT 'TOPPI_PRACTICE' source_kind,r.id source_id,r.subject_id student_id,
  json_extract(r.result_json,'$.sourceReceiptId') external_receipt,
  CASE WHEN json_type(r.result_json,'$.amount') IN ('integer','real') AND json_extract(r.result_json,'$.amount') BETWEEN 1 AND 1000 AND json_extract(r.result_json,'$.amount')=CAST(json_extract(r.result_json,'$.amount') AS INTEGER) THEN CAST(json_extract(r.result_json,'$.amount') AS INTEGER) END delta,
  NULL center_id,NULL actor_id,r.completed_at occurred_at,NULL reversal_of,1 committed
 FROM command_receipts r WHERE r.command_scope='pinoria.pls.toppi_practice.v1'
 UNION ALL
 SELECT 'QUICK_CHOICE',p.id,p.student_profile_id,NULL,-p.price_pls,NULL,p.actor_user_id,p.purchased_at,NULL,1
 FROM pinoria_shop_purchases p
 UNION ALL
 SELECT 'WISH_DRAW',d.id,d.student_profile_id,NULL,-d.unit_cost*d.draw_count,s.center_id,d.actor_user_id,d.created_at,NULL,
  CASE WHEN c.debit_id IS NOT NULL AND s.student_profile_id=d.student_profile_id THEN 1 ELSE 0 END
 FROM pinoria_wish_pls_debits d LEFT JOIN pinoria_pls_wish_settlements s ON s.debit_id=d.id
 LEFT JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=d.id
 UNION ALL
 SELECT 'WISH_REFUND',f.debit_id,d.student_profile_id,NULL,d.unit_cost*d.draw_count,s.center_id,f.actor_user_id,f.created_at,f.debit_id,
  CASE WHEN rc.debit_id IS NOT NULL AND c.debit_id IS NOT NULL AND s.student_profile_id=d.student_profile_id THEN 1 ELSE 0 END
 FROM pinoria_wish_pls_refunds f JOIN pinoria_wish_pls_debits d ON d.id=f.debit_id
 LEFT JOIN pinoria_pls_wish_settlements s ON s.debit_id=d.id
 LEFT JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=d.id
 LEFT JOIN pinoria_pls_wish_reversal_commits rc ON rc.debit_id=f.debit_id
)
SELECT e.*,CASE WHEN l.link_count=1 THEN l.person_id END person_id,COALESCE(l.link_count,0) link_count,
 CASE WHEN e.committed=0 THEN 'UNCOMMITTED'
 WHEN COALESCE(l.link_count,0)<>1 THEN 'PERSON_LINK_UNRESOLVED'
 WHEN typeof(e.delta)<>'integer' OR e.delta=0 OR abs(e.delta)>9007199254740991
  OR (e.source_kind='TOPPI_PRACTICE' AND (e.delta<0 OR typeof(e.external_receipt)<>'text' OR length(trim(e.external_receipt))=0))
  THEN 'INVALID_SOURCE'
 WHEN e.actor_id IS NULL OR e.center_id IS NULL THEN 'PROVENANCE_INCOMPLETE'
 ELSE 'SOURCE_RESOLVED' END source_status
FROM events e LEFT JOIN link_counts l ON l.student_profile_id=e.student_id
ORDER BY e.occurred_at,e.source_kind,e.source_id;
