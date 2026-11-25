// PAP-2358 · WFM-STAFF. Founder HO native read projection; no ACL or credential changes.
import { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { isCanonicalId, parseCanonicalId } from "../platform/ids/canonical-id";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
type Authority=Pick<AccessService,"authorizeFounderHo"|"authorize">;
type StaffRow={
  id:string;displayLabel:string;status:"active"|"inactive";roleLabel:string|null;
  createdAt:string;updatedAt:string;createdByUserId:string|null;updatedByUserId:string|null;
};
type DetailRow=StaffRow & {mobile:string|null;email:string|null;gender:string|null;birthDate:string|null;loginEmail:string|null};
type CenterRow={id:string;label:string};
export type HoManualStaffDirectoryRow=StaffRow;
export type HoManualStaffDetail=DetailRow & {centers:CenterRow[]};
// Actor provenance is read from exact matching immutable Workforce audit events.
// Missing legacy audit is unknown, not a fabricated actor or assignment.
const columns=`w.id,w.display_label displayLabel,w.status,w.role_label roleLabel,w.created_at createdAt,w.updated_at updatedAt,
  (SELECT a.actor_id FROM audit_events a WHERE a.subject_type='staff_member' AND a.subject_id=w.id AND a.actor_type='user' AND a.outcome='succeeded'
    AND a.action='WORKFORCE_STAFF_CREATED' AND a.occurred_at=w.created_at ORDER BY a.id DESC LIMIT 1) createdByUserId,
  (SELECT a.actor_id FROM audit_events a WHERE a.subject_type='staff_member' AND a.subject_id=w.id AND a.actor_type='user' AND a.outcome='succeeded'
    AND a.action IN ('WORKFORCE_STAFF_CREATED','WORKFORCE_STAFF_UPDATED','WORKFORCE_STAFF_SELF_PROFILE_UPDATED','WORKFORCE_STAFF_ACTIVATED','WORKFORCE_STAFF_DEACTIVATED')
    AND a.occurred_at=w.updated_at ORDER BY a.id DESC LIMIT 1) updatedByUserId`;
function denied():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"HO Staff read denied",category:"forbidden",httpStatus:403});
}
export class HoManualStaffDirectoryReadService{
  constructor(private readonly db:D1Database,private readonly access:Authority=new AccessService(db)){}
  private async authorize(principal:AccessPrincipal){
    if(principal.externalProvider==="support")denied();
    await this.access.authorizeFounderHo(principal);
    await this.access.authorize(principal,"staff.record.view",{});
  }
  async list(principal:AccessPrincipal):Promise<HoManualStaffDirectoryRow[]>{
    await this.authorize(principal);
    const result=await this.db.prepare(`SELECT ${columns} FROM workforce_staff_members w ORDER BY w.display_label,w.id`).all<StaffRow>();
    await this.authorize(principal);
    return result.results;
  }
  async detail(principal:AccessPrincipal,id:unknown):Promise<HoManualStaffDetail|null>{
    await this.authorize(principal);
    if(typeof id!=="string"||!isCanonicalId(id))throw new DomainError({code:ErrorCode.InvalidInput,message:"Canonical Staff ID required",category:"validation",httpStatus:400});
    const staffId=parseCanonicalId<"staff_member">(id);
    const row=await this.db.prepare(`SELECT ${columns},p.mobile,w.email,w.gender,w.date_of_birth birthDate,
      (SELECT c.login_identifier FROM access_users u JOIN access_staff_password_credentials c ON c.user_id=u.id
       WHERE u.staff_member_id=w.id LIMIT 1) loginEmail
      FROM workforce_staff_members w LEFT JOIN person_staff_member_links l ON l.staff_member_id=w.id LEFT JOIN persons p ON p.id=l.person_id
      WHERE w.id=?`).bind(staffId).first<DetailRow>();
    const centers=row?await this.db.prepare(`SELECT c.id,c.display_name label FROM workforce_staff_center_memberships m JOIN centers c ON c.id=m.center_id
       WHERE m.staff_member_id=? AND m.status='ACTIVE' AND c.status='active' ORDER BY c.display_name,c.id`).bind(staffId).all<CenterRow>():null;
    await this.authorize(principal);
    return row?{...row,centers:centers?.results??[]}:null;
  }
}
