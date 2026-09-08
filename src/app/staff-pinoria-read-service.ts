import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

export interface StaffPinoriaProjection {
  staffMemberId: CanonicalId<"staff_member">;
  personId: CanonicalId<"person"> | null;
  pinoriaSelfId: CanonicalId<"pinoria_self"> | null;
  selfStatus: "ACTIVE" | "ARCHIVED" | null;
  character: {
    id: CanonicalId<"pinoria_character">;
    config: Record<string, string>;
    loadout: { version: number; slots: Record<string, CanonicalId<"pinoria_wearable_variant">> } | null;
  } | null;
  presence: {
    state: "OFF_HOUSE" | "PRESENT";
    centerId: CanonicalId<"center"> | null;
    timekeepingSessionId: CanonicalId<"workforce_timekeeping_session"> | null;
    checkedInAt: string | null;
  };
}

interface IdentityRow {
  person_id: string;
  self_id: string | null;
  self_status: "ACTIVE" | "ARCHIVED" | null;
  character_id: string | null;
  config_json: string | null;
  loadout_version: number | null;
}
interface PresenceRow { id: string; center_id: string; check_in_at: string }
interface SlotRow { slot: string; variant_id: string }

export class StaffPinoriaReadService {
  constructor(private readonly db: D1Database) {}

  async get(staffMemberId: CanonicalId<"staff_member">): Promise<StaffPinoriaProjection> {
    const identity = await this.db.prepare(`
      SELECT l.person_id,ps.id self_id,ps.status self_status,c.id character_id,c.config_json,lo.version loadout_version
      FROM person_staff_member_links l
      LEFT JOIN pinoria_selfs ps ON ps.person_id=l.person_id
      LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
      LEFT JOIN pinoria_character_loadouts lo ON lo.character_id=c.id
      WHERE l.staff_member_id=?
    `).bind(staffMemberId).first<IdentityRow>();
    const presence = await this.db.prepare(`
      SELECT id,center_id,check_in_at
      FROM workforce_timekeeping_sessions
      WHERE staff_member_id=? AND status='OPEN'
    `).bind(staffMemberId).first<PresenceRow>();

    const personId = identity ? parseCanonicalId<"person">(identity.person_id) : null;
    const pinoriaSelfId = identity?.self_id ? parseCanonicalId<"pinoria_self">(identity.self_id) : null;
    const characterId = identity?.character_id ? parseCanonicalId<"pinoria_character">(identity.character_id) : null;
    let character: StaffPinoriaProjection["character"] = null;
    if (characterId) {
      if (!identity?.config_json) invalid("Staff Pinoria character projection is incomplete");
      const slots = await this.db.prepare(`SELECT slot,variant_id FROM pinoria_character_loadout_slots WHERE character_id=? ORDER BY slot`).bind(characterId).all<SlotRow>();
      character = {
        id: characterId,
        config: parseConfig(identity.config_json),
        loadout: identity.loadout_version === null ? null : {
          version: identity.loadout_version,
          slots: Object.fromEntries(slots.results.map((row) => [row.slot, parseCanonicalId<"pinoria_wearable_variant">(row.variant_id)])),
        },
      };
    }

    return {
      staffMemberId,
      personId,
      pinoriaSelfId,
      selfStatus: identity?.self_status ?? null,
      character,
      presence: presence ? {
        state: "PRESENT",
        centerId: parseCanonicalId<"center">(presence.center_id),
        timekeepingSessionId: parseCanonicalId<"workforce_timekeeping_session">(presence.id),
        checkedInAt: presence.check_in_at,
      } : { state: "OFF_HOUSE", centerId: null, timekeepingSessionId: null, checkedInAt: null },
    };
  }
}

function parseConfig(value: string): Record<string, string> {
  let parsed: unknown;
  try { parsed = JSON.parse(value) as unknown; } catch { invalid("Staff Pinoria character projection is invalid"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid("Staff Pinoria character projection is invalid");
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(parsed)) {
    if (typeof item !== "string") invalid("Staff Pinoria character projection is invalid");
    result[key] = item;
  }
  return result;
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
