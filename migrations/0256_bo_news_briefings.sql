-- PAP-3165: Lean BO 'Bản tin' (News) <-> Pi3 POM briefings and per-block responses.
-- Additive only; does not modify workforce, attendance, opening-evidence, or academic tables.

CREATE TABLE bo_news_briefings (
  id TEXT PRIMARY KEY CHECK(length(id) = 36),
  center_id TEXT NOT NULL REFERENCES centers(id),
  report_date TEXT NOT NULL CHECK(length(report_date) = 10),
  code TEXT NOT NULL CHECK(length(code) BETWEEN 3 AND 64),
  source_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CLOSED')),
  template_version TEXT NOT NULL DEFAULT 'news-md-v1',
  blocks_json TEXT NOT NULL CHECK(length(blocks_json) >= 2),
  created_by TEXT NOT NULL REFERENCES access_users(id),
  updated_by TEXT NOT NULL REFERENCES access_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(center_id, report_date)
);

CREATE INDEX bo_news_briefings_date_idx
  ON bo_news_briefings(report_date DESC, center_id);

CREATE INDEX bo_news_briefings_status_date_idx
  ON bo_news_briefings(status, report_date DESC, center_id);

CREATE TABLE bo_news_responses (
  id TEXT PRIMARY KEY CHECK(length(id) = 36),
  briefing_id TEXT NOT NULL REFERENCES bo_news_briefings(id),
  center_id TEXT NOT NULL REFERENCES centers(id),
  block_id TEXT NOT NULL CHECK(length(block_id) BETWEEN 1 AND 64),
  priority TEXT NOT NULL CHECK(priority IN ('P0', 'P1', 'P2', 'P3')),
  author_user_id TEXT NOT NULL REFERENCES access_users(id),
  author_role TEXT NOT NULL CHECK(author_role IN ('MANAGER', 'FOUNDER')),
  category TEXT CHECK(
    category IS NULL OR category IN (
      'Đã khắc phục',
      'Ngoại lệ hợp lệ',
      'Lỗi hệ thống',
      'Không áp dụng',
      'Xác nhận vi phạm',
      'Chờ xác minh'
    )
  ),
  decision TEXT CHECK(
    decision IS NULL OR decision IN ('Chấp thuận', 'Bổ sung', 'Theo dõi')
  ),
  body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 4000),
  evidence_url TEXT CHECK(evidence_url IS NULL OR length(evidence_url) <= 1024),
  created_at TEXT NOT NULL
);

CREATE INDEX bo_news_responses_briefing_block_idx
  ON bo_news_responses(briefing_id, block_id, created_at ASC);

CREATE INDEX bo_news_responses_center_priority_idx
  ON bo_news_responses(center_id, priority, created_at DESC);

CREATE TRIGGER bo_news_responses_no_update
BEFORE UPDATE ON bo_news_responses
BEGIN
  SELECT RAISE(ABORT, 'BO_NEWS_RESPONSES_APPEND_ONLY');
END;

CREATE TRIGGER bo_news_responses_no_delete
BEFORE DELETE ON bo_news_responses
BEGIN
  SELECT RAISE(ABORT, 'BO_NEWS_RESPONSES_APPEND_ONLY');
END;
