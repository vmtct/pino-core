import type { RequestContext } from "./request-context";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { decryptStaffRegistrationPii } from "./staff-registration-pii";
import { decryptStaffBankProfile, encryptStaffBankProfile, normalizeStaffBankProfile, normalizeStaffBankValue,
  patchStaffBankProfile, STAFF_BANK_FIELDS, type StaffBankBinding, type StaffBankField, type StaffBankProfile } from "./staff-current-bank-profile";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

type Authority = Pick<AccessService, "validatePrincipal" | "authorizeSurface" | "authorize">;
type Membership = { membership_id: string; membership_version: number };
type Source = { id: string; version: number; pii_ciphertext: string | null };
type Current = { version: number; source_registration_id: string; source_center_id: string; source_registration_version: number; ciphertext: string; key_version: number };
type State = { membership: Membership; sources: Source[]; current: Current | null };
type Edit = { field: StaffBankField; sourceRegistrationId: string; expectedSourceRegistrationVersion: number; expectedProfileVersion: number; value: string | null };
type Target = { staff: CanonicalId<"staff_member">; center: CanonicalId<"center"> };
const PERMISSIONS = ["team.bo.access", "staff.record.view", "staff.record.update"] as const;
const validId = (x: unknown): x is string => typeof x === "string" && isCanonicalId(x);
const integer = (x: unknown, min = 1): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= min;
function invalid(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Staff bank correction", category: "validation", httpStatus: 400 }); }
function denied(): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Staff bank profile is outside the authorized record context", category: "forbidden", httpStatus: 403 }); }
function conflict(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Staff bank profile changed or could not be verified; reload", category: "conflict", httpStatus: 409 }); }
function unavailable(): never { throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Staff bank profile storage unavailable", category: "infrastructure", httpStatus: 503 }); }
function editInput(value: unknown): Edit {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const v = value as Record<string, unknown>;
  const keys = ["field","sourceRegistrationId","expectedSourceRegistrationVersion","expectedProfileVersion","value"];
  if (Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v,k)) ||
      typeof v.field !== "string" || !STAFF_BANK_FIELDS.includes(v.field as StaffBankField) ||
      !validId(v.sourceRegistrationId) || !integer(v.expectedSourceRegistrationVersion) || !integer(v.expectedProfileVersion,0)) invalid();
  const field = v.field as StaffBankField;
  let normalized: string | null;
  try { normalized = normalizeStaffBankValue(field,v.value); } catch { return invalid(); }
  return { field,sourceRegistrationId:v.sourceRegistrationId,expectedSourceRegistrationVersion:v.expectedSourceRegistrationVersion,
    expectedProfileVersion:v.expectedProfileVersion,value:normalized };
}

/** PAP-2537 local-only supplier. Immutable original registration, one canonical current version
 * stream, exact same-Center provenance. No payout, credentials, document or registration writes.
 * Do not mount until the approved migration and guarded Team contract are ready. */
export class StaffCurrentBankService {
  constructor(private readonly db: D1Database,private readonly access: Authority,private readonly secret: string,private readonly clock:()=>Date=()=>new Date()) {}
  private target(context: RequestContext,principal: AccessPrincipal,staff: unknown,center: unknown): Target {
    if(context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({code:ErrorCode.NotFound,message:"Staff bank profile unavailable",category:"not_found",httpStatus:404});
    if(!validId(staff)||!validId(center)) invalid();
    if(principal.externalProvider==="support"||(context.actor?.actorType==="user"&&(context.actor.support||context.actor.actorId!==principal.userId))) denied();
    return {staff:parseCanonicalId<"staff_member">(staff),center:parseCanonicalId<"center">(center)};
  }
  private async authorize(principal: AccessPrincipal,t: Target,write=false) {
    await this.access.validatePrincipal(principal);
    await this.access.authorizeSurface(principal,"BO",{centerId:t.center});
    const resource={centerId:t.center,targetStaffMemberId:t.staff};
    await this.access.authorize(principal,"staff.record.view",resource);
    if(write) await this.access.authorize(principal,"staff.record.update",resource);
  }
  private async read(t:Target):Promise<State>{
    const membership=await this.db.prepare("SELECT m.id membership_id,m.version membership_version FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' JOIN centers c ON c.id=m.center_id AND c.status='active' WHERE w.id=? AND w.status='active' AND c.id=?")
      .bind(t.staff,t.center).first<Membership>();
    if(!membership) denied();
    if(!validId(membership.membership_id)||!integer(membership.membership_version)) conflict();
    const sources=(await this.db.prepare("SELECT id,version,pii_ciphertext FROM workforce_staff_registration_requests WHERE approved_staff_member_id=? AND selected_center_id=? AND status='APPROVED' ORDER BY id LIMIT 2")
      .bind(t.staff,t.center).all<Source>()).results;
    if(sources.some(s=>!validId(s.id)||!integer(s.version)||!(s.pii_ciphertext===null||typeof s.pii_ciphertext==="string"))) conflict();
    const current=await this.db.prepare("SELECT version,source_registration_id,source_center_id,source_registration_version,ciphertext,key_version FROM workforce_staff_bank_profile_versions WHERE staff_member_id=? ORDER BY version DESC LIMIT 1")
      .bind(t.staff).first<Current>();
    if(current && (!integer(current.version)||current.key_version!==1||typeof current.ciphertext!=="string"||
      sources.length!==1||current.source_registration_id!==sources[0]!.id||current.source_registration_version!==sources[0]!.version||current.source_center_id!==t.center)) conflict();
    return {membership,sources,current};
  }
  private binding(t:Target,source:Source,version:number):StaffBankBinding{
    return {staffMemberId:t.staff,sourceRegistrationId:source.id,sourceCenterId:t.center,sourceRegistrationVersion:source.version,version};
  }
  private async values(t:Target,state:State):Promise<StaffBankProfile>{
    if(state.sources.length!==1) conflict();
    const source=state.sources[0]!;
    try{
      if(state.current) return await decryptStaffBankProfile(state.current.ciphertext,this.secret,this.binding(t,source,state.current.version));
      const original=source.pii_ciphertext===null?null:await decryptStaffRegistrationPii(source.pii_ciphertext,this.secret,source.id);
      return normalizeStaffBankProfile({bankName:original?.bankName??null,bankAccountNumber:original?.bankAccountNumber??null,
        bankAccountHolder:original?.bankAccountHolder??null,bankBranch:original?.bankBranch??null});
    }catch{return unavailable();}
  }
  private same(a:State,b:State){if(JSON.stringify(a)!==JSON.stringify(b)) conflict();}
  async get(context:RequestContext,principal:AccessPrincipal,staff:unknown,center:unknown){
    const t=this.target(context,principal,staff,center);
    await this.authorize(principal,t);
    const state=await this.read(t),source=state.sources.length===1?state.sources[0]!:null;
    const profile=source?await this.values(t,state):null,profileVersion=source?(state.current?.version??0):null;
    await this.authorize(principal,t);this.same(state,await this.read(t));await this.authorize(principal,t);
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_STAFF_CURRENT_BANK_VIEWED","staff_member",t.staff,
      {centerId:t.center,sourceRegistrationId:source?.id??null,sourceRegistrationVersion:source?.version??null,profileVersion,categories:["bank_profile"]},
      {type:"user",id:principal.userId},this.clock().toISOString())).run();
    await this.authorize(principal,t);this.same(state,await this.read(t));await this.authorize(principal,t);
    return {staffMemberId:t.staff,selectedCenterId:t.center,sourceRegistrationId:source?.id??null,sourceRegistrationVersion:source?.version??null,
      status:source?"AVAILABLE":state.sources.length?"AMBIGUOUS":"UNAVAILABLE",profileVersion,profile};
  }
  async update(context:RequestContext,principal:AccessPrincipal,staff:unknown,center:unknown,input:unknown){
    const t=this.target(context,principal,staff,center),edit=editInput(input);
    await this.authorize(principal,t,true);
    const state=await this.read(t),source=state.sources.length===1?state.sources[0]!:null,version=state.current?.version??0;
    if(!source||source.id!==edit.sourceRegistrationId||source.version!==edit.expectedSourceRegistrationVersion||version!==edit.expectedProfileVersion) conflict();
    const previous=await this.values(t,state),patch=patchStaffBankProfile(previous,edit.field,edit.value);
    const receipt=(v:number,changed:boolean)=>({staffMemberId:t.staff,selectedCenterId:t.center,sourceRegistrationId:source.id,
      sourceRegistrationVersion:source.version,profileVersion:v,field:edit.field,changed});
    await this.authorize(principal,t,true);this.same(state,await this.read(t));await this.authorize(principal,t,true);
    if(!patch.changed) return receipt(version,false);
    if(version>=Number.MAX_SAFE_INTEGER) conflict();
    let cipher:string;
    try{cipher=await encryptStaffBankProfile(patch.profile,this.secret,this.binding(t,source,version+1));}catch{return unavailable();}
    const at=this.clock().toISOString();
    await this.authorize(principal,t,true);this.same(state,await this.read(t));await this.authorize(principal,t,true);
    // Re-attest effective actor grants in the same transaction as the append and audit.
    const authorityGuard=this.db.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active' AND u.staff_member_id IS ? AND ("+
      "EXISTS (SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id WHERE a.user_id=u.id AND a.status='active' AND r.status='active' AND r.role_key='founder' AND r.role_type='system' AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?)) AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))) OR "+
      "(SELECT COUNT(DISTINCT p.permission_key) FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id AND r.status='active' JOIN access_role_permissions rp ON rp.role_id=r.id JOIN access_permissions p ON p.id=rp.permission_id WHERE a.user_id=u.id AND a.status='active' AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?)) AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')) AND p.permission_key IN (?,?,?))=3)) THEN 1 ELSE abs(-9223372036854775808) END")
      .bind(principal.userId,principal.staffMemberId,t.center,t.center,...PERMISSIONS);
    const insert=this.db.prepare("INSERT INTO workforce_staff_bank_profile_versions(staff_member_id,version,source_registration_id,source_center_id,source_registration_version,ciphertext,key_version,created_at,created_by_user_id) "+
      "SELECT ?,?,?,?,?,?,1,?,? WHERE EXISTS(SELECT 1 FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' JOIN centers c ON c.id=m.center_id AND c.status='active' WHERE w.id=? AND w.status='active' AND m.id=? AND m.version=? AND c.id=?) "+
      "AND EXISTS(SELECT 1 FROM workforce_staff_registration_requests WHERE id=? AND approved_staff_member_id=? AND selected_center_id=? AND status='APPROVED' AND version=? AND pii_ciphertext IS ?) "+
      "AND (SELECT COUNT(*) FROM workforce_staff_registration_requests WHERE approved_staff_member_id=? AND selected_center_id=? AND status='APPROVED')=1 "+
      "AND COALESCE((SELECT MAX(version) FROM workforce_staff_bank_profile_versions WHERE staff_member_id=?),0)=?")
      .bind(t.staff,version+1,source.id,t.center,source.version,cipher,at,principal.userId,t.staff,state.membership.membership_id,state.membership.membership_version,t.center,
        source.id,t.staff,t.center,source.version,source.pii_ciphertext,t.staff,t.center,t.staff,version);
    const guard=this.db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE abs(-9223372036854775808) END");
    const event=createAuditEvent(context,"WORKFORCE_STAFF_CURRENT_BANK_CORRECTED","staff_member",t.staff,{centerId:t.center,sourceRegistrationId:source.id,
      sourceRegistrationVersion:source.version,changedFields:[edit.field],previousProfileVersion:version,profileVersion:version+1},{type:"user",id:principal.userId},at);
    try{await new D1AtomicWriter(this.db).commit([authorityGuard,insert,guard,new AuditRepository(this.db).prepareAppend(event)]);}
    catch(error){await this.authorize(principal,t,true);if(/constraint|conflict|integer overflow|STAFF_BANK_/i.test(String(error))) conflict();unavailable();}
    await this.authorize(principal,t,true);
    const after=await this.read(t);
    if(after.current?.version!==version+1||after.current.ciphertext!==cipher||JSON.stringify(after.membership)!==JSON.stringify(state.membership)||
      JSON.stringify(after.sources)!==JSON.stringify(state.sources)||JSON.stringify(await this.values(t,after))!==JSON.stringify(patch.profile)) conflict();
    await this.authorize(principal,t,true);
    return receipt(version+1,true);
  }
}
