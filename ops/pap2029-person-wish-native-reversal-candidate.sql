DROP TRIGGER candidate_person_wish_pity_admit;
-- PAP-2029 isolated native reversal proof. All statements must share one D1 batch.
CREATE TABLE candidate_person_wish_native_reversals (
 draw_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_wish_native_commits(event_id),
 refund_id TEXT UNIQUE NOT NULL,
 expected_self_version INTEGER NOT NULL CHECK(typeof(expected_self_version)='integer' AND expected_self_version BETWEEN 1 AND 9007199254740990),
 expected_pity_revision INTEGER NOT NULL CHECK(typeof(expected_pity_revision)='integer' AND expected_pity_revision BETWEEN 1 AND 9007199254740990),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000 AND reason=trim(reason)),
 balance_before INTEGER NOT NULL CHECK(typeof(balance_before)='integer' AND balance_before BETWEEN -9007199254740991 AND 9007199254740991),
 created_at TEXT NOT NULL
);
CREATE TRIGGER candidate_person_wish_native_reverse_admit BEFORE INSERT ON candidate_person_wish_native_reversals BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversals WHERE draw_id=NEW.draw_id OR refund_id=NEW.refund_id)
 OR EXISTS(SELECT 1 FROM candidate_person_pls_events WHERE id=NEW.refund_id OR reversal_of=NEW.draw_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_SCOPE') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_commits c JOIN candidate_person_wish_native_settlements s ON s.event_id=c.event_id
 JOIN candidate_person_pls_events e ON e.id=s.event_id
 JOIN pinoria_selfs a ON a.id=s.self_id AND a.person_id=e.person_id AND a.status='ACTIVE'
 JOIN centers ce ON ce.id=e.center_id AND ce.status='active'
 JOIN access_users u ON u.id=NEW.actor_id AND u.status='active'
 JOIN candidate_person_pls_balances b ON b.person_id=e.person_id
 WHERE c.event_id=NEW.draw_id AND e.source_kind='WISH_DRAW' AND a.version=NEW.expected_self_version
 AND b.balance=NEW.balance_before AND NEW.created_at>=s.created_at);
 -- Match the current BO admission scope, not the source's open/closed state.
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_SOURCE_CHANGED') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_pls_events e JOIN candidate_person_wish_draw_presence x ON x.event_id=e.id
 WHERE e.id=NEW.draw_id AND ((x.source_type='STUDENT_VISIT' AND EXISTS(
 SELECT 1 FROM student_visits v JOIN student_profile_identity_view st ON st.id=v.student_profile_id AND st.person_id=e.person_id AND st.status='ACTIVE'
 JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=e.center_id
 WHERE v.id=x.source_id AND v.center_id=e.center_id AND (SELECT count(*) FROM student_profile_identity_view WHERE id=st.id)=1))
 OR (x.source_type='TIMEKEEPING_SESSION' AND EXISTS(
 SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
 JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active'
 WHERE t.id=x.source_id AND t.center_id=e.center_id))));
 -- These three canonical BO permissions accept GLOBAL or exact CENTER only.
 -- Protected Founder grants are synthesized by AccessRepository, not stored per key.
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_ACL_CHANGED') WHERE EXISTS(
 SELECT 1 FROM json_each('["team.bo.access","pinoria.wish_event.view","pinoria.wish_event.invalidate"]') k
 WHERE NOT EXISTS(
 SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id AND r.status='active'
 LEFT JOIN access_role_permissions rp ON rp.role_id=r.id LEFT JOIN access_permissions p ON p.id=rp.permission_id
 JOIN candidate_person_pls_events e ON e.id=NEW.draw_id
 WHERE a.user_id=NEW.actor_id AND a.status='active'
 AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
 AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=e.center_id))
 AND ((r.role_key='founder' AND r.role_type='system') OR p.permission_key=k.value)));
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_PITY_DEPENDENCY') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_pity_transitions p WHERE p.event_id=NEW.draw_id AND p.action='DRAW'
 AND p.revision=NEW.expected_pity_revision AND p.revision=(SELECT MAX(h.revision)
 FROM candidate_person_wish_pity_transitions h WHERE h.person_id=p.person_id AND h.center_id=p.center_id AND h.family_id=p.family_id));
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_OWNERSHIP_DEPENDENCY') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id
 WHERE s.event_id=NEW.draw_id AND o.duplicate=0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership_events g JOIN pinoria_self_item_ownership a ON a.self_id=g.self_id AND a.item_id=g.item_id AND a.revision=g.revision
 WHERE g.id=o.grant_event_id AND g.self_id=s.self_id AND g.item_id=o.item_id AND g.action='GRANT' AND g.provenance='WISH_DRAW'
 AND a.status='ACTIVE' AND a.provenance='WISH_DRAW' AND g.revision<9007199254740991));
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_LOADOUT_DEPENDENCY') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id
 WHERE s.event_id=NEW.draw_id AND o.duplicate=0 AND (
 EXISTS(SELECT 1 FROM pinoria_self_loadout_slots l WHERE l.self_id=s.self_id AND l.item_id=o.item_id)
 OR EXISTS(SELECT 1 FROM pinoria_self_active_sets a JOIN json_each(a.members_json) m WHERE a.self_id=s.self_id AND json_extract(m.value,'$.itemId')=o.item_id)));
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_LATER_OUTCOME') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id
 WHERE s.event_id=NEW.draw_id AND o.duplicate=0 AND (
 EXISTS(SELECT 1 FROM candidate_person_wish_native_settlements l JOIN candidate_person_wish_native_commits c ON c.event_id=l.event_id
 JOIN candidate_person_wish_native_outcomes x ON x.event_id=l.event_id AND x.item_id=o.item_id
 WHERE l.self_id=s.self_id AND l.expected_self_version>s.expected_self_version
 AND NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_reversal_commits r WHERE r.draw_id=l.event_id))
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_settlements l JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=l.debit_id
 JOIN pinoria_pls_wish_outcomes x ON x.debit_id=l.debit_id AND x.item_id=o.item_id
 WHERE l.self_id=s.self_id AND l.expected_self_version>s.expected_self_version
 AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits r WHERE r.debit_id=l.debit_id))));
