// PAP-2794 / PAP-2796 MIG-TBD. Source-only rehearsal, not imported by runtime.
// Review and number in the coordinated migration slice before any Staging application.
// Legacy PURCHASED proof remains temporarily compatible; final D1 fence is separate.
// No-unit independent Sale must persist exact BillItem, original audit and receipt
// before activation in the SAME atomic batch; no new permission or public path.
export const saleActivationGuardDraft = [
  "DROP TRIGGER subscription_activate_guard;",
  `CREATE TRIGGER subscription_activate_guard BEFORE UPDATE OF lifecycle ON subscriptions
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE'
 AND NOT EXISTS (SELECT 1 FROM service_unit_movements m WHERE m.subscription_id=NEW.id AND m.movement_type='PURCHASED')
 AND NOT EXISTS (
   SELECT 1 FROM bill_items i
   JOIN bills b ON b.id=i.bill_id
   JOIN audit_events a ON a.subject_type='bill' AND a.subject_id=b.id AND a.action='billing.sale_created' AND a.outcome='succeeded'
   JOIN command_receipts r ON r.command_scope='billing.sale.create' AND r.subject_id=b.id
   WHERE i.subscription_id=NEW.id AND i.student_profile_id=NEW.student_profile_id
     AND i.product_plan_id=NEW.product_plan_id AND i.quantity=1
     AND NEW.center_id IS NOT NULL AND NEW.commercial_reference='bill:'||b.id
     AND NEW.predecessor_subscription_id IS NULL AND NEW.transition_kind IS NULL
     AND NEW.activation_requires_placement=0 AND b.voided_at IS NULL
     AND NEW.contractual_starts_on IS NOT NULL AND NEW.contractual_ends_on IS NOT NULL
     AND NEW.service_starts_on=NEW.contractual_starts_on
     AND NEW.contractual_ends_on>=NEW.contractual_starts_on
     AND (SELECT count(*) FROM bill_items j WHERE j.bill_id=b.id)=1
     AND (SELECT count(*) FROM audit_events x WHERE x.subject_type='bill' AND x.subject_id=b.id AND x.action='billing.sale_created' AND x.outcome='succeeded')=1
     AND json_extract(r.result_json,'$.billId')=b.id
     AND json_extract(r.result_json,'$.subscriptionId')=NEW.id
     AND json_extract(a.payload_json,'$.subscriptionId')=NEW.id
     AND json_extract(a.payload_json,'$.studentProfileId')=NEW.student_profile_id
     AND json_extract(a.payload_json,'$.payerParentUserId')=b.payer_parent_user_id
     AND json_extract(a.payload_json,'$.pathProgramId')=NEW.path_program_id
     AND json_extract(a.payload_json,'$.centerId')=NEW.center_id
     AND json_extract(a.payload_json,'$.productPlanId')=NEW.product_plan_id
     AND json_extract(a.payload_json,'$.cadence')=NEW.weekly_session_commitment
     AND json_extract(a.payload_json,'$.termWeeks')=NEW.term_weeks
     AND json_extract(a.payload_json,'$.contractualStartsOn')=NEW.contractual_starts_on
     AND json_extract(a.payload_json,'$.contractualEndsOn')=NEW.contractual_ends_on
     AND json_extract(a.payload_json,'$.listPriceMinor')=i.unit_price_minor
     AND json_extract(a.payload_json,'$.itemDiscountMinor')=i.discount_amount_minor
     AND json_extract(a.payload_json,'$.billDiscountMinor')=b.bill_discount_minor
     AND json_type(a.payload_json,'$.purchasedUnits')='null'
 )
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_ACTIVATION_PROOF_REQUIRED'); END;`,
] as const;
