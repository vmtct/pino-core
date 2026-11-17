// PAP-2029 / PAP-2030 / PNR-WISH — internal HO configuration projection.
// Call only after actual HO Founder authorization. No route/registry mutation.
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
export class PlsWishConfigurationReadRepository{
 constructor(private readonly db:D1Database){}
 async policies(){
  const rows=(await this.db.prepare(`WITH ids AS (SELECT center_id id FROM pinoria_pls_wish_policy_drafts UNION SELECT center_id FROM pinoria_pls_wish_active_policy)
  SELECT ids.id record_id,COALESCE(p.version,0) pointer_version,COALESCE(p.active,0) active,x.draft_version published_draft_version,
  CASE WHEN d.version IS NOT NULL THEN json_object('center_id',d.center_id,'version',d.version,'base_pointer_version',d.base_pointer_version,'name',d.name,'unit_cost',d.unit_cost,'definition_json',d.definition_json,'actor_user_id',d.actor_user_id,'created_at',d.created_at) END draft_json,
  CASE WHEN r.id IS NOT NULL THEN json_object('id',r.id,'center_id',r.center_id,'sequence',r.sequence,'name',r.name,'unit_cost',r.unit_cost,'definition_json',r.definition_json,'actor_user_id',r.actor_user_id,'created_at',r.created_at) END revision_json
  FROM ids LEFT JOIN pinoria_pls_wish_active_policy p ON p.center_id=ids.id
  LEFT JOIN pinoria_pls_wish_policy_revisions r ON r.id=p.revision_id
  LEFT JOIN pinoria_pls_wish_policy_publications x ON x.revision_id=r.id
  LEFT JOIN pinoria_pls_wish_policy_drafts d ON d.center_id=ids.id AND d.version=(SELECT max(v.version) FROM pinoria_pls_wish_policy_drafts v WHERE v.center_id=ids.id)
  ORDER BY ids.id`).all<PolicyRow>()).results;
  return rows.map(r=>project<PolicyDraft,PolicyRevision>(r));
 }
 async banners(){
  const rows=(await this.db.prepare(`WITH ids AS (SELECT banner_id id FROM pinoria_pls_wish_banner_drafts UNION SELECT banner_id FROM pinoria_pls_wish_active_banner)
  SELECT ids.id record_id,COALESCE(p.version,0) pointer_version,COALESCE(p.active,0) active,x.draft_version published_draft_version,
  CASE WHEN d.version IS NOT NULL THEN json_object('banner_id',d.banner_id,'version',d.version,'base_pointer_version',d.base_pointer_version,'center_id',d.center_id,'family_id',d.family_id,'name',d.name,'starts_at',d.starts_at,'ends_at',d.ends_at,'pool_json',d.pool_json,'actor_user_id',d.actor_user_id,'created_at',d.created_at) END draft_json,
  CASE WHEN r.id IS NOT NULL THEN json_object('id',r.id,'banner_id',r.banner_id,'center_id',r.center_id,'family_id',r.family_id,'sequence',r.sequence,'name',r.name,'starts_at',r.starts_at,'ends_at',r.ends_at,'pool_json',r.pool_json,'actor_user_id',r.actor_user_id,'created_at',r.created_at) END revision_json
  FROM ids LEFT JOIN pinoria_pls_wish_active_banner p ON p.banner_id=ids.id
  LEFT JOIN pinoria_pls_wish_banner_revisions r ON r.id=p.revision_id
  LEFT JOIN pinoria_pls_wish_banner_publications x ON x.revision_id=r.id
  LEFT JOIN pinoria_pls_wish_banner_drafts d ON d.banner_id=ids.id AND d.version=(SELECT max(v.version) FROM pinoria_pls_wish_banner_drafts v WHERE v.banner_id=ids.id)
  ORDER BY ids.id`).all<PolicyRow>()).results;
  return rows.map(r=>project<BannerDraft,BannerRevision>(r));
 }
}
