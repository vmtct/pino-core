-- Requests are evidence only. Manager corrections remain separate.
CREATE TABLE workforce_time_review_requests (
 id TEXT PRIMARY KEY NOT NULL,
 session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id),
 requested_by TEXT NOT NULL REFERENCES access_users(id),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
 created_at TEXT NOT NULL,
 UNIQUE(session_id,requested_by,reason)
);
