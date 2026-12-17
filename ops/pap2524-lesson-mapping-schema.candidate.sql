-- PAP-2524 SOURCE-ONLY schema candidate. Not numbered or admitted into the live migration queue.
-- Single row per canonical Mission. This is distinct private lesson metadata, not supplemental URL.
CREATE TABLE learning_mission_lesson_sources (
 mission_id TEXT PRIMARY KEY REFERENCES learning_missions(id) ON DELETE RESTRICT,
 notion_page_id TEXT NULL,
 version INTEGER NOT NULL CHECK(version>=1),
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id),
 CHECK(notion_page_id IS NULL OR length(notion_page_id)=36)
);
