// PAP-2454: unmounted, support-only broad Team projection. No ordinary subject principal.
// Only a trusted server-owned support context loader may be supplied.
import type {PersonViewBoundSessionControl} from "../modules/access-control/application/person-view-bound-session-control";
import type {BroadStaffRecord} from "../modules/workforce/application/staff-records-service";
import {isCanonicalId,parseCanonicalId} from "../platform/ids/canonical-id";
type Authority=Awaited<ReturnType<PersonViewBoundSessionControl["requireRead"]>>;
type Row={id:string;display_label:string;status:"active"|"inactive";department:string|null;role_label:string|null};
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"};
function deny(){return Response.json({error:{message:"Support read denied"}},{status:403,headers});}
function valid(a:Authority,operation:string){
  const {selection:s,readScope:r,subjectAccessUserId:u}=a.target;
  if(!isCanonicalId(a.sessionId)||!isCanonicalId(a.actorUserId)||!u||!isCanonicalId(u)||u===a.actorUserId||
     !isCanonicalId(s.personId)||!isCanonicalId(s.actorId))return false;
  if(operation==="profile.get_self")return s.surface==="TOS"&&s.actorKind==="STAFF"&&s.centerId===null&&r.kind==="TOS_SELF_PROFILE";
  return operation==="directory.list_center"&&s.surface==="BO"&&s.actorKind==="MANAGER"&&isCanonicalId(s.centerId)&&r.kind==="BO_CENTER_STAFF_DIRECTORY"&&s.centerId===r.centerId;
}
function project(r:Row):BroadStaffRecord|null{
  if(!isCanonicalId(r.id)||typeof r.display_label!=="string"||!r.display_label.trim()||
     (r.status!=="active"&&r.status!=="inactive")||
     (r.department!==null&&typeof r.department!=="string")||(r.role_label!==null&&typeof r.role_label!=="string"))return null;
  return {id:parseCanonicalId<"staff_member">(r.id),displayLabel:r.display_label,status:r.status,department:r.department,roleLabel:r.role_label};
}
export function createPersonViewTeamRead(db:D1Database,requireCurrent:()=>Promise<Authority>){
  return async(method:string,input:unknown):Promise<Response>=>{
    if(method!=="GET")return Response.json({error:{message:"Method not allowed"}},{status:405,headers});
    if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||!Object.hasOwn(input,"operation"))return deny();
    const operation=(input as {operation:unknown}).operation;
    if(operation!=="profile.get_self"&&operation!=="directory.list_center")return deny();
    try{
      const first=await requireCurrent();
      if(!valid(first,operation))return deny();
      const binding=JSON.stringify(first),s={...first.target.selection};
      const query=async()=>{
        if(s.surface==="TOS"){
          return (await db.prepare("SELECT id,display_label,status,department,role_label FROM workforce_staff_members WHERE id=? AND status='active' LIMIT 2").bind(s.actorId).all<Row>()).results;
        }
        if(s.surface!=="BO")return null;
        return (await db.prepare("SELECT w.id,w.display_label,w.status,w.department,w.role_label FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' JOIN centers c ON c.id=m.center_id AND c.status='active' WHERE c.id=? ORDER BY w.display_label,w.id").bind(s.centerId).all<Row>()).results;
      };
      const before=await query();
      const middle=await requireCurrent();
      if(!valid(middle,operation)||JSON.stringify(middle)!==binding)return deny();
      const after=await query();
      const final=await requireCurrent();
      if(!valid(final,operation)||JSON.stringify(final)!==binding||before===null||after===null||JSON.stringify(before)!==JSON.stringify(after))return deny();
      if(s.surface==="TOS"&&(after.length!==1||after[0]?.id!==s.actorId||after[0]?.status!=="active"))return deny();
      if(new Set(after.map(r=>r.id)).size!==after.length)return deny();
      const rows=after.map(project);
      if(rows.some(r=>r===null))return deny();
      return Response.json({data:s.surface==="TOS"?rows[0]:rows},{headers});
    }catch{return deny();}
  };
}