END;
CREATE TABLE candidate_person_wish_native_reversal_commits (
 draw_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_wish_native_reversals(draw_id),
 refund_id TEXT UNIQUE NOT NULL REFERENCES candidate_person_pls_events(id),
 audit_id TEXT UNIQUE NOT NULL REFERENCES audit_events(id),
 request_id TEXT NOT NULL,
 environment TEXT NOT NULL
);
CREATE TRIGGER candidate_person_wish_native_reverse_commit_admit BEFORE INSERT ON candidate_person_wish_native_reversal_commits BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_COMMIT_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversal_commits WHERE draw_id=NEW.draw_id OR refund_id=NEW.refund_id OR audit_id=NEW.audit_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversals r JOIN candidate_person_wish_native_settlements s ON s.event_id=r.draw_id
 JOIN candidate_person_pls_events d ON d.id=r.draw_id
 JOIN candidate_person_pls_events f ON f.id=r.refund_id AND f.reversal_of=d.id AND f.source_kind='WISH_REFUND'
 JOIN pinoria_selfs a ON a.id=s.self_id AND a.person_id=d.person_id AND a.status='ACTIVE'
 JOIN candidate_person_wish_pity_transitions p ON p.event_id=f.id AND p.action='REVERSE'
 JOIN candidate_person_pls_balances b ON b.person_id=d.person_id
 JOIN audit_events au ON au.id=NEW.audit_id
 WHERE r.draw_id=NEW.draw_id AND f.id=NEW.refund_id AND f.person_id=d.person_id AND f.center_id=d.center_id
 AND f.source_id=d.id AND f.actor_ref=r.actor_id AND f.delta=-d.delta AND f.occurred_at=r.created_at
 AND b.balance=r.balance_before+f.delta AND a.version=r.expected_self_version+1 AND a.updated_at=r.created_at
 AND p.person_id=d.person_id AND p.center_id=d.center_id AND p.family_id=s.family_id AND p.revision=r.expected_pity_revision+1
 AND p.revision=(SELECT MAX(h.revision) FROM candidate_person_wish_pity_transitions h WHERE h.person_id=p.person_id AND h.center_id=p.center_id AND h.family_id=p.family_id)
 AND au.request_id=NEW.request_id AND au.environment=NEW.environment AND au.actor_type='user' AND au.actor_id=r.actor_id
 AND au.action='PINORIA_PLS_WISH_REVERSE' AND au.subject_type='person_pls_event' AND au.subject_id=f.id
 AND au.outcome='succeeded' AND au.occurred_at=r.created_at AND au.schema_version=1
 AND json_extract(au.payload_json,'$.drawId')=d.id AND json_extract(au.payload_json,'$.personId')=d.person_id
 AND json_extract(au.payload_json,'$.centerId')=d.center_id AND json_extract(au.payload_json,'$.selfId')=s.self_id
 AND json_extract(au.payload_json,'$.refund')=f.delta AND json_extract(au.payload_json,'$.reason')=r.reason
 AND json_extract(au.payload_json,'$.supportSessionId') IS NULL);
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_GRANT_INCOMPLETE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversals r JOIN candidate_person_wish_native_settlements s ON s.event_id=r.draw_id
 JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id
 WHERE r.draw_id=NEW.draw_id AND o.duplicate=0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership a JOIN pinoria_self_item_ownership_events e ON e.self_id=a.self_id AND e.item_id=a.item_id AND e.revision=a.revision
 WHERE a.self_id=s.self_id AND a.item_id=o.item_id AND a.status='REVOKED' AND a.provenance='WISH_DRAW'
 AND a.revision=g.revision+1 AND a.revoked_at=r.created_at AND a.last_actor_user_id=r.actor_id AND a.last_reason=r.reason
 AND e.action='REVOKE' AND e.provenance='WISH_DRAW' AND e.actor_user_id=r.actor_id AND e.reason=r.reason
 AND e.request_id=r.refund_id AND e.created_at=r.created_at));
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_ORPHAN_REVOKE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversals r JOIN pinoria_self_item_ownership_events e ON e.request_id=r.refund_id
 WHERE r.draw_id=NEW.draw_id AND e.action='REVOKE' AND e.provenance='WISH_DRAW'
 AND NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_settlements s JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id
 JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id
 WHERE s.event_id=r.draw_id AND o.duplicate=0 AND s.self_id=e.self_id AND o.item_id=e.item_id AND g.revision+1=e.revision));
