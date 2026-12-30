-- PAP-3177 / WFM-DUTY: station lifecycle persistence candidate.
-- Append-only, no backfill, no implicit default, no change to personal attendance.
-- The command must additionally recheck source observations at commit and ACL.
CREATE TABLE workforce_station_shift_checklist_revisions (
 shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 items_json TEXT NOT NULL CHECK(CASE WHEN json_valid(items_json) THEN json_type(items_json)='array' AND json_array_length(items_json) BETWEEN 6 AND 100 ELSE 0 END),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id),
 published_at TEXT NOT NULL CHECK(length(published_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',published_at,'+0 seconds') IS published_at),
 PRIMARY KEY(shift_template_id,version)
);
CREATE TRIGGER workforce_station_shift_config_guard BEFORE INSERT ON workforce_station_shift_checklist_revisions BEGIN
 SELECT RAISE(ABORT,'STATION_CONFIG_SCOPE_INVALID') WHERE NOT EXISTS(SELECT 1 FROM workforce_shift_templates t WHERE t.id=NEW.shift_template_id AND t.status='ACTIVE')
 OR NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active');
 SELECT RAISE(ABORT,'STATION_CONFIG_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM workforce_station_shift_checklist_revisions WHERE shift_template_id=NEW.shift_template_id),0)
 OR EXISTS(SELECT 1 FROM workforce_station_shift_checklist_revisions p WHERE p.shift_template_id=NEW.shift_template_id AND p.version=NEW.version-1 AND p.published_at>NEW.published_at);
 SELECT RAISE(ABORT,'STATION_CONFIG_ITEMS_INVALID') WHERE NOT json_valid(NEW.items_json) OR EXISTS(
  SELECT 1 FROM json_each(NEW.items_json) j WHERE j.type<>'object' OR COALESCE(json_type(j.value,'$.id'),'')<>'text'
   OR length(trim(json_extract(j.value,'$.id')))=0 OR COALESCE(json_type(j.value,'$.label'),'')<>'text'
   OR length(trim(json_extract(j.value,'$.label'))) NOT BETWEEN 1 AND 200
   OR COALESCE(json_extract(j.value,'$.phase'),'') NOT IN ('OPEN','CLOSE')
   OR COALESCE(json_extract(j.value,'$.kind'),'') NOT IN ('FACT','ATTESTATION')
   OR (json_extract(j.value,'$.kind')='FACT' AND NOT (
    (json_extract(j.value,'$.phase')='OPEN' AND COALESCE(json_extract(j.value,'$.factKey'),'') IN ('ALL_DUE_CLASSES_OPEN','ALL_ASSIGNED_STAFF_CHECKED_IN'))
    OR (json_extract(j.value,'$.phase')='CLOSE' AND COALESCE(json_extract(j.value,'$.factKey'),'') IN ('ALL_CLASSES_CLOSED','ALL_LEARNERS_CHECKED_OUT','OTHER_STAFF_CHECKED_OUT'))))
 ) OR EXISTS(SELECT 1 FROM json_each(NEW.items_json) GROUP BY json_extract(value,'$.id') HAVING COUNT(*)>1)
 OR (SELECT COUNT(*) FROM json_each(NEW.items_json) WHERE json_extract(value,'$.kind')='FACT')<>5
 OR (SELECT COUNT(DISTINCT json_extract(value,'$.factKey')) FROM json_each(NEW.items_json) WHERE json_extract(value,'$.kind')='FACT')<>5
 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.items_json) WHERE json_extract(value,'$.id')='UNIFORM' AND json_extract(value,'$.kind')='ATTESTATION' AND json_extract(value,'$.phase')='OPEN');
END;
CREATE TRIGGER workforce_station_shift_config_no_update BEFORE UPDATE ON workforce_station_shift_checklist_revisions BEGIN SELECT RAISE(ABORT,'STATION_CONFIG_IMMUTABLE'); END;
CREATE TRIGGER workforce_station_shift_config_no_delete BEFORE DELETE ON workforce_station_shift_checklist_revisions BEGIN SELECT RAISE(ABORT,'STATION_CONFIG_IMMUTABLE'); END;

