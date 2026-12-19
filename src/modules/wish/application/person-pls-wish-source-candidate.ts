// PAP-2029: private cutover candidate. No runtime caller or standalone wallet writer.
// The existing authorized producer must append this statement to its SAME atomic batch,
// after its immutable source commit marker. This is not authorization or replay handling.
import type { RequestContext } from "../../../app/request-context";
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export interface CandidateWishPersonSource {
 readonly eventId: CanonicalId<"person_pls_event">;
 readonly debitId: CanonicalId<"pinoria_wish_debit">;
 readonly personId: CanonicalId<"person">;
 readonly centerId: CanonicalId<"center">;
 readonly kind: "WISH_DRAW" | "WISH_REFUND";
}

export function prepareCandidateWishPersonSource(
 db: D1Database, context: RequestContext, input: CandidateWishPersonSource,
): D1PreparedStatement {
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||!isCanonicalId(actor.actorId)||
   ![input.eventId,input.debitId,input.personId,input.centerId].every(isCanonicalId)||
   (input.kind!=="WISH_DRAW"&&input.kind!=="WISH_REFUND"))throw new Error("PERSON_PLS_SOURCE_INVALID");
 const refund=input.kind==="WISH_REFUND";
 // All fragments are fixed source variants, never caller SQL.
 const refundJoin=refund?
  "JOIN pinoria_wish_pls_refunds f ON f.debit_id=d.id JOIN pinoria_pls_wish_reversal_commits rc ON rc.debit_id=d.id":"";
 const actorColumn=refund?"f.actor_user_id":"d.actor_user_id";
 const timeColumn=refund?"f.created_at":"d.created_at";
 const delta=refund?"d.unit_cost*d.draw_count":"-d.unit_cost*d.draw_count";
 const reversal=refund?
  "(SELECT e.id FROM candidate_person_pls_events e WHERE e.source_kind='WISH_DRAW' AND e.source_id=d.id AND e.person_id=l.person_id AND e.center_id=s.center_id)":"NULL";
 return db.prepare(`
  WITH links AS (
   SELECT student_profile_id,person_id FROM person_student_profile_links
   UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links
  ), source AS (
   SELECT l.person_id,s.center_id,${actorColumn} actor_ref,d.id source_id,
    ${delta} delta,${reversal} reversal_of,${timeColumn} occurred_at
   FROM pinoria_wish_pls_debits d
   JOIN pinoria_pls_wish_settlements s ON s.debit_id=d.id AND s.student_profile_id=d.student_profile_id
   JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=d.id
   JOIN links l ON l.student_profile_id=d.student_profile_id
   JOIN pinoria_selfs a ON a.id=s.self_id AND a.person_id=l.person_id
   ${refundJoin}
   WHERE d.id=? AND l.person_id=? AND s.center_id=? AND ${actorColumn}=?
    AND (SELECT COUNT(*) FROM links x WHERE x.student_profile_id=d.student_profile_id)=1
  )
  INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at)
  VALUES(?,(SELECT CASE WHEN COUNT(*)=1 THEN MIN(person_id) END FROM source),
   (SELECT center_id FROM source),(SELECT actor_ref FROM source),?,
   (SELECT source_id FROM source),(SELECT delta FROM source),(SELECT reversal_of FROM source),(SELECT occurred_at FROM source))
 `).bind(input.debitId,input.personId,input.centerId,actor.actorId,input.eventId,input.kind);
}
