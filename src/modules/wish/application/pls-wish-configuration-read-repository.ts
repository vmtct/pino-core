// PAP-2029 / PAP-2030 / PNR-WISH — internal HO configuration projection.
// Call only after actual HO Founder authorization. No route/registry mutation.
import {readActiveStaffIdentityLinks} from "../../access-control/application/active-staff-identity-links";
interface DraftBase {version:number;base_pointer_version:number;name:string;actor_user_id:string;created_at:string}
interface RevisionBase {id:string;sequence:number;name:string;actor_user_id:string;created_at:string}
type PolicyDraft=DraftBase&{center_id:string;unit_cost:number;definition_json:string};
type PolicyRevision=RevisionBase&{center_id:string;unit_cost:number;definition_json:string};
type BannerDraft=DraftBase&{banner_id:string;center_id:string|null;family_id:string;starts_at:string;ends_at:string;pool_json:string};
type BannerRevision=RevisionBase&{banner_id:string;center_id:string|null;family_id:string;starts_at:string;ends_at:string;pool_json:string};
type Head<D,R>={recordId:string;pointerVersion:number;active:boolean;published:R|null;latestDraft:D|null;pendingDraft:D|null;staleDraft:boolean};
type PolicyRow={record_id:string;pointer_version:number;active:0|1;draft_json:string|null;revision_json:string|null;published_draft_version:number|null};
function project<D extends DraftBase,R extends RevisionBase>(row:PolicyRow):Head<D,R>{
 const latestDraft=row.draft_json===null?null:JSON.parse(row.draft_json) as D;
 const published=row.revision_json===null?null:JSON.parse(row.revision_json) as R;
 const pendingDraft=latestDraft!==null&&latestDraft.version!==row.published_draft_version?latestDraft:null;
 return {recordId:row.record_id,pointerVersion:row.pointer_version,active:row.active===1,published,latestDraft,pendingDraft,staleDraft:pendingDraft!==null&&pendingDraft.base_pointer_version!==row.pointer_version};
}
type AuditRow={record_id:string;created_at:string;creator:string;updated_at:string;updater:string};
async function auditNames(db:D1Database,actorIds:readonly string[]){
 const links=await readActiveStaffIdentityLinks(db,[],actorIds),names=new Map<string,string>();
 for(let i=0;i<links.length;i+=40){
  const batch=links.slice(i,i+40),expected=new Map(batch.map(x=>[x.actorId,x.staffId]));
  const rows=await db.prepare(`SELECT r.approved_access_user_id actorId,w.id staffId,trim(w.display_label) name
   FROM workforce_staff_members w JOIN workforce_staff_registration_requests r ON r.approved_staff_member_id=w.id
   WHERE w.status='active' AND r.approved_access_user_id IN (${batch.map(()=>"?").join(",")})
   AND r.status='APPROVED' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL AND r.government_id_last4 IS NOT NULL
   AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')
   AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')
   GROUP BY r.approved_access_user_id,w.id,w.display_label
   HAVING COUNT(DISTINCT trim(r.display_label))=1 AND MIN(trim(r.display_label))=trim(w.display_label)`).bind(...batch.map(x=>x.actorId)).all<{actorId:string;staffId:string;name:string}>();
  for(const r of rows.results)if(expected.get(r.actorId)===r.staffId&&r.name.trim()&&r.name.length<=160)names.set(r.actorId,r.name);
 }
 return names;
}
async function withAudit<T extends {recordId:string}>(db:D1Database,rows:readonly (T&AuditRow)[]){
 const names=await auditNames(db,[...new Set(rows.flatMap(r=>[r.creator,r.updater]))]);
 return rows.map(r=>{const {record_id,created_at,creator,updated_at,updater,...head}=r; if(record_id!==r.recordId||!created_at||!updated_at||!creator||!updater)throw Error("WISH_CONFIG_AUDIT_UNAVAILABLE");
 return {...head,createdAt:created_at,updatedAt:updated_at,createdByUserId:creator,updatedByUserId:updater,createdByUser:names.get(creator)??null,updatedByUser:names.get(updater)??null};});
}
// Pointer sequence is causal even when two committed actions share the same timestamp.
// A draft based on a pointer follows its activation/retirement; draft version orders edits.
function auditCte(kind:"policy"|"banner"){
 const k=kind==="policy"?"center_id":"banner_id",p="pinoria_pls_wish_"+kind;
 return `, actions AS (
 SELECT ${k} record_id,created_at,actor_user_id,base_pointer_version pos,1 phase,version ordinal FROM ${p}_drafts
 UNION ALL SELECT ${k},created_at,actor_user_id,expected_pointer_version+1,0,draft_version FROM ${p}_publications
 UNION ALL SELECT ${k},created_at,actor_user_id,pointer_version,0,0 FROM ${p}_retirements
 ), latest AS (SELECT *,row_number() OVER(PARTITION BY record_id ORDER BY pos DESC,phase DESC,ordinal DESC) n FROM actions)`;
}

