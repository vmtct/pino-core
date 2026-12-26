import { academyTags } from '../../modules/global-tags/application/academy-tags';
import { StaffCenterAssignmentReader } from '../../modules/access-control/application/staff-center-assignment';
import { courses, revision, type RecordState } from '../../modules/workforce/application/academy-engine';
import type { CanonicalId } from '../../platform/ids/canonical-id';

export async function academyResults(db:D1Database, center:CanonicalId<'center'>) {
  const ids = await new StaffCenterAssignmentReader(db).listStaffIds(center,new Date().toISOString());
  const roster = await db.prepare("SELECT id AS staff, display_label AS name FROM workforce_staff_members WHERE status='active' AND id IN (SELECT value FROM json_each(?)) ORDER BY display_label,id")
    .bind(JSON.stringify(ids)).all<{staff:string;name:string}>();
  const progress = await db.prepare("SELECT staff_id AS staff,module_code AS code,updated_at AS day,state_json FROM workforce_academy_progress WHERE center_id=? AND content_revision=? AND staff_id IN (SELECT value FROM json_each(?))")
    .bind(center,revision,JSON.stringify(roster.results.map(r=>r.staff)))
    .all<{staff:string;code:string;day:number;state_json:string}>();
  const tag=await academyTags(db);
  return {
    revision, staff:roster.results,
    modules:courses.map(({code,title,slides})=>({code,title,trainingTag:tag(code),total:slides.length})),
    results:progress.results.map(({staff,code,day,state_json})=>{
      const {pos,results,exam}=JSON.parse(state_json) as RecordState;
      return {staff,code,day,pos,testing:!!exam,attempts:results.map(({score,passed,at})=>({score,passed,at}))};
    })
  };
}
