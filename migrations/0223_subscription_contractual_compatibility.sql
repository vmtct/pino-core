DROP TRIGGER subscription_activate_guard;

CREATE TRIGGER subscription_activate_guard BEFORE UPDATE OF lifecycle ON subscriptions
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
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_ACTIVATION_PROOF_REQUIRED'); END;

PRAGMA defer_foreign_keys=ON;

DROP TRIGGER "participation_source_guard";

DROP TRIGGER "participation_grace_limit";

DROP TRIGGER "participation_update_guard";

DROP TRIGGER "participation_delete_guard";

DROP TRIGGER "attendance_session_guard";

DROP TRIGGER "attendance_update_guard";

DROP TRIGGER "attendance_delete_guard";

DROP TRIGGER "session_attendance_cancellation_guard";

DROP TRIGGER "classroom_diary_attendance_insert";

DROP TRIGGER "classroom_diary_syllabus_path_insert";

DROP TRIGGER "classroom_diary_update_guard";

DROP TRIGGER "classroom_diary_delete_guard";

DROP TRIGGER "house_membership_attendance_guard";

DROP TRIGGER "house_membership_registration_guard";

DROP TRIGGER "registration_no_show_participation_guard";

DROP TRIGGER "booking_settlement_cancellation_guard";

DROP TRIGGER "syllabus_repertoire_history_guard";

DROP TRIGGER "piano_progress_update_guard";

DROP TRIGGER "piano_achievement_profile_insert";

DROP TRIGGER "piano_achievement_sequence_insert";

DROP TRIGGER "piano_achievement_source_insert";

DROP TRIGGER "piano_achievement_complete_progress";

DROP TRIGGER "piano_achievement_void_guard";

DROP TRIGGER "piano_achievement_reopen_progress";

DROP TRIGGER "piano_achievement_delete_guard";

DROP TRIGGER "registration_settlement_cancellation_guard";

DROP TRIGGER "classroom_diary_state_shape_insert";

DROP TRIGGER "classroom_diary_state_shape_update";

DROP TRIGGER "classroom_diary_active_attendance_update";

DROP TRIGGER "classroom_diary_syllabus_path_update";

DROP TRIGGER "attendance_active_diary_guard";

DROP TRIGGER "attendance_diary_correction_receipt_guard";

DROP TRIGGER "piano_milestone_active_diary_guard";

DROP TRIGGER "open_studio_participation_settlement_guard";

DROP TRIGGER "classroom_diary_learning_owner_insert_guard";

DROP TRIGGER "classroom_diary_learning_owner_update_guard";

DROP TRIGGER "pinoria_fruit_grant_update_guard";

DROP TRIGGER "pinoria_fruit_grant_delete_guard";

DROP TRIGGER "pinoria_fruit_grant_evidence_guard";

DROP TRIGGER "pinoria_fruit_grant_ledger_guard";

DROP TRIGGER "pinoria_competency_update_guard";

DROP TRIGGER "pinoria_competency_delete_guard";

DROP TRIGGER "pinoria_competency_evidence_guard";

DROP TRIGGER "pinoria_companion_ready_snapshot_guard";

DROP TRIGGER "pinoria_companion_ready_snapshot_insert_guard";

DROP TRIGGER "session_learning_syllabus_update_guard";

CREATE TABLE "session_participations_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  participation_basis TEXT NOT NULL CHECK(participation_basis IN ('RECURRING','EXPLORE','MAKE_UP','PAID_EXTRA','CAMPAIGN_EVENT','AUTHORIZED_EXCEPTION','OCCURRENCE_SWAP','ADVANCE_UNIT','RENEWAL_GRACE')),
  commercial_consequence TEXT NOT NULL CHECK(commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT','DEFERRED_RENEWAL_GRACE')),
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE RESTRICT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE RESTRICT,
  registration_id TEXT REFERENCES registrations(id) ON DELETE RESTRICT,
  renewal_grace_authorization_id TEXT REFERENCES renewal_grace_authorizations(id) ON DELETE RESTRICT,
  source_attendance_id TEXT REFERENCES "attendance_records_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  source_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  authorized_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  authorization_reason TEXT CHECK(authorization_reason IS NULL OR length(trim(authorization_reason)) BETWEEN 1 AND 500),
  settled_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(student_profile_id,session_id),
  CHECK(source_session_id IS NULL OR source_session_id<>session_id),
  CHECK(
    (participation_basis='RECURRING' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT') AND subscription_id IS NOT NULL AND enrollment_id IS NOT NULL AND booking_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis IN ('EXPLORE','PAID_EXTRA','CAMPAIGN_EVENT') AND commercial_consequence='NO_SERVICE_UNIT' AND ((booking_id IS NOT NULL)<>(registration_id IS NOT NULL)) AND subscription_id IS NULL AND enrollment_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='MAKE_UP' AND commercial_consequence='NO_SERVICE_UNIT' AND booking_id IS NOT NULL AND source_attendance_id IS NOT NULL AND subscription_id IS NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='OCCURRENCE_SWAP' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT') AND booking_id IS NOT NULL AND subscription_id IS NOT NULL AND source_session_id IS NOT NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='ADVANCE_UNIT' AND commercial_consequence='CONSUME_SERVICE_UNIT' AND booking_id IS NOT NULL AND subscription_id IS NOT NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='RENEWAL_GRACE' AND commercial_consequence='DEFERRED_RENEWAL_GRACE' AND renewal_grace_authorization_id IS NOT NULL AND subscription_id IS NULL AND enrollment_id IS NULL AND booking_id IS NULL AND registration_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='AUTHORIZED_EXCEPTION' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT') AND authorized_by_user_id IS NOT NULL AND authorization_reason IS NOT NULL AND ((commercial_consequence='CONSUME_SERVICE_UNIT' AND subscription_id IS NOT NULL) OR (commercial_consequence='NO_SERVICE_UNIT' AND subscription_id IS NULL)) AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL)
  )
);

