-- PAP-2029: local-only historical Person pity rehearsal. Not a migration or runtime writer.
-- Compose after the exact committed source and Person ledger event, never as a second live pity store.
CREATE TABLE candidate_person_wish_pity_transitions (
 person_id TEXT NOT NULL REFERENCES persons(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 family_id TEXT NOT NULL CHECK(length(trim(family_id))>0),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 9007199254740991),
 event_id TEXT NOT NULL UNIQUE REFERENCES candidate_person_pls_events(id),
 action TEXT NOT NULL CHECK(action IN ('DRAW','REVERSE')),
 before4 INTEGER NOT NULL CHECK(typeof(before4)='integer' AND before4 BETWEEN 0 AND 9007199254740991),
 before5 INTEGER NOT NULL CHECK(typeof(before5)='integer' AND before5 BETWEEN before4 AND 9007199254740991),
 before_featured INTEGER NOT NULL CHECK(before_featured IN (0,1)),
 after4 INTEGER NOT NULL CHECK(typeof(after4)='integer' AND after4 BETWEEN 0 AND 9007199254740991),
 after5 INTEGER NOT NULL CHECK(typeof(after5)='integer' AND after5 BETWEEN after4 AND 9007199254740991),
 after_featured INTEGER NOT NULL CHECK(after_featured IN (0,1)),
 PRIMARY KEY(person_id,center_id,family_id,revision)
);
CREATE TRIGGER candidate_person_wish_pity_admit BEFORE INSERT ON candidate_person_wish_pity_transitions BEGIN
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_pity_transitions p WHERE p.event_id=NEW.event_id OR
 (p.person_id=NEW.person_id AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id AND p.revision=NEW.revision));
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_SOURCE') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_pls_events e
 JOIN pinoria_pls_wish_settlements s ON s.debit_id=e.source_id
 JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=s.debit_id
 JOIN pinoria_pls_wish_pity_transitions t ON t.debit_id=s.debit_id AND t.action=NEW.action
 WHERE e.id=NEW.event_id AND e.person_id=NEW.person_id AND e.center_id=NEW.center_id
 AND s.center_id=NEW.center_id AND s.family_id=NEW.family_id
 AND t.student_profile_id=s.student_profile_id AND t.center_id=s.center_id AND t.family_id=s.family_id
 AND t.before4=NEW.before4 AND t.before5=NEW.before5 AND t.before_featured=NEW.before_featured
 AND t.after4=NEW.after4 AND t.after5=NEW.after5 AND t.after_featured=NEW.after_featured
 AND ((NEW.action='DRAW' AND e.source_kind='WISH_DRAW') OR
 (NEW.action='REVERSE' AND e.source_kind='WISH_REFUND' AND EXISTS(
 SELECT 1 FROM pinoria_pls_wish_reversal_commits r WHERE r.debit_id=s.debit_id))));
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_STALE') WHERE NEW.revision<>COALESCE((
 SELECT MAX(p.revision) FROM candidate_person_wish_pity_transitions p
 WHERE p.person_id=NEW.person_id AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id),0)+1;
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_STALE') WHERE NEW.revision=1
 AND (NEW.action<>'DRAW' OR NEW.before4<>0 OR NEW.before5<>0 OR NEW.before_featured<>0);
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_STALE') WHERE NEW.revision>1 AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_pity_transitions p WHERE p.person_id=NEW.person_id AND p.center_id=NEW.center_id
 AND p.family_id=NEW.family_id AND p.revision=NEW.revision-1
 AND p.after4=NEW.before4 AND p.after5=NEW.before5 AND p.after_featured=NEW.before_featured);
 SELECT RAISE(ABORT,'PERSON_WISH_PITY_REVERSAL_DEPENDENCY') WHERE NEW.action='REVERSE' AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_pity_transitions p JOIN candidate_person_pls_events e ON e.id=NEW.event_id
 WHERE p.person_id=NEW.person_id AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id
 AND p.revision=NEW.revision-1 AND p.action='DRAW' AND p.event_id=e.reversal_of
 AND p.before4=NEW.after4 AND p.before5=NEW.after5 AND p.before_featured=NEW.after_featured);
END;
CREATE TRIGGER candidate_person_wish_pity_no_update BEFORE UPDATE ON candidate_person_wish_pity_transitions
 BEGIN SELECT RAISE(ABORT,'PERSON_WISH_PITY_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_pity_no_delete BEFORE DELETE ON candidate_person_wish_pity_transitions
 BEGIN SELECT RAISE(ABORT,'PERSON_WISH_PITY_IMMUTABLE'); END;
