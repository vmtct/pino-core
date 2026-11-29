-- PAP-2448 / PLT-ACCESS: unnumbered local schema rehearsal only; NOT a migration.
-- Server composition must independently authenticate Founder and re-read exact canonical target authority.
CREATE TABLE access_person_view_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  target_person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  target_actor_id TEXT NOT NULL CHECK(length(target_actor_id)=36 AND lower(target_actor_id)=target_actor_id AND substr(target_actor_id,15,1)='7'),
  target_actor_kind TEXT NOT NULL CHECK(target_actor_kind IN ('STAFF','MANAGER','STUDENT','PARENT','GUEST')),
  target_access_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  surface TEXT NOT NULL CHECK(surface IN ('TOS','BO','PINER')),
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  program TEXT CHECK(program IN ('AFTERSCHOOL','MYTIME')),
  student_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  read_kind TEXT NOT NULL CHECK(read_kind IN ('TOS_SELF_PROFILE','BO_CENTER_STAFF_DIRECTORY','PINER_PRIVATE_PORTFOLIO')),
  read_person_id TEXT REFERENCES persons(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
  step_up_ref TEXT NOT NULL UNIQUE,
  launch_digest TEXT NOT NULL UNIQUE CHECK(length(launch_digest)=64 AND launch_digest NOT GLOB '*[^0-9a-f]*'),
  session_digest TEXT UNIQUE CHECK(session_digest IS NULL OR (length(session_digest)=64 AND session_digest NOT GLOB '*[^0-9a-f]*' AND session_digest<>launch_digest)),
  issued_at TEXT NOT NULL CHECK(issued_at IS strftime('%Y-%m-%dT%H:%M:%fZ',issued_at)),
  expires_at TEXT NOT NULL CHECK(expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ',issued_at,'+15 minutes')),
  state TEXT NOT NULL CHECK(state IN ('PENDING_LAUNCH','ACTIVE','REVOKED')),
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 3),
  activated_at TEXT CHECK(activated_at IS NULL OR (activated_at IS strftime('%Y-%m-%dT%H:%M:%fZ',activated_at) AND activated_at>=issued_at AND activated_at<expires_at)),
  revoked_at TEXT CHECK(revoked_at IS NULL OR (revoked_at IS strftime('%Y-%m-%dT%H:%M:%fZ',revoked_at) AND revoked_at>=coalesce(activated_at,issued_at))),
  transition_at TEXT NOT NULL CHECK(transition_at IS strftime('%Y-%m-%dT%H:%M:%fZ',transition_at)),
  audit_id TEXT NOT NULL CHECK(length(audit_id)=36),
  request_id TEXT NOT NULL CHECK(length(request_id)=36),
  environment TEXT NOT NULL CHECK(environment IN ('development','staging','production')),
  CHECK(target_access_user_id IS NULL OR target_access_user_id<>actor_user_id),
  CHECK(
    (surface='TOS' AND target_actor_kind='STAFF' AND target_access_user_id IS NOT NULL AND center_id IS NULL AND program IS NULL AND student_id IS NULL AND read_kind='TOS_SELF_PROFILE' AND read_person_id IS NULL)
    OR (surface='BO' AND target_actor_kind='MANAGER' AND target_access_user_id IS NOT NULL AND center_id IS NOT NULL AND program IS NULL AND student_id IS NULL AND read_kind='BO_CENTER_STAFF_DIRECTORY' AND read_person_id IS NULL)
    OR (surface='PINER' AND center_id IS NULL AND read_kind='PINER_PRIVATE_PORTFOLIO' AND read_person_id IS NOT NULL AND (
      (program IS 'AFTERSCHOOL' AND target_actor_kind IN ('STUDENT','PARENT') AND student_id IS NOT NULL AND (target_actor_kind='PARENT' OR (target_actor_id=student_id AND read_person_id=target_person_id)))
      OR (program IS 'MYTIME' AND target_actor_kind IN ('GUEST','PARENT') AND student_id IS NULL AND read_person_id=target_person_id)
    ))
  ),
  CHECK(
    (state='PENDING_LAUNCH' AND version=1 AND activated_at IS NULL AND revoked_at IS NULL AND session_digest IS NULL AND transition_at=issued_at)
    OR (state='ACTIVE' AND version=2 AND activated_at IS NOT NULL AND revoked_at IS NULL AND session_digest IS NOT NULL AND transition_at=activated_at)
    OR (state='REVOKED' AND revoked_at IS NOT NULL AND transition_at=revoked_at AND (
      (version=2 AND activated_at IS NULL AND session_digest IS NULL) OR (version=3 AND activated_at IS NOT NULL AND session_digest IS NOT NULL)
    ))
  )
);

