// PAP-1354 / PAP-1097 S5. Greenfield SelfId + canonical ItemId Loadout; never legacy Character/Variant.
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import { PinoriaSelfItemOwnershipReadService } from "./pinoria-self-item-ownership-read-service";
import { SELF_EQUIPMENT_SLOTS, SELF_COMPOSITE_LAYER_ORDER, validateBaseSlots, assertBaseReady, SelfLoadoutError, type LoadoutItem } from "../domain/pinoria-self-loadout-rules";

export const PINORIA_SELF_LOADOUT_SLOTS = SELF_EQUIPMENT_SLOTS;
export type PinoriaSelfLoadoutSlot = typeof PINORIA_SELF_LOADOUT_SLOTS[number];
type SelfId = CanonicalId<"pinoria_self">;
type ItemId = CanonicalId<"pinoria_item">;
type CenterId = CanonicalId<"center">;
type ActorId = CanonicalId<"access_user">;
export type ItemIdsBySlot = Record<PinoriaSelfLoadoutSlot, ItemId | null>;
type ItemSnapshot = {
  itemId: ItemId; slot: PinoriaSelfLoadoutSlot; displayName: string;
  itemRevision: number; assetKey: string; assetMimeType: "image/png" | "image/webp";
  assetSha256: string; positionX: number; positionY: number; scale: number; rotationDegrees: number | null;
};
type SlotRow = {
  slot: PinoriaSelfLoadoutSlot; item_id: string; item_revision: number; display_name_snapshot: string;
  asset_key_snapshot: string; asset_mime_type_snapshot: "image/png" | "image/webp";
  asset_sha256_snapshot: string; position_x_snapshot: number; position_y_snapshot: number;
  scale_snapshot: number; rotation_degrees_snapshot: number | null;
};
type ItemRow = {
  id: string; slot: string; item_type: string; status: string; revision: number;
  display_name: string; asset_key: string | null; asset_mime_type: string | null; asset_sha256: string | null;
  position_x: number; position_y: number; scale: number; rotation_degrees: number | null;
};
type Receipt = { self_id: string; actor_user_id: string; request_fingerprint: string; result_json: string };
export type SelfLoadoutResult = {
  selfId: SelfId; version: number; ready: boolean;
  slots: Record<PinoriaSelfLoadoutSlot, ItemSnapshot | null>;
  renderStack: typeof SELF_COMPOSITE_LAYER_ORDER;
  updatedAt: string | null;
};
export type SaveSelfLoadoutInput = {
  context: RequestContext; actorId: ActorId; centerId: CenterId; selfId: SelfId;
  expectedVersion: number; itemIdsBySlot: ItemIdsBySlot; reason: string;
  evidence: CommandReplayEvidence;
};
const SCOPE = "SAVE_SLOTS";
const HASH = /^[0-9a-f]{64}$/;

