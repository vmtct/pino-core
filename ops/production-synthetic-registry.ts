import { createCanonicalId } from "../src/platform/ids/canonical-id";

export const TC_PRODUCTION_NAMESPACE = "TC-PROD-V1";
export const TC_MAX_LEASE_MS = 4 * 60 * 60 * 1000;

type LeaseStatus = "ACTIVE" | "CLOSED" | "EXPIRED";
type ResourceState = "CLAIMED" | "BASELINED" | "MUTATED" | "RECONCILE_REQUIRED" | "RESTORED";

interface LeaseRow {
  lease_key: string;
  namespace: string;
  owner_run_id: string;
  authorized_issue_number: number;
  core_sha: string;
  team_sha: string;
  window_start: string;
  expires_at: string;
  status: LeaseStatus;
}
interface ResourceRow {
  id: string;
  namespace: string;
  resource_kind: string;
  resource_id: string;
  origin_token: string;
  lease_key: string;
  owner_run_id: string;
  state: ResourceState;
  baseline_hash: string | null;
  post_state_hash: string | null;
  expires_at: string;
}

export interface ProductionSyntheticLeaseInput {
  leaseKey: string;
  ownerRunId: string;
  authorizedIssueNumber: number;
  coreSha: string;
  teamSha: string;
  windowStart: string;
  expiresAt: string;
}

export class ProductionSyntheticRegistry {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async openLease(input: ProductionSyntheticLeaseInput): Promise<void> {
    validateLeaseInput(input, this.clock());
    const at = this.clock().toISOString();
    const active = await this.db.prepare(`SELECT lease_key,namespace,owner_run_id,authorized_issue_number,core_sha,team_sha,window_start,expires_at,status
      FROM tc_synthetic_leases WHERE namespace=? AND status='ACTIVE' LIMIT 1`)
      .bind(TC_PRODUCTION_NAMESPACE).first<LeaseRow>();
    if (active) {
      if (active.lease_key === input.leaseKey) {
        assertLeaseIdentity(active, input);
        return;
      }
      if (Date.parse(active.expires_at) < this.clock().getTime()) {
        const expired = await this.db.prepare(`UPDATE tc_synthetic_leases SET status='EXPIRED',updated_at=?
          WHERE lease_key=? AND status='ACTIVE'
            AND NOT EXISTS (SELECT 1 FROM tc_synthetic_resources r WHERE r.lease_key=tc_synthetic_leases.lease_key AND r.state!='RESTORED')`)
          .bind(at, active.lease_key).run();
        if (Number(expired.meta.changes ?? 0) !== 1) throw new Error("TC_PREVIOUS_LEASE_UNRESTORED");
      } else {
        throw new Error("TC_ACTIVE_LEASE_EXISTS");
      }
    }
    await this.db.prepare(`INSERT INTO tc_synthetic_leases(
      lease_key,namespace,owner_run_id,authorized_issue_number,core_sha,team_sha,window_start,expires_at,status,created_at,updated_at,closed_at
    ) VALUES(?,?,?,?,?,?,?,?,'ACTIVE',?,?,NULL)`).bind(
      input.leaseKey, TC_PRODUCTION_NAMESPACE, input.ownerRunId, input.authorizedIssueNumber,
      input.coreSha.toLowerCase(), input.teamSha.toLowerCase(), input.windowStart, input.expiresAt, at, at,
    ).run();
  }

  async claimResource(input: { leaseKey: string; ownerRunId: string; resourceKind: string }): Promise<{ registryId: string; resourceId: string; originToken: string }> {
    const registryId = createCanonicalId();
    const resourceId = createCanonicalId();
    const originToken = createCanonicalId();
    const resourceKind = cleanToken(input.resourceKind, "resourceKind", 80);
    const at = this.clock().toISOString();
    const inserted = await this.db.prepare(`INSERT INTO tc_synthetic_resources(
      id,namespace,resource_kind,resource_id,origin_token,lease_key,owner_run_id,state,baseline_hash,post_state_hash,expires_at,created_at,updated_at,restored_at
    )
    SELECT ?,namespace,?,?,?,lease_key,owner_run_id,'CLAIMED',NULL,NULL,expires_at,?,?,NULL
      FROM tc_synthetic_leases
     WHERE lease_key=? AND namespace=? AND owner_run_id=? AND status='ACTIVE'
       AND window_start<=? AND expires_at>=?`).bind(
      registryId, resourceKind, resourceId, originToken, at, at,
      input.leaseKey, TC_PRODUCTION_NAMESPACE, input.ownerRunId, at, at,
    ).run();
    if (Number(inserted.meta.changes ?? 0) !== 1) throw new Error("TC_CLAIM_LEASE_NOT_MUTATION_READY");
    return { registryId, resourceId, originToken };
  }

