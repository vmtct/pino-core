PRAGMA foreign_keys = ON;

CREATE TABLE tc_synthetic_leases (
  lease_key TEXT PRIMARY KEY NOT NULL CHECK (length(trim(lease_key)) BETWEEN 8 AND 128),
  namespace TEXT NOT NULL CHECK (namespace='TC-PROD-V1'),
  owner_run_id TEXT NOT NULL CHECK (length(trim(owner_run_id)) BETWEEN 8 AND 128),
  authorized_issue_number INTEGER NOT NULL CHECK (authorized_issue_number > 0),
  core_sha TEXT NOT NULL CHECK (length(core_sha)=40 AND core_sha=lower(core_sha)),
  team_sha TEXT NOT NULL CHECK (length(team_sha)=40 AND team_sha=lower(team_sha)),
  window_start TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','CLOSED','EXPIRED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE UNIQUE INDEX idx_tc_synthetic_one_active_namespace
  ON tc_synthetic_leases(namespace) WHERE status='ACTIVE';

CREATE TABLE tc_synthetic_resources (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  namespace TEXT NOT NULL CHECK (namespace='TC-PROD-V1'),
  resource_kind TEXT NOT NULL CHECK (length(trim(resource_kind)) BETWEEN 1 AND 80),
  resource_id TEXT NOT NULL CHECK (length(resource_id)=36 AND lower(resource_id)=resource_id AND substr(resource_id,15,1)='7'),
  origin_token TEXT NOT NULL UNIQUE CHECK (length(origin_token)=36 AND lower(origin_token)=origin_token AND substr(origin_token,15,1)='7'),
  lease_key TEXT NOT NULL REFERENCES tc_synthetic_leases(lease_key) ON DELETE RESTRICT,
  owner_run_id TEXT NOT NULL CHECK (length(trim(owner_run_id)) BETWEEN 8 AND 128),
  state TEXT NOT NULL CHECK (state IN ('CLAIMED','BASELINED','MUTATED','RECONCILE_REQUIRED','RESTORED')),
  baseline_hash TEXT CHECK (baseline_hash IS NULL OR (length(baseline_hash)=64 AND baseline_hash=lower(baseline_hash))),
  post_state_hash TEXT CHECK (post_state_hash IS NULL OR (length(post_state_hash)=64 AND post_state_hash=lower(post_state_hash))),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  restored_at TEXT
);

CREATE UNIQUE INDEX idx_tc_synthetic_one_live_resource_claim
  ON tc_synthetic_resources(namespace,resource_kind,resource_id)
  WHERE state!='RESTORED';

CREATE INDEX idx_tc_synthetic_resources_lease_state
  ON tc_synthetic_resources(lease_key,state);

CREATE TRIGGER tc_synthetic_lease_status_transition
BEFORE UPDATE OF status ON tc_synthetic_leases
WHEN NOT (
  NEW.status = OLD.status
  OR (OLD.status='ACTIVE' AND NEW.status IN ('CLOSED','EXPIRED'))
)
BEGIN
  SELECT RAISE(ABORT,'TC_SYNTHETIC_LEASE_INVALID_TRANSITION');
END;

CREATE TRIGGER tc_synthetic_lease_terminal_guard
BEFORE UPDATE OF status ON tc_synthetic_leases
WHEN OLD.status='ACTIVE' AND NEW.status IN ('CLOSED','EXPIRED')
  AND EXISTS (SELECT 1 FROM tc_synthetic_resources r WHERE r.lease_key=OLD.lease_key AND r.state!='RESTORED')
BEGIN
  SELECT RAISE(ABORT,'TC_SYNTHETIC_LEASE_UNRESTORED_RESOURCES');
END;

CREATE TRIGGER tc_synthetic_resource_insert_guard
BEFORE INSERT ON tc_synthetic_resources
WHEN NOT EXISTS (
  SELECT 1 FROM tc_synthetic_leases l
   WHERE l.lease_key=NEW.lease_key
     AND l.namespace=NEW.namespace
     AND l.owner_run_id=NEW.owner_run_id
     AND l.status='ACTIVE'
     AND l.expires_at=NEW.expires_at
)
BEGIN
  SELECT RAISE(ABORT,'TC_SYNTHETIC_RESOURCE_LEASE_NOT_ACTIVE');
END;

CREATE TRIGGER tc_synthetic_resource_owner_immutable
BEFORE UPDATE OF namespace,resource_kind,resource_id,origin_token,lease_key,owner_run_id,created_at ON tc_synthetic_resources
BEGIN
  SELECT RAISE(ABORT,'TC_SYNTHETIC_RESOURCE_OWNER_IMMUTABLE');
END;

CREATE TRIGGER tc_synthetic_resource_transition
BEFORE UPDATE OF state ON tc_synthetic_resources
WHEN NOT (
  NEW.state = OLD.state
  OR (OLD.state='CLAIMED' AND NEW.state IN ('BASELINED','RESTORED'))
  OR (OLD.state='BASELINED' AND NEW.state IN ('MUTATED','RESTORED'))
  OR (OLD.state='MUTATED' AND NEW.state IN ('RESTORED','RECONCILE_REQUIRED'))
  OR (OLD.state='RECONCILE_REQUIRED' AND NEW.state='RESTORED')
)
BEGIN
  SELECT RAISE(ABORT,'TC_SYNTHETIC_RESOURCE_INVALID_TRANSITION');
END;
