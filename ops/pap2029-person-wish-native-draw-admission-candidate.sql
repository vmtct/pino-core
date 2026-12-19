-- PAP-2029 local native draw admission rehearsal, not a migration or authorization.
-- Caller MUST include the exact debit, this provenance receipt and all settlement effects
-- in one D1AtomicWriter batch. No presence writes, alternative wallet or Guest fallback.
CREATE TABLE candidate_person_wish_draw_presence (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_pls_events(id),
 source_type TEXT NOT NULL CHECK(source_type IN ('STUDENT_VISIT','TIMEKEEPING_SESSION')),
 source_id TEXT NOT NULL,
 source_opened_at TEXT NOT NULL,
 student_visit_version INTEGER CHECK(student_visit_version IS NULL OR (typeof(student_visit_version)='integer' AND student_visit_version>0)),
 expected_balance_before INTEGER NOT NULL CHECK(typeof(expected_balance_before)='integer' AND expected_balance_before BETWEEN 0 AND 9007199254740991),
 CHECK((source_type='STUDENT_VISIT' AND student_visit_version IS NOT NULL) OR
       (source_type='TIMEKEEPING_SESSION' AND student_visit_version IS NULL))
);
CREATE TRIGGER candidate_person_wish_draw_presence_guard BEFORE INSERT ON candidate_person_wish_draw_presence BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_PRESENCE_DUPLICATE') WHERE EXISTS(
  SELECT 1 FROM candidate_person_wish_draw_presence WHERE event_id=NEW.event_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_BALANCE_STALE') WHERE NOT EXISTS(
  SELECT 1 FROM candidate_person_pls_events e JOIN candidate_person_pls_balances b ON b.person_id=e.person_id
  WHERE e.id=NEW.event_id AND e.source_kind='WISH_DRAW' AND e.delta<0
  AND b.balance=NEW.expected_balance_before+e.delta AND b.balance>=0);
 SELECT RAISE(ABORT,'WISH_NATIVE_PRESENCE_STALE') WHERE NOT EXISTS(
  SELECT 1 FROM candidate_person_pls_events e JOIN centers c ON c.id=e.center_id AND c.status='active'
  WHERE e.id=NEW.event_id AND (
   (NEW.source_type='STUDENT_VISIT' AND EXISTS(
    SELECT 1 FROM student_visits v
    JOIN student_profile_identity_view s ON s.id=v.student_profile_id AND s.person_id=e.person_id AND s.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=e.center_id
    WHERE v.id=NEW.source_id AND v.center_id=e.center_id AND v.checked_out_at IS NULL
    AND v.checked_in_at=NEW.source_opened_at AND v.version=NEW.student_visit_version
    AND (SELECT COUNT(*) FROM student_profile_identity_view WHERE id=s.id)=1))
   OR (NEW.source_type='TIMEKEEPING_SESSION' AND EXISTS(
    SELECT 1 FROM workforce_timekeeping_sessions t
    JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
    JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active'
    WHERE t.id=NEW.source_id AND t.center_id=e.center_id AND t.status='OPEN'
    AND t.check_out_at IS NULL AND t.check_in_at=NEW.source_opened_at))
  ));
END;
CREATE TRIGGER candidate_person_wish_draw_presence_no_update BEFORE UPDATE ON candidate_person_wish_draw_presence
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_PRESENCE_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_draw_presence_no_delete BEFORE DELETE ON candidate_person_wish_draw_presence
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_PRESENCE_IMMUTABLE'); END;
