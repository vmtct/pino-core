-- PAP-1351 Subscription consumption. Isolated rehearsal, outside the migration runner.
-- Missing commercial evidence must stay unknown. Never reconstruct from service units.
ALTER TABLE subscriptions ADD COLUMN purchased_sessions INTEGER
 CHECK (purchased_sessions IS NULL OR
        (typeof(purchased_sessions)='integer' AND purchased_sessions > 0));
ALTER TABLE learning_path_diaries ADD COLUMN subscription_id TEXT
 REFERENCES subscriptions(id) ON DELETE RESTRICT;

CREATE INDEX idx_diary_subscription_status ON learning_path_diaries(subscription_id,status);
CREATE INDEX idx_subscription_diary_candidates
 ON subscriptions(student_profile_id,path_program_id,contractual_ends_on,service_starts_on)
 WHERE lifecycle='ACTIVE' AND purchased_sessions IS NOT NULL;

-- Internal aggregate. Callers still authorize the sale Center before querying by ID.
CREATE VIEW subscription_diary_usage AS
 SELECT id,center_id,purchased_sessions,consumed_sessions,
        purchased_sessions-consumed_sessions AS remaining_sessions,
        consumed_sessions>purchased_sessions AS overage
 FROM (
   SELECT s.id,s.center_id,s.purchased_sessions,
          (SELECT count(*) FROM learning_path_diaries d
           WHERE d.subscription_id=s.id AND d.status IN ('REGISTERED','CLOSED')) AS consumed_sessions
   FROM subscriptions s
 );

-- The insert and choice share one SQLite writer transaction, including in a batch.
-- Use the canonical occurrence date. No lookup against class, enrollment or sale Center.
CREATE TRIGGER diary_allocate_subscription AFTER INSERT ON learning_path_diaries
 WHEN NEW.subscription_id IS NULL AND NEW.status='REGISTERED'
 BEGIN
   UPDATE learning_path_diaries SET subscription_id=(
     SELECT s.id FROM subscriptions s
     WHERE s.student_profile_id=NEW.student_id AND s.path_program_id=NEW.path_key
       AND s.lifecycle='ACTIVE' AND s.purchased_sessions IS NOT NULL
       AND length(NEW.teaching_context_key)>11
       AND substr(NEW.teaching_context_key,-11,1)=':'
       AND date(substr(NEW.teaching_context_key,-10),'+0 days')=substr(NEW.teaching_context_key,-10)
       AND substr(NEW.teaching_context_key,-10) BETWEEN s.service_starts_on AND s.contractual_ends_on
     ORDER BY (SELECT count(*) FROM learning_path_diaries d
               WHERE d.subscription_id=s.id AND d.status IN ('REGISTERED','CLOSED')) >= s.purchased_sessions,
              s.contractual_ends_on,s.created_at,s.id
     LIMIT 1
   ) WHERE id=NEW.id;
 END;
