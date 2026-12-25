-- PAP-3002. Learning records do not confer qualifications or alter F0 assignments.
CREATE TABLE workforce_academy_progress (
 center_id TEXT NOT NULL REFERENCES centers(id),
 staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
 module_code TEXT NOT NULL,
 content_revision TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK (revision >= 1),
 state_json TEXT NOT NULL CHECK (json_valid(state_json)),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(center_id,staff_id,module_code,content_revision)
);
CREATE TABLE workforce_academy_feedback (
 center_id TEXT NOT NULL REFERENCES centers(id),
 staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
 request_id TEXT NOT NULL,
 module_code TEXT NOT NULL,
 content_revision TEXT NOT NULL,
 slide_id TEXT NOT NULL,
 message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 3000),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(center_id,staff_id,request_id)
);
CREATE INDEX workforce_academy_feedback_center_time ON workforce_academy_feedback(center_id,created_at);
