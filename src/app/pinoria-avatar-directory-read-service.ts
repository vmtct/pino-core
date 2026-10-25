import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId } from "../platform/ids/canonical-id";

export const AVATAR_STATUSES = ["IDENTITY_UNLINKED", "SELF_MISSING", "SELF_ARCHIVED", "CHARACTER_MISSING", "READY"] as const;
type AvatarStatus = typeof AVATAR_STATUSES[number];
type SubjectStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED" | "MIXED";
export interface AvatarDirectoryQuery {
  limit: number; cursor: string | null; q: string;
  subjectType: "ALL" | "STAFF" | "LEARNER";
  avatarStatus: "ALL" | AvatarStatus;
  subjectStatus: "ALL" | SubjectStatus;
}
export interface AvatarDirectoryItem {
  rowKey: string; personId: string | null; pinoriaSelfId: string | null;
  selfStatus: "ACTIVE" | "ARCHIVED" | null; characterId: string | null;
  displayName: string; subjectTypes: ("STAFF" | "LEARNER")[];
  staffMemberId: string | null; studentProfileId: string | null;
  subjectStatus: SubjectStatus;
  subjectStatuses: { staff: "ACTIVE" | "INACTIVE" | null; learner: "ACTIVE" | "INACTIVE" | "ARCHIVED" | null };
  avatarStatus: AvatarStatus; loadoutVersion: number | null; equippedCount: number | null;
}
export interface AvatarDirectoryPage { items: AvatarDirectoryItem[]; nextCursor: string | null }
interface Row {
  row_key: string; person_id: string | null; self_id: string | null; self_status: "ACTIVE" | "ARCHIVED" | null;
  character_id: string | null; display_name: string; staff_id: string | null; learner_id: string | null;
  staff_status: "ACTIVE" | "INACTIVE" | null; learner_status: "ACTIVE" | "INACTIVE" | "ARCHIVED" | null;
  subject_status: SubjectStatus; avatar_status: AvatarStatus; loadout_version: number | null; equipped_count: number | null;
  inconsistent: number;
}

export function avatarDirectoryInput(value: unknown): AvatarDirectoryQuery {
  if (value === undefined) value = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !["limit", "cursor", "q", "subjectType", "avatarStatus", "subjectStatus"].includes(key))) invalid();
  const { limit = 25, cursor = null, q = "", subjectType = "ALL", avatarStatus = "ALL", subjectStatus = "ALL" } = body;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid();
  if (cursor !== null && (typeof cursor !== "string" || cursor.length < 1 || cursor.length > 4096)) invalid();
  if (typeof q !== "string" || q.length > 120 || [...q].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) invalid();
  if (subjectType !== "ALL" && subjectType !== "STAFF" && subjectType !== "LEARNER") invalid();
  if (typeof avatarStatus !== "string" || !["ALL", ...AVATAR_STATUSES].includes(avatarStatus)) invalid();
  if (typeof subjectStatus !== "string" || !["ALL", "ACTIVE", "INACTIVE", "ARCHIVED", "MIXED"].includes(subjectStatus)) invalid();
  // Match SQLite lower(): ASCII folds, other Unicode code points are preserved.
  // Full JavaScript case-folding would make exact names such as “Đặng Ánh” miss.
  const normalizedQuery = q.trim().replace(/[A-Z]/g, char => char.toLowerCase());
  return { limit, cursor, q: normalizedQuery, subjectType, avatarStatus: avatarStatus as AvatarDirectoryQuery["avatarStatus"], subjectStatus: subjectStatus as AvatarDirectoryQuery["subjectStatus"] };
}

/** Cross-domain, private BO read composition. No provisioning, registry sync or domain writes. */
export class PinoriaAvatarDirectoryReadService {
  constructor(private readonly db: D1Database, private readonly secret: string, private readonly environment: string) {}

