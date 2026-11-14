import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../../transport/command-replay-evidence";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { SelfSetInput } from "./pinoria-self-set-service";
import { PinoriaSelfLoadoutService, prepareSelfLoadoutWrite, PINORIA_SELF_LOADOUT_SLOTS, type SelfLoadoutResult, type SaveSelfLoadoutInput } from "./pinoria-self-loadout-service";
import { assertBaseReady, SELF_COMPOSITE_LAYER_ORDER } from "../domain/pinoria-self-loadout-rules";

type GrantEvidence = { itemId: string; revision: number; receiptId: string; eventId: string; auditId: string; keyHash: string; fingerprint: string };

// S4 receipt/ownership/event composition only: no independent execute/commit or
// per-member Self CAS. The caller commits these statements with the Set receipt.
async function prepareGrant(db: D1Database, input: SelfSetInput, itemId: string, at: string) {
  const owner = await db.prepare("SELECT status,revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?")
    .bind(input.selfId, itemId).first<{status: string; revision: number}>();
  if (owner?.status === "ACTIVE") return null;
  const revision = (owner?.revision ?? 0) + 1;
  const receiptId = createCanonicalId<"pinoria_self_item_receipt">();
  const eventId = createCanonicalId<"pinoria_self_item_event">();
  const reason = input.reason.trim();
  const audit = createAuditEvent(input.context, "PINORIA_SELF_ITEM_GRANT", "pinoria_self", input.selfId,
    { itemId, centerId: input.centerId, revision, provenance: "STARTER_SET" }, { type: "user", id: input.actorId }, at);
  // A domain-separated path/key cannot consume an ordinary S4 caller's key.
  const evidence = await commandReplayEvidence({ method: "POST", path: "pinoria/internal/starter-member/" + itemId,
    idempotencyKey: "STARTER_SET:" + input.evidence.idempotencyKeyHash + ":" + input.selfId + ":" + itemId,
    body: { fingerprint: input.evidence.requestFingerprint, actorId: input.actorId, centerId: input.centerId,
      selfId: input.selfId, setItemId: input.setItemId, itemId, revision } });
  const result = { selfId: input.selfId, itemId, status: "ACTIVE", revision, selfVersion: input.expectedSelfVersion + 1 };
  const statements = [db.prepare("INSERT INTO pinoria_self_item_command_receipts(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at) VALUES(?,?,'GRANT',?,?,?,?,?,?)")
    .bind(receiptId, input.selfId, evidence.idempotencyKeyHash, evidence.requestFingerprint, JSON.stringify(result), input.actorId, input.context.requestId, at)];
  statements.push(owner
    ? db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=?,provenance='STARTER_SET',last_actor_user_id=?,last_reason=?,revoked_at=NULL,updated_at=? WHERE self_id=? AND item_id=? AND status='REVOKED' AND revision=?")
      .bind(revision, input.actorId, reason, at, input.selfId, itemId, owner.revision)
    : db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'STARTER_SET',?,?,?,?)")
      .bind(input.selfId, itemId, input.actorId, reason, at, at));
  statements.push(db.prepare("INSERT INTO pinoria_self_item_ownership_events(id,self_id,item_id,revision,action,provenance,actor_user_id,reason,request_id,created_at) VALUES(?,?,?,?,'GRANT','STARTER_SET',?,?,?,?)")
    .bind(eventId, input.selfId, itemId, revision, input.actorId, reason, input.context.requestId, at),
  new AuditRepository(db).prepareAppend(audit));
  return { evidence: { itemId, revision, receiptId, eventId, auditId: audit.id,
    keyHash: evidence.idempotencyKeyHash, fingerprint: evidence.requestFingerprint }, statements };
}

export type PersonalStarterVersion = { expectedMembershipRevision: number; expectedLoadoutVersion: number };
type CatalogMember = NonNullable<SelfLoadoutResult["slots"][keyof SelfLoadoutResult["slots"]]>;
function starterConflict(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, category: "conflict", httpStatus: 409, message }); }
/** PAP-1977: compose the legacy canonical lifetime claim with personal Loadout, not an overlay.
 * Requires forward storage guard admission before exposing as a transport. */
