-- PAP-3152: client interaction observations are NOT authoritative business audit.
-- Additive only; existing workforce/attendance tables and readers are unchanged.
CREATE TABLE tos_action_intent_events (
  actor_user_id TEXT NOT NULL REFERENCES access_users(id),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
  center_id TEXT NOT NULL REFERENCES centers(id),
  event_id TEXT NOT NULL CHECK(length(event_id)=36),
  attempt_id TEXT NOT NULL CHECK(length(attempt_id)=36),
  action_code TEXT NOT NULL CONSTRAINT tos_action_intent_code_guard CHECK(length(action_code) BETWEEN 1 AND 64),
  module_key TEXT NOT NULL CHECK(module_key IN ('SHIFT','RECEPTION','CLASSROOM','HOME','STATION','TRAINING','SHIFT_LEAD')),
  outcome TEXT NOT NULL CHECK(outcome IN ('PENDING','BLOCKED','SUCCESS','FAILED')),
  reason_code TEXT,
  client_occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  request_id TEXT NOT NULL,
  PRIMARY KEY(actor_user_id,event_id),
  CHECK((outcome IN ('BLOCKED','FAILED') AND reason_code IS NOT NULL) OR (outcome IN ('PENDING','SUCCESS') AND reason_code IS NULL)),
  CHECK((outcome IN ('PENDING','BLOCKED') AND attempt_id=event_id) OR (outcome IN ('SUCCESS','FAILED') AND attempt_id<>event_id))
);
CREATE INDEX tos_action_intent_center_received ON tos_action_intent_events(center_id,received_at DESC,actor_user_id);
CREATE INDEX tos_action_intent_attempt ON tos_action_intent_events(actor_user_id,attempt_id);
CREATE UNIQUE INDEX tos_action_intent_terminal_once ON tos_action_intent_events(actor_user_id,attempt_id) WHERE outcome IN ('SUCCESS','FAILED');
CREATE TRIGGER tos_action_intent_terminal_link
BEFORE INSERT ON tos_action_intent_events
WHEN NEW.outcome IN ('SUCCESS','FAILED') AND NOT EXISTS (
  SELECT 1 FROM tos_action_intent_events AS a
  WHERE a.actor_user_id=NEW.actor_user_id AND a.staff_member_id=NEW.staff_member_id
    AND a.center_id=NEW.center_id AND a.event_id=NEW.attempt_id
    AND a.action_code=NEW.action_code AND a.outcome='PENDING'
)
BEGIN
  SELECT RAISE(ABORT,'TOS_ACTION_ATTEMPT_MISSING');
END;
