// PAP-2029: unmounted source adapter, never a separate runtime wallet or authorization.
import type { RequestContext } from "../../../app/request-context";
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export interface CandidateStudentPlsSource {
 readonly eventId: CanonicalId<"person_pls_event">;
 readonly sourceId: string;
 readonly auditId: CanonicalId<"audit_event">;
 readonly personId: CanonicalId<"person">;
 readonly kind: "TOPPI_PRACTICE" | "QUICK_CHOICE";
}

export function prepareCandidateStudentPlsSource(
 db:D1Database, context:RequestContext, input:CandidateStudentPlsSource,
):D1PreparedStatement {
 const top=input.kind==="TOPPI_PRACTICE";
 const actor=context.actor;
 if(![input.eventId,input.sourceId,input.auditId,input.personId,context.requestId].every(isCanonicalId)||
   (input.kind!=="TOPPI_PRACTICE"&&input.kind!=="QUICK_CHOICE")||
   (top?actor!==undefined:actor?.actorType!=="user"||!!actor.support||!isCanonicalId(actor.actorId)))
  throw new Error("PERSON_PLS_SOURCE_INVALID");
 const source=top?`
   SELECT r.id source_id,r.subject_id student_id,
    CAST(json_extract(r.result_json,'$.amount') AS INTEGER) delta,r.completed_at occurred_at,'system' actor_ref
   FROM command_receipts r JOIN audit_events a ON a.subject_id=r.subject_id
   WHERE r.id=? AND r.command_scope='pinoria.pls.toppi_practice.v1'
    AND a.id=? AND a.request_id=? AND a.environment=? AND a.action='PINORIA_PLS_EARNED'
    AND a.actor_type='system' AND a.actor_id IS NULL AND a.outcome='succeeded'
    AND a.subject_type='student_profile' AND a.occurred_at=r.completed_at
    AND json_extract(r.result_json,'$.ledgerId')=r.id
    AND json_extract(r.result_json,'$.studentProfileId')=r.subject_id
    AND json_extract(r.result_json,'$.rewardCode')='PLS'
    AND json_type(r.result_json,'$.amount') IN ('integer','real') AND json_extract(r.result_json,'$.amount')=CAST(json_extract(r.result_json,'$.amount') AS INTEGER)
    AND json_extract(r.result_json,'$.amount') BETWEEN 1 AND 1000
    AND json_extract(a.payload_json,'$.sourceSystem')='TOPPI'
    AND json_extract(a.payload_json,'$.sourceReceiptId')=json_extract(r.result_json,'$.sourceReceiptId')
    AND json_extract(a.payload_json,'$.sourceLearnerRef')=json_extract(r.result_json,'$.sourceLearnerRef')
    AND json_extract(a.payload_json,'$.earnedAt')=json_extract(r.result_json,'$.earnedAt')
    AND json_type(a.payload_json,'$.amount') IN ('integer','real') AND json_extract(a.payload_json,'$.amount')=json_extract(r.result_json,'$.amount')
 `:`
   SELECT p.id source_id,p.student_profile_id student_id,-p.price_pls delta,
    p.purchased_at occurred_at,p.actor_user_id actor_ref
   FROM pinoria_shop_purchases p JOIN audit_events a ON a.subject_id=p.student_profile_id
   WHERE p.id=? AND a.id=? AND a.request_id=? AND a.environment=?
    AND a.action='PINORIA_SHOP_PURCHASED' AND a.actor_type='user' AND a.actor_id=p.actor_user_id
    AND a.outcome='succeeded' AND a.subject_type='student_profile' AND a.occurred_at=p.purchased_at
    AND p.actor_user_id=?
    AND json_extract(a.payload_json,'$.purchaseId')=p.id
    AND json_extract(a.payload_json,'$.offerId')=p.offer_id
    AND json_extract(a.payload_json,'$.variantId')=p.variant_id
    AND json_extract(a.payload_json,'$.pricePls')=p.price_pls
 `;
 const params=[input.sourceId,input.auditId,context.requestId,context.environment];
 if(!top&&actor?.actorType==="user")params.push(actor.actorId);
 // Source Center is absent. Keep it NULL rather than fabricating historical context.
 return db.prepare(`
  WITH raw_source AS (${source}), links AS (
   SELECT student_profile_id,person_id FROM person_student_profile_links
   UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links
  ), source AS (
   SELECT r.*,l.person_id FROM raw_source r JOIN links l ON l.student_profile_id=r.student_id
   WHERE l.person_id=? AND (SELECT COUNT(*) FROM links x WHERE x.student_profile_id=r.student_id)=1
  )
  INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at)
  VALUES(?,(SELECT CASE WHEN COUNT(*)=1 THEN MIN(person_id) END FROM source),
   NULL,(SELECT actor_ref FROM source),?,(SELECT source_id FROM source),
   (SELECT delta FROM source),NULL,(SELECT occurred_at FROM source))
 `).bind(...params,input.personId,input.eventId,input.kind);
}