CREATE TABLE workforce_station_shift_transitions (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 center_id TEXT NOT NULL REFERENCES centers(id),
 shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id),
 work_date TEXT NOT NULL CHECK(length(work_date)=10 AND date(work_date,'+0 days') IS work_date),
 version INTEGER NOT NULL CHECK(version IN (1,2)),
 phase TEXT NOT NULL CHECK((version=1 AND phase='OPEN') OR (version=2 AND phase='CLOSE')),
 config_version INTEGER NOT NULL,
 actor_user_id TEXT NOT NULL REFERENCES access_users(id),
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
 timekeeping_session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id),
 responsibility_id TEXT NOT NULL REFERENCES workforce_shift_leader_responsibilities(id),
 occurred_at TEXT NOT NULL CHECK(length(occurred_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',occurred_at,'+0 seconds') IS occurred_at),
 checks_json TEXT NOT NULL CHECK(CASE WHEN json_valid(checks_json) THEN json_type(checks_json)='array' AND json_array_length(checks_json)>0 ELSE 0 END),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id),
 idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND idempotency_key_hash NOT GLOB '*[^0-9a-f]*'),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'),
 UNIQUE(center_id,shift_template_id,work_date,version),
 UNIQUE(actor_user_id,idempotency_key_hash),
 FOREIGN KEY(shift_template_id,config_version) REFERENCES workforce_station_shift_checklist_revisions(shift_template_id,version)
);
CREATE INDEX workforce_station_shift_transition_scope ON workforce_station_shift_transitions(center_id,work_date,shift_template_id,version);
CREATE TRIGGER workforce_station_shift_transition_guard BEFORE INSERT ON workforce_station_shift_transitions BEGIN
 SELECT RAISE(ABORT,'STATION_LEADER_CONTEXT_REQUIRED') WHERE NOT EXISTS(
 SELECT 1 FROM access_users u
 JOIN workforce_staff_members m ON m.id=u.staff_member_id AND m.status='active'
 JOIN workforce_timekeeping_sessions s ON s.id=NEW.timekeeping_session_id AND s.staff_member_id=m.id AND s.status='OPEN' AND s.check_in_at<=NEW.occurred_at
 JOIN workforce_shift_assignments a ON a.id=s.assignment_id AND a.status='ACTIVE' AND a.staff_member_id=m.id AND a.center_id=s.center_id AND a.work_date=s.work_date
 JOIN workforce_shift_leader_responsibilities l ON l.id=NEW.responsibility_id AND l.status='ACTIVE' AND l.shift_assignment_id=a.id AND l.center_id=a.center_id AND l.shift_template_id=a.shift_template_id AND l.work_date=a.work_date
 JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
 JOIN centers c ON c.id=a.center_id AND c.status='active'
 WHERE u.id=NEW.actor_user_id AND u.status='active' AND m.id=NEW.staff_member_id AND a.center_id=NEW.center_id
  AND a.shift_template_id=NEW.shift_template_id AND a.work_date=NEW.work_date
  AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=c.id))
 );
 SELECT RAISE(ABORT,'STATION_STATE_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM workforce_station_shift_transitions p WHERE p.center_id=NEW.center_id AND p.shift_template_id=NEW.shift_template_id AND p.work_date=NEW.work_date),0);
 SELECT RAISE(ABORT,'STATION_CONFIG_STALE') WHERE (NEW.version=1 AND NOT EXISTS(
  SELECT 1 FROM workforce_station_shift_checklist_revisions c WHERE c.shift_template_id=NEW.shift_template_id AND c.version=NEW.config_version
   AND c.version=(SELECT MAX(x.version) FROM workforce_station_shift_checklist_revisions x WHERE x.shift_template_id=c.shift_template_id) AND c.published_at<=NEW.occurred_at))
 OR (NEW.version=2 AND NOT EXISTS(SELECT 1 FROM workforce_station_shift_transitions p WHERE p.center_id=NEW.center_id AND p.shift_template_id=NEW.shift_template_id AND p.work_date=NEW.work_date AND p.version=1 AND p.config_version=NEW.config_version AND p.occurred_at<=NEW.occurred_at));
 SELECT RAISE(ABORT,'STATION_CHECKS_INVALID') WHERE NOT EXISTS(
  SELECT 1 FROM workforce_station_shift_checklist_revisions c WHERE c.shift_template_id=NEW.shift_template_id AND c.version=NEW.config_version
   AND json_array_length(NEW.checks_json)=(SELECT COUNT(*) FROM json_each(c.items_json) j WHERE json_extract(j.value,'$.phase')=NEW.phase)
   AND NOT EXISTS(SELECT 1 FROM json_each(c.items_json) j WHERE json_extract(j.value,'$.phase')=NEW.phase AND NOT EXISTS(
    SELECT 1 FROM json_each(NEW.checks_json) k WHERE json_extract(k.value,'$.itemId')=json_extract(j.value,'$.id')
      AND json_extract(k.value,'$.label')=json_extract(j.value,'$.label') AND json_extract(k.value,'$.kind')=json_extract(j.value,'$.kind')
      AND json_extract(k.value,'$.status')='SATISFIED' AND (json_extract(j.value,'$.kind')='ATTESTATION'
       OR (json_type(k.value,'$.total')='integer' AND json_type(k.value,'$.satisfied')='integer' AND json_extract(k.value,'$.total')>=0 AND json_extract(k.value,'$.satisfied')=json_extract(k.value,'$.total')))))
 );
 SELECT RAISE(ABORT,'STATION_AUDIT_REQUIRED') WHERE NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id
  AND e.actor_type='user' AND e.actor_id=NEW.actor_user_id AND e.subject_type='station_shift_transition' AND e.subject_id=NEW.id
  AND e.occurred_at=NEW.occurred_at AND e.outcome='succeeded' AND e.action=CASE NEW.phase WHEN 'OPEN' THEN 'WORKFORCE_STATION_SHIFT_OPENED' ELSE 'WORKFORCE_STATION_SHIFT_CLOSED' END);
