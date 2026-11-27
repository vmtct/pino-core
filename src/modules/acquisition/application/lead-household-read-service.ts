/** PAP-2287 PLT-LEAD: aggregate read boundary; scope comes from BO authorization. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { LeadMemberDeclaration } from "../domain/lead-household";
import type { AcquisitionIntentKind, AcquisitionIntentStatus, AcquisitionSourceBrand, AcquisitionSourceSurface } from "../domain/acquisition";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { decodeWebsiteInterest, websiteInterestPredicate, type WebsiteInterestRead, type WebsiteProgramFilter } from "./website-interest-read";

export interface LeadReadScope { global: boolean; centerIds: readonly string[] }
export interface LeadListInput { q?: string; status?: "ACTIVE" | "ARCHIVED"; program?: "AFTERSCHOOL" | "MYTIME"; path?: "ART" | "PIANO"; sort?: "UPDATED_DESC" | "CREATED_DESC"; limit?: number; cursor?: string }
export interface LeadMemberRead extends LeadMemberDeclaration { id: string; status: "ACTIVE"; version: number }
export interface LeadRelationshipRead { id: string; fromMemberId: string; toMemberId: string; relationLabel: string; status: "DECLARED" | "CONFIRMED"; version: number }
export interface LeadIntentRead { id: string; kind: AcquisitionIntentKind; sourceBrand: AcquisitionSourceBrand; sourceSurface: AcquisitionSourceSurface; status: AcquisitionIntentStatus; createdAt: string; version: number; websiteInterest?: WebsiteInterestRead | null }
interface RawIntentRead extends LeadIntentRead { websiteInterestRaw?: string | null }
function intentRead(row: RawIntentRead): LeadIntentRead {
  const { websiteInterestRaw, ...base } = row;
  return websiteInterestRaw === undefined ? base : { ...base, websiteInterest: decodeWebsiteInterest(websiteInterestRaw) };
}
export interface LeadRow {
  id: string; phone: string; contactDisplayName: string | null; status: "ACTIVE" | "ARCHIVED";
  primaryContactMemberId: string | null; version: number; createdAt: string; updatedAt: string;
  createdBy: string | null; updatedBy: string | null; centerId: string | null;
  memberCount: number; intentCount: number;
  websiteSubmittedName?: string | null; websiteProgram?: WebsiteProgramFilter | null;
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
async function cursorTag(secret:string,context:unknown[],at:string,id:string):Promise<string>{
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const data=new TextEncoder().encode(JSON.stringify(["pino.lead.cursor.v1",context,at,id]));
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,data)),b=>b.toString(16).padStart(2,"0")).join("");
}
async function decodeCursor(raw:string,secret:string,context:unknown[]):Promise<{at:string;id:string}>{
  if(raw.length>512)invalid();
  try{const v=JSON.parse(atob(raw)) as {tag?:unknown;at?:unknown;id?:unknown};
    if(typeof v.at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v.at)||typeof v.id!=="string"||!isCanonicalId(v.id)||typeof v.tag!=="string"||!/^([0-9a-f]{64})$/.test(v.tag))invalid();
    const expected=await cursorTag(secret,context,v.at,v.id);let mismatch=0;for(let i=0;i<64;i++)mismatch|=expected.charCodeAt(i)^v.tag.charCodeAt(i);if(mismatch)invalid();return {at:v.at,id:v.id};
  }catch{return invalid();}
}
async function encodeCursor(secret:string,context:unknown[],at:string,id:string):Promise<string>{return btoa(JSON.stringify({at,id,tag:await cursorTag(secret,context,at,id)}));}
export class LeadHouseholdReadService {
  constructor(private readonly db: D1Database, private readonly cursorSecret: string, private readonly websiteSchemaAdmitted = false) {
    if(new TextEncoder().encode(cursorSecret).length<32)throw new Error("Lead cursor key unavailable");
  }
  private get readFields(): string {
    if (!this.websiteSchemaAdmitted) return fields;
    const latest = "FROM acquisition_intents wi WHERE wi.lead_id=l.id AND wi.website_interest_json IS NOT NULL ORDER BY wi.created_at DESC,wi.id DESC LIMIT 1";
    return fields + ",(SELECT json_extract(wi.website_interest_json,'$.contactName') " + latest + ") websiteSubmittedName,(SELECT json_extract(wi.website_interest_json,'$.interest.program') " + latest + ") websiteProgram";
  }
  private get intentFields(): string { return this.websiteSchemaAdmitted ? ",'websiteInterestRaw',i.website_interest_json" : ""; }
  async list(scope: LeadReadScope, input: LeadListInput = {}) {
    const limit = input.limit ?? 30;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (input.status !== undefined && !["ACTIVE","ARCHIVED"].includes(input.status)) || (input.q !== undefined && typeof input.q !== "string")) invalid();
    const q = input.q?.trim() ?? "";
    if (q.length > 160) invalid();
    if((input.program!==undefined&&!["AFTERSCHOOL","MYTIME"].includes(input.program))||(input.path!==undefined&&!["ART","PIANO"].includes(input.path))||(input.sort!==undefined&&!["UPDATED_DESC","CREATED_DESC"].includes(input.sort)))invalid();
    const sort=input.sort??"UPDATED_DESC";const column=sort==="CREATED_DESC"?"l.created_at":"l.updated_at";
    const context=["list",scope.global,[...new Set(scope.centerIds)].sort(),q,input.status??null,input.program??null,input.path??null,sort];
    if(this.websiteSchemaAdmitted)context.push("website-v1");
    const access = leadAggregateScopeSql(scope);
    const where = [access.sql]; const args: unknown[] = [...access.args];
    if (input.status) { where.push("l.status=?"); args.push(input.status); }
    if (q) {
      const pattern = "%" + q.replace(/[!%_]/g,"!$&") + "%";
      const website = this.websiteSchemaAdmitted ? " OR EXISTS(SELECT 1 FROM acquisition_intents wi WHERE wi.lead_id=l.id AND json_extract(wi.website_interest_json,'$.contactName') LIKE ? ESCAPE '!')" : "";
      where.push("(l.normalized_contact_value LIKE ? ESCAPE '!' OR l.contact_display_name LIKE ? ESCAPE '!' OR EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE' AND m.display_name LIKE ? ESCAPE '!')" + website + ")");
      args.push(pattern,pattern,pattern); if (this.websiteSchemaAdmitted) args.push(pattern);
    }
    if(input.program||input.path){const filters=["m.lead_id=l.id","m.status='ACTIVE'"];const kinds=["AFTERSCHOOL_ART","AFTERSCHOOL_PIANO","MYTIME_ACRYLIC","MYTIME_PIANO"].filter(k=>(!input.program||k.startsWith(input.program+"_"))&&(!input.path||(input.path==="ART"?k.endsWith("_ART")||k.endsWith("_ACRYLIC"):k.endsWith("_PIANO"))));filters.push("EXISTS(SELECT 1 FROM json_each(m.interest_kinds_json) j WHERE j.value IN ("+kinds.map(()=>"?").join(",")+"))");args.push(...kinds);const memberPredicate="EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE "+filters.join(" AND ")+")"; if(this.websiteSchemaAdmitted){const website=websiteInterestPredicate(input.program,input.path);where.push("("+memberPredicate+" OR "+website.sql+")");args.push(...website.args);}else where.push(memberPredicate);}
    if (input.cursor !== undefined) {
      if (typeof input.cursor !== "string") invalid();
      const cursor = await decodeCursor(input.cursor,this.cursorSecret,context);
      where.push("("+column+"<? OR ("+column+"=? AND l.id<?))"); args.push(cursor.at,cursor.at,cursor.id);
    }
    const rows = (await this.db.prepare(`SELECT ${this.readFields} FROM acquisition_leads l WHERE ${where.join(" AND ")} ORDER BY ${column} DESC,l.id DESC LIMIT ?`).bind(...args,limit+1).all<LeadRow>()).results;
    const hasMore = rows.length > limit;
    const items = rows.slice(0,limit);
    const last = items.at(-1);
    return { items, hasMore, nextCursor: hasMore && last ? await encodeCursor(this.cursorSecret,context,sort==="CREATED_DESC"?last.createdAt:last.updatedAt,last.id) : null };
  }
  async get(scope: LeadReadScope, id: string) {
    if (!isCanonicalId(id)) invalid();
    const access = leadAggregateScopeSql(scope);
    const row = await this.db.prepare(`SELECT ${this.readFields},
      (SELECT json_group_array(json_object('id',m.id,'displayName',m.display_name,'intendedRoles',json(m.intended_roles_json),'gender',m.gender,'birthPrecision',m.birth_precision,'birthYear',m.birth_year,'birthMonth',m.birth_month,'birthDay',m.birth_day,'reportedAge',m.reported_age,'ageObservedAt',m.age_observed_at,'interestKinds',json(m.interest_kinds_json),'status',m.status,'version',m.version)) FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE') membersJson,
      (SELECT json_group_array(json_object('id',r.id,'fromMemberId',r.from_member_id,'toMemberId',r.to_member_id,'relationLabel',r.relation_label,'status',r.status,'version',r.version)) FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.status<>'RETIRED') relationshipsJson,
      (SELECT json_group_array(json_object('id',i.id,'kind',i.intent_kind,'sourceBrand',i.source_brand,'sourceSurface',i.source_surface,'status',i.status,'createdAt',i.created_at,'version',i.version${this.intentFields})) FROM (SELECT * FROM acquisition_intents WHERE lead_id=l.id ORDER BY created_at DESC,id DESC LIMIT 50) i) intentsJson
      FROM acquisition_leads l WHERE l.id=? AND ${access.sql}`).bind(id,...access.args).first<DetailRow>();
    if (!row) return missing();
    const { membersJson, relationshipsJson, intentsJson, ...lead } = row;
    return { ...lead, members: JSON.parse(membersJson) as LeadMemberRead[], relationships: JSON.parse(relationshipsJson) as LeadRelationshipRead[], intents: (JSON.parse(intentsJson) as RawIntentRead[]).map(intentRead), intentHistoryHasMore: lead.intentCount > 50 };
  }
  async history(scope: LeadReadScope, id: string, input: {limit?: number; cursor?: string} = {}) {
    if (!isCanonicalId(id)) invalid();
    const limit=input.limit??50;
    if (!Number.isSafeInteger(limit)||limit<1||limit>100) invalid();
    const context=["history",scope.global,[...new Set(scope.centerIds)].sort(),id];
    if(this.websiteSchemaAdmitted)context.push("website-v1");
    const access=leadAggregateScopeSql(scope);
    const args:unknown[]=[];
    let predicate="";
    if(input.cursor!==undefined){
      if(typeof input.cursor!=="string")invalid();
      const c=await decodeCursor(input.cursor,this.cursorSecret,context);
      predicate=" AND (created_at<? OR (created_at=? AND id<?))";
      args.push(c.at,c.at,c.id);
    }
    const row=await this.db.prepare(`SELECT (SELECT json_group_array(json_object('id',i.id,'kind',i.intent_kind,'sourceBrand',i.source_brand,'sourceSurface',i.source_surface,'status',i.status,'createdAt',i.created_at,'version',i.version${this.intentFields})) FROM (SELECT * FROM acquisition_intents WHERE lead_id=l.id${predicate} ORDER BY created_at DESC,id DESC LIMIT ?) i) itemsJson FROM acquisition_leads l WHERE l.id=? AND ${access.sql}`).bind(...args,limit+1,id,...access.args).first<{itemsJson:string}>();
    if(!row)return missing();
    const rows=(JSON.parse(row.itemsJson) as RawIntentRead[]).map(intentRead);
    const hasMore=rows.length>limit;
    const items=rows.slice(0,limit);
    const last=items.at(-1);
    return {items,hasMore,nextCursor:hasMore&&last?await encodeCursor(this.cursorSecret,context,last.createdAt,last.id):null};
  }

}
