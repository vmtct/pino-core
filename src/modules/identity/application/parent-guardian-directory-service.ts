/**
 * PAP-739 pre-merge, read-only Parent directory. Mutations remain fenced until
 * a coherent greenfield Guardian migration + atomic Audit service is accepted.
 *
 * Never send raw contacts in a directory projection; never filter Center
 * visibility only in the browser.
 */
export interface BoParentDirectoryItem {
  id: string;
  displayName: string;
  version: number;
  linkedStudentCount: number;
  maskedContact: string | null;
  attention: "MISSING_CONTACT" | "NO_STUDENT" | null;
}
interface Row {
  id: string; display_name: string|null; version: number;
  linked_count: number; masked_contact: string|null; has_contact: number;
}
export interface ParentDirectoryFilter {
  query?: string;
  limit?: number;
  beforeParentId?: string|null;
  /** null = globally authorized; [] = NO authorized centers, return []. */
  centerIds: readonly string[]|null;
}
export class ParentGuardianDirectoryService {
  constructor(private readonly db: D1Database) {}
  async list(input: ParentDirectoryFilter): Promise<BoParentDirectoryItem[]> {
    const centers=input.centerIds===null?null:[...new Set(input.centerIds)];
    if(centers?.length===0) return [];
    const query=(input.query??"").trim().toLocaleLowerCase("vi").slice(0,100);
    const limit=Math.max(1,Math.min(100,input.limit??25));
    // Until the approved current-link migration lands, this read-only
    // candidate must honor legacy as-of rows, not expose scheduled links.
    const active=`g.status='ACTIVE' AND g.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND (g.effective_until_exclusive IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ','now')<g.effective_until_exclusive)`;
    const scoped=centers===null?"":`AND EXISTS(
      SELECT 1 FROM subscriptions sub
      JOIN enrollments e ON e.subscription_id=sub.id
      JOIN running_classes rc ON rc.id=e.running_class_id
      WHERE sub.student_profile_id=g.student_id
        AND rc.center_id IN (${centers.map(()=>"?").join(",")})
    )`;
    const parentScoped=centers===null?"":`AND EXISTS(
      SELECT 1 FROM guardian_relationships g
      WHERE g.parent_user_id=p.id AND ${active} ${scoped}
    )`;
    // The linked_count is scoped too: exposing the global count would leak
    // other Center membership even when the Parent row itself is allowed.
    const sql=`SELECT p.id,p.display_name,p.version,
      (SELECT count(DISTINCT g.student_id) FROM guardian_relationships g
       WHERE g.parent_user_id=p.id AND ${active} ${scoped}) AS linked_count,
      (SELECT CASE
        WHEN ci.identifier_type='PHONE' THEN substr(ci.normalized_value,1,3)||'•••'||substr(ci.normalized_value,-2)
        WHEN ci.identifier_type='EMAIL' THEN substr(ci.normalized_value,1,2)||'•••@'||substr(ci.normalized_value,instr(ci.normalized_value,'@')+1)
        ELSE '•••' END
       FROM parent_contact_identifiers ci
       WHERE ci.parent_user_id=p.id AND ci.retired_at IS NULL
       ORDER BY ci.is_primary DESC,ci.created_at,ci.id LIMIT 1) AS masked_contact,
      EXISTS(SELECT 1 FROM parent_contact_identifiers ci
       WHERE ci.parent_user_id=p.id AND ci.retired_at IS NULL) AS has_contact
      FROM parent_users p WHERE p.status='ACTIVE'
      AND (?='' OR lower(coalesce(p.display_name,'')) LIKE ? OR p.id LIKE ?)
      AND (? IS NULL OR p.id<?)
      ${parentScoped}
      ORDER BY p.id DESC LIMIT ?`;
    const args=[...(centers??[]),query,`%${query}%`,`%${query}%`,
      input.beforeParentId??null,input.beforeParentId??null,...(centers??[]),limit];
    const rows=await this.db.prepare(sql).bind(...args).all<Row>();
    return rows.results.map(p=>({
      id:p.id,displayName:p.display_name??"Chưa có tên",version:p.version,
      linkedStudentCount:p.linked_count,maskedContact:p.masked_contact,
      attention:!p.has_contact?"MISSING_CONTACT":!p.linked_count?"NO_STUDENT":null,
    }));
  }
  async detail(id: string, centerIds: readonly string[]|null):Promise<{
    id:string;displayName:string;version:number;status:"ACTIVE"|"ARCHIVED";
    students:Array<{id:string;studentId:string;studentName:string;role:string;version:number;centerName:null}>;
    contacts:Array<{id:string;type:"PHONE"|"EMAIL";maskedValue:string;primary:boolean;verified:boolean}>;
    access:{canManage:boolean;canRevealContact:boolean;canCreate:boolean};
  }|null>{
    // Fail closed on missing Center grants and do not distinguish forbidden
    // Parent IDs from absent IDs in the BO route.
    if(centerIds?.length===0)return null;
    const matched=await this.list({centerIds,query:id,limit:1});
    const parent=matched.find(row=>row.id===id);
    if(!parent)return null;
    const centers=centerIds===null?null:[...new Set(centerIds)];
    const centerFilter=centers===null?"":`AND EXISTS(
      SELECT 1 FROM subscriptions sub JOIN enrollments e ON e.subscription_id=sub.id
      JOIN running_classes rc ON rc.id=e.running_class_id
      WHERE sub.student_profile_id=g.student_id
        AND rc.center_id IN (${centers.map(()=>"?").join(",")})
    )`;
    interface LinkRow {id:string;student_id:string;display_name:string;relationship_type:string;version:number}
    const linked=await this.db.prepare(`SELECT g.id,g.student_id,s.display_name,g.relationship_type,g.version
      FROM guardian_relationships g JOIN student_profiles s ON s.id=g.student_id
      WHERE g.parent_user_id=? AND g.status='ACTIVE' AND s.status='ACTIVE'
      AND g.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      AND (g.effective_until_exclusive IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ','now')<g.effective_until_exclusive)
      ${centerFilter} ORDER BY s.display_name,s.id LIMIT 100`
    ).bind(id,...(centers??[])).all<LinkRow>();
    interface ContactRow {id:string;identifier_type:"PHONE"|"EMAIL";masked_value:string;is_primary:number;verified_at:string|null}
    const contacts=await this.db.prepare(`SELECT id,identifier_type,
      CASE WHEN identifier_type='PHONE'
        THEN substr(normalized_value,1,3)||'•••'||substr(normalized_value,-2)
        ELSE substr(normalized_value,1,2)||'•••@'||substr(normalized_value,instr(normalized_value,'@')+1) END AS masked_value,
      is_primary,verified_at
      FROM parent_contact_identifiers
      WHERE parent_user_id=? AND retired_at IS NULL ORDER BY is_primary DESC,created_at,id LIMIT 40`
    ).bind(id).all<ContactRow>();
    return{id:parent.id,displayName:parent.displayName,version:parent.version,status:"ACTIVE",
      students:linked.results.map(row=>({id:row.id,studentId:row.student_id,studentName:row.display_name,
        role:row.relationship_type,version:row.version,centerName:null})),
      contacts:contacts.results.map(row=>({id:row.id,type:row.identifier_type,maskedValue:row.masked_value,
        primary:Boolean(row.is_primary),verified:Boolean(row.verified_at)})),
      access:{canManage:false,canRevealContact:false,canCreate:false},
    };
  }
}