export class PinoriaSelfLoadoutService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async read(selfId: SelfId, centerId: CenterId): Promise<SelfLoadoutResult> {
    const ownership = new PinoriaSelfItemOwnershipReadService(this.db, this.clock);
    await ownership.assertEligible(selfId, centerId);
    return this.readPersisted(selfId);
  }

  async save(input: SaveSelfLoadoutInput): Promise<SelfLoadoutResult> {
    const { actorId, centerId, selfId, evidence } = input;
    const reason = input.reason.trim();
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) invalid("expectedVersion must be a non-negative integer");
    if (!reason || reason.length > 1000) invalid("Reason must be 1–1000 characters");
    if (!HASH.test(evidence.idempotencyKeyHash) || !HASH.test(evidence.requestFingerprint)) invalid("Invalid idempotency evidence");
    validateSlots(input.itemIdsBySlot);

    const ownership = new PinoriaSelfItemOwnershipReadService(this.db, this.clock);
    await ownership.assertEligible(selfId, centerId);
    const prior = await this.replay(selfId, actorId, evidence);
    if (prior) return prior;

    const current = await this.readPersisted(selfId);
    if (current.version !== input.expectedVersion) conflict("Stale Self Loadout version");
    const nextVersion = current.version + 1;
    // Canonical business validation from S5 phase-1: no second eligibility ruleset.
    const itemRows = new Map<string, ItemRow>();
    const candidates = new Map<string, LoadoutItem>();
    const selected = new Set(Object.values(input.itemIdsBySlot).filter((id): id is ItemId => id !== null));
    for (const itemId of selected) {
      const row = await this.db.prepare([
        "SELECT i.id,i.slot,i.item_type,i.status,i.revision,i.display_name,i.asset_key,i.asset_mime_type,",
        "i.asset_sha256,i.position_x,i.position_y,i.scale,i.rotation_degrees",
        "FROM pinoria_items i JOIN pinoria_self_item_ownership o ON o.item_id=i.id",
        "WHERE i.id=? AND o.self_id=? AND o.status='ACTIVE'"
      ].join(" ")).bind(itemId, selfId).first<ItemRow>();
      if (!row) conflict("Item is not actively owned by this Self");
      itemRows.set(itemId, row);
      const persisted = Object.values(current.slots).find(item => item?.itemId === itemId);
      candidates.set(itemId, {
        id: row.id, slot: row.slot as LoadoutItem["slot"],
        type: row.item_type as LoadoutItem["type"], status: row.status as LoadoutItem["status"],
        owned: true, assetKey: row.asset_key,
        historicalPublishedAssetKey: persisted?.assetKey ?? null,
      });
    }
    try {
      validateBaseSlots(input.itemIdsBySlot, slotIds(current.slots), candidates);
    } catch (error) {
      if (error instanceof SelfLoadoutError) invalid(error.message);
      throw error;
    }
    const nextSlots = {} as Record<PinoriaSelfLoadoutSlot, ItemSnapshot | null>;
    for (const slot of PINORIA_SELF_LOADOUT_SLOTS) {
      const itemId = input.itemIdsBySlot[slot];
      if (!itemId) { nextSlots[slot] = null; continue; }
      const previous = current.slots[slot];
      if (previous?.itemId === itemId) {
        nextSlots[slot] = previous;
        continue; // Frozen asset/transform snapshot for unchanged historical equips.
      }
      const row = itemRows.get(itemId);
      if (!row) conflict("Item disappeared from active ownership");
      if (!row.asset_key || !row.asset_mime_type || !row.asset_sha256) invalid("Published Item is missing a render asset");
      nextSlots[slot] = {
        itemId: parseCanonicalId<"pinoria_item">(row.id), slot, displayName: row.display_name,
        itemRevision: row.revision, assetKey: row.asset_key, assetMimeType: row.asset_mime_type as "image/png" | "image/webp",
        assetSha256: row.asset_sha256, positionX: row.position_x, positionY: row.position_y,
        scale: row.scale, rotationDegrees: row.rotation_degrees,
      };
    }
    const at = this.clock().toISOString();
    const ready = assertBaseReady(slotIds(nextSlots));
    const result: SelfLoadoutResult = {
      selfId, version: nextVersion, ready, slots: nextSlots,
      renderStack: SELF_COMPOSITE_LAYER_ORDER, updatedAt: at,
    };
    const statements = prepareSelfLoadoutWrite(this.db, input, current, result);
    try {
      await this.db.batch(statements);
    } catch (error) {
      const replayed = await this.replay(selfId, actorId, evidence);
      if (replayed) return replayed;
      mapPersistenceError(error);
    }
    const committed = await this.replay(selfId, actorId, evidence);
    if (!committed) conflict("Loadout commit did not produce a durable receipt");
    return committed;
  }

  private async readPersisted(selfId: SelfId): Promise<SelfLoadoutResult> {
    const header = await this.db.prepare("SELECT version,updated_at FROM pinoria_self_loadouts WHERE self_id=?")
      .bind(selfId).first<{ version: number; updated_at: string }>();
    const rows = (await this.db.prepare([
      "SELECT slot,item_id,item_revision,display_name_snapshot,asset_key_snapshot,asset_mime_type_snapshot,",
      "asset_sha256_snapshot,position_x_snapshot,position_y_snapshot,scale_snapshot,rotation_degrees_snapshot",
      "FROM pinoria_self_loadout_slots WHERE self_id=? ORDER BY slot"
    ].join(" ")).bind(selfId).all<SlotRow>()).results;
    const slots = emptySlots();
    for (const row of rows) slots[row.slot] = {
      itemId: parseCanonicalId<"pinoria_item">(row.item_id), slot: row.slot, displayName: row.display_name_snapshot,
      itemRevision: row.item_revision, assetKey: row.asset_key_snapshot, assetMimeType: row.asset_mime_type_snapshot,
      assetSha256: row.asset_sha256_snapshot, positionX: row.position_x_snapshot, positionY: row.position_y_snapshot,
      scale: row.scale_snapshot, rotationDegrees: row.rotation_degrees_snapshot,
    };
    return {
      selfId, version: header?.version ?? 0, slots,
      ready: assertBaseReady(slotIds(slots)), renderStack: SELF_COMPOSITE_LAYER_ORDER,
      updatedAt: header?.updated_at ?? null,
    };
  }

  private async replay(selfId: SelfId, actorId: ActorId, evidence: CommandReplayEvidence): Promise<SelfLoadoutResult | null> {
    const row = await this.db.prepare([
      "SELECT self_id,actor_user_id,request_fingerprint,result_json FROM pinoria_self_loadout_command_receipts",
      "WHERE command_scope=? AND idempotency_key_hash=?"
    ].join(" ")).bind(SCOPE, evidence.idempotencyKeyHash).first<Receipt>();
    if (!row) return null;
    if (row.self_id !== selfId || row.actor_user_id !== actorId || row.request_fingerprint !== evidence.requestFingerprint) {
      conflict("Idempotency key was reused with different input or actor");
    }
    return JSON.parse(row.result_json) as SelfLoadoutResult;
  }
}

