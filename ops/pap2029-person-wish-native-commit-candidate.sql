-- Local composition only, after historical pity and native outcome schema. No runtime mount.
DROP TRIGGER candidate_person_wish_pity_admit;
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
 SELECT 1 FROM pinoria_pls_wish_reversal_commits r WHERE r.debit_id=s.debit_id)))) AND NOT EXISTS(
 SELECT 1 FROM candidate_person_pls_events e
 JOIN candidate_person_wish_native_settlements s ON s.event_id=e.id
 JOIN candidate_person_wish_native_outcomes first ON first.event_id=e.id AND first.ordinal=1
 JOIN candidate_person_wish_native_outcomes last ON last.event_id=e.id AND last.ordinal=s.draw_count
 WHERE NEW.action='DRAW' AND e.source_kind='WISH_DRAW' AND e.id=NEW.event_id
 AND e.person_id=NEW.person_id AND e.center_id=NEW.center_id AND s.family_id=NEW.family_id
 AND s.draw_count=(SELECT COUNT(*) FROM candidate_person_wish_native_outcomes WHERE event_id=e.id)
 AND first.before4=NEW.before4 AND first.before5=NEW.before5 AND first.before_featured=NEW.before_featured
 AND last.after4=NEW.after4 AND last.after5=NEW.after5 AND last.after_featured=NEW.after_featured);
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

CREATE TABLE candidate_person_wish_native_commits (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_wish_native_settlements(event_id),
 audit_id TEXT UNIQUE NOT NULL REFERENCES audit_events(id),
 request_id TEXT NOT NULL,
 environment TEXT NOT NULL
);
CREATE TRIGGER candidate_person_wish_native_commit_admit BEFORE INSERT ON candidate_person_wish_native_commits BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_COMMIT_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_commits WHERE event_id=NEW.event_id OR audit_id=NEW.audit_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_COMMIT_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s
 JOIN candidate_person_pls_events e ON e.id=s.event_id
 JOIN candidate_person_wish_draw_presence presence ON presence.event_id=e.id
 JOIN pinoria_selfs self ON self.id=s.self_id AND self.person_id=e.person_id AND self.status='ACTIVE'
 JOIN candidate_person_wish_pity_transitions p ON p.event_id=e.id AND p.action='DRAW'
 JOIN candidate_person_wish_native_outcomes first ON first.event_id=e.id AND first.ordinal=1
 JOIN candidate_person_wish_native_outcomes last ON last.event_id=e.id AND last.ordinal=s.draw_count
 JOIN candidate_person_pls_balances b ON b.person_id=e.person_id
 JOIN audit_events a ON a.id=NEW.audit_id
 WHERE e.id=NEW.event_id AND e.source_kind='WISH_DRAW' AND e.source_id=e.id
 AND self.version=s.expected_self_version+1 AND self.updated_at=s.created_at
 AND b.balance=s.balance_after
 AND p.person_id=e.person_id AND p.center_id=e.center_id AND p.family_id=s.family_id
 AND p.revision=(SELECT MAX(revision) FROM candidate_person_wish_pity_transitions WHERE person_id=e.person_id AND center_id=e.center_id AND family_id=s.family_id)
 AND first.before4=p.before4 AND first.before5=p.before5 AND first.before_featured=p.before_featured
 AND last.after4=p.after4 AND last.after5=p.after5 AND last.after_featured=p.after_featured
 AND s.draw_count=(SELECT COUNT(*) FROM candidate_person_wish_native_outcomes WHERE event_id=e.id)
 AND a.request_id=NEW.request_id AND a.environment=NEW.environment AND a.actor_type='user' AND a.actor_id=e.actor_ref
 AND a.action='PINORIA_PLS_WISH_DRAW' AND a.subject_type='person_pls_event' AND a.subject_id=e.id
 AND a.outcome='succeeded' AND a.occurred_at=e.occurred_at AND a.schema_version=1
 AND json_extract(a.payload_json,'$.personId')=e.person_id
 AND json_extract(a.payload_json,'$.centerId')=e.center_id
 AND json_extract(a.payload_json,'$.selfId')=s.self_id
 AND json_extract(a.payload_json,'$.policyRevisionId')=s.policy_revision_id
 AND json_extract(a.payload_json,'$.bannerRevisionId')=s.banner_revision_id
 AND json_extract(a.payload_json,'$.count')=s.draw_count
 AND json_extract(a.payload_json,'$.debit')=-e.delta
 AND json_extract(a.payload_json,'$.sourceType')=presence.source_type
 AND json_extract(a.payload_json,'$.sourceId')=presence.source_id
 AND json_extract(a.payload_json,'$.supportSessionId') IS NULL);
 SELECT RAISE(ABORT,'WISH_NATIVE_COMMIT_ORPHAN_GRANT') WHERE EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership_events g WHERE g.request_id=NEW.event_id AND g.action='GRANT' AND g.provenance='WISH_DRAW'
 AND NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_outcomes o WHERE o.event_id=NEW.event_id AND o.grant_event_id=g.id));
END;
CREATE TRIGGER candidate_person_wish_native_commit_no_update BEFORE UPDATE ON candidate_person_wish_native_commits
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_COMMIT_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_commit_no_delete BEFORE DELETE ON candidate_person_wish_native_commits
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_COMMIT_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_outcome_closed BEFORE INSERT ON candidate_person_wish_native_outcomes
 WHEN EXISTS(SELECT 1 FROM candidate_person_wish_native_commits WHERE event_id=NEW.event_id)
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_CLOSED'); END;
