// PAP-3181: read-only daily reconciliation on the existing Staging maintenance cron.
// No operator impersonation or background ownership writes. Report only aggregate
// counts; recovery is performed by authorized lifecycle requests or BO.
const readinessSql = `
WITH eligible AS (
  SELECT DISTINCT l.person_id, a.center_id, 'LEARNER' role
  FROM person_student_profile_links l
  JOIN student_profile_identity_view p ON p.id=l.student_profile_id AND p.status='ACTIVE'
  JOIN student_center_affiliations a ON a.student_profile_id=p.id
  JOIN centers c ON c.id=a.center_id AND c.status='active'
  UNION
  SELECT DISTINCT l.person_id,a.scope_id,'STAFF'
  FROM person_staff_member_links l
  JOIN workforce_staff_members w ON w.id=l.staff_member_id AND upper(w.status)='ACTIVE'
  JOIN access_users u ON u.staff_member_id=w.id AND u.status='active'
  JOIN access_role_assignments a ON a.user_id=u.id AND a.scope_type='CENTER' AND a.status='active'
  JOIN access_roles r ON r.id=a.role_id AND r.status='active'
  JOIN centers c ON c.id=a.scope_id AND c.status='active'
  WHERE a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
), classified AS (
  SELECT e.center_id,e.role,CASE
    WHEN s.id IS NULL THEN 'SELF_MISSING'
    WHEN s.status<>'ACTIVE' THEN 'SELF_ARCHIVED'
    WHEN aset.set_item_id IS NOT NULL AND
      (SELECT count(DISTINCT json_extract(value,'$.slot')) FROM json_each(aset.members_json)
       WHERE json_extract(value,'$.slot') IN ('HAIR','FACE','OUTFIT'))=3 THEN 'READY'
    WHEN aset.set_item_id IS NULL AND
      (SELECT count(DISTINCT slot) FROM pinoria_self_loadout_slots
       WHERE self_id=s.id AND slot IN ('HAIR','FACE','OUTFIT') AND length(asset_key_snapshot)>0)=3 THEN 'READY'
    WHEN EXISTS(SELECT 1 FROM pinoria_self_starter_claims WHERE self_id=s.id)
      OR EXISTS(SELECT 1 FROM pinoria_self_item_ownership WHERE self_id=s.id)
      OR EXISTS(SELECT 1 FROM pinoria_self_loadouts WHERE self_id=s.id)
      OR EXISTS(SELECT 1 FROM pinoria_characters WHERE pinoria_self_id=s.id)
      THEN 'PRESERVED_INCOMPLETE'
    WHEN p.gender IS NULL OR p.gender NOT IN ('MALE','FEMALE') THEN 'GENDER_REQUIRED'
    WHEN NOT EXISTS(SELECT 1 FROM pinoria_starter_set_catalog_snapshots cat
      JOIN pinoria_items i ON i.id=cat.set_item_id
      WHERE i.item_key=CASE p.gender WHEN 'MALE' THEN 'starter-v001-khoi-dau-pinoria' ELSE 'starter-v001-basic-nu' END AND i.status='PUBLISHED' AND i.starter_eligible=1)
      THEN 'CATALOG_REQUIRED'
    ELSE 'STARTER_MISSING' END readiness
  FROM eligible e JOIN persons p ON p.id=e.person_id
  LEFT JOIN pinoria_selfs s ON s.person_id=e.person_id
  LEFT JOIN pinoria_self_active_sets aset ON aset.self_id=s.id
)
SELECT center_id,role,readiness,count(*) count
FROM classified GROUP BY center_id,role,readiness ORDER BY center_id,role,readiness`;

export async function readAvatarReadinessAudit(db:D1Database,at:string){
  return (await db.prepare(readinessSql).bind(at,at).all<{center_id:string;role:string;readiness:string;count:number}>()).results;
}

export async function runScheduledAvatarReadinessAudit(cron:string,env:Pick<Env,"APP_ENV"|"DB">,scheduledTime:number){
  if(env.APP_ENV!=="staging"||cron!=="*/15 * * * *")return;
  // 08:00 ICT, based on scheduled time, including delayed Cron delivery.
  const utc=new Date(scheduledTime);
  if(utc.getUTCHours()!==1||utc.getUTCMinutes()!==0)return;
  const counts=await readAvatarReadinessAudit(env.DB,utc.toISOString());
  console.info("PINORIA_AVATAR_READINESS_DAILY",JSON.stringify(counts));
}