/** PAP-1977: canonical loadout writer composition. Caller validates authority,
 * item catalog/ownership and frozen snapshots; database guards recheck at commit.
 * Deliberately returns statements, never commits or grants items. */
export function prepareSelfLoadoutWrite(db: D1Database, input: SaveSelfLoadoutInput, current: SelfLoadoutResult, result: SelfLoadoutResult): D1PreparedStatement[] {
  const { context, actorId, selfId, evidence } = input;
  const reason = input.reason.trim(), at = result.updatedAt;
  const nextSlots = result.slots, nextVersion = result.version, ready = result.ready;
  if (current.selfId !== selfId || result.selfId !== selfId || input.expectedVersion !== current.version || nextVersion !== current.version + 1 || at === null) conflict("Invalid prepared Loadout identity or version");
  if (!reason || reason.length > 1000 || !HASH.test(evidence.idempotencyKeyHash) || !HASH.test(evidence.requestFingerprint)) invalid("Invalid prepared Loadout evidence");
  const requested = slotIds(nextSlots);
  validateSlots(input.itemIdsBySlot);
  if (PINORIA_SELF_LOADOUT_SLOTS.some(slot => requested[slot] !== input.itemIdsBySlot[slot] || (nextSlots[slot] !== null && nextSlots[slot]?.slot !== slot)) || ready !== assertBaseReady(requested)) invalid("Prepared Loadout differs from requested slots");
  const beforeJson = JSON.stringify(slotIds(current.slots)), afterJson = JSON.stringify(requested);
  const beforeBySlot = current.slots;
  const audit = createAuditEvent(context, "PINORIA_SELF_LOADOUT_CHANGED", "pinoria_self", selfId,
    { before: slotIds(beforeBySlot), after: slotIds(nextSlots), beforeVersion: current.version,
      afterVersion: nextVersion, ready, reason, idempotencyKeyHash: evidence.idempotencyKeyHash },
    { type: "user", id: actorId }, at);

  const header = db.prepare([
    "INSERT OR IGNORE INTO pinoria_self_loadouts(self_id,version,last_command_key_hash,updated_at,updated_by_user_id)",
    "VALUES(?,0,NULL,?,?)"
  ].join(" ")).bind(selfId, at, actorId);
  const receipt = db.prepare([
    "INSERT INTO pinoria_self_loadout_command_receipts",
    "(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,expected_version,result_json,actor_user_id,request_id,created_at)",
    "VALUES(?,?,?,?,?,?,?,?,?,?)"
  ].join(" ")).bind(createCanonicalId<"pinoria_self_loadout_receipt">(), selfId, SCOPE,
    evidence.idempotencyKeyHash, evidence.requestFingerprint, current.version, JSON.stringify(result), actorId, context.requestId, at);
  const advance = db.prepare([
    "UPDATE pinoria_self_loadouts SET version=version+1,last_command_key_hash=?,updated_at=?,updated_by_user_id=?",
    "WHERE self_id=? AND version=?"
  ].join(" ")).bind(evidence.idempotencyKeyHash, at, actorId, selfId, current.version);
  const remove = db.prepare("DELETE FROM pinoria_self_loadout_slots WHERE self_id=?").bind(selfId);
  const inserts = PINORIA_SELF_LOADOUT_SLOTS.flatMap(slot => {
    const item = nextSlots[slot];
    if (!item) return [];
    return [db.prepare([
      "INSERT INTO pinoria_self_loadout_slots",
      "(self_id,slot,item_id,loadout_version,item_revision,display_name_snapshot,asset_key_snapshot,asset_mime_type_snapshot,",
      "asset_sha256_snapshot,position_x_snapshot,position_y_snapshot,scale_snapshot,rotation_degrees_snapshot)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).bind(selfId, slot, item.itemId, nextVersion, item.itemRevision, item.displayName,
      item.assetKey, item.assetMimeType, item.assetSha256, item.positionX, item.positionY, item.scale, item.rotationDegrees)];
  });
  const event = db.prepare([
    "INSERT INTO pinoria_self_loadout_events",
    "(id,self_id,version,action,before_slots_json,after_slots_json,actor_user_id,reason,request_id,created_at)",
    "VALUES(?,?,?,'SAVE_SLOTS',?,?,?,?,?,?)"
  ].join(" ")).bind(createCanonicalId<"pinoria_self_loadout_event">(), selfId, nextVersion,
    beforeJson, afterJson, actorId, reason, context.requestId, at);
  const auditInsert = new AuditRepository(db).prepareAppend(audit);

  return [header, receipt, advance, remove, ...inserts, event, auditInsert];
}

function emptySlots(): Record<PinoriaSelfLoadoutSlot, ItemSnapshot | null> {
  return { AURA_GROUND: null, AURA_BACK: null, BACK: null, OUTFIT: null, HAIR: null, FACE: null, HEADWEAR: null, PATH_MARK: null };
}
function slotIds(slots: Record<PinoriaSelfLoadoutSlot, ItemSnapshot | null>): ItemIdsBySlot {
  return Object.fromEntries(PINORIA_SELF_LOADOUT_SLOTS.map(slot => [slot, slots[slot]?.itemId ?? null])) as ItemIdsBySlot;
}
function validateSlots(value: ItemIdsBySlot): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("itemIdsBySlot must be an object");
  const keys = Object.keys(value).sort(), expected = [...PINORIA_SELF_LOADOUT_SLOTS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) invalid("Exactly the canonical eight Loadout slots are required");
  const ids = Object.values(value);
  if (ids.some(id => id !== null && (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)))) invalid("Invalid canonical Item ID");
}
function mapPersistenceError(error: unknown): never {
  const message = String(error);
  if (/PINORIA_SELF_LOADOUT_|UNIQUE constraint|NOT NULL constraint|FOREIGN KEY constraint|CHECK constraint/.test(message)) conflict("Loadout changed concurrently or violates an Item invariant; refresh and retry");
  throw error;
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