CREATE TABLE "attendance_records_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_participation_id TEXT NOT NULL UNIQUE REFERENCES "session_participations_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('PRESENT','ABSENT')),
  late INTEGER NOT NULL DEFAULT 0 CHECK(late IN (0,1)),
  late_detail TEXT CHECK(late_detail IS NULL OR length(trim(late_detail)) BETWEEN 1 AND 500),
  left_early INTEGER NOT NULL DEFAULT 0 CHECK(left_early IN (0,1)),
  left_early_detail TEXT CHECK(left_early_detail IS NULL OR length(trim(left_early_detail)) BETWEEN 1 AND 500),
  note TEXT CHECK(note IS NULL OR length(trim(note)) BETWEEN 1 AND 2000),
  recorded_at TEXT NOT NULL,
  recorded_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  corrected_at TEXT,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  correction_reason TEXT CHECK(correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((corrected_at IS NULL AND corrected_by_user_id IS NULL AND correction_reason IS NULL) OR (corrected_at IS NOT NULL AND corrected_by_user_id IS NOT NULL AND correction_reason IS NOT NULL))
);

CREATE TABLE "classroom_diaries_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_participation_id TEXT NOT NULL UNIQUE REFERENCES "session_participations_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  syllabus_id TEXT NOT NULL REFERENCES syllabi(id) ON DELETE RESTRICT,
  learning_owner_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  learning_note TEXT CHECK(learning_note IS NULL OR length(trim(learning_note)) BETWEEN 1 AND 4000),
  observation TEXT CHECK(observation IS NULL OR length(trim(observation)) BETWEEN 1 AND 4000),
  corrected_at TEXT,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  correction_reason TEXT CHECK(correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), record_state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(record_state IN ('ACTIVE','VOIDED')), state_changed_at TEXT, state_changed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT, state_change_reason TEXT CHECK(state_change_reason IS NULL OR length(trim(state_change_reason)) BETWEEN 1 AND 500),
  CHECK((corrected_at IS NULL AND corrected_by_user_id IS NULL AND correction_reason IS NULL) OR (corrected_at IS NOT NULL AND corrected_by_user_id IS NOT NULL AND correction_reason IS NOT NULL))
);

CREATE TABLE "piano_milestone_achievements_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_repertoire_progress_id TEXT NOT NULL REFERENCES student_repertoire_progress(id) ON DELETE RESTRICT,
  progression_milestone_id TEXT NOT NULL REFERENCES piano_progression_milestones(id) ON DELETE RESTRICT,
  achieved_at TEXT NOT NULL,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  source_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  source_classroom_diary_id TEXT REFERENCES "classroom_diaries_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),
  voided_at TEXT,
  voided_by_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  void_reason TEXT CHECK(void_reason IS NULL OR length(trim(void_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((voided_at IS NULL AND voided_by_staff_id IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by_staff_id IS NOT NULL AND void_reason IS NOT NULL))
);

CREATE TABLE "pinoria_fruit_grant_events_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK(amount=1),
  resource_ledger_id TEXT NOT NULL UNIQUE REFERENCES pinoria_resource_ledger(id) ON DELETE RESTRICT,
  source_classroom_diary_id TEXT NOT NULL REFERENCES "classroom_diaries_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  UNIQUE(student_profile_id,source_classroom_diary_id)
);

CREATE TABLE "pinoria_competency_credentials_pap2794_rehearsal" (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  credential_key TEXT NOT NULL CHECK(length(trim(credential_key)) BETWEEN 1 AND 120),
  source_classroom_diary_id TEXT NOT NULL REFERENCES "classroom_diaries_pap2794_rehearsal"(id) ON DELETE RESTRICT,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),  awarded_at TEXT NOT NULL,
  UNIQUE(student_profile_id,credential_key)
);

INSERT INTO "session_participations_pap2794_rehearsal"("id","student_profile_id","session_id","participation_basis","commercial_consequence","subscription_id","enrollment_id","booking_id","registration_id","renewal_grace_authorization_id","source_attendance_id","source_session_id","authorized_by_user_id","authorization_reason","settled_at","created_at") SELECT "id","student_profile_id","session_id","participation_basis","commercial_consequence","subscription_id","enrollment_id","booking_id","registration_id","renewal_grace_authorization_id","source_attendance_id","source_session_id","authorized_by_user_id","authorization_reason","settled_at","created_at" FROM "session_participations";

INSERT INTO "attendance_records_pap2794_rehearsal"("id","session_participation_id","status","late","late_detail","left_early","left_early_detail","note","recorded_at","recorded_by_user_id","corrected_at","corrected_by_user_id","correction_reason","created_at","updated_at","version") SELECT "id","session_participation_id","status","late","late_detail","left_early","left_early_detail","note","recorded_at","recorded_by_user_id","corrected_at","corrected_by_user_id","correction_reason","created_at","updated_at","version" FROM "attendance_records";

INSERT INTO "classroom_diaries_pap2794_rehearsal"("id","session_participation_id","syllabus_id","learning_owner_staff_id","learning_note","observation","corrected_at","corrected_by_user_id","correction_reason","created_at","updated_at","version","record_state","state_changed_at","state_changed_by_user_id","state_change_reason") SELECT "id","session_participation_id","syllabus_id","learning_owner_staff_id","learning_note","observation","corrected_at","corrected_by_user_id","correction_reason","created_at","updated_at","version","record_state","state_changed_at","state_changed_by_user_id","state_change_reason" FROM "classroom_diaries";

