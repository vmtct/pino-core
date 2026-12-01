/** PAP-1574: unmounted, minimal Guest House read projection; local rehearsal only. */
import type {GuestHouseRuntimeMode} from "../application/guest-house-visit-runtime-mode";
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {GUEST_VISIT_AUTHORITY_SQL,guestVisitDenied,guestVisitScope} from "./guest-house-visit-authority";
import {canonicalInstant,invalid} from "../../participation/application/participation-support";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
const VIEW_KEY="pinoria.guest_house_visit.view";
const VIEW_AUTHORITY=GUEST_VISIT_AUTHORITY_SQL.replace("p.access_kind='mutation'","p.access_kind='read'");
const ELIGIBLE=`g.category='ADULT' AND g.guardian_parent_user_id IS NULL AND g.guardian_relationship IS NULL
 AND c.time_zone='Asia/Ho_Chi_Minh'
 AND (g.birth_precision='UNKNOWN' OR
  printf('%04d-%02d-%02d',g.birth_year,COALESCE(g.birth_month,1),COALESCE(g.birth_day,1))<=
  printf('%04d-%s',CAST(strftime('%Y','now','+7 hours') AS INTEGER)-18,strftime('%m-%d','now','+7 hours')))
 AND NOT EXISTS(SELECT 1 FROM student_profile_identity_view s WHERE s.person_id=g.person_id
  AND (s.status='ACTIVE' OR EXISTS(SELECT 1 FROM student_visits sv WHERE sv.student_profile_id=s.id AND sv.center_id=g.center_id AND sv.checked_out_at IS NULL)))`;
interface Row{
 guest_id:string;person_id:string;center_id:string;display_name:string;guest_version:number;person_version:number;
 visit_id:string|null;checked_in_at:string|null;visit_version:number|null;entry_eligible:number;can_manage:number;last_arrival:string|null;
}
export interface GuestHouseReadRow{
 kind:"ADULT_GUEST";guestProfileId:string;personId:string;centerId:string;displayName:string;
 guestVersion:number;personVersion:number;entryEligible:boolean;adultEligibility:"CURRENT_VERIFIED"|"ENTRY_VERIFIED";
 visitState:"OPEN"|"ABSENT";openVisit:{id:string;checkedInAt:string;version:1}|null;
 allowedAction:"CHECK_IN"|"CHECK_OUT"|null;welcome:"UNAVAILABLE";
}
const validVersion=(v:number)=>Number.isSafeInteger(v)&&v>0;
function project(r:Row):GuestHouseReadRow{
 if(!isCanonicalId(r.guest_id)||!isCanonicalId(r.person_id)||!isCanonicalId(r.center_id)||
  typeof r.display_name!=="string"||!r.display_name.trim()||!validVersion(r.guest_version)||!validVersion(r.person_version)||
  ![0,1].includes(r.entry_eligible)||![0,1].includes(r.can_manage))throw new Error("Invalid canonical Guest read projection");
 let openVisit:GuestHouseReadRow["openVisit"]=null;
 if(r.visit_id!==null){
  if(!isCanonicalId(r.visit_id)||r.visit_version!==1||!r.checked_in_at)throw new Error("Invalid open Guest Visit");
  openVisit={id:r.visit_id,checkedInAt:canonicalInstant(r.checked_in_at,"Guest arrival timestamp"),version:1};
 }else if(r.checked_in_at!==null||r.visit_version!==null||r.entry_eligible!==1)throw new Error("Ineligible Guest read projection");
 return{kind:"ADULT_GUEST",guestProfileId:r.guest_id,personId:r.person_id,centerId:r.center_id,displayName:r.display_name,
  guestVersion:r.guest_version,personVersion:r.person_version,entryEligible:r.entry_eligible===1,
  adultEligibility:r.entry_eligible===1?"CURRENT_VERIFIED":"ENTRY_VERIFIED",
  visitState:openVisit?"OPEN":"ABSENT",openVisit,allowedAction:r.can_manage===1?(openVisit?"CHECK_OUT":"CHECK_IN"):null,welcome:"UNAVAILABLE"};
}
export class GuestHouseVisitReadCandidate{
 constructor(private readonly db:D1Database,private readonly mode:GuestHouseRuntimeMode="DEVELOPMENT"){}
 async search(context:RequestContext,principal:AccessPrincipal,centerId:string,query:string,limit=30){
  if(typeof query!=="string"||!query.trim()||query.trim().length>120||!Number.isSafeInteger(limit)||limit<1||limit>50)invalid("Invalid Guest search");
  return this.read(context,principal,centerId,{query:query.trim(),limit});
 }
 async recent(context:RequestContext,principal:AccessPrincipal,centerId:string){
  return this.read(context,principal,centerId,null);
 }
 private async read(context:RequestContext,principal:AccessPrincipal,centerId:string,search:{query:string;limit:number}|null){
  const scope=guestVisitScope(context,principal,centerId,this.mode);
  const view=[scope.bindings[0],scope.bindings[1],scope.bindings[2],VIEW_KEY] as const;
  const requireView=async()=>{
   const proof=await this.db.prepare("SELECT CASE WHEN "+VIEW_AUTHORITY+" THEN 1 ELSE 0 END allowed").bind(...view).first<{allowed:number}>();
   if(proof?.allowed!==1)throw guestVisitDenied();
  };
  await requireView();
  const base=`WITH candidates AS(
   SELECT g.id guest_id,g.person_id,g.center_id,g.name display_name,g.version guest_version,g.person_version,
    v.id visit_id,v.checked_in_at,v.version visit_version,
    CASE WHEN ${ELIGIBLE} THEN 1 ELSE 0 END entry_eligible,
    CASE WHEN ${GUEST_VISIT_AUTHORITY_SQL} THEN 1 ELSE 0 END can_manage,
    (SELECT max(h.checked_in_at) FROM pinoria_guest_house_visits h WHERE h.person_id=g.person_id AND h.guest_id=g.id AND h.center_id=g.center_id) last_arrival
   FROM mytime_guest_identity_view g JOIN centers c ON c.id=g.center_id AND c.status='active'
   LEFT JOIN pinoria_guest_house_visits v ON v.person_id=g.person_id AND v.guest_id=g.id AND v.center_id=g.center_id AND v.checked_out_at IS NULL
   WHERE g.center_id=? AND ${VIEW_AUTHORITY}
  ) SELECT * FROM candidates WHERE (entry_eligible=1 OR visit_id IS NOT NULL)`;
  const bindings=[...scope.bindings,centerId,...view];
  const rows=search?
   (await this.db.prepare(base+" AND display_name LIKE ? ESCAPE '\\' COLLATE NOCASE ORDER BY CASE WHEN lower(display_name)=lower(?) THEN 0 ELSE 1 END,display_name,guest_id LIMIT ?")
    .bind(...bindings,"%"+search.query.replaceAll("\\","\\\\").replaceAll("%","\\%").replaceAll("_","\\_")+"%",search.query,search.limit).all<Row>()).results:
   (await this.db.prepare(base+" AND last_arrival IS NOT NULL ORDER BY last_arrival DESC,guest_id LIMIT 3").bind(...bindings).all<Row>()).results;
  await requireView();
  return rows.map(project);
 }
}