export async function prepareStarterSet(db: D1Database, input: SelfSetInput, at: string, personal?: PersonalStarterVersion, creatingSelf = false) {
  if (creatingSelf && !personal) starterConflict("New Avatar requires personal Starter");
  const catalog = await db.prepare("SELECT membership_revision,catalog_json FROM pinoria_starter_set_catalog_snapshots WHERE set_item_id=?")
    .bind(input.setItemId).first<{membership_revision: number; catalog_json: string}>();
  if (!catalog) throw new DomainError({ code: ErrorCode.Conflict, category: "conflict", httpStatus: 409, message: "Published complete Starter Set required" });
  let personalWrite: D1PreparedStatement[] = [], personalResult: string | null = null;
  if (personal) {
    if (input.mode !== "STARTER_SET" || !Number.isSafeInteger(personal.expectedMembershipRevision) || personal.expectedMembershipRevision !== catalog.membership_revision || !Number.isSafeInteger(personal.expectedLoadoutVersion) || personal.expectedLoadoutVersion < 0) starterConflict("Stale Starter or Loadout revision");
    if (await db.prepare("SELECT 1 FROM pinoria_self_starter_claims WHERE self_id=?").bind(input.selfId).first()) starterConflict("Starter already claimed");
    if (creatingSelf && (input.expectedSelfVersion !== 1 || input.expectedVersion !== 0 || personal.expectedLoadoutVersion !== 0 || await db.prepare("SELECT 1 FROM pinoria_selfs WHERE id=?").bind(input.selfId).first())) starterConflict("New Avatar must start at initial revisions");
    const current: SelfLoadoutResult = creatingSelf ? {
      selfId: input.selfId, version: 0, ready: false,
      slots: { HAIR:null, FACE:null, HEADWEAR:null, OUTFIT:null, BACK:null, AURA_BACK:null, AURA_GROUND:null, PATH_MARK:null },
      renderStack: SELF_COMPOSITE_LAYER_ORDER, updatedAt: null,
    } : await new PinoriaSelfLoadoutService(db).read(input.selfId, input.centerId);
    if (current.version !== personal.expectedLoadoutVersion) starterConflict("Stale Self Loadout version");
    const members = JSON.parse(catalog.catalog_json) as CatalogMember[];
    const slots = { ...current.slots };
    for (const member of members) {
      if (!PINORIA_SELF_LOADOUT_SLOTS.includes(member.slot)) starterConflict("Invalid Starter slot");
      // The catalog is the canonical published snapshot; unrelated slots remain frozen.
      slots[member.slot] = { ...member, itemId: parseCanonicalId<"pinoria_item">(member.itemId) };
    }
    const itemIdsBySlot = Object.fromEntries(PINORIA_SELF_LOADOUT_SLOTS.map(slot => [slot, slots[slot]?.itemId ?? null])) as SaveSelfLoadoutInput["itemIdsBySlot"];
    const ready = assertBaseReady(itemIdsBySlot);
    if (!ready) starterConflict("Starter must initialize READY");
    const loadoutEvidence = await commandReplayEvidence({ method: "POST", path: "pinoria/internal/starter-personal-slots", idempotencyKey: "STARTER_SLOTS:" + input.evidence.idempotencyKeyHash + ":" + input.selfId, body: { fingerprint: input.evidence.requestFingerprint, selfId: input.selfId, setItemId: input.setItemId, membershipRevision: catalog.membership_revision, loadoutVersion: current.version } });
    const next: SelfLoadoutResult = { ...current, version: current.version + 1, slots, ready, updatedAt: at };
    personalWrite = prepareSelfLoadoutWrite(db, { ...input, expectedVersion: current.version, itemIdsBySlot, evidence: loadoutEvidence }, current, next);
    personalResult = JSON.stringify({ selfId: input.selfId, version: input.expectedVersion + 1, selfVersion: input.expectedSelfVersion + 1, setItemId: null, membershipRevision: null, members: [], equipMode: "PERSONAL_SLOTS", starterOrigin: creatingSelf ? "CREATE_AVATAR" : "LATE_CLAIM", starterSetItemId: input.setItemId, starterMembershipRevision: catalog.membership_revision, loadoutVersion: next.version, starterMembers: members.map(m => ({itemId:m.itemId,slot:m.slot})), loadoutKeyHash: loadoutEvidence.idempotencyKeyHash });
  }
  const receiptId = createCanonicalId<"pinoria_self_set_receipt">();
  const audit = createAuditEvent(input.context, "PINORIA_SELF_STARTER_SET", "pinoria_self", input.selfId,
    { centerId: input.centerId, setItemId: input.setItemId, expectedVersion: input.expectedVersion,
      expectedSelfVersion: input.expectedSelfVersion, reason: input.reason.trim() }, { type: "user", id: input.actorId }, at);
  const statements = [db.prepare("INSERT OR IGNORE INTO pinoria_self_active_sets(self_id,updated_at,updated_by_user_id) VALUES(?,?,?)")
    .bind(input.selfId, at, input.actorId)];
  const grants: GrantEvidence[] = [];
  for (const member of JSON.parse(catalog.catalog_json) as {itemId: string}[]) {
    const grant = await prepareGrant(db, input, member.itemId, at);
    if (grant) { grants.push(grant.evidence); statements.push(...grant.statements); }
  }
  statements.push(new AuditRepository(db).prepareAppend(audit));
  // Scalar subqueries fail NOT NULL rather than silently inserting zero rows.
  // Snapshot and result use SQL's exact ordered post-grant JSON bytes.
  statements.push(db.prepare(`INSERT INTO pinoria_self_set_command_receipts
    (id,self_id,command_scope,idempotency_key_hash,request_fingerprint,expected_version,expected_self_version,
     set_item_id,membership_revision,members_json,result_json,actor_user_id,reason,request_id,audit_event_id,created_at,center_id)
    SELECT ?,?,'STARTER_SET',?,?,?,?,?,?,snapshot,
     COALESCE(?,json_object('selfId',?,'version',?,'selfVersion',?,'setItemId',?,'membershipRevision',?,'members',json(snapshot))),?,?,?,?,?,?
    FROM (SELECT (SELECT e.members_json FROM pinoria_self_eligible_set_snapshots e
     JOIN pinoria_starter_set_catalog_snapshots c ON c.set_item_id=e.set_item_id AND c.membership_revision=e.membership_revision
     WHERE e.self_id=? AND e.set_item_id=? AND c.membership_revision=? AND c.catalog_json=?) snapshot)`)
    .bind(receiptId, input.selfId, input.evidence.idempotencyKeyHash, input.evidence.requestFingerprint,
      input.expectedVersion, input.expectedSelfVersion, input.setItemId, catalog.membership_revision,
      personalResult, input.selfId, input.expectedVersion + 1, input.expectedSelfVersion + 1, input.setItemId, catalog.membership_revision,
      input.actorId, input.reason.trim(), input.context.requestId, audit.id, at, input.centerId,
      input.selfId, input.setItemId, catalog.membership_revision, catalog.catalog_json));
  statements.push(db.prepare("INSERT INTO pinoria_self_starter_claims(self_id,receipt_id,catalog_json,grants_json) VALUES(?,?,?,?)")
    .bind(input.selfId, receiptId, catalog.catalog_json, JSON.stringify(grants)));
  if (personal) {
    statements.push(...personalWrite, db.prepare("UPDATE pinoria_self_active_sets SET version=version+1,set_item_id=NULL,membership_revision=NULL,members_json='[]',last_receipt_id=?,updated_at=?,updated_by_user_id=? WHERE self_id=?").bind(receiptId, at, input.actorId, input.selfId));
  } else statements.push(db.prepare(`UPDATE pinoria_self_active_sets SET version=version+1,
    set_item_id=(SELECT set_item_id FROM pinoria_self_set_command_receipts WHERE id=?),
    membership_revision=(SELECT membership_revision FROM pinoria_self_set_command_receipts WHERE id=?),
    members_json=(SELECT members_json FROM pinoria_self_set_command_receipts WHERE id=?),
    last_receipt_id=?,updated_at=?,updated_by_user_id=? WHERE self_id=?`)
    .bind(receiptId, receiptId, receiptId, receiptId, at, input.actorId, input.selfId));
  return { statements };
}

/** Published canonical catalog only; no asset keys or unclaimed person data. */
export async function listPublishedStarterSets(db:D1Database){
 const rows=(await db.prepare("SELECT c.set_item_id,s.display_name,c.membership_revision,c.catalog_json FROM pinoria_starter_set_catalog_snapshots c JOIN pinoria_items s ON s.id=c.set_item_id ORDER BY s.display_name,s.id").all<{set_item_id:string;display_name:string;membership_revision:number;catalog_json:string}>()).results;
 return rows.map(row=>({setItemId:row.set_item_id,displayName:row.display_name,membershipRevision:row.membership_revision,memberCount:(JSON.parse(row.catalog_json) as CatalogMember[]).length}));
}