INSERT INTO "piano_milestone_achievements_pap2794_rehearsal"("id","student_repertoire_progress_id","progression_milestone_id","achieved_at","assessed_by_staff_id","source_session_id","source_classroom_diary_id","assessment_note","voided_at","voided_by_staff_id","void_reason","created_at") SELECT "id","student_repertoire_progress_id","progression_milestone_id","achieved_at","assessed_by_staff_id","source_session_id","source_classroom_diary_id","assessment_note","voided_at","voided_by_staff_id","void_reason","created_at" FROM "piano_milestone_achievements";

INSERT INTO "pinoria_fruit_grant_events_pap2794_rehearsal"("id","student_profile_id","amount","resource_ledger_id","source_classroom_diary_id","granted_at") SELECT "id","student_profile_id","amount","resource_ledger_id","source_classroom_diary_id","granted_at" FROM "pinoria_fruit_grant_events";

INSERT INTO "pinoria_competency_credentials_pap2794_rehearsal"("id","student_profile_id","credential_key","source_classroom_diary_id","assessed_by_staff_id","assessment_note","awarded_at") SELECT "id","student_profile_id","credential_key","source_classroom_diary_id","assessed_by_staff_id","assessment_note","awarded_at" FROM "pinoria_competency_credentials";

DROP TABLE "pinoria_competency_credentials";

DROP TABLE "pinoria_fruit_grant_events";

DROP TABLE "piano_milestone_achievements";

DROP TABLE "classroom_diaries";

DROP TABLE "attendance_records";

DROP TABLE "session_participations";

ALTER TABLE "session_participations_pap2794_rehearsal" RENAME TO "session_participations";

ALTER TABLE "attendance_records_pap2794_rehearsal" RENAME TO "attendance_records";

ALTER TABLE "classroom_diaries_pap2794_rehearsal" RENAME TO "classroom_diaries";

ALTER TABLE "piano_milestone_achievements_pap2794_rehearsal" RENAME TO "piano_milestone_achievements";

ALTER TABLE "pinoria_fruit_grant_events_pap2794_rehearsal" RENAME TO "pinoria_fruit_grant_events";

ALTER TABLE "pinoria_competency_credentials_pap2794_rehearsal" RENAME TO "pinoria_competency_credentials";

CREATE UNIQUE INDEX idx_participation_make_up_source ON session_participations(source_attendance_id) WHERE participation_basis='MAKE_UP';

CREATE UNIQUE INDEX idx_participation_swap_source ON session_participations(student_profile_id,source_session_id) WHERE participation_basis='OCCURRENCE_SWAP';

CREATE INDEX idx_participation_session ON session_participations(session_id,participation_basis);

CREATE INDEX idx_participation_grace ON session_participations(renewal_grace_authorization_id,settled_at) WHERE participation_basis='RENEWAL_GRACE';

CREATE UNIQUE INDEX idx_piano_milestone_active ON piano_milestone_achievements(student_repertoire_progress_id,progression_milestone_id) WHERE voided_at IS NULL;

CREATE INDEX idx_piano_milestone_history ON piano_milestone_achievements(student_repertoire_progress_id,achieved_at,id);

CREATE INDEX idx_classroom_diaries_state ON classroom_diaries(record_state,session_participation_id);

CREATE INDEX idx_pinoria_competency_student ON pinoria_competency_credentials(student_profile_id,credential_key,awarded_at,id);