  async baselineResource(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string; originToken: string; baselineHash: string }): Promise<void> {
    await this.requireMutationLease(input.leaseKey, input.ownerRunId);
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    assertResourceOrigin(row, input.originToken);
    const hash = exactHash(input.baselineHash);
    if (row.state === "BASELINED" && row.baseline_hash === hash) return;
    if (row.state !== "CLAIMED") throw new Error("TC_RESOURCE_NOT_CLAIMED");
    const at = this.clock().toISOString();
    const result = await this.db.prepare(`UPDATE tc_synthetic_resources SET state='BASELINED',baseline_hash=?,updated_at=?
      WHERE id=? AND state='CLAIMED' AND baseline_hash IS NULL`).bind(hash, at, row.id).run();
    if (Number(result.meta.changes ?? 0) !== 1) throw new Error("TC_BASELINE_CAS_FAILED");
  }

  async markMutated(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string }): Promise<void> {
    await this.requireMutationLease(input.leaseKey, input.ownerRunId);
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    if (row.state === "MUTATED") return;
    if (row.state !== "BASELINED" || !row.baseline_hash) throw new Error("TC_RESOURCE_NOT_BASELINED");
    const result = await this.db.prepare(`UPDATE tc_synthetic_resources SET state='MUTATED',updated_at=?
      WHERE id=? AND state='BASELINED' AND baseline_hash=?`).bind(this.clock().toISOString(), row.id, row.baseline_hash).run();
    if (Number(result.meta.changes ?? 0) !== 1) throw new Error("TC_MUTATION_CAS_FAILED");
  }

  async requireOwnedMutationTarget(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string }): Promise<ResourceRow> {
    await this.requireMutationLease(input.leaseKey, input.ownerRunId);
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    if (row.state !== "BASELINED" && row.state !== "MUTATED") throw new Error("TC_TARGET_NOT_MUTATION_READY");
    return row;
  }

  async listUnresolvedResources(leaseKey: string, ownerRunId: string): Promise<ResourceRow[]> {
    await this.requireLeaseIdentity(leaseKey, ownerRunId);
    const result = await this.db.prepare(`SELECT id,namespace,resource_kind,resource_id,origin_token,lease_key,owner_run_id,state,baseline_hash,post_state_hash,expires_at
      FROM tc_synthetic_resources WHERE lease_key=? AND owner_run_id=? AND state!='RESTORED' ORDER BY created_at,id`)
      .bind(leaseKey, ownerRunId).all<ResourceRow>();
    return result.results ?? [];
  }

  async abandonClaim(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string; originToken: string }): Promise<void> {
    await this.requireLeaseIdentity(input.leaseKey, input.ownerRunId);
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    assertResourceOrigin(row, input.originToken);
    if (row.state === "RESTORED") return;
    if (row.state !== "CLAIMED" || row.baseline_hash !== null) throw new Error("TC_CLAIM_NOT_ABANDONABLE");
    const at = this.clock().toISOString();
    const restored = await this.db.prepare(`UPDATE tc_synthetic_resources SET state='RESTORED',restored_at=?,updated_at=?
      WHERE id=? AND state='CLAIMED' AND baseline_hash IS NULL`).bind(at, at, row.id).run();
    if (Number(restored.meta.changes ?? 0) !== 1) throw new Error("TC_CLAIM_ABANDON_CAS_FAILED");
  }

  async markReconcileRequired(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string }): Promise<void> {
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    if (row.state === "RECONCILE_REQUIRED") return;
    if (row.state !== "MUTATED") throw new Error("TC_RESOURCE_NOT_MUTATED");
    const result = await this.db.prepare(`UPDATE tc_synthetic_resources SET state='RECONCILE_REQUIRED',updated_at=?
      WHERE id=? AND state='MUTATED'`).bind(this.clock().toISOString(), row.id).run();
    if (Number(result.meta.changes ?? 0) !== 1) throw new Error("TC_RECONCILE_CAS_FAILED");
  }

  async restoreResource(input: { leaseKey: string; ownerRunId: string; resourceKind: string; resourceId: string; postStateHash: string }): Promise<"RESTORED" | "RECONCILE_REQUIRED"> {
    const row = await this.requireResource(input.resourceKind, input.resourceId, input.leaseKey, input.ownerRunId);
    assertResourceOwner(row, input.leaseKey, input.ownerRunId);
    const post = exactHash(input.postStateHash);
    if (!row.baseline_hash) throw new Error("TC_RESOURCE_BASELINE_MISSING");
    if (row.state === "RESTORED") {
      if (row.post_state_hash !== post || post !== row.baseline_hash) throw new Error("TC_RESTORED_HASH_DRIFT");
      return "RESTORED";
    }
    if (post !== row.baseline_hash) {
      if (row.state === "MUTATED") await this.markReconcileRequired(input);
      return "RECONCILE_REQUIRED";
    }
    if (row.state !== "BASELINED" && row.state !== "MUTATED" && row.state !== "RECONCILE_REQUIRED") throw new Error("TC_RESOURCE_NOT_RESTORABLE");
    const at = this.clock().toISOString();
    const result = await this.db.prepare(`UPDATE tc_synthetic_resources SET state='RESTORED',post_state_hash=?,restored_at=?,updated_at=?
      WHERE id=? AND state IN ('BASELINED','MUTATED','RECONCILE_REQUIRED') AND baseline_hash=?`).bind(post, at, at, row.id, row.baseline_hash).run();
    if (Number(result.meta.changes ?? 0) !== 1) throw new Error("TC_RESTORE_CAS_FAILED");
    return "RESTORED";
  }

  async closeLease(leaseKey: string, ownerRunId: string): Promise<void> {
    const lease = await this.requireLeaseIdentity(leaseKey, ownerRunId);
    if (lease.status === "CLOSED") return;
    const at = this.clock().toISOString();
    const result = await this.db.prepare(`UPDATE tc_synthetic_leases SET status='CLOSED',closed_at=?,updated_at=?
      WHERE lease_key=? AND owner_run_id=? AND namespace=? AND status IN ('ACTIVE','EXPIRED')
        AND NOT EXISTS (SELECT 1 FROM tc_synthetic_resources r WHERE r.lease_key=tc_synthetic_leases.lease_key AND r.state!='RESTORED')`)
      .bind(at, at, leaseKey, ownerRunId, TC_PRODUCTION_NAMESPACE).run();
    if (Number(result.meta.changes ?? 0) === 1) return;
    if (await this.unrestoredCount(leaseKey)) throw new Error("TC_LEASE_HAS_UNRESTORED_RESOURCES");
    throw new Error("TC_LEASE_CLOSE_CAS_FAILED");
  }

  private async requireMutationLease(leaseKey: string, ownerRunId: string): Promise<LeaseRow> {
    const row = await this.requireLeaseIdentity(leaseKey, ownerRunId);
    if (row.status !== "ACTIVE") throw new Error("TC_LEASE_NOT_ACTIVE");
    const now = this.clock().getTime();
    if (now < Date.parse(row.window_start) || now > Date.parse(row.expires_at)) throw new Error("TC_LEASE_OUTSIDE_WINDOW");
    return row;
  }

  private async requireLeaseIdentity(leaseKey: string, ownerRunId: string): Promise<LeaseRow> {
    const row = await this.db.prepare(`SELECT lease_key,namespace,owner_run_id,authorized_issue_number,core_sha,team_sha,window_start,expires_at,status
      FROM tc_synthetic_leases WHERE lease_key=?`).bind(leaseKey).first<LeaseRow>();
    if (!row) throw new Error("TC_LEASE_NOT_FOUND");
    if (row.namespace !== TC_PRODUCTION_NAMESPACE || row.owner_run_id !== ownerRunId) throw new Error("TC_LEASE_OWNER_MISMATCH");
    return row;
  }

  private async requireResource(resourceKind: string, resourceId: string, leaseKey: string, ownerRunId: string): Promise<ResourceRow> {
    const row = await this.db.prepare(`SELECT id,namespace,resource_kind,resource_id,origin_token,lease_key,owner_run_id,state,baseline_hash,post_state_hash,expires_at
      FROM tc_synthetic_resources WHERE namespace=? AND resource_kind=? AND resource_id=? AND lease_key=? AND owner_run_id=?
      ORDER BY created_at DESC LIMIT 1`)
      .bind(TC_PRODUCTION_NAMESPACE, cleanToken(resourceKind, "resourceKind", 80), cleanToken(resourceId, "resourceId", 200), leaseKey, ownerRunId).first<ResourceRow>();
    if (!row) throw new Error("TC_RESOURCE_NOT_FOUND");
    return row;
  }
  private async unrestoredCount(leaseKey: string): Promise<number> {
    const row = await this.db.prepare(`SELECT count(*) count FROM tc_synthetic_resources WHERE lease_key=? AND state!='RESTORED'`)
      .bind(leaseKey).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }
}

