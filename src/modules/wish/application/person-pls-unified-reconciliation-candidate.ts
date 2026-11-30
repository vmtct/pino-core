// PAP-2029: offline source reconciliation composition; no write or activation authority.
// Inputs are the reviewed static SQL sources only, never request-supplied SQL.
export function composePersonPlsUnifiedReconciliationCandidate(legacySql:string,trainingSql:string,nativeSql:string,...additionalNativeSql:string[]):string {
 const trim=(sql:string)=>sql.trim().replace(/;$/,"");
 const marker="SELECT * FROM candidate_person_pls_events WHERE source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')";
 const legacy=trim(legacySql);
 if(legacy.split(marker).length!==2)throw new Error("PLS_LEGACY_PARTITION_CONTRACT_DRIFT");
 const scopedLegacy=legacy.replace(marker,"SELECT * FROM legacy_candidate_events");
 const training=trim(trainingSql).replaceAll("$environment","?1");
 const nativeParts=[nativeSql,...additionalNativeSql].map(sql=>`SELECT event_id,kind,draw_id,expected_delta,actual_delta,resolved FROM (${trim(sql)})`);
 return `WITH native_evidence AS MATERIALIZED (${nativeParts.join(" UNION ALL ")}),
 legacy_candidate_events AS MATERIALIZED (
 SELECT e.* FROM candidate_person_pls_events e
 WHERE e.source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')
 AND NOT EXISTS(SELECT 1 FROM native_evidence n WHERE n.event_id=e.id AND n.kind=e.source_kind)
 ),
 legacy_report AS (${scopedLegacy}),
 training_report AS (${training}),
 legacy_persons AS (
 SELECT person_id FROM candidate_legacy_pls_source_projection WHERE person_id IS NOT NULL
 UNION SELECT person_id FROM legacy_candidate_events
 ),
 signed_legacy_net AS (
 SELECT p.person_id,
 COALESCE((SELECT SUM(delta) FROM candidate_legacy_pls_source_projection l WHERE l.person_id=p.person_id AND l.committed=1),0) expected_net,
 COALESCE((SELECT SUM(delta) FROM legacy_candidate_events e WHERE e.person_id=p.person_id),0) actual_net
 FROM legacy_persons p
 ),
 native_report AS (
 SELECT COUNT(*) native_sources,
 COALESCE(SUM(CASE WHEN resolved IS NOT 1 THEN 1 ELSE 0 END),0) native_unresolved,
 COALESCE(SUM(CASE WHEN expected_delta IS NOT NULL AND actual_delta IS NULL THEN 1 ELSE 0 END),0) native_missing,
 COALESCE(SUM(CASE WHEN expected_delta IS NULL AND actual_delta IS NOT NULL THEN 1 ELSE 0 END),0) native_extra,
 COALESCE(SUM(CASE WHEN expected_delta IS NOT NULL AND actual_delta IS NOT NULL AND expected_delta<>actual_delta THEN 1 ELSE 0 END),0) native_mismatched
 FROM native_evidence
 ),
 report AS (
 SELECT l.source_rows legacy_sources,l.unresolved_sources legacy_unresolved,l.extra_events legacy_extra,
 t.expected_events training_expected,l.training_events_not_covered training_actual,
 n.*,
 (SELECT COUNT(*) FROM candidate_person_pls_events e WHERE EXISTS(SELECT 1 FROM native_evidence x WHERE x.event_id=e.id AND x.kind=e.source_kind)) native_actual,
 l.unresolved_sources+t.unresolved_sources+n.native_unresolved unresolved_sources,
 l.duplicate_sources+t.duplicate_events+(SELECT COUNT(*) FROM (SELECT event_id FROM native_evidence GROUP BY event_id HAVING COUNT(*)<>1)) duplicate_sources,
 l.missing_events+t.missing_events+n.native_missing missing_events,
 l.extra_events+t.extra_events+n.native_extra extra_events,
 l.mismatched_events+t.mismatched_events+n.native_mismatched mismatched_events,
 (SELECT COUNT(*) FROM signed_legacy_net WHERE expected_net<>actual_net)+t.net_mismatches+n.native_mismatched net_mismatches,
 (SELECT COUNT(*) FROM candidate_person_pls_balances WHERE typeof(balance)<>'integer' OR balance NOT BETWEEN -9007199254740991 AND 9007199254740991) unsafe_balances
 FROM legacy_report l CROSS JOIN training_report t CROSS JOIN native_report n
 )
 SELECT *,CASE WHEN unresolved_sources=0 AND duplicate_sources=0 AND missing_events=0
 AND extra_events=0 AND mismatched_events=0 AND net_mismatches=0 AND unsafe_balances=0
 AND training_expected=training_actual AND native_sources=native_actual THEN 1 ELSE 0 END reconciliation_clean
 FROM report`;
}