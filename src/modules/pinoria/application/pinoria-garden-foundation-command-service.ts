/** PAP-2904 M2.1A: dormant Manual-first Garden application command. No transport mounted. */
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { eligibleAvatarWorldLearnerSql, prepareAvatarWorldScopeGuard, resolveAvatarWorldLearner, type AvatarWorldSubject } from "./world-avatar-learner-eligibility";

type Target = { worldInstanceId: CanonicalId<"pinoria_world_instance">; worldVersion: number; expectedVersion: number; reason: string };
export type GardenFoundationCommand = Target & (
  | { kind: "INIT" }
  | { kind: "GRANT"; itemId: CanonicalId<"pinoria_garden_item">; itemRevision: number; quantity: number }
  | { kind: "UNLOCK"; lane: number; slot: number }
);
export type GardenFoundationReceipt = { receiptId: string; worldInstanceId: string; version: number };
/** Trusted resolver output only. Never bind to client JSON. PA preset execution
 * remains closed until the Center activation and quota guard are mounted. */
type GardenAdmission = { surface: "BO"; role: "Founder" | "Manager"; actorId: string; centerId: string };
type ReceiptRow = { id: string; world_instance_id: string; expected_version: number; fingerprint: string };

function invalid(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Garden foundation command", category: "validation", httpStatus: 400 }); }
function denied(): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Garden access denied", category: "forbidden", httpStatus: 403 }); }
function conflict(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Garden state changed or command is not admissible; refresh", category: "conflict", httpStatus: 409 }); }
function integer(value: number, min: number, max: number) { return Number.isSafeInteger(value) && value >= min && value <= max; }
async function hash(value: string) { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), x => x.toString(16).padStart(2, "0")).join(""); }
function projection(row: ReceiptRow): GardenFoundationReceipt { return { receiptId: row.id, worldInstanceId: row.world_instance_id, version: row.expected_version + 1 }; }

/** Caller MUST supply an admitted permission callback scoped to actor, action and subject.
 * No public/BO/HO route is mounted in M2.1A. Scope and versions are rechecked in the same
 * transaction as the immutable receipt, its DB-applied effects and the canonical audit.
 */