  async page(input: AvatarDirectoryQuery, actorUserId: string): Promise<AvatarDirectoryPage> {
    const binding = JSON.stringify(["avatar-directory-v1", this.environment, actorUserId, "GLOBAL", input.q, input.subjectType, input.avatarStatus, input.subjectStatus]);
    const position = input.cursor ? await this.decode(input.cursor, binding) : null;
    // Scope is GLOBAL-only: neither Staff nor Student has total canonical Center
    // ownership (especially unprovisioned subjects). Caller-selected Center,
    // enrollment or a recent visit must never manufacture that authority.
    const rows = (await this.db.prepare(`WITH subjects AS (
      SELECT CASE WHEN l.person_id IS NULL THEN 'STAFF:'||s.id ELSE 'PERSON:'||l.person_id END row_key,
        l.person_id, s.id staff_id, NULL learner_id, s.display_label staff_name, NULL learner_name,
        upper(s.status) staff_status, NULL learner_status
      FROM workforce_staff_members s LEFT JOIN person_staff_member_links l ON l.staff_member_id=s.id
      UNION ALL
      SELECT CASE WHEN l.person_id IS NULL THEN 'LEARNER:'||s.id ELSE 'PERSON:'||l.person_id END,
        l.person_id, NULL, s.id, NULL, s.display_name, NULL, s.status
      FROM student_profiles s LEFT JOIN person_student_profile_links l ON l.student_profile_id=s.id
    ), people AS (
      SELECT row_key, max(person_id) person_id, max(staff_id) staff_id, max(learner_id) learner_id,
        coalesce(max(staff_name),max(learner_name)) display_name,
        max(staff_status) staff_status, max(learner_status) learner_status
      FROM subjects GROUP BY row_key
    ), projection AS (
      SELECT p.*, ps.id self_id, ps.status self_status, c.id character_id, lo.version loadout_version,
        CASE WHEN lo.character_id IS NULL THEN NULL ELSE
          (SELECT count(*) FROM pinoria_character_loadout_slots sl WHERE sl.character_id=c.id) END equipped_count,
        CASE WHEN p.staff_status IS NOT NULL AND p.learner_status IS NOT NULL AND p.staff_status<>p.learner_status
          THEN 'MIXED' ELSE coalesce(p.staff_status,p.learner_status) END subject_status,
        CASE WHEN p.person_id IS NULL THEN 'IDENTITY_UNLINKED' WHEN ps.id IS NULL THEN 'SELF_MISSING'
          WHEN ps.status='ARCHIVED' THEN 'SELF_ARCHIVED' WHEN c.id IS NULL THEN 'CHARACTER_MISSING' ELSE 'READY' END avatar_status,
        CASE WHEN (p.person_id IS NOT NULL AND person.id IS NULL)
          OR (lo.character_id IS NOT NULL AND ((lo.pinoria_self_id IS NOT NULL AND lo.pinoria_self_id IS NOT ps.id)
            OR (lo.student_profile_id IS NOT NULL AND lo.student_profile_id IS NOT c.student_profile_id)))
          OR (c.student_profile_id IS NOT NULL AND c.student_profile_id IS NOT p.learner_id)
          OR EXISTS(SELECT 1 FROM pinoria_characters legacy WHERE legacy.student_profile_id=p.learner_id AND legacy.pinoria_self_id IS NOT ps.id)
          THEN 1 ELSE 0 END inconsistent
      FROM people p LEFT JOIN persons person ON person.id=p.person_id
      LEFT JOIN pinoria_selfs ps ON ps.person_id=person.id
      LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
      LEFT JOIN pinoria_character_loadouts lo ON lo.character_id=c.id
    ) SELECT * FROM projection WHERE (? IS NULL OR row_key>?)
      AND (?='' OR instr(lower(display_name),?)>0)
      AND (?='ALL' OR (?='STAFF' AND staff_id IS NOT NULL) OR (?='LEARNER' AND learner_id IS NOT NULL))
      AND (?='ALL' OR avatar_status=? OR inconsistent=1)
      AND (?='ALL' OR subject_status=?)
      ORDER BY row_key COLLATE BINARY ASC LIMIT ?`)
      .bind(position, position, input.q, input.q, input.subjectType, input.subjectType, input.subjectType,
        input.avatarStatus, input.avatarStatus, input.subjectStatus, input.subjectStatus, input.limit + 1).all<Row>()).results;
    if (rows.some(row => row.inconsistent)) conflict();
    const selected = rows.slice(0, input.limit);
    const items: AvatarDirectoryItem[] = selected.map(row => ({
      rowKey: row.row_key, personId: row.person_id, pinoriaSelfId: row.self_id, selfStatus: row.self_status,
      characterId: row.character_id, displayName: row.display_name,
      subjectTypes: [...(row.staff_id ? ["STAFF" as const] : []), ...(row.learner_id ? ["LEARNER" as const] : [])],
      staffMemberId: row.staff_id, studentProfileId: row.learner_id, subjectStatus: row.subject_status,
      subjectStatuses: { staff: row.staff_status, learner: row.learner_status }, avatarStatus: row.avatar_status,
      loadoutVersion: row.loadout_version, equippedCount: row.equipped_count,
    }));
    return { items, nextCursor: rows.length > input.limit && selected.length
      ? await this.encode(selected.at(-1)!.row_key, binding) : null };
  }

  private async key() {
    if (this.secret.length < 32) throw new DomainError({ code: ErrorCode.Internal, message: "Avatar pagination is unavailable", category: "internal", httpStatus: 500 });
    const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pino.avatar-directory.cursor.v1\0" + this.secret));
    return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  private async encode(position: string, binding: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.key(),
      new TextEncoder().encode(JSON.stringify({ version: 1, position, binding, expires: Date.now() + 900_000 }))));
    const bytes = new Uint8Array(12 + encrypted.length); bytes.set(iv); bytes.set(encrypted, 12);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  private async decode(token: string, binding: string): Promise<string> {
    // Configuration errors remain operational errors, not invalid-input errors.
    const key = await this.key();
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(token)) invalid();
      const bytes = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      const cursor = JSON.parse(new TextDecoder().decode(plaintext)) as { version: number; position: string; binding: string; expires: number };
      const [type, id, extra] = cursor.position.split(":");
      if (cursor.version !== 1 || cursor.binding !== binding || !Number.isFinite(cursor.expires) || cursor.expires < Date.now()
        || !["PERSON", "STAFF", "LEARNER"].includes(type!) || !id || !isCanonicalId(id) || extra !== undefined) invalid();
      return cursor.position;
    } catch { invalid(); }
  }
}
function invalid(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid avatar directory request or cursor", category: "validation", httpStatus: 400 }); }
function conflict(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Avatar canonical identity is inconsistent", category: "conflict", httpStatus: 409 }); }
