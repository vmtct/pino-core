/** PAP-2097 HO-only audit projection; input IDs originate from an authorized World result. */
import {readActiveStaffIdentityLinks} from "../../access-control/application/active-staff-identity-links";
type Audit={id:string;createdAt:string;updatedAt:string;creator:string;updater:string|null};
type Verified={actorId:string;staffId:string;name:string};
export async function projectHoWorldAudit<T extends {id:string}>(db:D1Database,worlds:readonly T[]){
 const rows=new Map<string,Audit>(),ids=[...new Set(worlds.map(w=>w.id))];
 for(let i=0;i<ids.length;i+=40){
  const batch=ids.slice(i,i+40);
  const result=await db.prepare(`SELECT w.id,w.created_at AS createdAt,w.updated_at AS updatedAt,w.created_by_user_id AS creator,
   CASE WHEN w.version=1 THEN w.created_by_user_id ELSE
    (SELECT CASE WHEN COUNT(*)=1 THEN MAX(a.actor_id) ELSE NULL END FROM audit_events a
    WHERE a.subject_type='pinoria_world' AND a.subject_id=w.id AND a.action='PINORIA_WORLD_UPDATED' AND a.outcome='succeeded'
    AND a.actor_type='user' AND a.occurred_at=w.updated_at) END AS updater
   FROM pinoria_worlds w WHERE w.id IN (${batch.map(()=>"?").join(",")})`).bind(...batch).all<Audit>();
  for(const row of result.results)rows.set(row.id,row);
 }
 const actorIds=[...new Set([...rows.values()].flatMap(r=>[r.creator,r.updater]).filter((v):v is string=>Boolean(v)))];
 const names=await verifiedWorldActorNames(db,actorIds);
 return worlds.map(w=>{const r=rows.get(w.id);if(!r)throw Error("World audit projection missing");return {...w,createdAt:r.createdAt,updatedAt:r.updatedAt,createdByUser:names.get(r.creator)??null,updatedByUser:r.updater?names.get(r.updater)??null:null};});
}
export async function verifiedWorldActorNames(db:D1Database,actorIds:string[]){
 const links=await readActiveStaffIdentityLinks(db,[],actorIds);
 // Match the reviewed government-ID registration proof. No email/UUID or invented Founder label.
 const names=new Map<string,string>();
 for(let i=0;i<links.length;i+=40){
  const batch=links.slice(i,i+40),expected=new Map(batch.map(x=>[x.actorId,x.staffId]));
  const result=await db.prepare(`SELECT r.approved_access_user_id AS actorId,w.id AS staffId,trim(w.display_label) AS name
   FROM workforce_staff_members w JOIN workforce_staff_registration_requests r ON r.approved_staff_member_id=w.id
   WHERE w.status='active' AND r.approved_access_user_id IN (${batch.map(()=>"?").join(",")})
   AND r.status='APPROVED' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL AND r.government_id_last4 IS NOT NULL
   AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')
   AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')
   GROUP BY r.approved_access_user_id,w.id,w.display_label
   HAVING COUNT(DISTINCT trim(r.display_label))=1 AND MIN(trim(r.display_label))=trim(w.display_label)`).bind(...batch.map(x=>x.actorId)).all<Verified>();
  for(const row of result.results)if(expected.get(row.actorId)===row.staffId&&row.name.trim()&&row.name.length<=160)names.set(row.actorId,row.name.trim());
 }
 return names;
}
