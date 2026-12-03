import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {parentContactDisplay,type ParentContactDisplay} from "./parent-contact-display";
import {maskParentContact} from "./parent-directory-read-service";

export interface ParentDetailRead {
  id: CanonicalId<"parent_user">;
  students: {id: string; name: string; relationship: string; linkedAt: string}[];
  contacts: {id: string; type: "PHONE" | "EMAIL"; maskedValue: string; contactDisplay?:ParentContactDisplay; primary: boolean; verified: boolean}[];
  canonicalMobileMasked: string | null;
  audit: {id: string; at: string; action: string; outcome: string; actorType: string}[];
  auditAuthorized: boolean;
}

/** Scoped, read-only Parent current facts. Never export raw contact or Audit payload_json. */
export class ParentDetailReadService {
  constructor(private readonly db: D1Database) {}

  async detail(input: {
    parentId: CanonicalId<"parent_user">;
    centerIds: readonly CanonicalId<"center">[] | null;
    auditAuthorized: boolean;
    now?: string;
    contactDisplayCenterId?:CanonicalId<"center">;
  }): Promise<ParentDetailRead | null> {
    const {parentId, centerIds, auditAuthorized} = input;
    const displayCenter=centerIds?.length===1&&input.contactDisplayCenterId===centerIds[0]?input.contactDisplayCenterId:undefined;
    if (centerIds !== null && centerIds.length === 0) return null;
    const active = await this.db.prepare("SELECT id FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'")
      .bind(parentId).first<{id:string}>();
    if (!active) return null;
    const now = input.now ?? new Date().toISOString();
    const date = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
    const scoped = centerIds === null ? "" :
      " AND (EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=gr.student_id AND a.center_id IN (" + centerIds.map(()=>"?").join(",") + "))" +
      " OR EXISTS (SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=gr.student_id AND sb.lifecycle='ACTIVE' AND en.effective_from_local_date<=? AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id IN (" + centerIds.map(()=>"?").join(",") + ")))";
    const binds = centerIds === null ? [] : [...centerIds,date,date,...centerIds];
    const linkRows=(await this.db.prepare(
      "SELECT gr.id link_id, s.id student_id,s.display_name student_name,gr.relationship_type,gr.created_at " +
      "FROM guardian_relationships gr JOIN student_profile_identity_view s ON s.id=gr.student_id AND s.status='ACTIVE' " +
      "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)" +
      scoped + " ORDER BY lower(s.display_name),s.id LIMIT 101"
    ).bind(parentId,now,now,...binds).all<{link_id:string;student_id:string;student_name:string;relationship_type:string;created_at:string}>()).results;
    // An unlinked standalone Parent is visible only through its explicit
    // ACTIVE administrative affiliation to the authorized Center, never by
    // consulting unscoped Parent identity or a link in another Center.
    if (centerIds !== null && linkRows.length === 0) {
      const affiliation=await this.db.prepare(
        "SELECT 1 eligible FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active' " +
        "WHERE pa.parent_user_id=? AND pa.status='ACTIVE' AND pa.center_id IN ("+centerIds.map(()=>"?").join(",")+") LIMIT 1"
      ).bind(parentId,...centerIds).first<{eligible:number}>();
      if(!affiliation)return null;
    }
    if (linkRows.length > 100) throw new Error("Parent detail exceeds safe student bounds");
    // Re-prove active Parent, selected Center and current affiliation/link in the
    // same contact read when returning the additive plaintext display.
    const contactScope=displayCenter?
      " AND EXISTS(SELECT 1 FROM parent_user_identity_view active_parent WHERE active_parent.id=parent_contact_identifiers.parent_user_id AND active_parent.status='ACTIVE')"+
      " AND EXISTS(SELECT 1 FROM centers active_center WHERE active_center.id=? AND active_center.status='active')"+
      " AND (EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view s ON s.id=gr.student_id AND s.status='ACTIVE' WHERE gr.parent_user_id=parent_contact_identifiers.parent_user_id AND gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)"+scoped+")"+
      " OR EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=parent_contact_identifiers.parent_user_id AND pa.status='ACTIVE' AND pa.center_id=?))":"";
    const contactBindings=displayCenter?[displayCenter,now,now,...binds,displayCenter]:[];
    const contactRows=(await this.db.prepare(
      "SELECT id,identifier_type,normalized_value,is_primary,verified_at FROM parent_contact_identifiers " +
      "WHERE parent_user_id=? AND retired_at IS NULL"+contactScope+" ORDER BY is_primary DESC,identifier_type,id LIMIT 101"
    ).bind(parentId,...contactBindings).all<{id:string;identifier_type:"PHONE"|"EMAIL";normalized_value:string;is_primary:number;verified_at:string|null}>()).results;
    if (contactRows.length > 100) throw new Error("Parent detail exceeds safe contact bounds");
    const personMobileRow=await this.db.prepare("SELECT p.mobile FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=?").bind(parentId).first<{mobile:string|null}>();
    const canonicalMobileMasked=personMobileRow?.mobile?maskParentContact(personMobileRow.mobile,"PHONE")??null:null;
    // Restrict audit to an explicit separate permission. Never expose payload_json.
    let audit: ParentDetailRead["audit"]=[];
    if (auditAuthorized) {
      const linkIds = linkRows.map(row=>row.link_id);
      const auditRows=(await this.db.prepare(
        "SELECT id,occurred_at,action,outcome,actor_type FROM audit_events " +
        "WHERE (subject_type='parent_user' AND subject_id=?)" +
        (linkIds.length ? " OR (subject_type='guardian_relationship' AND subject_id IN (" + linkIds.map(()=>"?").join(",") + "))" : "") +
        " ORDER BY occurred_at DESC,id DESC LIMIT 100"
      ).bind(parentId,...linkIds).all<{id:string;occurred_at:string;action:string;outcome:string;actor_type:string}>()).results;
      audit=auditRows.map(row=>({id:row.id,at:row.occurred_at,action:row.action,outcome:row.outcome,actorType:row.actor_type}));
    }
    return {
      id:parseCanonicalId<"parent_user">(parentId),
      students:linkRows.map(row=>({id:row.student_id,name:row.student_name,relationship:row.relationship_type,linkedAt:row.created_at})),
      contacts:contactRows.map(row=>{const contactDisplay=displayCenter?parentContactDisplay(row.normalized_value,row.identifier_type):undefined;return {id:row.id,type:row.identifier_type,maskedValue:maskParentContact(row.normalized_value,row.identifier_type)??"••••",...(contactDisplay?{contactDisplay}:{}),primary:row.is_primary===1,verified:row.verified_at!==null};}),
      canonicalMobileMasked,
      audit,
      auditAuthorized
    };
  }
}
