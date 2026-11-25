/** PAP-2287 PLT-LEAD: aggregate read boundary; scope comes from BO authorization. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export interface LeadReadScope { global: boolean; centerIds: readonly string[] }
export interface LeadListInput { q?: string; status?: "ACTIVE" | "ARCHIVED"; limit?: number; cursor?: string }
interface LeadRow {
  id: string; phone: string; contactDisplayName: string | null; status: "ACTIVE" | "ARCHIVED";
  primaryContactMemberId: string | null; version: number; createdAt: string; updatedAt: string;
  createdBy: string | null; updatedBy: string | null; centerId: string | null;
  memberCount: number; intentCount: number;
}
interface DetailRow extends LeadRow { membersJson: string; relationshipsJson: string; intentsJson: string }
function invalid(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message: "Invalid Lead query", category: "validation", httpStatus: 400 });
}
function missing(): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: "Lead not found", category: "not_found", httpStatus: 404 });
}
const center = "json_extract(i.provenance_json,'$.centerId')";
/** Use in the same SQL statement as the projection, before search/pagination. */
export function leadAggregateScopeSql(scope: LeadReadScope): { sql: string; args: string[] } {
  if (scope.global === true) return { sql: "1=1", args: [] };
  const ids = [...new Set(scope.centerIds)].sort();
  if (ids.length === 0 || ids.some(id => !isCanonicalId(id))) return { sql: "1=0", args: [] };
  return { sql: `EXISTS(SELECT 1 FROM acquisition_intents i WHERE i.lead_id=l.id AND ${center} IN (${ids.map(() => "?").join(",")}))
    AND (SELECT count(DISTINCT ${center}) FROM acquisition_intents i WHERE i.lead_id=l.id)=1
    AND NOT EXISTS(SELECT 1 FROM acquisition_intents i WHERE i.lead_id=l.id AND ${center} IS NULL)`, args: ids };
}
const fields = `l.id,l.normalized_contact_value phone,l.contact_display_name contactDisplayName,l.status,
 l.primary_contact_member_id primaryContactMemberId,l.version,l.created_at createdAt,l.updated_at updatedAt,l.created_by createdBy,l.updated_by updatedBy,
 (SELECT CASE WHEN count(*)=count(${center}) AND count(DISTINCT ${center})=1 THEN min(${center}) ELSE NULL END FROM acquisition_intents i WHERE i.lead_id=l.id) centerId,
 (SELECT count(*) FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE') memberCount,
 (SELECT count(*) FROM acquisition_intents i WHERE i.lead_id=l.id) intentCount`;
async function queryKey(scope: LeadReadScope, q: string, status: string | null): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify([scope.global, [...new Set(scope.centerIds)].sort(), q, status]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), b => b.toString(16).padStart(2,"0")).join("");
}
function decodeCursor(raw: string, key: string): { at: string; id: string } {
  if (raw.length > 512) invalid();
  try {
    const v = JSON.parse(atob(raw)) as { key?: unknown; at?: unknown; id?: unknown };
    if (v.key !== key || typeof v.at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v.at) || typeof v.id !== "string" || !isCanonicalId(v.id)) invalid();
    return { at: v.at, id: v.id };
  } catch { return invalid(); }
}
export class LeadHouseholdReadService {
  constructor(private readonly db: D1Database) {}
  async list(scope: LeadReadScope, input: LeadListInput = {}) {
    const limit = input.limit ?? 30;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (input.status !== undefined && !["ACTIVE","ARCHIVED"].includes(input.status)) || (input.q !== undefined && typeof input.q !== "string")) invalid();
    const q = input.q?.trim() ?? "";
    if (q.length > 160) invalid();
    const key = await queryKey(scope,q,input.status ?? null);
    const access = leadAggregateScopeSql(scope);
    const where = [access.sql]; const args: unknown[] = [...access.args];
    if (input.status) { where.push("l.status=?"); args.push(input.status); }
    if (q) {
      const pattern = "%" + q.replace(/[!%_]/g,"!$&") + "%";
      where.push("(l.normalized_contact_value LIKE ? ESCAPE '!' OR l.contact_display_name LIKE ? ESCAPE '!' OR EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE' AND m.display_name LIKE ? ESCAPE '!'))");
      args.push(pattern,pattern,pattern);
    }
    if (input.cursor !== undefined) {
      if (typeof input.cursor !== "string") invalid();
      const cursor = decodeCursor(input.cursor,key);
      where.push("(l.updated_at<? OR (l.updated_at=? AND l.id<?))"); args.push(cursor.at,cursor.at,cursor.id);
    }
    const rows = (await this.db.prepare(`SELECT ${fields} FROM acquisition_leads l WHERE ${where.join(" AND ")} ORDER BY l.updated_at DESC,l.id DESC LIMIT ?`).bind(...args,limit+1).all<LeadRow>()).results;
    const hasMore = rows.length > limit;
    const items = rows.slice(0,limit);
    const last = items.at(-1);
    return { items, hasMore, nextCursor: hasMore && last ? btoa(JSON.stringify({ key, at:last.updatedAt,id:last.id })) : null };
  }
  async get(scope: LeadReadScope, id: string) {
    if (!isCanonicalId(id)) invalid();
    const access = leadAggregateScopeSql(scope);
    const row = await this.db.prepare(`SELECT ${fields},
      (SELECT json_group_array(json_object('id',m.id,'displayName',m.display_name,'intendedRoles',json(m.intended_roles_json),'gender',m.gender,'birthPrecision',m.birth_precision,'birthYear',m.birth_year,'birthMonth',m.birth_month,'birthDay',m.birth_day,'reportedAge',m.reported_age,'ageObservedAt',m.age_observed_at,'interestProgram',m.interest_program,'interestPath',m.interest_path,'status',m.status,'version',m.version)) FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE') membersJson,
      (SELECT json_group_array(json_object('id',r.id,'fromMemberId',r.from_member_id,'toMemberId',r.to_member_id,'relationLabel',r.relation_label,'status',r.status,'version',r.version)) FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.status<>'RETIRED') relationshipsJson,
      (SELECT json_group_array(json_object('id',i.id,'kind',i.intent_kind,'sourceBrand',i.source_brand,'sourceSurface',i.source_surface,'status',i.status,'createdAt',i.created_at,'version',i.version)) FROM (SELECT * FROM acquisition_intents WHERE lead_id=l.id ORDER BY created_at DESC,id DESC LIMIT 50) i) intentsJson
      FROM acquisition_leads l WHERE l.id=? AND ${access.sql}`).bind(id,...access.args).first<DetailRow>();
    if (!row) return missing();
    const { membersJson, relationshipsJson, intentsJson, ...lead } = row;
    return { ...lead, members: JSON.parse(membersJson) as unknown[], relationships: JSON.parse(relationshipsJson) as unknown[], intents: JSON.parse(intentsJson) as unknown[], intentHistoryHasMore: lead.intentCount > 50 };
  }
}
