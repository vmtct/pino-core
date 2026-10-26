import { createCanonicalId, type CanonicalId } from "../../src/platform/ids/canonical-id";
/** Explicit Center staffing fixture; GLOBAL grants deliberately do not imply membership. */
export async function assignStaffCenter(db:D1Database,staffId:CanonicalId<"staff_member">,centerId:CanonicalId<"center">) {
  const at="2026-01-01T00:00:00.000Z";
  let user=await db.prepare("SELECT id FROM access_users WHERE staff_member_id=?").bind(staffId).first<{id:string}>();
  if(!user){const id=createCanonicalId();await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,staffId,at,at).run();user={id};}
  const role=createCanonicalId();
  await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").bind(role,`center-fixture-${role}`,"Center assignment fixture",at,at).run();
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(createCanonicalId(),user.id,role,centerId,at,at).run();
  return {userId:user.id,roleId:role};
}
export async function openShiftPlan(db:D1Database,centerId:string,weekId:string,userId:string){
 const at="2026-01-01T00:00:00.000Z";
 await db.prepare(`INSERT INTO workforce_week_controls(center_id,term_week_id,availability_registration_open,version,updated_at,updated_by_user_id,last_mutation_id,plan_created_at,plan_created_by_user_id)
 VALUES(?,?,1,1,?,?,?,?,?) ON CONFLICT(center_id,term_week_id) DO NOTHING`).bind(centerId,weekId,at,userId,createCanonicalId(),at,userId).run();
}
