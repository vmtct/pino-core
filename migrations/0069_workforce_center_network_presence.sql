CREATE TABLE workforce_center_network_anchors (
  center_id TEXT PRIMARY KEY NOT NULL,
  observed_public_ip TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','REVOKED')),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (center_id) REFERENCES centers(id)
);

CREATE INDEX idx_workforce_center_network_anchor_status
  ON workforce_center_network_anchors(status, observed_at);