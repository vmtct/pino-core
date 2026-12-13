// PAP-2029: read-only legacy source reconciliation, not a Person wallet or API.
export interface PersonPlsLegacyCensus {
  activeStudentSources:number;
  missingPersonLinks:number;
  ambiguousPersonLinks:number;
  uncommittedWishDebits:number;
  uncommittedWishRefunds:number;
  committedNetMismatches:number;
}
/** Internal migration preflight; never call from a user-facing read or a write path.
 * Both immutable Student link tables are authoritative. The old net view includes
 * debit/refund rows even without commit markers; report those differences, do not repair them.
 */
export async function readPersonPlsLegacyCensus(db:D1Database):Promise<PersonPlsLegacyCensus>{
 const row=await db.prepare(`WITH
 activity AS (
   SELECT subject_id student_id FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1'
   UNION SELECT student_profile_id FROM pinoria_shop_purchases
   UNION SELECT student_profile_id FROM pinoria_wish_pls_debits
 ),
 links AS (
   SELECT student_profile_id,person_id FROM person_student_profile_links
   UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links
 ),
 scoped AS (
   SELECT a.student_id, (SELECT COUNT(*) FROM links l JOIN persons p ON p.id=l.person_id WHERE l.student_profile_id=a.student_id) link_count,
     (SELECT balance FROM pinoria_pls_balances b WHERE b.student_profile_id=a.student_id) legacy_net,
     COALESCE((SELECT SUM(CAST(json_extract(r.result_json,'$.amount') AS INTEGER)) FROM command_receipts r WHERE r.command_scope='pinoria.pls.toppi_practice.v1' AND r.subject_id=a.student_id),0)
     - COALESCE((SELECT SUM(s.price_pls) FROM pinoria_shop_purchases s WHERE s.student_profile_id=a.student_id),0)
     - COALESCE((SELECT SUM(d.unit_cost*d.draw_count) FROM pinoria_wish_pls_debits d JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=d.id
       WHERE d.student_profile_id=a.student_id AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds f JOIN pinoria_pls_wish_reversal_commits rc ON rc.debit_id=f.debit_id WHERE f.debit_id=d.id)),0) committed_net
   FROM activity a
 )
 SELECT
  (SELECT COUNT(*) FROM activity) activeStudentSources,
  (SELECT COUNT(*) FROM scoped WHERE link_count=0) missingPersonLinks,
  (SELECT COUNT(*) FROM scoped WHERE link_count>1) ambiguousPersonLinks,
  (SELECT COUNT(*) FROM pinoria_wish_pls_debits d WHERE NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_settlement_commits c WHERE c.debit_id=d.id)) uncommittedWishDebits,
  (SELECT COUNT(*) FROM pinoria_wish_pls_refunds f WHERE NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits c WHERE c.debit_id=f.debit_id)) uncommittedWishRefunds,
  (SELECT COUNT(*) FROM scoped WHERE legacy_net IS NULL OR legacy_net<>committed_net) committedNetMismatches
 `).first<PersonPlsLegacyCensus>();
 if(!row||Object.values(row).some(n=>!Number.isSafeInteger(n)||n<0))throw new Error("PERSON_PLS_LEGACY_CENSUS_UNAVAILABLE");
 return row;
}
