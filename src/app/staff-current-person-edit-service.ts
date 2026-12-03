import type { RequestContext } from "./request-context";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { validateBirthProfile } from "../modules/identity/domain/student-profile";
import { normalizePersonMobile } from "../modules/identity/application/person-actor-bootstrap";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

type Authority = Pick<AccessService, "validatePrincipal" | "authorizeSurface" | "authorize">;
type Field = "fullName" | "gender" | "birthDate" | "mobile";
type Edit = { field: Field; expectedPersonId: CanonicalId<"person">; expectedPersonVersion: number; value: string | null };
type Snapshot = { person_id: string; version: number; updated_at: string; full_name: string | null; gender: string | null; mobile: string | null;
  birth_precision: string; birth_year: number | null; birth_month: number | null; birth_day: number | null;
  membership_id: string; membership_version: number };
const PERMISSIONS = ["team.bo.access", "staff.record.view", "staff.record.update"] as const;
function invalid(): never { throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Staff Person correction",category:"validation",httpStatus:400}); }
function denied(): never { throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staff Person correction is outside the authorized record context",category:"forbidden",httpStatus:403}); }
function conflict(): never { throw new DomainError({code:ErrorCode.Conflict,message:"Staff Person changed or could not be verified; reload",category:"conflict",httpStatus:409}); }
function unavailable(): never { throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Staff Person correction storage unavailable",category:"infrastructure",httpStatus:503}); }
function positive(value: unknown): value is number { return typeof value==="number" && Number.isSafeInteger(value) && value>0; }

export function normalizeStaffPersonEdit(input: unknown, now: Date): Edit {
  if(!input || typeof input!=="object" || Array.isArray(input)) invalid();
  const r=input as Record<string,unknown>;
  const keys=["field","expectedPersonId","expectedPersonVersion","value"];
  if(Object.keys(r).length!==keys.length || keys.some(k=>!Object.hasOwn(r,k)) ||
     typeof r.expectedPersonId!=="string" || !isCanonicalId(r.expectedPersonId) || !positive(r.expectedPersonVersion) ||
     (r.field!=="fullName" && r.field!=="gender" && r.field!=="birthDate" && r.field!=="mobile")) invalid();
  let value:string|null;
  if(r.field==="fullName"){
    if(typeof r.value!=="string" || !r.value.trim() || r.value.trim().length>160 || Array.from(r.value).some(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127)) invalid();
    value=r.value.trim();
  }else if(r.field==="mobile"){
    if(r.value===null) value=null;
    else{
      if(typeof r.value!=="string" || r.value.length>30 || !/^[+0-9 ()-]*$/.test(r.value)) invalid();
      let canonical=r.value.replace(/[ ()-]/g,"");
      if(!canonical){if(r.value.trim()!=="") invalid();value=null;}
      else{
        if(/^0\d{8,10}$/.test(canonical)) canonical="+84"+canonical.slice(1);
        if(!/^\+[1-9]\d{6,14}$/.test(canonical)) invalid();
        value=normalizePersonMobile(canonical);
        if(value!==canonical) invalid();
      }
    }
  }else if(r.field==="gender"){
    if(r.value!==null && r.value!=="MALE" && r.value!=="FEMALE") invalid();
    value=r.value;
  }else{
    if(r.value===null) value=null;
    else{
      if(typeof r.value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.value) || !Number.isFinite(now.getTime())) invalid();
      const [year,month,day]=r.value.split("-").map(Number);
      validateBirthProfile({birthPrecision:"FULL_DATE",birthYear:year!,birthMonth:month!,birthDay:day!},now.getUTCFullYear());
      if(r.value>now.toISOString().slice(0,10)) invalid();
      value=r.value;
    }
  }
  return {field:r.field,expectedPersonId:parseCanonicalId<"person">(r.expectedPersonId),expectedPersonVersion:r.expectedPersonVersion,value};
}

function patchFor(edit:Edit): Partial<Snapshot> {
  if(edit.field==="fullName") return {full_name:edit.value};
  if(edit.field==="gender") return {gender:edit.value};
  if(edit.field==="mobile") return {mobile:edit.value};
  if(edit.value===null) return {birth_precision:"UNKNOWN",birth_year:null,birth_month:null,birth_day:null};
  const [year,month,day]=edit.value.split("-").map(Number);
  return {birth_precision:"FULL_DATE",birth_year:year!,birth_month:month!,birth_day:day!};
}

/** PAP-2517: correct only the explicit current linked Person under existing BO Staff edit authority.
 * PAP-2534 extends canonical Person.mobile only, not Access login/credential identifiers.
 * Do not mutate original registration evidence, Staff directory label or credentials. */
export class StaffCurrentPersonEditService {
  constructor(private readonly db:D1Database,private readonly access:Authority,private readonly clock:()=>Date=()=>new Date()){}
  async update(context:RequestContext,principal:AccessPrincipal,staffInput:unknown,centerInput:unknown,input:unknown){
    if(context.environment!=="staging" && context.environment!=="development")
      throw new DomainError({code:ErrorCode.NotFound,message:"Staff Person correction unavailable",category:"not_found",httpStatus:404});
    if(typeof staffInput!=="string" || !isCanonicalId(staffInput) || typeof centerInput!=="string" || !isCanonicalId(centerInput)) invalid();
    if(principal.externalProvider==="support" || (context.actor?.actorType==="user" && (context.actor.support || context.actor.actorId!==principal.userId))) denied();
    const staffMemberId=parseCanonicalId<"staff_member">(staffInput),selectedCenterId=parseCanonicalId<"center">(centerInput);
    const now=this.clock(),edit=normalizeStaffPersonEdit(input,now),resource={centerId:selectedCenterId,targetStaffMemberId:staffMemberId};
    const authorize=async()=>{
      await this.access.validatePrincipal(principal);
      await this.access.authorizeSurface(principal,"BO",{centerId:selectedCenterId});
      await this.access.authorize(principal,"staff.record.view",resource);
      await this.access.authorize(principal,"staff.record.update",resource);
    };
    const read=async()=>{
      const row=await this.db.prepare("SELECT p.id person_id,p.version,p.updated_at,p.full_name,p.gender,p.mobile,p.birth_precision,p.birth_year,p.birth_month,p.birth_day,m.id membership_id,m.version membership_version "+
        "FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' "+
        "JOIN centers c ON c.id=m.center_id AND c.status='active' JOIN person_staff_member_links l ON l.staff_member_id=w.id "+
        "JOIN persons p ON p.id=l.person_id WHERE w.id=? AND w.status='active' AND c.id=?")
        .bind(staffMemberId,selectedCenterId).first<Snapshot>();
      if(!row) denied();
      if(!isCanonicalId(row.person_id)||!positive(row.version)||!isCanonicalId(row.membership_id)||!positive(row.membership_version)||!Number.isFinite(Date.parse(row.updated_at))) conflict();
      return row;
    };
    await authorize();
    const current=await read();
    if(current.person_id!==edit.expectedPersonId||current.version!==edit.expectedPersonVersion) conflict();
    const patch=patchFor(edit),entries=Object.entries(patch) as [keyof Snapshot,string|number|null][];
    const receipt=(version:number,changed:boolean)=>({staffMemberId,selectedCenterId,personId:edit.expectedPersonId,personVersion:version,field:edit.field,changed});
    await authorize();
    if(entries.every(([k,v])=>current[k]===v)){
      if(JSON.stringify(current)!==JSON.stringify(await read())) conflict();
      await authorize();
      return receipt(current.version,false);
    }
    if(current.version>=Number.MAX_SAFE_INTEGER) conflict();
    if(!Number.isFinite(now.getTime())) unavailable();
    const at=new Date(Math.max(now.getTime(),Date.parse(current.updated_at)+1)).toISOString();
    const authorityGuard = this.db.prepare(`SELECT CASE WHEN EXISTS (
      SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active' AND u.staff_member_id IS ?
      AND (
        EXISTS (SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
          WHERE a.user_id=u.id AND a.status='active' AND r.status='active'
            AND r.role_key='founder' AND r.role_type='system'
            AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?))
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')))
        OR (SELECT COUNT(DISTINCT p.permission_key) FROM access_role_assignments a
          JOIN access_roles r ON r.id=a.role_id AND r.status='active'
          JOIN access_role_permissions rp ON rp.role_id=r.id
          JOIN access_permissions p ON p.id=rp.permission_id
          WHERE a.user_id=u.id AND a.status='active'
            AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?))
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            AND p.permission_key IN (?,?,?))=3
      )) THEN 1 ELSE abs(-9223372036854775808) END AS staff_contact_authority_guard`)
      .bind(principal.userId, principal.staffMemberId, selectedCenterId, selectedCenterId, ...PERMISSIONS);

    const update=this.db.prepare("UPDATE persons SET "+entries.map(([k])=>k+"=?").join(",")+",updated_at=?,version=version+1 WHERE id=? AND version=? "+
      "AND EXISTS(SELECT 1 FROM person_staff_member_links l JOIN workforce_staff_members w ON w.id=l.staff_member_id AND w.status='active' "+
      "JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' JOIN centers c ON c.id=m.center_id AND c.status='active' "+
      "WHERE l.person_id=persons.id AND w.id=? AND m.id=? AND m.version=? AND c.id=?)")
      .bind(...entries.map(([,v])=>v),at,edit.expectedPersonId,current.version,staffMemberId,current.membership_id,current.membership_version,selectedCenterId);
    const changedGuard=this.db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE abs(-9223372036854775808) END AS staff_person_cas_guard");
    const event=createAuditEvent(context,edit.field==="mobile"?"identity.person_mobile_updated":"identity.person_demographics_updated","person",edit.expectedPersonId,
      {sourceType:"STAFF",sourceId:staffMemberId,centerId:selectedCenterId,changedFields:[edit.field],previousPersonVersion:current.version,personVersion:current.version+1},
      {type:"user",id:principal.userId},at);
    try{
      await new D1AtomicWriter(this.db).commit([authorityGuard,update,changedGuard,new AuditRepository(this.db).prepareAppend(event)]);
    }catch(cause){
      await authorize();
      if(/unique|constraint|integer overflow/i.test(String(cause))) conflict();
      unavailable();
    }
    await authorize();
    const verified=await read();
    if(verified.person_id!==current.person_id||verified.version!==current.version+1||verified.updated_at!==at||
       verified.membership_id!==current.membership_id||verified.membership_version!==current.membership_version||
       entries.some(([k,v])=>verified[k]!==v)) conflict();
    await authorize();
    return receipt(verified.version,true);
  }
}