END;
CREATE TRIGGER candidate_person_wish_native_reverse_no_update BEFORE UPDATE ON candidate_person_wish_native_reversals BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_reverse_no_delete BEFORE DELETE ON candidate_person_wish_native_reversals BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_reverse_commit_no_update BEFORE UPDATE ON candidate_person_wish_native_reversal_commits BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_reverse_commit_no_delete BEFORE DELETE ON candidate_person_wish_native_reversal_commits BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_IMMUTABLE'); END;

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
 AND last.after4=NEW.after4 AND last.after5=NEW.after5 AND last.after_featured=NEW.after_featured) AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversals r JOIN candidate_person_pls_events f ON f.id=r.refund_id
 JOIN candidate_person_wish_native_settlements s ON s.event_id=r.draw_id
 JOIN candidate_person_wish_pity_transitions p ON p.event_id=r.draw_id AND p.action='DRAW'
 WHERE NEW.action='REVERSE' AND f.id=NEW.event_id AND f.source_kind='WISH_REFUND' AND f.reversal_of=r.draw_id
 AND f.person_id=NEW.person_id AND f.center_id=NEW.center_id AND s.family_id=NEW.family_id
 AND p.revision=r.expected_pity_revision AND p.after4=NEW.before4 AND p.after5=NEW.before5 AND p.after_featured=NEW.before_featured
 AND p.before4=NEW.after4 AND p.before5=NEW.after5 AND p.before_featured=NEW.after_featured);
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