CREATE TRIGGER participation_source_guard BEFORE INSERT ON session_participations WHEN
  NOT EXISTS(SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status<>'CANCELLED')
  OR (NEW.participation_basis='RECURRING' AND NOT EXISTS(SELECT 1 FROM sessions s JOIN enrollments e ON e.id=NEW.enrollment_id JOIN subscriptions sub ON sub.id=NEW.subscription_id WHERE s.id=NEW.session_id AND s.running_class_id=e.running_class_id AND e.subscription_id=sub.id AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE' AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date) AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date)) AND NOT EXISTS(SELECT 1 FROM bookings swap WHERE swap.student_profile_id=NEW.student_profile_id AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=NEW.session_id)))
  OR (NEW.participation_basis IN ('EXPLORE','PAID_EXTRA','CAMPAIGN_EVENT') AND NOT ((NEW.booking_id IS NOT NULL AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis=NEW.participation_basis)) OR (NEW.registration_id IS NOT NULL AND EXISTS(SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.resolved_student_profile_id=NEW.student_profile_id AND r.session_id=NEW.session_id AND r.status='CONFIRMED'))))
  OR (NEW.participation_basis='MAKE_UP' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN attendance_records a ON a.id=NEW.source_attendance_id JOIN session_participations source ON source.id=a.session_participation_id JOIN sessions source_session ON source_session.id=source.session_id JOIN sessions target ON target.id=NEW.session_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis='MAKE_UP' AND a.status='ABSENT' AND source.student_profile_id=NEW.student_profile_id AND (source.commercial_consequence='CONSUME_SERVICE_UNIT' OR (source.commercial_consequence='NO_SERVICE_UNIT' AND source.subscription_id IS NOT NULL AND ((source.participation_basis='RECURRING' AND source.enrollment_id IS NOT NULL) OR (source.participation_basis='OCCURRENCE_SWAP' AND source.booking_id IS NOT NULL AND source.source_session_id IS NOT NULL)) AND source_session.center_id=target.center_id)) AND source_session.path_program_id=target.path_program_id))
  OR (NEW.participation_basis='OCCURRENCE_SWAP' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN sessions source ON source.id=NEW.source_session_id JOIN sessions target ON target.id=NEW.session_id JOIN subscriptions sub ON sub.id=NEW.subscription_id JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=source.running_class_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.source_session_id=NEW.source_session_id AND b.status='CONFIRMED' AND b.booking_basis='OCCURRENCE_SWAP' AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=target.path_program_id AND source.path_program_id=target.path_program_id AND sub.lifecycle='ACTIVE' AND e.effective_from_local_date<=source.local_date AND (e.effective_until_exclusive_local_date IS NULL OR source.local_date<e.effective_until_exclusive_local_date) AND NOT EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.student_profile_id=NEW.student_profile_id AND p.session_id=source.id)))
  OR (NEW.participation_basis='ADVANCE_UNIT' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN subscriptions sub ON sub.id=NEW.subscription_id JOIN sessions s ON s.id=NEW.session_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis='ADVANCE_UNIT' AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE'))
  OR (NEW.participation_basis='AUTHORIZED_EXCEPTION' AND NEW.commercial_consequence='CONSUME_SERVICE_UNIT' AND NOT EXISTS(SELECT 1 FROM subscriptions sub JOIN sessions s ON s.id=NEW.session_id WHERE sub.id=NEW.subscription_id AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE'))
  OR (NEW.participation_basis='RENEWAL_GRACE' AND NOT EXISTS(SELECT 1 FROM renewal_grace_authorizations g JOIN sessions s ON s.id=NEW.session_id JOIN subscriptions sub ON sub.id=g.predecessor_subscription_id JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=s.running_class_id WHERE g.id=NEW.renewal_grace_authorization_id AND g.student_profile_id=NEW.student_profile_id AND g.path_program_id=s.path_program_id AND g.revoked_at IS NULL AND g.valid_from_local_date<=s.local_date AND s.local_date<g.valid_until_exclusive_local_date AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)))
BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END;

CREATE TRIGGER participation_grace_limit BEFORE INSERT ON session_participations WHEN NEW.participation_basis='RENEWAL_GRACE' AND (SELECT count(*) FROM session_participations WHERE renewal_grace_authorization_id=NEW.renewal_grace_authorization_id)>=(SELECT max_occurrences FROM renewal_grace_authorizations WHERE id=NEW.renewal_grace_authorization_id)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_RENEWAL_GRACE_EXHAUSTED'); END;

CREATE TRIGGER participation_update_guard BEFORE UPDATE ON session_participations BEGIN SELECT RAISE(ABORT,'PARTICIPATION_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER participation_delete_guard BEFORE DELETE ON session_participations BEGIN SELECT RAISE(ABORT,'PARTICIPATION_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER attendance_session_guard BEFORE INSERT ON attendance_records WHEN NOT EXISTS(SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id WHERE p.id=NEW.session_participation_id AND s.status IN ('DELIVERED','INTERRUPTED') OR p.id=NEW.session_participation_id AND s.status='SCHEDULED' AND NEW.recorded_at>=s.scheduled_starts_at)
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;

CREATE TRIGGER attendance_update_guard BEFORE UPDATE ON attendance_records WHEN NOT(NEW.session_participation_id=OLD.session_participation_id AND NEW.recorded_at=OLD.recorded_at AND NEW.recorded_by_user_id IS OLD.recorded_by_user_id AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1 AND NEW.corrected_at IS NOT NULL AND NEW.corrected_by_user_id IS NOT NULL AND NEW.correction_reason IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_CORRECTION_INVALID'); END;

CREATE TRIGGER attendance_delete_guard BEFORE DELETE ON attendance_records BEGIN SELECT RAISE(ABORT,'ATTENDANCE_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER session_attendance_cancellation_guard BEFORE UPDATE OF status ON sessions WHEN OLD.status='SCHEDULED' AND NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.session_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;

CREATE TRIGGER classroom_diary_attendance_insert BEFORE INSERT ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM attendance_records a WHERE a.session_participation_id=NEW.session_participation_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_ATTENDANCE'); END;

CREATE TRIGGER classroom_diary_syllabus_path_insert BEFORE INSERT ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id JOIN syllabi y ON y.id=NEW.syllabus_id
  WHERE p.id=NEW.session_participation_id AND y.path_program_id=s.path_program_id
)
BEGIN SELECT RAISE(ABORT,'DIARY_SYLLABUS_PATH_MISMATCH'); END;

CREATE TRIGGER classroom_diary_update_guard BEFORE UPDATE ON classroom_diaries WHEN NOT(
  NEW.session_participation_id=OLD.session_participation_id AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  AND NEW.corrected_at IS NOT NULL AND NEW.corrected_by_user_id IS NOT NULL AND NEW.correction_reason IS NOT NULL
)
BEGIN SELECT RAISE(ABORT,'DIARY_CORRECTION_INVALID'); END;

CREATE TRIGGER classroom_diary_delete_guard BEFORE DELETE ON classroom_diaries BEGIN SELECT RAISE(ABORT,'DIARY_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER house_membership_attendance_guard BEFORE INSERT ON house_memberships WHEN NOT EXISTS(
  SELECT 1 FROM attendance_records a JOIN session_participations p ON p.id=a.session_participation_id
  WHERE a.id=NEW.source_attendance_id AND a.status='PRESENT' AND p.student_profile_id=NEW.student_id
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ATTENDANCE_INVALID'); END;

CREATE TRIGGER house_membership_registration_guard BEFORE INSERT ON house_memberships WHEN NEW.source_registration_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM registrations r JOIN session_participations p ON p.registration_id=r.id JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE r.id=NEW.source_registration_id AND r.resolved_student_profile_id=NEW.student_id AND a.id=NEW.source_attendance_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_REGISTRATION_INVALID'); END;

CREATE TRIGGER registration_no_show_participation_guard BEFORE INSERT ON session_participations WHEN NEW.registration_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.no_show_recorded_at IS NOT NULL AND r.no_show_voided_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'REGISTRATION_NO_SHOW_INVALID'); END;

CREATE TRIGGER booking_settlement_cancellation_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='CANCELLED' AND EXISTS(
  SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.booking_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'BOOKING_SETTLED'); END;

CREATE TRIGGER syllabus_repertoire_history_guard BEFORE UPDATE OF piano_repertoire_item_id ON syllabi WHEN EXISTS(
  SELECT 1 FROM piano_milestone_achievements a JOIN classroom_diaries d ON d.id=a.source_classroom_diary_id
  WHERE d.syllabus_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER piano_progress_update_guard BEFORE UPDATE ON student_repertoire_progress WHEN NOT (
  NEW.student_profile_id=OLD.student_profile_id AND NEW.piano_repertoire_item_id=OLD.piano_repertoire_item_id AND NEW.started_at=OLD.started_at AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  AND ((OLD.status='ACTIVE' AND NEW.status='STOPPED') OR (OLD.status='STOPPED' AND NEW.status='ACTIVE') OR (OLD.status='ACTIVE' AND NEW.status='COMPLETED') OR (OLD.status='COMPLETED' AND NEW.status='ACTIVE'))
  AND (NEW.status<>'COMPLETED' OR (
    (SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL)=
    (SELECT profile.expected_milestone_count FROM piano_repertoire_items i JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE i.id=OLD.piano_repertoire_item_id)
    AND NEW.completed_at=(SELECT a.achieved_at FROM piano_milestone_achievements a JOIN piano_progression_milestones m ON m.id=a.progression_milestone_id WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL ORDER BY m.milestone_number DESC LIMIT 1)
  ))
  AND (OLD.status<>'COMPLETED' OR NEW.status<>'ACTIVE' OR (
    NEW.completed_at IS NULL AND (SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL)<
    (SELECT profile.expected_milestone_count FROM piano_repertoire_items i JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE i.id=OLD.piano_repertoire_item_id)
  ))
)
BEGIN SELECT RAISE(ABORT,'PIANO_PROGRESS_INVALID_STATE'); END;

CREATE TRIGGER piano_achievement_profile_insert BEFORE INSERT ON piano_milestone_achievements WHEN NOT EXISTS(
  SELECT 1 FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_milestones m ON m.id=NEW.progression_milestone_id
  WHERE p.id=NEW.student_repertoire_progress_id AND p.status='ACTIVE' AND i.progression_profile_id=m.progression_profile_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;

CREATE TRIGGER piano_achievement_sequence_insert BEFORE INSERT ON piano_milestone_achievements WHEN EXISTS(
  SELECT 1 FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_milestones target ON target.id=NEW.progression_milestone_id
  JOIN piano_progression_milestones prior ON prior.progression_profile_id=i.progression_profile_id AND prior.milestone_number<target.milestone_number
  WHERE p.id=NEW.student_repertoire_progress_id AND NOT EXISTS(
    SELECT 1 FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=p.id AND a.progression_milestone_id=prior.id AND a.voided_at IS NULL
  )
)
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SEQUENCE_INVALID'); END;

CREATE TRIGGER piano_achievement_source_insert BEFORE INSERT ON piano_milestone_achievements WHEN
  (NEW.source_classroom_diary_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM classroom_diaries d JOIN session_participations sp ON sp.id=d.session_participation_id JOIN sessions s ON s.id=sp.session_id
    JOIN syllabi y ON y.id=d.syllabus_id JOIN student_repertoire_progress p ON p.id=NEW.student_repertoire_progress_id
    JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id
    WHERE d.id=NEW.source_classroom_diary_id AND sp.student_profile_id=p.student_profile_id AND s.path_program_id=i.path_program_id
      AND y.piano_repertoire_item_id=i.id AND (NEW.source_session_id IS NULL OR NEW.source_session_id=sp.session_id)
  ))
  OR (NEW.source_classroom_diary_id IS NULL AND NEW.source_session_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM sessions s JOIN student_repertoire_progress p ON p.id=NEW.student_repertoire_progress_id JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id
    WHERE s.id=NEW.source_session_id AND s.path_program_id=i.path_program_id
  ))
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SOURCE_INVALID'); END;

CREATE TRIGGER piano_achievement_complete_progress AFTER INSERT ON piano_milestone_achievements WHEN NEW.voided_at IS NULL AND (
  SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=NEW.student_repertoire_progress_id AND a.voided_at IS NULL
)=(
  SELECT profile.expected_milestone_count FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE p.id=NEW.student_repertoire_progress_id
)
BEGIN
  UPDATE student_repertoire_progress SET status='COMPLETED',completed_at=NEW.achieved_at,updated_at=NEW.achieved_at,version=version+1 WHERE id=NEW.student_repertoire_progress_id AND status='ACTIVE';
END;

CREATE TRIGGER piano_achievement_void_guard BEFORE UPDATE ON piano_milestone_achievements WHEN NOT (
  OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND NEW.voided_by_staff_id IS NOT NULL AND NEW.void_reason IS NOT NULL
  AND NEW.id=OLD.id AND NEW.student_repertoire_progress_id=OLD.student_repertoire_progress_id AND NEW.progression_milestone_id=OLD.progression_milestone_id
  AND NEW.achieved_at=OLD.achieved_at AND NEW.assessed_by_staff_id=OLD.assessed_by_staff_id AND NEW.source_session_id IS OLD.source_session_id
  AND NEW.source_classroom_diary_id IS OLD.source_classroom_diary_id AND NEW.assessment_note IS OLD.assessment_note AND NEW.created_at=OLD.created_at
) OR EXISTS(
  SELECT 1 FROM piano_progression_milestones target JOIN piano_progression_milestones later ON later.progression_profile_id=target.progression_profile_id AND later.milestone_number>target.milestone_number
  JOIN piano_milestone_achievements active_later ON active_later.progression_milestone_id=later.id AND active_later.student_repertoire_progress_id=OLD.student_repertoire_progress_id AND active_later.voided_at IS NULL
  WHERE target.id=OLD.progression_milestone_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_PROGRESS_INVALID_STATE'); END;

CREATE TRIGGER piano_achievement_reopen_progress AFTER UPDATE OF voided_at ON piano_milestone_achievements WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
BEGIN
  UPDATE student_repertoire_progress SET status='ACTIVE',completed_at=NULL,updated_at=NEW.voided_at,version=version+1 WHERE id=NEW.student_repertoire_progress_id AND status='COMPLETED';
END;

CREATE TRIGGER piano_achievement_delete_guard BEFORE DELETE ON piano_milestone_achievements BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER registration_settlement_cancellation_guard BEFORE UPDATE OF status ON registrations WHEN NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.registration_id=OLD.id) BEGIN SELECT RAISE(ABORT,'REGISTRATION_SETTLED'); END;

CREATE TRIGGER classroom_diary_state_shape_insert BEFORE INSERT ON classroom_diaries WHEN
  NEW.record_state<>'ACTIVE'
  OR NEW.state_changed_at IS NOT NULL
  OR NEW.state_changed_by_user_id IS NOT NULL
  OR NEW.state_change_reason IS NOT NULL
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_STATE'); END;

CREATE TRIGGER classroom_diary_state_shape_update BEFORE UPDATE ON classroom_diaries WHEN
  (OLD.record_state='ACTIVE' AND NEW.record_state='ACTIVE' AND NOT(
    NEW.state_changed_at IS OLD.state_changed_at
    AND NEW.state_changed_by_user_id IS OLD.state_changed_by_user_id
    AND NEW.state_change_reason IS OLD.state_change_reason
  ))
  OR (OLD.record_state='ACTIVE' AND NEW.record_state='VOIDED' AND NOT(
    NEW.state_changed_at IS NOT NULL
    AND NEW.state_changed_by_user_id IS NOT NULL
    AND NEW.state_change_reason IS NOT NULL
    AND NEW.syllabus_id=OLD.syllabus_id
    AND NEW.learning_owner_staff_id=OLD.learning_owner_staff_id
    AND NEW.learning_note IS OLD.learning_note
    AND NEW.observation IS OLD.observation
  ))
  OR (OLD.record_state='VOIDED' AND NEW.record_state='ACTIVE' AND NOT(
    NEW.state_changed_at IS NOT NULL
    AND NEW.state_changed_by_user_id IS NOT NULL
    AND NEW.state_change_reason IS NOT NULL
  ))
  OR (OLD.record_state='VOIDED' AND NEW.record_state='VOIDED')
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_STATE'); END;

CREATE TRIGGER classroom_diary_active_attendance_update BEFORE UPDATE ON classroom_diaries WHEN
  NEW.record_state='ACTIVE'
  AND NOT EXISTS(
    SELECT 1 FROM attendance_records a
    WHERE a.session_participation_id=NEW.session_participation_id AND a.status='PRESENT'
  )
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_ATTENDANCE'); END;

CREATE TRIGGER classroom_diary_syllabus_path_update BEFORE UPDATE OF syllabus_id ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id JOIN syllabi y ON y.id=NEW.syllabus_id
  WHERE p.id=NEW.session_participation_id AND y.path_program_id=s.path_program_id
)
BEGIN SELECT RAISE(ABORT,'DIARY_SYLLABUS_PATH_MISMATCH'); END;

CREATE TRIGGER attendance_active_diary_guard BEFORE UPDATE OF status ON attendance_records WHEN
  OLD.status='PRESENT'
  AND NEW.status='ABSENT'
  AND EXISTS(
    SELECT 1 FROM classroom_diaries d
    WHERE d.session_participation_id=OLD.session_participation_id AND d.record_state='ACTIVE'
  )
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_DIARY_RECONCILIATION_REQUIRED'); END;

CREATE TRIGGER attendance_diary_correction_receipt_guard BEFORE INSERT ON command_receipts WHEN
  NEW.command_scope='participation.attendance.correct_outcome'
  AND NOT EXISTS(
    SELECT 1
    FROM attendance_records a
    JOIN classroom_diaries d ON d.id=json_extract(NEW.result_json,'$.diaryId') AND d.session_participation_id=a.session_participation_id
    WHERE a.id=json_extract(NEW.result_json,'$.attendanceId')
      AND a.status=json_extract(NEW.result_json,'$.status')
      AND ((a.status='PRESENT' AND d.record_state='ACTIVE') OR (a.status='ABSENT' AND d.record_state='VOIDED'))
  )
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_DIARY_RECONCILIATION_REQUIRED'); END;

CREATE TRIGGER piano_milestone_active_diary_guard BEFORE INSERT ON piano_milestone_achievements WHEN
  NEW.source_classroom_diary_id IS NOT NULL
  AND NOT EXISTS(
    SELECT 1 FROM classroom_diaries d
    WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
  )
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SOURCE_INVALID'); END;

CREATE TRIGGER open_studio_participation_settlement_guard BEFORE INSERT ON session_participations WHEN (NEW.booking_id IS NOT NULL AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE booking_id=NEW.booking_id AND status='RESERVED')) OR (NEW.registration_id IS NOT NULL AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE registration_id=NEW.registration_id AND status='RESERVED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;

CREATE TRIGGER classroom_diary_learning_owner_insert_guard
BEFORE INSERT ON classroom_diaries
WHEN NOT EXISTS (
  SELECT 1
  FROM session_participations p
  JOIN session_learning_owners o ON o.session_id = p.session_id
  WHERE p.id = NEW.session_participation_id
    AND o.staff_member_id = NEW.learning_owner_staff_id
)
BEGIN
  SELECT RAISE(ABORT, 'DIARY_LEARNING_OWNER_MISMATCH');
END;

CREATE TRIGGER classroom_diary_learning_owner_update_guard
BEFORE UPDATE OF learning_owner_staff_id, session_participation_id ON classroom_diaries
WHEN NOT EXISTS (
  SELECT 1
  FROM session_participations p
  JOIN session_learning_owners o ON o.session_id = p.session_id
  WHERE p.id = NEW.session_participation_id
    AND o.staff_member_id = NEW.learning_owner_staff_id
)
BEGIN
  SELECT RAISE(ABORT, 'DIARY_LEARNING_OWNER_MISMATCH');
END;

CREATE TRIGGER pinoria_fruit_grant_update_guard BEFORE UPDATE ON pinoria_fruit_grant_events BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_fruit_grant_delete_guard BEFORE DELETE ON pinoria_fruit_grant_events BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_fruit_grant_evidence_guard BEFORE INSERT ON pinoria_fruit_grant_events
WHEN NOT EXISTS(
  SELECT 1 FROM classroom_diaries d
  JOIN session_participations p ON p.id=d.session_participation_id
  JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
    AND p.student_profile_id=NEW.student_profile_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_READINESS_EVIDENCE_INVALID'); END;

CREATE TRIGGER pinoria_fruit_grant_ledger_guard BEFORE INSERT ON pinoria_fruit_grant_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_ledger l WHERE l.id=NEW.resource_ledger_id
    AND l.student_profile_id=NEW.student_profile_id AND l.resource_type='FRUIT'
    AND l.reason='LEARNING_EVIDENCE' AND l.delta=NEW.amount
    AND l.reference_type='CLASSROOM_DIARY' AND l.reference_id=NEW.source_classroom_diary_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_LEDGER_MISMATCH'); END;

CREATE TRIGGER pinoria_competency_update_guard BEFORE UPDATE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;

CREATE TRIGGER pinoria_competency_delete_guard BEFORE DELETE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;

CREATE TRIGGER pinoria_competency_evidence_guard BEFORE INSERT ON pinoria_competency_credentials
WHEN NOT EXISTS(
  SELECT 1 FROM classroom_diaries d
  JOIN session_participations p ON p.id=d.session_participation_id
  JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
    AND p.student_profile_id=NEW.student_profile_id AND a.status='PRESENT'
) OR NOT EXISTS(
  SELECT 1 FROM workforce_staff_members s WHERE s.id=NEW.assessed_by_staff_id AND s.status='active'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_READINESS_EVIDENCE_INVALID'); END;

CREATE TRIGGER pinoria_companion_ready_snapshot_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND NOT EXISTS (
  SELECT 1 FROM pinoria_companion_effective_readiness_rules e
  WHERE e.companion_id=NEW.companion_id
    AND e.from_level=NEW.materialization_level AND e.to_level=NEW.materialization_level+1
    AND e.rule_key=NEW.readiness_rule_key
    AND NEW.readiness_rule_snapshot_json IS NOT NULL
    AND json_valid(NEW.readiness_rule_snapshot_json)=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$')='object'
    AND json_type(NEW.readiness_rule_snapshot_json,'$.schemaVersion')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.schemaVersion')=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.fromLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.fromLevel')=NEW.materialization_level
    AND json_type(NEW.readiness_rule_snapshot_json,'$.toLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.toLevel')=NEW.materialization_level+1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.requirements')='array'
    AND json_array_length(NEW.readiness_rule_snapshot_json,'$.requirements')=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)+e.credential_count
    AND (SELECT COUNT(*) FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='FEED_FRUIT' AND json_type(sr.value,'$.amount')='integer' AND json_extract(sr.value,'$.amount')=e.fruit_required)=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)
    AND NOT EXISTS(SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_type(sr.value,'$.credentialKey')<>'text')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er
          WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND trim(json_extract(er.value,'$.credentialKey'))=json_extract(sr.value,'$.credentialKey')))
    )
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_extract(sr.value,'$.credentialKey')=trim(json_extract(er.value,'$.credentialKey'))
    ))
    AND NEW.stage_feed_count>=e.fruit_required
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=NEW.companion_id AND cc.credential_key=trim(json_extract(er.value,'$.credentialKey'))
    ))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_READINESS_EVIDENCE_INVALID'); END;