export function validateLeaseInput(input: ProductionSyntheticLeaseInput, now: Date): void {
  cleanToken(input.leaseKey, "leaseKey", 128, 8);
  cleanToken(input.ownerRunId, "ownerRunId", 128, 8);
  if (!Number.isInteger(input.authorizedIssueNumber) || input.authorizedIssueNumber < 1) throw new Error("TC_INVALID_ISSUE_NUMBER");
  exactSha(input.coreSha); exactSha(input.teamSha);
  const start = Date.parse(input.windowStart), end = Date.parse(input.expiresAt), current = now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("TC_INVALID_LEASE_WINDOW");
  if (end - start > TC_MAX_LEASE_MS) throw new Error("TC_LEASE_EXCEEDS_4H");
  if (current < start || current > end) throw new Error("TC_LEASE_OUTSIDE_WINDOW");
}
function assertLeaseIdentity(row: LeaseRow, input: ProductionSyntheticLeaseInput): void {
  if (row.namespace !== TC_PRODUCTION_NAMESPACE || row.owner_run_id !== input.ownerRunId
    || row.authorized_issue_number !== input.authorizedIssueNumber || row.core_sha !== input.coreSha.toLowerCase()
    || row.team_sha !== input.teamSha.toLowerCase() || row.window_start !== input.windowStart || row.expires_at !== input.expiresAt) {
    throw new Error("TC_LEASE_REPLAY_DRIFT");
  }
}
function assertResourceOrigin(row: ResourceRow, originToken: string): void {
  if (row.origin_token !== cleanToken(originToken, "originToken", 64, 36)) throw new Error("TC_RESOURCE_ORIGIN_MISMATCH");
}
function assertResourceOwner(row: ResourceRow, leaseKey: string, ownerRunId: string): void {
  if (row.namespace !== TC_PRODUCTION_NAMESPACE || row.lease_key !== leaseKey || row.owner_run_id !== ownerRunId) {
    throw new Error("TC_RESOURCE_OWNER_MISMATCH");
  }
}
function cleanToken(value: string, label: string, max: number, min = 1): string {
  const out = String(value ?? "").trim();
  if (out.length < min || out.length > max || /[\r\n\0]/.test(out)) throw new Error(`TC_INVALID_${label.toUpperCase()}`);
  return out;
}
function exactHash(value: string): string {
  const out = String(value ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(out)) throw new Error("TC_INVALID_STATE_HASH");
  return out;
}
function exactSha(value: string): string {
  const out = String(value ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(out)) throw new Error("TC_INVALID_SHA");
  return out;
}