END;
CREATE TRIGGER workforce_station_shift_transition_no_update BEFORE UPDATE ON workforce_station_shift_transitions BEGIN SELECT RAISE(ABORT,'STATION_TRANSITION_IMMUTABLE'); END;
CREATE TRIGGER workforce_station_shift_transition_no_delete BEFORE DELETE ON workforce_station_shift_transitions BEGIN SELECT RAISE(ABORT,'STATION_TRANSITION_IMMUTABLE'); END;

-- PAP-3177: explicit off-roster acceptance, never a checkout or a visit edit.
CREATE TABLE workforce_station_visit_receipts (
 visit_id TEXT PRIMARY KEY NOT NULL REFERENCES student_visits(id),
 visit_version INTEGER NOT NULL CHECK(visit_version>=1),
 center_id TEXT NOT NULL REFERENCES centers(id),
 work_date TEXT NOT NULL,
 shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id),
 session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id),
 reason TEXT NOT NULL CHECK(reason IN ('EXTRA_SESSION','MAKEUP_SESSION','TRIAL_SESSION')),
 accepted_at TEXT NOT NULL,
 audit_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id)
);
CREATE INDEX station_visit_by_center ON workforce_station_visit_receipts(center_id,work_date);
CREATE TRIGGER station_visit_immutable_update BEFORE UPDATE ON workforce_station_visit_receipts BEGIN
 SELECT RAISE(ABORT,'STATION_RECEIPT_IMMUTABLE');
END;
CREATE TRIGGER station_visit_immutable_delete BEFORE DELETE ON workforce_station_visit_receipts BEGIN
 SELECT RAISE(ABORT,'STATION_RECEIPT_IMMUTABLE');
END;
CREATE TRIGGER station_visit_validate BEFORE INSERT ON workforce_station_visit_receipts BEGIN
 SELECT RAISE(ABORT,'STATION_VISIT_INVALID') WHERE NOT EXISTS(
 SELECT 1 FROM student_visits v JOIN audit_events e ON e.id=NEW.audit_id
 WHERE v.id=NEW.visit_id AND v.version=NEW.visit_version AND v.center_id=NEW.center_id
 AND v.checked_out_at IS NULL AND v.source_registration_id IS NULL AND v.checked_in_at<=NEW.accepted_at
 AND e.actor_type='user' AND e.actor_id=NEW.actor_user_id AND e.action='WORKFORCE_STATION_VISIT_ACCEPTED'
 AND e.subject_id=NEW.visit_id AND e.outcome='succeeded' AND e.occurred_at=NEW.accepted_at)
 OR (SELECT MAX(version) FROM workforce_station_shift_transitions WHERE center_id=NEW.center_id AND work_date=NEW.work_date AND shift_template_id=NEW.shift_template_id) IS NOT 1;
END;
