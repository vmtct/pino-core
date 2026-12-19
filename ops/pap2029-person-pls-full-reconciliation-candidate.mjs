// PAP-2029: offline reconciliation rehearsal. No activation, runtime writer or DB access.
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8').trim().replace(/;$/,'');
export function fullReconciliationSql(){
 const legacy=read('pap2029-person-pls-cutover-reconciliation.sql');
 const training=read('pap2425-staff-training-pls-reconciliation-candidate.sql');
 // Existing legacy report treats a negative legacy-only net as an error. Once Staff
 // awards can fund Quick Choice, that subset can legitimately be negative. Compare
 // signed subset nets exactly and enforce safe bounds on the full Person balance.
 return `WITH legacy_report AS (${legacy}), training_report AS (${training}),
 legacy_persons AS (
 SELECT person_id FROM candidate_legacy_pls_source_projection WHERE person_id IS NOT NULL
 UNION SELECT person_id FROM candidate_person_pls_events WHERE source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')
 ), signed_nets AS (
 SELECT p.person_id,
 COALESCE((SELECT SUM(delta) FROM candidate_legacy_pls_source_projection l WHERE l.person_id=p.person_id AND l.committed=1),0) expected_net,
 COALESCE((SELECT SUM(delta) FROM candidate_person_pls_events e WHERE e.person_id=p.person_id AND e.source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')),0) actual_net
 FROM legacy_persons p
 ), report AS (
 SELECT l.source_rows legacy_sources,t.expected_events training_expected,l.training_events_not_covered training_actual,
 l.unresolved_sources+t.unresolved_sources unresolved_sources,
 l.duplicate_sources+t.duplicate_events duplicate_sources,
 l.missing_events+t.missing_events missing_events,
 l.extra_events+t.extra_events extra_events,
 l.mismatched_events+t.mismatched_events mismatched_events,
 (SELECT COUNT(*) FROM signed_nets WHERE expected_net<>actual_net)+t.net_mismatches net_mismatches,
 (SELECT COUNT(*) FROM candidate_person_pls_balances WHERE typeof(balance)<>'integer' OR balance NOT BETWEEN -9007199254740991 AND 9007199254740991) unsafe_balances,
 l.net_mismatches legacy_standalone_net_diagnostic
 FROM legacy_report l CROSS JOIN training_report t
 )
 SELECT *,CASE WHEN unresolved_sources=0 AND duplicate_sources=0 AND missing_events=0
 AND extra_events=0 AND mismatched_events=0 AND net_mismatches=0 AND unsafe_balances=0
 AND training_expected=training_actual THEN 1 ELSE 0 END reconciliation_clean FROM report`;
}