CREATE TRIGGER pinoria_companion_ready_snapshot_insert_guard BEFORE INSERT ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND NOT EXISTS (
  SELECT 1 FROM pinoria_companion_effective_readiness_rules e
  WHERE e.companion_id=NEW.companion_id
    AND e.from_level=NEW.materialization_level AND e.to_level=NEW.materialization_level+1
    AND e.rule_key=NEW.readiness_rule_key
    AND NEW.readiness_rule_snapshot_json IS NOT NULL
    AND json_valid(NEW.readiness_rule_snapshot_json)=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$')='object'
    AND json_type(NEW.readiness_rule_snapshot_json,'$.schemaVersion')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.schemaVersion')=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.fromLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.fromLevel')=NEW.materialization_level
    AND json_type(NEW.readiness_rule_snapshot_json,'$.toLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.toLevel')=NEW.materialization_level+1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.requirements')='array'
    AND json_array_length(NEW.readiness_rule_snapshot_json,'$.requirements')=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)+e.credential_count
    AND (SELECT COUNT(*) FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='FEED_FRUIT' AND json_type(sr.value,'$.amount')='integer' AND json_extract(sr.value,'$.amount')=e.fruit_required)=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)
    AND NOT EXISTS(SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_type(sr.value,'$.credentialKey')<>'text')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er
          WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND trim(json_extract(er.value,'$.credentialKey'))=json_extract(sr.value,'$.credentialKey')))
    )
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_extract(sr.value,'$.credentialKey')=trim(json_extract(er.value,'$.credentialKey'))
    ))
    AND NEW.stage_feed_count>=e.fruit_required
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=NEW.companion_id AND cc.credential_key=trim(json_extract(er.value,'$.credentialKey'))
    ))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_READINESS_EVIDENCE_INVALID'); END;