export async function executeGardenFoundationCommand(
  db: D1Database, context: RequestContext, subject: AvatarWorldSubject, command: GardenFoundationCommand,
  idempotencyKey: string, authorize: (subject: AvatarWorldSubject, command: GardenFoundationCommand) => Promise<GardenAdmission>, clock = () => new Date()
): Promise<GardenFoundationReceipt> {
  const actor = context.actor;
  if (actor?.actorType !== "user" || actor.support || typeof authorize !== "function") denied();
  const authenticatedId = actor.actorId;
  const key = idempotencyKey?.trim(), reason = command.reason?.trim();
  if (!key || key.length > 200 || !reason || reason.length > 1000 ||
      !integer(command.worldVersion, 1, Number.MAX_SAFE_INTEGER - 1) ||
      !integer(command.expectedVersion, 0, Number.MAX_SAFE_INTEGER - 1)) invalid();
  if (command.kind === "INIT" ? command.expectedVersion !== 0 : command.expectedVersion < 1) invalid();
  if (command.kind === "GRANT" && (!integer(command.quantity, 1, 1000) || !integer(command.itemRevision, 1, Number.MAX_SAFE_INTEGER - 1))) invalid();
  if (command.kind === "UNLOCK" && (!integer(command.lane, 1, 4) || !integer(command.slot, 0, 5))) invalid();
  if (!["INIT", "GRANT", "UNLOCK"].includes(command.kind)) invalid();
  const itemId = command.kind === "GRANT" ? command.itemId : null;
  const itemRevision = command.kind === "GRANT" ? command.itemRevision : null;
  const quantity = command.kind === "GRANT" ? command.quantity : null;
  const lane = command.kind === "UNLOCK" ? command.lane : null;
  const slot = command.kind === "UNLOCK" ? command.slot : null;
  const fingerprint = await hash(JSON.stringify([actor.actorId, subject.selfId, subject.centerId, subject.studentProfileId, command.kind, command.worldInstanceId, command.worldVersion, command.expectedVersion, itemId, itemRevision, quantity, lane, slot, reason]));
  const keyHash = await hash(key);
  async function verifySubject() {
    const admission = await authorize(subject, command);
    if (!admission || admission.surface !== "BO" || !["Founder", "Manager"].includes(admission.role) ||
        admission.actorId !== authenticatedId || admission.centerId !== subject.centerId) denied();
    const current = await resolveAvatarWorldLearner(db, subject.selfId, subject.centerId);
    if (current.studentProfileId !== subject.studentProfileId || current.personId !== subject.personId ||
        current.selfVersion !== subject.selfVersion || current.affiliationVersion !== subject.affiliationVersion) denied();
  }
  async function replay() {
    await verifySubject();
    const row = await db.prepare("SELECT id,world_instance_id,expected_version,fingerprint FROM pinoria_garden_commands WHERE self_id=? AND key_hash=?").bind(subject.selfId, keyHash).first<ReceiptRow>();
    if (!row) return null;
    if (row.fingerprint !== fingerprint) conflict();
    await verifySubject();
    return projection(row);
  }
  const existing = await replay();
  if (existing) return existing;
  await verifySubject();
  const at = clock().toISOString(), receiptId = createCanonicalId<"pinoria_garden_command">();
  const [guard, clear] = prepareAvatarWorldScopeGuard(db, subject, { kind: "configure", instanceId: command.worldInstanceId, expectedVersion: command.worldVersion }, createCanonicalId<"pinoria_world_write_token">());
  const write = db.prepare("INSERT INTO pinoria_garden_commands(id,world_instance_id,self_id,center_id,actor_user_id,kind,expected_version,world_version,item_id,item_revision,quantity,lane,slot,reason,key_hash,fingerprint,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(receiptId, command.worldInstanceId, subject.selfId, subject.centerId, actor.actorId, command.kind, command.expectedVersion, command.worldVersion, itemId, itemRevision, quantity, lane, slot, reason, keyHash, fingerprint, at);
  const audit = new AuditRepository(db).prepareAppend(createAuditEvent(context, "PINORIA_GARDEN_" + command.kind, "pinoria_garden_command", receiptId, {
    worldInstanceId: command.worldInstanceId, selfId: subject.selfId, centerId: subject.centerId, expectedVersion: command.expectedVersion, itemId, itemRevision, quantity, lane, slot, reason, sourceType: "MANUAL", surface: "BO"
  }, undefined, at));
  try { await db.batch([guard, write, audit, clear]); }
  catch (error) {
    const raced = await replay();
    if (raced) return raced;
    if (/GARDEN_|PINORIA_WORLD_|CHECK constraint failed|UNIQUE constraint failed/i.test(String(error))) conflict();
    throw error;
  }
  await verifySubject();
  return { receiptId, worldInstanceId: command.worldInstanceId, version: command.expectedVersion + 1 };
}

/** Private BO foundation projection, read in a single SQLite snapshot. */
export async function readGardenFoundation(db: D1Database, context: RequestContext, subject: AvatarWorldSubject,
  instanceId: Target["worldInstanceId"], authorize: (target: AvatarWorldSubject, instance: Target["worldInstanceId"]) => Promise<GardenAdmission>) {
  const actor = context.actor;
  if (actor?.actorType !== "user" || actor.support || typeof authorize !== "function") denied();
  const access = await authorize(subject, instanceId);
  if (!access || access.surface !== "BO" || !["Founder","Manager"].includes(access.role) ||
      access.actorId !== actor.actorId || access.centerId !== subject.centerId) denied();
  const row = await db.prepare(`
    SELECT g.version, w.version AS worldVersion, t.layout_key AS layoutKey, t.revision AS templateRevision,
      COALESCE((SELECT json_extract(state,'$.pots') FROM pinoria_garden_actions
        WHERE world_id=g.world_instance_id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1),'{}') AS pots,
      (SELECT json_extract(state,'$.formation') FROM pinoria_garden_actions
        WHERE world_id=g.world_instance_id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1) AS formation,
      COALESCE((SELECT json_extract(state,'$.plants') FROM pinoria_garden_actions
        WHERE world_id=g.world_instance_id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1),'{}') AS placements,
      (SELECT json_group_array(json_object('lane',lane,'slot',slot)) FROM
        (SELECT lane,slot FROM pinoria_garden_capacity WHERE world_instance_id=g.world_instance_id ORDER BY lane,slot)) AS capacity,
      (SELECT json_group_array(json_object('itemId',i.item_id,'kind',d.kind,'quantity',i.quantity,
        'duplicateCredits',e.duplicate_credits,'revision',h.revision,'enabled',h.enabled))
       FROM pinoria_garden_inventory i JOIN pinoria_garden_items d ON d.id=i.item_id
       JOIN pinoria_garden_item_heads h ON h.item_id=i.item_id
       LEFT JOIN pinoria_garden_expert_credits e ON e.self_id=i.self_id AND e.item_id=i.item_id
       WHERE i.self_id=g.self_id) AS inventory
    FROM pinoria_garden_instances g JOIN pinoria_world_instances w ON w.id=g.world_instance_id
    JOIN pinoria_garden_templates t ON t.world_id=w.world_id AND t.status='ACTIVE'
    JOIN (${eligibleAvatarWorldLearnerSql}) l ON l.student_profile_id=w.student_profile_id
    WHERE l.scope_count=1 AND l.student_profile_id=? AND l.person_id=? AND l.self_version=? AND l.affiliation_version=?
      AND g.self_id=? AND w.id=? AND w.status='LIVE'
  `).bind(subject.selfId, subject.centerId, subject.studentProfileId, subject.personId, subject.selfVersion,
    subject.affiliationVersion, subject.selfId, instanceId).first<{version:number;worldVersion:number;layoutKey:string;templateRevision:number;formation:string|null;pots:string;placements:string;capacity:string;inventory:string}>();
  if (!row) denied();
  return {...row, worldInstanceId:instanceId, formation:row.formation?JSON.parse(row.formation) as unknown:null,pots:JSON.parse(row.pots) as unknown,placements:JSON.parse(row.placements) as unknown,capacity:JSON.parse(row.capacity) as unknown, inventory:JSON.parse(row.inventory) as unknown};
}
