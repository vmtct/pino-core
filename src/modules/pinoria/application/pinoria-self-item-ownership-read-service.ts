// PAP-1299 / PAP-1097 S4: canonical SelfId/ItemId only; NEVER legacy Student/Variant ownership.
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export class PinoriaSelfItemOwnershipReadService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()) {}

  async assertEligible(selfId:CanonicalId<"pinoria_self">,centerId:CanonicalId<"center">) {
    const sql=[
      "SELECT ps.id,ps.version FROM pinoria_selfs ps WHERE ps.id=? AND ps.status='ACTIVE'",
      "AND EXISTS (SELECT 1 FROM centers c WHERE c.id=? AND c.status='active')",
      "AND (EXISTS (SELECT 1 FROM person_student_profile_links l",
      "JOIN student_center_affiliations a ON a.student_profile_id=l.student_profile_id",
      "WHERE l.person_id=ps.person_id AND a.center_id=?)",
      "OR EXISTS (SELECT 1 FROM person_staff_member_links l",
      "JOIN workforce_staff_members s ON s.id=l.staff_member_id",
      "JOIN access_users u ON u.staff_member_id=s.id AND u.status='active'",
      "JOIN access_role_assignments a ON a.user_id=u.id",
      "JOIN access_roles r ON r.id=a.role_id",
      "WHERE l.person_id=ps.person_id AND lower(s.status)='active'",
      "AND a.status='active' AND r.status='active' AND a.scope_type='CENTER' AND a.scope_id=?",
      "AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)))"
    ].join(" ");
    const now=this.clock().toISOString();
    const row=await this.db.prepare(sql).bind(selfId,centerId,centerId,centerId,now,now)
      .first<{id:string;version:number}>();
    if(!row)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
      message:"Self not eligible in selected Center",category:"forbidden",httpStatus:403});
    return row;
  }

  async owned(selfId:CanonicalId<"pinoria_self">,centerId:CanonicalId<"center">) {
    const self=await this.assertEligible(selfId,centerId);
    const sql=[
      "SELECT o.item_id,o.status ownership_status,o.revision ownership_revision,o.provenance,",
      "o.first_granted_at,o.revoked_at,o.updated_at,",
      "i.item_key,i.display_name,i.item_type,i.slot,i.status item_status,",
      "i.asset_key,i.revision item_revision",
      "FROM pinoria_self_item_ownership o JOIN pinoria_items i ON i.id=o.item_id",
      "WHERE o.self_id=? ORDER BY i.display_name,i.id"
    ].join(" ");
    type Row={item_id:string;ownership_status:string;ownership_revision:number;provenance:string;
      first_granted_at:string;revoked_at:string|null;updated_at:string;item_key:string;
      display_name:string;item_type:string;slot:string|null;item_status:string;
      asset_key:string|null;item_revision:number};
    const rows=(await this.db.prepare(sql).bind(selfId).all<Row>()).results;
    return {selfId:self.id,selfVersion:self.version,items:rows.map(row=>({
      itemId:row.item_id,key:row.item_key,displayName:row.display_name,type:row.item_type,
      slot:row.slot,itemStatus:row.item_status,assetKey:row.asset_key,itemRevision:row.item_revision,
      ownership:{status:row.ownership_status,revision:row.ownership_revision,
        provenance:row.provenance,firstGrantedAt:row.first_granted_at,
        revokedAt:row.revoked_at,updatedAt:row.updated_at}
    }))};
  }

  async catalog(selfId:CanonicalId<"pinoria_self">,centerId:CanonicalId<"center">) {
    const self=await this.assertEligible(selfId,centerId);
    const sql=[
      "SELECT i.id,i.item_key,i.display_name,i.item_type,i.slot,i.asset_key,i.revision,",
      "o.status ownership_status,o.revision ownership_revision",
      "FROM pinoria_items i LEFT JOIN pinoria_self_item_ownership o",
      "ON o.item_id=i.id AND o.self_id=?",
      "WHERE i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')",
      "ORDER BY i.display_name,i.id"
    ].join(" ");
    type Row={id:string;item_key:string;display_name:string;item_type:string;
      slot:string|null;asset_key:string|null;revision:number;
      ownership_status:string|null;ownership_revision:number|null};
    const rows=(await this.db.prepare(sql).bind(selfId).all<Row>()).results;
    return {selfId:self.id,selfVersion:self.version,items:rows.map(row=>({
      itemId:row.id,key:row.item_key,displayName:row.display_name,type:row.item_type,
      slot:row.slot,assetKey:row.asset_key,itemRevision:row.revision,
      owned:row.ownership_status==="ACTIVE",ownershipStatus:row.ownership_status,
      ownershipRevision:row.ownership_revision
    }))};
  }
}