CREATE TRIGGER session_learning_syllabus_update_guard
BEFORE UPDATE OF learning_syllabus_version_id ON sessions
WHEN NEW.learning_syllabus_version_id IS NOT OLD.learning_syllabus_version_id
BEGIN
  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_FROZEN')
  WHERE OLD.status<>'SCHEDULED'
     OR EXISTS(SELECT 1 FROM session_participations p WHERE p.session_id=OLD.id);

  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_INVALID')
  WHERE OLD.learning_syllabus_version_id IS NOT NULL
    AND NEW.learning_syllabus_version_id IS NULL;

  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_INVALID')
  WHERE NEW.learning_syllabus_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM learning_syllabus_versions v
    JOIN learning_syllabi s ON s.id=v.syllabus_id
    WHERE v.id=NEW.learning_syllabus_version_id
      AND v.state='PUBLISHED'
      AND s.lifecycle='ACTIVE'
      AND (
        (s.owner_type='HOUSE_PATH' AND s.owner_id=NEW.path_program_id)
        OR (
          s.owner_type='HOUSE_CURRICULUM'
          AND EXISTS (
            SELECT 1
            FROM learning_curriculum_path_mappings m
            JOIN learning_curriculum_owners o ON o.id=m.curriculum_owner_id AND o.lifecycle='ACTIVE'
            WHERE m.path_program_id=NEW.path_program_id
              AND m.curriculum_owner_id=s.owner_id
          )
        )
      )
  );
