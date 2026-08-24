-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  lifecycle TEXT NOT NULL CHECK (lifecycle IN ('DRAFT','ACTIVE','COMPLETED','SUPERSEDED','CANCELLED')),
  service_starts_on TEXT CHECK (service_starts_on IS NULL OR (service_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(service_starts_on)=service_starts_on)),
  weekly_session_commitment INTEGER NOT NULL CHECK (weekly_session_commitment>0),
  predecessor_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  transition_kind TEXT CHECK (transition_kind IS NULL OR transition_kind IN ('RENEWAL','UPGRADE','DOWNGRADE')),
  commercial_reference TEXT CHECK (commercial_reference IS NULL OR length(trim(commercial_reference)) BETWEEN 1 AND 200),
  activated_at TEXT,
  completed_at TEXT,
  superseded_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(predecessor_subscription_id),
  CHECK (predecessor_subscription_id IS NULL OR predecessor_subscription_id<>id),
  CHECK ((predecessor_subscription_id IS NULL AND transition_kind IS NULL) OR (predecessor_subscription_id IS NOT NULL AND transition_kind IS NOT NULL)),
  CHECK ((lifecycle='DRAFT' AND activated_at IS NULL AND completed_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='ACTIVE' AND service_starts_on IS NOT NULL AND activated_at IS NOT NULL AND completed_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='COMPLETED' AND activated_at IS NOT NULL AND completed_at IS NOT NULL AND superseded_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='SUPERSEDED' AND activated_at IS NOT NULL AND superseded_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL AND completed_at IS NULL AND superseded_at IS NULL))
);
CREATE INDEX idx_subscriptions_student_path ON subscriptions(student_profile_id,path_program_id,lifecycle);

CREATE TRIGGER subscription_initial_state_insert BEFORE INSERT ON subscriptions
WHEN NEW.lifecycle<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_INVALID_STATE'); END;

CREATE TRIGGER subscription_transition_lineage_insert BEFORE INSERT ON subscriptions
WHEN NEW.predecessor_subscription_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM subscriptions p WHERE p.id=NEW.predecessor_subscription_id AND p.student_profile_id=NEW.student_profile_id AND p.path_program_id=NEW.path_program_id AND p.lifecycle='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_LINEAGE_CONFLICT'); END;
CREATE TRIGGER subscription_transition_lineage_stable BEFORE UPDATE OF student_profile_id,path_program_id,predecessor_subscription_id,transition_kind ON subscriptions
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_LINEAGE_IMMUTABLE'); END;
CREATE TRIGGER subscription_activate_guard BEFORE UPDATE OF lifecycle ON subscriptions
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE' AND NOT EXISTS (SELECT 1 FROM service_unit_movements m WHERE m.subscription_id=NEW.id AND m.movement_type='PURCHASED')
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_PURCHASE_REQUIRED'); END;
CREATE TRIGGER subscription_lifecycle_guard BEFORE UPDATE OF lifecycle ON subscriptions
WHEN NOT ((OLD.lifecycle='DRAFT' AND NEW.lifecycle IN ('ACTIVE','CANCELLED')) OR (OLD.lifecycle='ACTIVE' AND NEW.lifecycle IN ('COMPLETED','SUPERSEDED','CANCELLED')))
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_INVALID_STATE'); END;
CREATE TRIGGER subscription_delete_guard BEFORE DELETE ON subscriptions
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_HISTORY_IMMUTABLE'); END;