export class PlsWishConfigurationReadRepository{
 constructor(private readonly db:D1Database){}
 async policies(){
  const rows=(await this.db.prepare(`WITH ids AS (SELECT center_id id FROM pinoria_pls_wish_policy_drafts UNION SELECT center_id FROM pinoria_pls_wish_active_policy)${auditCte("policy")}
  SELECT ids.id record_id,COALESCE(p.version,0) pointer_version,COALESCE(p.active,0) active,x.draft_version published_draft_version,
  CASE WHEN d.version IS NOT NULL THEN json_object('center_id',d.center_id,'version',d.version,'base_pointer_version',d.base_pointer_version,'name',d.name,'unit_cost',d.unit_cost,'definition_json',d.definition_json,'actor_user_id',d.actor_user_id,'created_at',d.created_at) END draft_json,
  CASE WHEN r.id IS NOT NULL THEN json_object('id',r.id,'center_id',r.center_id,'sequence',r.sequence,'name',r.name,'unit_cost',r.unit_cost,'definition_json',r.definition_json,'actor_user_id',r.actor_user_id,'created_at',r.created_at) END revision_json
   , first.created_at created_at,first.actor_user_id creator,l.created_at updated_at,l.actor_user_id updater
  FROM ids JOIN pinoria_pls_wish_policy_drafts first ON first.center_id=ids.id AND first.version=1 JOIN latest l ON l.record_id=ids.id AND l.n=1 LEFT JOIN pinoria_pls_wish_active_policy p ON p.center_id=ids.id
  LEFT JOIN pinoria_pls_wish_policy_revisions r ON r.id=p.revision_id
  LEFT JOIN pinoria_pls_wish_policy_publications x ON x.revision_id=r.id
  LEFT JOIN pinoria_pls_wish_policy_drafts d ON d.center_id=ids.id AND d.version=(SELECT max(v.version) FROM pinoria_pls_wish_policy_drafts v WHERE v.center_id=ids.id)
  ORDER BY ids.id`).all<PolicyRow&AuditRow>()).results;
  return withAudit(this.db,rows.map(r=>({...project<PolicyDraft,PolicyRevision>(r),record_id:r.record_id,created_at:r.created_at,creator:r.creator,updated_at:r.updated_at,updater:r.updater})));
 }
 async banners(){
  const rows=(await this.db.prepare(`WITH ids AS (SELECT banner_id id FROM pinoria_pls_wish_banner_drafts UNION SELECT banner_id FROM pinoria_pls_wish_active_banner)${auditCte("banner")}
  SELECT ids.id record_id,COALESCE(p.version,0) pointer_version,COALESCE(p.active,0) active,x.draft_version published_draft_version,
  CASE WHEN d.version IS NOT NULL THEN json_object('banner_id',d.banner_id,'version',d.version,'base_pointer_version',d.base_pointer_version,'center_id',d.center_id,'family_id',d.family_id,'name',d.name,'starts_at',d.starts_at,'ends_at',d.ends_at,'pool_json',d.pool_json,'actor_user_id',d.actor_user_id,'created_at',d.created_at) END draft_json,
  CASE WHEN r.id IS NOT NULL THEN json_object('id',r.id,'banner_id',r.banner_id,'center_id',r.center_id,'family_id',r.family_id,'sequence',r.sequence,'name',r.name,'starts_at',r.starts_at,'ends_at',r.ends_at,'pool_json',r.pool_json,'actor_user_id',r.actor_user_id,'created_at',r.created_at) END revision_json
   , first.created_at created_at,first.actor_user_id creator,l.created_at updated_at,l.actor_user_id updater
  FROM ids JOIN pinoria_pls_wish_banner_drafts first ON first.banner_id=ids.id AND first.version=1 JOIN latest l ON l.record_id=ids.id AND l.n=1 LEFT JOIN pinoria_pls_wish_active_banner p ON p.banner_id=ids.id
  LEFT JOIN pinoria_pls_wish_banner_revisions r ON r.id=p.revision_id
  LEFT JOIN pinoria_pls_wish_banner_publications x ON x.revision_id=r.id
  LEFT JOIN pinoria_pls_wish_banner_drafts d ON d.banner_id=ids.id AND d.version=(SELECT max(v.version) FROM pinoria_pls_wish_banner_drafts v WHERE v.banner_id=ids.id)
  ORDER BY ids.id`).all<PolicyRow&AuditRow>()).results;
  return withAudit(this.db,rows.map(r=>({...project<BannerDraft,BannerRevision>(r),record_id:r.record_id,created_at:r.created_at,creator:r.creator,updated_at:r.updated_at,updater:r.updater})));
 }
}