END;

CREATE TRIGGER participation_contractual_recurring_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='RECURRING' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS(SELECT 1 FROM sessions s
    JOIN enrollments e ON e.id=NEW.enrollment_id
    JOIN subscriptions sub ON sub.id=NEW.subscription_id
    JOIN running_classes rc ON rc.id=e.running_class_id
    WHERE s.id=NEW.session_id AND s.status<>'CANCELLED'
      AND e.subscription_id=sub.id AND s.running_class_id=rc.id
      AND sub.student_profile_id=NEW.student_profile_id AND sub.lifecycle='ACTIVE'
      AND sub.center_id IS NOT NULL AND sub.center_id=s.center_id AND rc.center_id=s.center_id
      AND sub.path_program_id=s.path_program_id AND rc.path_program_id=s.path_program_id
      AND sub.service_starts_on IS NOT NULL AND sub.contractual_ends_on IS NOT NULL
      AND sub.service_starts_on<=s.local_date AND s.local_date<=sub.contractual_ends_on
      AND e.effective_from_local_date<=s.local_date
      AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
      AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.cancelled_at IS NULL
        AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
      AND NOT EXISTS(SELECT 1 FROM bookings swap WHERE swap.student_profile_id=sub.student_profile_id
        AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=s.id)) BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END;