CREATE TRIGGER access_person_view_insert_guard BEFORE INSERT ON access_person_view_sessions
BEGIN
  -- Explicit guards are independent of the caller's SQLite conflict policy.
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM access_person_view_sessions s WHERE s.id=NEW.id OR s.step_up_ref=NEW.step_up_ref
      OR s.launch_digest=NEW.launch_digest OR s.session_digest=NEW.launch_digest
  ) THEN RAISE(ABORT,'PERSON_VIEW_UNIQUE_SESSION') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM audit_events a WHERE a.id=NEW.audit_id)
    THEN RAISE(ABORT,'PERSON_VIEW_UNIQUE_AUDIT') END;
  SELECT CASE WHEN NEW.state<>'PENDING_LAUNCH' OR NOT EXISTS (
    SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active'
  ) OR NOT EXISTS (
    SELECT 1 FROM audit_events a WHERE a.actor_type='user' AND a.actor_id=NEW.actor_user_id
      AND a.subject_type='access_user' AND a.subject_id=NEW.actor_user_id
      AND a.action='ACCESS_STAFF_PASSWORD_REVERIFIED' AND a.outcome='succeeded' AND a.environment=NEW.environment
      AND json_extract(a.payload_json,'$.proofRef')=NEW.step_up_ref
      AND json_extract(a.payload_json,'$.verifiedAt')=a.occurred_at
      AND a.occurred_at IS strftime('%Y-%m-%dT%H:%M:%fZ',a.occurred_at)
      AND a.occurred_at BETWEEN strftime('%Y-%m-%dT%H:%M:%fZ',NEW.issued_at,'-60 seconds') AND NEW.issued_at
  ) THEN RAISE(ABORT,'PERSON_VIEW_ISSUE_GUARD') END;
END;

CREATE TRIGGER access_person_view_update_guard BEFORE UPDATE ON access_person_view_sessions
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM audit_events a WHERE a.id=NEW.audit_id)
    THEN RAISE(ABORT,'PERSON_VIEW_UNIQUE_AUDIT') END;
  SELECT CASE WHEN NEW.session_digest IS NOT NULL AND EXISTS (
    SELECT 1 FROM access_person_view_sessions s WHERE s.id<>OLD.id
      AND (s.launch_digest=NEW.session_digest OR s.session_digest=NEW.session_digest)
  ) THEN RAISE(ABORT,'PERSON_VIEW_UNIQUE_DIGEST') END;
  SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.actor_user_id IS NOT OLD.actor_user_id
    OR NEW.target_person_id IS NOT OLD.target_person_id OR NEW.target_actor_id IS NOT OLD.target_actor_id
    OR NEW.target_actor_kind IS NOT OLD.target_actor_kind OR NEW.target_access_user_id IS NOT OLD.target_access_user_id
    OR NEW.surface IS NOT OLD.surface OR NEW.center_id IS NOT OLD.center_id OR NEW.program IS NOT OLD.program
    OR NEW.student_id IS NOT OLD.student_id OR NEW.read_kind IS NOT OLD.read_kind OR NEW.read_person_id IS NOT OLD.read_person_id
    OR NEW.reason IS NOT OLD.reason OR NEW.step_up_ref IS NOT OLD.step_up_ref OR NEW.launch_digest IS NOT OLD.launch_digest
    OR NEW.issued_at IS NOT OLD.issued_at OR NEW.expires_at IS NOT OLD.expires_at OR NEW.environment IS NOT OLD.environment
    OR NEW.version<>OLD.version+1 OR NEW.audit_id IS OLD.audit_id OR NEW.transition_at<OLD.transition_at
    OR NOT (
      (OLD.state='PENDING_LAUNCH' AND NEW.state='ACTIVE' AND NEW.transition_at<OLD.expires_at AND EXISTS (
        SELECT 1 FROM access_users u WHERE u.id=OLD.actor_user_id AND u.status='active'
      ))
      OR (OLD.state IN ('PENDING_LAUNCH','ACTIVE') AND NEW.state='REVOKED' AND NEW.activated_at IS OLD.activated_at AND NEW.session_digest IS OLD.session_digest)
    ) THEN RAISE(ABORT,'PERSON_VIEW_TRANSITION_GUARD') END;
END;

CREATE TRIGGER access_person_view_delete_guard BEFORE DELETE ON access_person_view_sessions
BEGIN SELECT RAISE(ABORT,'PERSON_VIEW_DELETE_FORBIDDEN'); END;

-- Each successful transition appends the canonical audit in the same SQL statement.
-- Audit payload omits reason, token/digest, credential or member data.
CREATE TRIGGER access_person_view_issue_audit AFTER INSERT ON access_person_view_sessions
BEGIN
  INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
  VALUES(NEW.audit_id,NEW.transition_at,NEW.request_id,'user',NEW.actor_user_id,'PERSON_VIEW_ISSUED','person_view_session',NEW.id,'succeeded',NEW.environment,
    json_object('targetPersonId',NEW.target_person_id,'targetActorId',NEW.target_actor_id,'surface',NEW.surface,'readKind',NEW.read_kind,'centerId',NEW.center_id,'program',NEW.program,'studentId',NEW.student_id,'readPersonId',NEW.read_person_id,'version',NEW.version),1);
END;
CREATE TRIGGER access_person_view_transition_audit AFTER UPDATE ON access_person_view_sessions
BEGIN
  INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
  VALUES(NEW.audit_id,NEW.transition_at,NEW.request_id,'user',NEW.actor_user_id,
    CASE NEW.state WHEN 'ACTIVE' THEN 'PERSON_VIEW_ACTIVATED' ELSE 'PERSON_VIEW_REVOKED' END,'person_view_session',NEW.id,'succeeded',NEW.environment,
    json_object('targetPersonId',NEW.target_person_id,'targetActorId',NEW.target_actor_id,'surface',NEW.surface,'readKind',NEW.read_kind,'centerId',NEW.center_id,'program',NEW.program,'studentId',NEW.student_id,'readPersonId',NEW.read_person_id,'version',NEW.version),1);
END;
