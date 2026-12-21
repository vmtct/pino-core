// PAP-2947 TOS PA Execution. Class evidence only, never an independent Garden grant.
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {SessionFreeClassroomTodayService,type ScheduledClassroomOccurrence} from "../../modules/participation/application/session-free-classroom-today-service";
import {resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import type {CanonicalId} from "../../platform/ids/canonical-id";

type Target = {centerId:CanonicalId<"center">; selfId:CanonicalId<"pinoria_self">;
  runningClassId:CanonicalId<"running_class">; teachingContextKey:string};

export function matchesGardenRoster(item:ScheduledClassroomOccurrence, target:Target,
  studentId:string, localDate:string, instant:number):boolean {
  const o=item.occurrence, interval=o.utcInterval;
  return item.teachingContextKey===target.teachingContextKey && item.runningClassId===target.runningClassId &&
    o.status==="PROJECTED" && o.runningClassId===target.runningClassId && o.centerId===target.centerId &&
    o.localDate===localDate && !!interval && Date.parse(interval.startsAt)<=instant && instant<Date.parse(interval.endsAt) &&
    item.roster.filter(r=>r.studentProfileId===studentId).length===1 &&
    item.roster.some(r=>r.studentProfileId===studentId && r.status==="CANDIDATE");
}

export async function gardenClassResponsibility(db:D1Database,access:AccessService,
  principal:AccessPrincipal,proof:StaffMemberAccessProof|null,target:Target) {
  const {centerId,runningClassId,selfId}=target;
  await access.authorizeGardenPaActor(principal,centerId,proof);
  if (!principal.staffMemberId) return null;
  const scope=await access.getAuthorizedCenterScope(principal,"session.roster.view");
  if (!scope.global && !scope.centerIds.includes(centerId)) return null;
  const center=await db.prepare("SELECT time_zone FROM centers WHERE id=? AND status='active'")
    .bind(centerId).first<{time_zone:string}>();
  if (!center) return null;
  const now=new Date();
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:center.time_zone,year:"numeric",month:"2-digit",
    day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const part=(key:string)=>parts.find(p=>p.type===key)?.value;
  const localDate=part("year")+"-"+part("month")+"-"+part("day");
  const minute=localDate+"T"+part("hour")+":"+part("minute");
  const responsibility=await activeGardenShift(db,target,principal.staffMemberId,localDate,minute);
  if (!responsibility) return null;
  const subject=await resolveAvatarWorldLearner(db,selfId,centerId);
  const day=await new SessionFreeClassroomTodayService(db).projectDay({centerId,localDate,asOfEffectiveInstant:now.toISOString()});
  if (day.centerId!==centerId || day.localDate!==localDate) return null;
  const matches=day.occurrences.filter(item=>matchesGardenRoster(item,target,subject.studentProfileId,localDate,now.getTime()));
  if (matches.length!==1 || !matches[0]) return null;
  await access.authorize(principal,"session.roster.view",{centerId,runningClassId,pathId:matches[0].occurrence.pathProgramId});
  return responsibility;
}

export async function activeGardenShift(db:D1Database, target:Target, staffId:CanonicalId<"staff_member">,
  localDate:string, minute:string) {
  const {centerId,runningClassId}=target;
  const rows=await db.prepare(`SELECT r.role_type FROM workforce_running_class_responsibilities r
    JOIN workforce_shift_assignments s ON s.id=r.shift_assignment_id
    JOIN workforce_shift_templates t ON t.id=s.shift_template_id
    WHERE r.status='ACTIVE' AND s.status='ACTIVE' AND r.running_class_id=? AND s.staff_member_id=?
    AND s.center_id=? AND s.work_date=?
    AND substr(coalesce(s.effective_start_local,s.work_date||'T'||t.start_local_time),1,16)<=?
    AND substr(coalesce(s.effective_end_local,s.work_date||'T'||t.end_local_time),1,16)>? LIMIT 2`)
    .bind(runningClassId,staffId,centerId,localDate,minute,minute).all<{role_type:string}>();
  const [row]=rows.results;
  return rows.results.length===1 && row ? row.role_type : null;
}
