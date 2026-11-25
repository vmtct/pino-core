// PAP-1536 · PAP-220 Staff / WFM-STAFF. Broad read-only projection.
import {AccessService} from "../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../modules/access-control/domain/types";
import type {BroadStaffRecord} from "../modules/workforce/application/staff-records-service";
import {isCanonicalId,parseCanonicalId,type CanonicalId} from "../platform/ids/canonical-id";
import {DomainError} from "../platform/errors/domain-error";
import {ErrorCode} from "../platform/errors/error-codes";

type Authority=Pick<AccessService,"authorizeSurface"|"authorize"|"validatePrincipal">;
type Row={id:string;display_label:string;status:"active"|"inactive";department:string|null;role_label:string|null};
function denied():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staff directory Center is not authorized",category:"forbidden",httpStatus:403});
}
export class StaffCenterDirectoryReadService{
  constructor(private readonly db:D1Database,private readonly access:Authority=new AccessService(db)){}
  private async authorize(principal:AccessPrincipal,centerId:CanonicalId<"center">):Promise<void>{
    if(principal.externalProvider==="support")denied();
    await this.access.validatePrincipal(principal);
    await this.access.authorizeSurface(principal,"BO",{centerId});
    await this.access.authorize(principal,"staff.record.view",{centerId});
    if(!await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(centerId).first())denied();
  }
  async list(principal:AccessPrincipal,centerInput:unknown):Promise<BroadStaffRecord[]>{
    if(typeof centerInput!=="string"||!isCanonicalId(centerInput))throw new DomainError({code:ErrorCode.InvalidInput,message:"One canonical Center is required",category:"validation",httpStatus:400});
    const centerId=parseCanonicalId<"center">(centerInput);
    await this.authorize(principal,centerId);
    const rows=await this.db.prepare(`SELECT w.id,w.display_label,w.status,w.department,w.role_label FROM workforce_staff_members w
      JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE'
      JOIN centers c ON c.id=m.center_id AND c.status='active'
      WHERE c.id=? ORDER BY w.display_label,w.id`).bind(centerId).all<Row>();
    await this.authorize(principal,centerId);
    return rows.results.map(r=>({id:parseCanonicalId<"staff_member">(r.id),displayLabel:r.display_label,status:r.status,department:r.department,roleLabel:r.role_label}));
  }
}
