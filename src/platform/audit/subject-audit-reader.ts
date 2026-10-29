import { DomainError } from "../errors/domain-error";
import { ErrorCode } from "../errors/error-codes";
import { isCanonicalId } from "../ids/canonical-id";

export type AuditSubjectType = "student_profile" | "running_class" | "subscription";
export interface SubjectAuditQuery {
  subject_type: AuditSubjectType;
  subject_id: string;
  query: string;
  limit: number;
  cursor: string | null;
}
interface Position { time: string; id: string }
interface Cursor { version: 1; binding: string; position: Position; expires: number }
interface Row { id: string; occurred_at: string; actor_type: string; action: string; outcome: string }

// Labels are constants, never arbitrary audit payload/actor/description strings.
const ACTIONS: Readonly<Record<string, string>> = {
  "identity.student_created": "Tạo học viên",
  "identity.student_updated": "Cập nhật học viên",
  "delivery.running_class_created": "Tạo lớp học",
  "delivery.running_class_updated": "Cập nhật lớp học",
  "membership.subscription_created": "Tạo Subscription",
  "membership.subscription_activated": "Kích hoạt Subscription",
  "membership.subscription_superseded": "Thay thế Subscription",
  "membership.subscription_completed": "Hoàn tất Subscription",
  "membership.subscription_cancelled": "Huỷ Subscription",
};
export function auditInput(value: unknown): SubjectAuditQuery {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !["subject_type", "subject_id", "query", "limit", "cursor"].includes(key))) invalid();
  if (body.subject_type !== "student_profile" && body.subject_type !== "running_class" && body.subject_type !== "subscription") invalid();
  if (typeof body.subject_id !== "string" || !isCanonicalId(body.subject_id)) invalid();
  const query = body.query ?? "", limit = body.limit ?? 50, cursor = body.cursor ?? null;
  if (typeof query !== "string" || query.length > 120 || [...query].some(c => c.charCodeAt(0) < 32)) invalid();
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) invalid();
  if (cursor !== null && (typeof cursor !== "string" || cursor.length < 1 || cursor.length > 2048)) invalid();
  return { subject_type: body.subject_type, subject_id: body.subject_id, query: query.trim().toLowerCase(), limit, cursor };
}

export class SubjectAuditReader {
  constructor(private readonly db: D1Database, private readonly secret: string, private readonly environment: string) {}

  async page(input: SubjectAuditQuery, authorizationBinding: string, centerId: string | null) {
    const binding = JSON.stringify(["subject-audit-v1", this.environment, input.subject_type, input.subject_id, input.query, authorizationBinding]);
    const key = await this.key();
    const position = input.cursor ? await this.decode(input.cursor, binding, key) : null;
    // Scoped actors may not inherit events whose historical Center cannot be proved.
    // This check covers ALL events, before search/pagination. It never returns counts.
    if (centerId !== null) {
      const unproved = await this.db.prepare(`SELECT 1 FROM audit_events
        WHERE subject_type=? AND subject_id=? AND environment=?
          AND (json_type(payload_json,'$.centerId') IS NOT 'text' OR json_extract(payload_json,'$.centerId')<>?
            OR (json_type(payload_json,'$.beforeCenterId') IS NOT NULL
              AND (json_type(payload_json,'$.beforeCenterId') IS NOT 'text' OR json_extract(payload_json,'$.beforeCenterId')<>?))) LIMIT 1`)
        .bind(input.subject_type, input.subject_id, this.environment, centerId, centerId).first();
      if (unproved) scopeUnresolved();
    }
    const labelCase = `CASE action ${Object.entries(ACTIONS).map(() => "WHEN ? THEN ?").join(" ")} ELSE 'Cập nhật bản ghi' END`;
    const labels = Object.entries(ACTIONS).flat();
    // Search operates on exactly the disclosed projection. Never search payloads,
    // actor IDs, request IDs, emails or hidden fields (including through totals).
    const rows = (await this.db.prepare(`SELECT id,occurred_at,actor_type,${labelCase} action,
        CASE outcome WHEN 'succeeded' THEN 'succeeded' WHEN 'denied' THEN 'denied' ELSE 'failed' END outcome
      FROM audit_events WHERE subject_type=? AND subject_id=? AND environment=?
        AND (? IS NULL OR (json_type(payload_json,'$.centerId')='text' AND json_extract(payload_json,'$.centerId')=?))
        AND (? IS NULL OR occurred_at<? OR (occurred_at=? AND id<?))
        AND (?='' OR instr(lower(${labelCase}),?)>0
          OR instr(CASE actor_type WHEN 'user' THEN 'nhân viên' ELSE 'hệ thống' END,?)>0
          OR instr(CASE outcome WHEN 'succeeded' THEN 'thành công' WHEN 'denied' THEN 'từ chối' ELSE 'thất bại' END,?)>0)
      ORDER BY occurred_at DESC,id DESC LIMIT ?`)
      .bind(...labels, input.subject_type, input.subject_id, this.environment, centerId, centerId,
        position?.time ?? null, position?.time ?? null, position?.time ?? null, position?.id ?? null,
        input.query, ...labels, input.query, input.query, input.query, input.limit + 1).all<Row>()).results;
    const selected = rows.slice(0, input.limit);
    const last = selected.at(-1);
    const nextCursor = rows.length > input.limit && last
      ? await this.encode({ version: 1, binding, position: { time: last.occurred_at, id: last.id }, expires: Date.now() + 900_000 }, key) : null;
    return {
      events: selected.map(row => ({
        id: row.id, subject_type: input.subject_type, subject_id: input.subject_id, occurred_at: row.occurred_at,
        actor_id: null, actor_label: row.actor_type === "user" ? "Nhân viên" : "Hệ thống", action: row.action, outcome: row.outcome,
        field: null, before: null, after: null, description: null, redacted: true,
      })), nextCursor,
    };
  }

  private async key() {
    if (this.secret.length < 32) throw new DomainError({ code: ErrorCode.Internal, message: "Audit history is unavailable", category: "internal", httpStatus: 500 });
    const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pino.subject-audit.cursor.v1\0" + this.secret));
    return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  private async encode(cursor: Cursor, key: CryptoKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(cursor))));
    const bytes = new Uint8Array(iv.length + ciphertext.length); bytes.set(iv); bytes.set(ciphertext, iv.length);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  private async decode(token: string, binding: string, key: CryptoKey): Promise<Position> {
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(token)) invalid();
      const bytes = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const decoded = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      const cursor = JSON.parse(new TextDecoder().decode(decoded)) as Cursor;
      if (cursor.version !== 1 || cursor.binding !== binding || !Number.isFinite(cursor.expires) || cursor.expires < Date.now()
        || !isCanonicalId(cursor.position.id) || !Number.isFinite(Date.parse(cursor.position.time))) invalid();
      return cursor.position;
    } catch { invalid(); }
  }
}
function invalid(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid subject audit request or cursor", category: "validation", httpStatus: 400 }); }
export function scopeUnresolved(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Historical audit scope cannot be verified", category: "conflict", httpStatus: 409 }); }
