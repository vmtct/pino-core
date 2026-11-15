import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { PinoriaSelfItemOwnershipReadService } from "./pinoria-self-item-ownership-read-service";
import { PinoriaSelfLoadoutService, type SaveSelfLoadoutInput } from "./pinoria-self-loadout-service";
import { prepareStarterSet, type PersonalStarterVersion } from "./pinoria-self-starter-set";

export type SelfSetInput = Omit<SaveSelfLoadoutInput, "itemIdsBySlot"> & { expectedSelfVersion: number } &
  ({ mode: "APPLY_SET" | "STARTER_SET"; setItemId: string } | { mode: "CLEAR_SET"; setItemId?: undefined });
type Input = SelfSetInput;
type State = { version: number; set_item_id: string | null; membership_revision: number | null; members_json: string };
type Receipt = { self_id: string; actor_user_id: string; request_fingerprint: string; result_json: string; center_id: string | null };
type Member = { itemId: string; slot: string; [key: string]: unknown };
type SetCommandResult = { selfId: string; version: number; selfVersion: number; setItemId: string | null; membershipRevision: number | null; members: Member[] };
export class PinoriaSelfSetService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async read(selfId: Input["selfId"], centerId: Input["centerId"]) {
    const self = await new PinoriaSelfItemOwnershipReadService(this.db, this.clock).assertEligible(selfId, centerId);
    const state = await this.state(selfId);
    const base = await new PinoriaSelfLoadoutService(this.db, this.clock).read(selfId, centerId);
    // Eligible choices are read-only and derived exclusively from the current
    // published Set revision with every concrete member actively owned.
    // No Set is granted by discovery; the Core ApplySet transaction rechecks eligibility.
    const eligibleRows = (await this.db.prepare([
      "SELECT v.set_item_id, s.display_name, v.membership_revision, v.members_json",
      "FROM pinoria_self_eligible_set_snapshots v",
      "JOIN pinoria_items s ON s.id=v.set_item_id",
      "WHERE v.self_id=? AND s.item_type='SET' AND s.status='PUBLISHED'",
      "AND s.published_membership_revision=v.membership_revision",
      "ORDER BY s.display_name,s.id",
    ].join(" ")).bind(selfId).all<{
      set_item_id: string; display_name: string; membership_revision: number; members_json: string;
    }>()).results;
    const eligibleSets = eligibleRows.map(row => ({
      setItemId: row.set_item_id,
      displayName: row.display_name,
      membershipRevision: row.membership_revision,
      memberCount: (JSON.parse(row.members_json) as Member[]).length,
    }));
    const starterRows = (await this.db.prepare([
      "SELECT c.set_item_id, s.display_name, c.membership_revision, c.catalog_json",
      "FROM pinoria_starter_set_catalog_snapshots c JOIN pinoria_items s ON s.id=c.set_item_id",
      "WHERE NOT EXISTS (SELECT 1 FROM pinoria_self_starter_claims k WHERE k.self_id=?)",
      "ORDER BY s.display_name,s.id",
    ].join(" ")).bind(selfId).all<{
      set_item_id: string; display_name: string; membership_revision: number; catalog_json: string;
    }>()).results;
    const starterSets = starterRows.map(row => ({
      setItemId: row.set_item_id, displayName: row.display_name,
      membershipRevision: row.membership_revision,
      memberCount: (JSON.parse(row.catalog_json) as Member[]).length,
    }));
    const members = JSON.parse(state.members_json) as Member[];
    const active = state.set_item_id !== null;
    // The opaque Set is the visible composition; a hidden base cannot make it READY.
    const ready = active ? ["HAIR", "FACE", "OUTFIT"].every(slot => members.some(m => m.slot === slot)) : base.ready;
    return { selfId, selfVersion: self.version, version: state.version, setItemId: state.set_item_id,
      membershipRevision: state.membership_revision, members, ready, base, eligibleSets, starterAvailable: starterSets.length > 0, starterSets };
  }

  async execute(input: Input, personal?: PersonalStarterVersion) {
    if (personal && input.mode !== "STARTER_SET") fail(400, "Personal Starter versions require Starter command");
    const reader = new PinoriaSelfItemOwnershipReadService(this.db, this.clock);
    await reader.assertEligible(input.selfId, input.centerId);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 || !Number.isSafeInteger(input.expectedSelfVersion) || input.expectedSelfVersion < 1 || !input.reason.trim() || input.reason.trim().length > 1000 || !/^[0-9a-f]{64}$/.test(input.evidence.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.evidence.requestFingerprint)) fail(400, "Invalid Set command");
    const replay = async () => {
      const r = await this.db.prepare("SELECT self_id,actor_user_id,request_fingerprint,result_json,center_id FROM pinoria_self_set_command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
        .bind(input.mode, input.evidence.idempotencyKeyHash).first<Receipt>();
      if (!r) return null;
      if (r.self_id !== input.selfId || r.actor_user_id !== input.actorId || r.request_fingerprint !== input.evidence.requestFingerprint || (input.mode === "STARTER_SET" && r.center_id !== input.centerId)) fail(409, "Idempotency key reused with different actor or request");
      const result = JSON.parse(r.result_json) as SetCommandResult & { equipMode?: string; starterOrigin?: string; starterMembershipRevision?: number; loadoutVersion?: number };
      if (personal && (result.equipMode !== "PERSONAL_SLOTS" || result.starterOrigin === "CREATE_AVATAR" || result.starterMembershipRevision !== personal.expectedMembershipRevision || result.loadoutVersion !== personal.expectedLoadoutVersion + 1)) fail(409, "Starter replay version or mode differs");
      if (!personal && result.equipMode === "PERSONAL_SLOTS") fail(409, "Starter replay mode differs");
      return result;
    };
    const prior = await replay();
    if (prior) return prior;
    const prepared = await this.prepare(input, personal);
    try { await this.db.batch(prepared.statements); }
    catch (error) {
      const converged = await replay();
      if (converged) return converged;
      if (/PINORIA_(SELF_SET|SELF_ITEM|SELF_LOADOUT|SET|ITEM)_|constraint/i.test(String(error))) fail(409, "Set or Self changed; refresh and retry");
      throw error;
    }
    const committed = await replay();
    if (!committed) throw new Error("Committed Set receipt missing");
    return committed;
  }

  // Shared batch composition for S4 revoke: never performs an independent commit.
  async prepare(input: Input, personal?: PersonalStarterVersion) {
    const state = await this.state(input.selfId);
    const self = await new PinoriaSelfItemOwnershipReadService(this.db, this.clock).assertEligible(input.selfId, input.centerId);
    if (state.version !== input.expectedVersion || self.version !== input.expectedSelfVersion) fail(409, "Stale Set or Self version");
    if (input.mode === "STARTER_SET") return prepareStarterSet(this.db, input, this.clock().toISOString(), personal);
    let snapshot: { membership_revision: number; members_json: string } | null = null;
    if (input.mode === "APPLY_SET") {
      const item = await this.db.prepare("SELECT id FROM pinoria_items WHERE id=? AND item_type='SET' AND status='PUBLISHED'").bind(input.setItemId).first();
      if (!item) fail(409, "Published canonical SET required");
      const missing = (await this.db.prepare("SELECT m.member_item_id itemId FROM pinoria_item_set_members m JOIN pinoria_items s ON s.id=m.set_item_id LEFT JOIN pinoria_self_item_ownership o ON o.item_id=m.member_item_id AND o.self_id=? AND o.status='ACTIVE' WHERE s.id=? AND m.set_revision=s.published_membership_revision AND o.item_id IS NULL ORDER BY m.ordinal").bind(input.selfId, input.setItemId).all<{itemId: string}>()).results;
      if (missing.length) fail(409, "Set members are not actively owned", { missingItemIds: missing.map(m => m.itemId) });
      snapshot = await this.db.prepare("SELECT membership_revision,members_json FROM pinoria_self_eligible_set_snapshots WHERE self_id=? AND set_item_id=?").bind(input.selfId, input.setItemId).first();
      if (!snapshot) fail(409, "Set composition is ineligible");
    }
    const at = this.clock().toISOString(), receiptId = createCanonicalId<"pinoria_self_set_receipt">();
    const result = { selfId: input.selfId, version: state.version + 1, selfVersion: self.version,
      setItemId: snapshot ? input.setItemId! : null, membershipRevision: snapshot?.membership_revision ?? null,
      members: JSON.parse(snapshot?.members_json ?? "[]") as Member[] };
    const audit = createAuditEvent(input.context, "PINORIA_SELF_" + input.mode, "pinoria_self", input.selfId,
      { centerId: input.centerId, reason: input.reason.trim(), ...result }, { type: "user", id: input.actorId }, at);
    const statements = [
      this.db.prepare("INSERT OR IGNORE INTO pinoria_self_active_sets(self_id,updated_at,updated_by_user_id) VALUES(?,?,?)").bind(input.selfId, at, input.actorId),
      new AuditRepository(this.db).prepareAppend(audit),
      this.db.prepare("INSERT INTO pinoria_self_set_command_receipts(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,expected_version,expected_self_version,set_item_id,membership_revision,members_json,result_json,actor_user_id,reason,request_id,audit_event_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(receiptId, input.selfId, input.mode, input.evidence.idempotencyKeyHash, input.evidence.requestFingerprint, input.expectedVersion, input.expectedSelfVersion, result.setItemId, result.membershipRevision, snapshot?.members_json ?? "[]", JSON.stringify(result), input.actorId, input.reason.trim(), input.context.requestId, audit.id, at),
      this.db.prepare("UPDATE pinoria_self_active_sets SET version=version+1,set_item_id=?,membership_revision=?,members_json=?,last_receipt_id=?,updated_at=?,updated_by_user_id=? WHERE self_id=?")
        .bind(result.setItemId, result.membershipRevision, snapshot?.members_json ?? "[]", receiptId, at, input.actorId, input.selfId),
    ];
    return { result, statements };
  }
  async state(selfId: string): Promise<State> {
    return await this.db.prepare("SELECT version,set_item_id,membership_revision,members_json FROM pinoria_self_active_sets WHERE self_id=?").bind(selfId).first<State>() ?? { version: 0, set_item_id: null, membership_revision: null, members_json: "[]" };
  }
}
function fail(status: number, message: string, details?: Record<string, unknown>): never {
  throw new DomainError({ code: status === 400 ? ErrorCode.InvalidInput : ErrorCode.Conflict, category: status === 400 ? "validation" : "conflict", httpStatus: status, message, ...(details === undefined ? {} : { details }) });
}