CREATE TRIGGER participation_contractual_swap_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='OCCURRENCE_SWAP' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS(SELECT 1 FROM bookings b
    JOIN sessions source ON source.id=NEW.source_session_id
    JOIN sessions target ON target.id=NEW.session_id
    JOIN subscriptions sub ON sub.id=NEW.subscription_id
    JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=source.running_class_id
    JOIN running_classes rc ON rc.id=e.running_class_id
    WHERE b.id=NEW.booking_id AND b.student_profile_id=sub.student_profile_id
      AND sub.student_profile_id=NEW.student_profile_id AND b.session_id=target.id
      AND b.source_session_id=source.id AND b.status='CONFIRMED' AND b.booking_basis='OCCURRENCE_SWAP'
      AND source.id<>target.id AND source.status<>'CANCELLED' AND target.status<>'CANCELLED'
      AND sub.lifecycle='ACTIVE' AND sub.center_id IS NOT NULL
      AND sub.center_id=source.center_id AND sub.center_id=target.center_id AND rc.center_id=sub.center_id
      AND sub.path_program_id=source.path_program_id AND sub.path_program_id=target.path_program_id
      AND rc.path_program_id=sub.path_program_id AND sub.service_starts_on IS NOT NULL
      AND sub.contractual_ends_on IS NOT NULL AND sub.service_starts_on<=source.local_date
      AND source.local_date<=sub.contractual_ends_on
      AND e.effective_from_local_date<=source.local_date
      AND (e.effective_until_exclusive_local_date IS NULL OR source.local_date<e.effective_until_exclusive_local_date)
      AND NOT EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id
        WHERE p.student_profile_id=sub.student_profile_id AND p.session_id=source.id)) BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END;
