// PAP-1768 — Parent Center multi-select, Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// Internal read-only source projection. BO must separately authorize all supplied
// Center IDs before calling; this module provides NO grant or membership writer.
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

type CenterId=CanonicalId<"center">;
type ParentId=CanonicalId<"parent_user">;

export interface ParentCenterMembershipOption {
  centerId: CenterId;
  centerName: string;
  direct: boolean;
  inherited: boolean;
  selected: boolean;
}
export interface ParentCenterMembershipRead {
  parentId: ParentId;
  selectedCenterId: CenterId;
  centers: ParentCenterMembershipOption[];
}
const forbidden=()=>new DomainError({
  code:ErrorCode.AccessPermissionDenied,
  message:"Selected Center is not within the granted scope",
  category:"forbidden",httpStatus:403,
});
const invalid=()=>new DomainError({
  code:ErrorCode.InvalidInput,
  message:"Bounded authorized Center list is required",
  category:"validation",httpStatus:400,
});
const placeholders=(n:number)=>Array.from({length:n},()=>"?").join(",");

/**
 * Only emits active Center options within a *pre-authorized* finite Center set.
 * Distinguishes direct administrative affiliations (potentially editable by
 * a later separately permission-gated writer) from inherited Guardian/student
 * visibility (never silently removable through Parent-Center edit).
 * Returns null for a Parent not visible in the selected Center to prevent
 * Parent enumeration. No raw contacts, linked-student IDs or audit payloads.
 */
export class ParentCenterMembershipReadService {
  constructor(private readonly db:D1Database){}
  async read(input:{
    parentId:ParentId;
    selectedCenterId:CenterId;
    authorizedCenterIds:readonly CenterId[];
    now?:string;
  }):Promise<ParentCenterMembershipRead|null>{
    if(!Array.isArray(input.authorizedCenterIds)||input.authorizedCenterIds.length===0||
       input.authorizedCenterIds.length>50)throw invalid();
    const allowed=[...new Set(input.authorizedCenterIds.map((id:CenterId)=>parseCanonicalId<"center">(id)))];
    const selectedCenterId=parseCanonicalId<"center">(input.selectedCenterId);
    if(!allowed.includes(selectedCenterId))throw forbidden();
    const parentId=parseCanonicalId<"parent_user">(input.parentId);
    const now=input.now??new Date().toISOString();
    const parsed=new Date(now);
    if(!Number.isFinite(parsed.getTime()))throw invalid();
    const localDate=new Intl.DateTimeFormat("en-CA",{
      timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit",
    }).format(parsed);
    const active=await this.db.prepare(
      "SELECT id FROM parent_user_identity_view WHERE id=? AND status='ACTIVE' LIMIT 1"
    ).bind(parentId).first<{id:string}>();
    if(!active)return null;
    const inList=placeholders(allowed.length);
    const options=(await this.db.prepare(
      "SELECT id,display_name FROM centers WHERE status='active' AND id IN ("+inList+") ORDER BY lower(display_name),id"
    ).bind(...allowed).all<{id:string;display_name:string}>()).results;
    if(!options.some(c=>c.id===selectedCenterId))return null;

    const directRows=(await this.db.prepare(
      "SELECT center_id FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' AND center_id IN ("+inList+")"
    ).bind(parentId,...allowed).all<{center_id:string}>()).results;
    const direct=new Set(directRows.map(r=>r.center_id));

    const studentRows=(await this.db.prepare(
      "SELECT DISTINCT sa.center_id FROM guardian_relationships gr "+
      "JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' "+
      "JOIN student_center_affiliations sa ON sa.student_profile_id=sp.id "+
      "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? "+
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) "+
      "AND sa.center_id IN ("+inList+")"
    ).bind(parentId,now,now,...allowed).all<{center_id:string}>()).results;
    const enrollmentRows=(await this.db.prepare(
      "SELECT DISTINCT rc.center_id FROM guardian_relationships gr "+
      "JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' "+
      "JOIN subscriptions sb ON sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE' "+
      "JOIN enrollments en ON en.subscription_id=sb.id "+
      "JOIN running_classes rc ON rc.id=en.running_class_id "+
      "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? "+
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) "+
      "AND en.effective_from_local_date<=? "+
      "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) "+
      "AND rc.center_id IN ("+inList+")"
    ).bind(parentId,now,now,localDate,localDate,...allowed).all<{center_id:string}>()).results;
    const inherited=new Set([...studentRows,...enrollmentRows].map(r=>r.center_id));
    const centers:ParentCenterMembershipOption[]=options.map(row=>{
      const centerId=parseCanonicalId<"center">(row.id);
      const directAssigned=direct.has(centerId),inheritedAssigned=inherited.has(centerId);
      return{centerId,centerName:row.display_name,direct:directAssigned,
        inherited:inheritedAssigned,selected:directAssigned||inheritedAssigned};
    });
    if(!centers.find(row=>row.centerId===selectedCenterId)?.selected)return null;
    return{parentId,selectedCenterId,centers};
  }
}