CREATE TABLE service_unit_movements (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('PURCHASED','CARRY_IN','SERVICE_GRANT','CONSUME')),
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta<>0),
  source_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  reason_code TEXT CHECK (reason_code IS NULL OR reason_code IN ('SERVICE_RECOVERY','CUSTOMER_ACCOMMODATION','PROMOTIONAL','ADMIN_CORRECTION','OTHER')),
  reason_detail TEXT CHECK (reason_detail IS NULL OR length(trim(reason_detail)) BETWEEN 1 AND 500),
  actor_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK ((movement_type IN ('PURCHASED','CARRY_IN','SERVICE_GRANT') AND quantity_delta>0) OR (movement_type='CONSUME' AND quantity_delta=-1)),
  CHECK ((movement_type='CARRY_IN' AND source_subscription_id IS NOT NULL) OR (movement_type<>'CARRY_IN' AND source_subscription_id IS NULL)),
  CHECK ((movement_type='CONSUME' AND session_id IS NOT NULL) OR (movement_type<>'CONSUME' AND session_id IS NULL)),
  CHECK ((movement_type='SERVICE_GRANT' AND reason_code IS NOT NULL) OR (movement_type<>'SERVICE_GRANT' AND reason_code IS NULL AND reason_detail IS NULL)),
  CHECK (reason_code<>'OTHER' OR reason_detail IS NOT NULL)
);
CREATE UNIQUE INDEX idx_service_unit_one_purchase ON service_unit_movements(subscription_id) WHERE movement_type='PURCHASED';
CREATE UNIQUE INDEX idx_service_unit_one_consume ON service_unit_movements(subscription_id,session_id) WHERE movement_type='CONSUME';
CREATE UNIQUE INDEX idx_service_unit_one_carry ON service_unit_movements(subscription_id,source_subscription_id) WHERE movement_type='CARRY_IN';
CREATE INDEX idx_service_unit_ledger ON service_unit_movements(subscription_id,created_at,id);
CREATE TRIGGER service_unit_subscription_state_guard BEFORE INSERT ON service_unit_movements
WHEN (NEW.movement_type='PURCHASED' AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.id=NEW.subscription_id AND s.lifecycle='DRAFT'))
  OR (NEW.movement_type='SERVICE_GRANT' AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.id=NEW.subscription_id AND s.lifecycle='ACTIVE'))
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_INVALID_STATE'); END;
CREATE TRIGGER service_unit_consume_guard BEFORE INSERT ON service_unit_movements
WHEN NEW.movement_type='CONSUME' AND (
  NOT EXISTS (SELECT 1 FROM subscriptions s JOIN sessions x ON x.id=NEW.session_id WHERE s.id=NEW.subscription_id AND s.lifecycle='ACTIVE' AND s.path_program_id=x.path_program_id)
  OR (SELECT COALESCE(sum(quantity_delta),0) FROM service_unit_movements WHERE subscription_id=NEW.subscription_id)<1
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_UNITS_EXHAUSTED'); END;
CREATE TRIGGER service_unit_carry_guard BEFORE INSERT ON service_unit_movements
WHEN NEW.movement_type='CARRY_IN' AND NOT EXISTS (
  SELECT 1 FROM subscriptions n JOIN subscriptions p ON p.id=NEW.source_subscription_id
  WHERE n.id=NEW.subscription_id AND n.predecessor_subscription_id=p.id AND n.transition_kind IN ('UPGRADE','DOWNGRADE')
    AND n.student_profile_id=p.student_profile_id AND n.path_program_id=p.path_program_id AND p.lifecycle='ACTIVE'
    AND NEW.quantity_delta=(SELECT COALESCE(sum(quantity_delta),0) FROM service_unit_movements WHERE subscription_id=p.id) AND NEW.quantity_delta>0
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_LINEAGE_CONFLICT'); END;
CREATE TRIGGER service_unit_movement_update_guard BEFORE UPDATE ON service_unit_movements
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER service_unit_movement_delete_guard BEFORE DELETE ON service_unit_movements
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;

CREATE TABLE subscription_pauses (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  starts_on_local_date TEXT NOT NULL CHECK (starts_on_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(starts_on_local_date)=starts_on_local_date),
  ends_before_local_date TEXT CHECK (ends_before_local_date IS NULL OR (ends_before_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(ends_before_local_date)=ends_before_local_date AND starts_on_local_date<ends_before_local_date)),
  reason_code TEXT NOT NULL CHECK (length(trim(reason_code)) BETWEEN 1 AND 64),
  reason_detail TEXT CHECK (reason_detail IS NULL OR length(trim(reason_detail)) BETWEEN 1 AND 500),
  created_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL) OR (cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL))
);
CREATE INDEX idx_subscription_pauses_effective ON subscription_pauses(subscription_id,cancelled_at,starts_on_local_date,ends_before_local_date);
CREATE TRIGGER subscription_pause_overlap_insert BEFORE INSERT ON subscription_pauses WHEN EXISTS (
  SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=NEW.subscription_id AND p.cancelled_at IS NULL AND NEW.starts_on_local_date<COALESCE(p.ends_before_local_date,'9999-12-31') AND p.starts_on_local_date<COALESCE(NEW.ends_before_local_date,'9999-12-31')
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_PAUSE_CONFLICT'); END;
CREATE TRIGGER subscription_pause_history_guard BEFORE UPDATE ON subscription_pauses
WHEN NOT (OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL AND NEW.subscription_id=OLD.subscription_id AND NEW.starts_on_local_date=OLD.starts_on_local_date AND NEW.ends_before_local_date IS OLD.ends_before_local_date AND NEW.reason_code=OLD.reason_code AND NEW.reason_detail IS OLD.reason_detail AND NEW.version=OLD.version+1)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_PAUSE_IMMUTABLE'); END;
CREATE TRIGGER subscription_pause_delete_guard BEFORE DELETE ON subscription_pauses
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_PAUSE_IMMUTABLE'); END;

CREATE TABLE renewal_grace_authorizations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  predecessor_subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  valid_from_local_date TEXT NOT NULL,
  valid_until_exclusive_local_date TEXT NOT NULL CHECK (date(valid_from_local_date)=valid_from_local_date AND date(valid_until_exclusive_local_date)=valid_until_exclusive_local_date AND valid_from_local_date<valid_until_exclusive_local_date),
  max_occurrences INTEGER NOT NULL CHECK (max_occurrences BETWEEN 1 AND 52),
  policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  authorized_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoke_reason TEXT CHECK (revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 1 AND 500),
  CHECK ((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_renewal_grace_active ON renewal_grace_authorizations(student_profile_id,path_program_id) WHERE revoked_at IS NULL;
CREATE TRIGGER renewal_grace_lineage_insert BEFORE INSERT ON renewal_grace_authorizations WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s WHERE s.id=NEW.predecessor_subscription_id AND s.student_profile_id=NEW.student_profile_id AND s.path_program_id=NEW.path_program_id
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_LINEAGE_CONFLICT'); END;
CREATE TRIGGER renewal_grace_history_guard BEFORE UPDATE ON renewal_grace_authorizations
WHEN NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.student_profile_id=OLD.student_profile_id AND NEW.path_program_id=OLD.path_program_id AND NEW.predecessor_subscription_id=OLD.predecessor_subscription_id AND NEW.valid_from_local_date=OLD.valid_from_local_date AND NEW.valid_until_exclusive_local_date=OLD.valid_until_exclusive_local_date AND NEW.max_occurrences=OLD.max_occurrences)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_RENEWAL_GRACE_IMMUTABLE'); END;
CREATE TRIGGER renewal_grace_delete_guard BEFORE DELETE ON renewal_grace_authorizations
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_RENEWAL_GRACE_IMMUTABLE'); END;

CREATE TABLE specialty_entitlements (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK (source_type IN ('PURCHASED','BUNDLED','CAMPAIGN','ADMIN_GRANT')),
  source_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  commercial_reference TEXT CHECK (commercial_reference IS NULL OR length(trim(commercial_reference)) BETWEEN 1 AND 200),
  granted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoke_reason TEXT CHECK (revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 1 AND 500),
  CHECK ((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_specialty_entitlements_active ON specialty_entitlements(student_profile_id,specialty_module_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_specialty_entitlements_history ON specialty_entitlements(student_profile_id,specialty_module_id,granted_at);
CREATE TRIGGER specialty_entitlement_active_insert BEFORE INSERT ON specialty_entitlements WHEN NEW.revoked_at IS NULL AND EXISTS (
  SELECT 1 FROM specialty_entitlements e WHERE e.student_profile_id=NEW.student_profile_id AND e.specialty_module_id=NEW.specialty_module_id AND e.revoked_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SPECIALTY_ENTITLEMENT_CONFLICT'); END;
CREATE TRIGGER specialty_entitlement_lineage_insert BEFORE INSERT ON specialty_entitlements WHEN NEW.source_subscription_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM subscriptions s JOIN specialty_modules m JOIN specialty_families f ON f.id=m.family_id
  WHERE s.id=NEW.source_subscription_id AND m.id=NEW.specialty_module_id AND s.student_profile_id=NEW.student_profile_id AND s.path_program_id=f.path_program_id
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SPECIALTY_LINEAGE_CONFLICT'); END;
CREATE TRIGGER specialty_entitlement_history_guard BEFORE UPDATE ON specialty_entitlements
WHEN NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.student_profile_id=OLD.student_profile_id AND NEW.specialty_module_id=OLD.specialty_module_id AND NEW.source_type=OLD.source_type AND NEW.source_subscription_id IS OLD.source_subscription_id AND NEW.commercial_reference IS OLD.commercial_reference)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SPECIALTY_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER specialty_entitlement_delete_guard BEFORE DELETE ON specialty_entitlements
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SPECIALTY_HISTORY_IMMUTABLE'); END;
