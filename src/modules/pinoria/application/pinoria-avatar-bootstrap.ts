import type { RequestContext } from "../../../app/request-context";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../../transport/command-replay-evidence";
import { PersonIdentityService } from "../../identity/application/person-identity-service";
import { createSelfWithStarter } from "./pinoria-self-create-with-starter";
import { isEligiblePersonForSelfCreate } from "./pinoria-self-create-eligibility";
import { PinoriaSelfService } from "./pinoria-self-service";
import { PinoriaSelfSetService } from "./pinoria-self-set-service";

type Subject = { kind: "LEARNER"; id: CanonicalId<"student_profile"> } |
  { kind: "STAFF"; id: CanonicalId<"staff_member"> };
type BootstrapResult = "READY" | "PRESERVED" | "INELIGIBLE" | "GENDER_REQUIRED" | "CATALOG_REQUIRED" | "FAILED" | "DISABLED";

// PAP-3181. This is an internal product lifecycle effect of a previously authorized
// intake/approval/check-in, not an exposed grant API. Never act through support sessions.
// Explicit canonical keys select published revisions (no environment-local IDs).
export async function bootstrapStarterAvatar(
  db: D1Database, context: RequestContext, subject: Subject, centerId: CanonicalId<"center">,
): Promise<BootstrapResult> {
  const actor = context.actor;
  if (context.environment !== "staging" || actor?.actorType !== "user" || actor.support) return "DISABLED";
  try {
    const people = new PersonIdentityService(db);
    const person = subject.kind === "LEARNER" ? await people.personForStudent(subject.id) : await people.personForStaff(subject.id);
    if (!person || !await isEligiblePersonForSelfCreate(db, person.id, centerId)) return "INELIGIBLE";
    const selfs = new PinoriaSelfService(db);
    const self = await selfs.forPerson(person.id);
    if (self?.status === "ARCHIVED") return "PRESERVED";
    if (subject.kind==="LEARNER" && await db.prepare("SELECT 1 FROM pinoria_characters WHERE student_profile_id=? LIMIT 1").bind(subject.id).first())
      return "PRESERVED";
    if (self) {
      // Never overwrite a customized or historically claimed Avatar, even when
      // its current wearing is incomplete. A stale concurrent write is CAS-rejected.
      const row = await db.prepare(`SELECT
        EXISTS(SELECT 1 FROM pinoria_self_starter_claims WHERE self_id=?) claimed,
        EXISTS(SELECT 1 FROM pinoria_self_item_ownership WHERE self_id=?) owned,
        EXISTS(SELECT 1 FROM pinoria_self_loadouts WHERE self_id=?) loadout,
        EXISTS(SELECT 1 FROM pinoria_self_active_sets WHERE self_id=? AND version>0) active_set,
        EXISTS(SELECT 1 FROM pinoria_characters WHERE pinoria_self_id=?) legacy_character
        `).bind(self.id,self.id,self.id,self.id,self.id).first<{claimed:number;owned:number;loadout:number;active_set:number;legacy_character:number}>();
      if (!row || row.claimed || row.owned || row.loadout || row.active_set || row.legacy_character) return "PRESERVED";
    }
    const key = person.gender === "MALE" ? "starter-v001-khoi-dau-pinoria" :
      person.gender === "FEMALE" ? "starter-v001-basic-nu" : null;
    if (!key) {
      if (!self) await selfs.ensureForPerson(context, person.id);
      return "GENDER_REQUIRED";
    }
    const catalog = await db.prepare(`SELECT c.set_item_id id,c.membership_revision revision
      FROM pinoria_starter_set_catalog_snapshots c JOIN pinoria_items i ON i.id=c.set_item_id
      WHERE i.item_key=? AND i.status='PUBLISHED' AND i.starter_eligible=1`)
      .bind(key).first<{id:string;revision:number}>();
    if (!catalog) return "CATALOG_REQUIRED";
    const setItemId = parseCanonicalId<"pinoria_item">(catalog.id);
    const evidence = await commandReplayEvidence({
      method: "POST", path: "pinoria/internal/automatic-starter-bootstrap",
      idempotencyKey: `PAP3181:${context.requestId}:${person.id}`,
      body: { personId: person.id, centerId, setItemId, membershipRevision:catalog.revision },
    });
    const input = { context, actorId:actor.actorId, centerId, setItemId,
      reason:"Automatic Avatar bootstrap (PAP-3181)", evidence };
    if (!self) {
      await createSelfWithStarter(db,{...input,personId:person.id,expectedMembershipRevision:catalog.revision});
    } else {
      await new PinoriaSelfSetService(db).execute({...input,selfId:self.id,mode:"STARTER_SET",
        expectedSelfVersion:self.version,expectedVersion:0},
      {expectedMembershipRevision:catalog.revision,expectedLoadoutVersion:0});
    }
    return "READY";
  } catch {
    // A failure or concurrent winner must never invalidate the committed source
    // operation. Future lifecycle events retry against current persisted state.
    console.warn("PINORIA_AVATAR_BOOTSTRAP_FAILED",context.requestId);
    return "FAILED";
  }
}

export async function runAvatarBootstrap(db:D1Database,context:RequestContext,subject:Subject,centerId:CanonicalId<"center">) {
  const result = await bootstrapStarterAvatar(db,context,subject,centerId);
  if (result==="GENDER_REQUIRED"||result==="CATALOG_REQUIRED"||result==="INELIGIBLE")
    console.warn("PINORIA_AVATAR_BOOTSTRAP_"+result,context.requestId);
}

export function scheduleAvatarBootstrap(db:D1Database,context:RequestContext,subject:Subject,centerId:CanonicalId<"center">,waitUntil?: (task:Promise<void>)=>void) {
  if (!waitUntil || context.environment!=="staging") return;
  try { waitUntil(runAvatarBootstrap(db,context,subject,centerId)); }
  catch { console.warn("PINORIA_AVATAR_BOOTSTRAP_SCHEDULE_FAILED",context.requestId); }
}

// Verify the exact committed visit against the current operator before recovery.
export function scheduleVisitAvatarBootstrap(db:D1Database,context:RequestContext,visitId:string,centerId:string,waitUntil?: (task:Promise<void>)=>void) {
  const actor=context.actor;
  if (!waitUntil || context.environment!=="staging" || actor?.actorType!=="user" || actor.support) return;
  const task=(async()=>{
    const visit=await db.prepare("SELECT student_profile_id FROM student_visits WHERE id=? AND center_id=? AND recorded_by_user_id=?")
      .bind(visitId,centerId,actor.actorId).first<{student_profile_id:string}>();
    if (visit) await runAvatarBootstrap(db,context,{kind:"LEARNER",id:parseCanonicalId<"student_profile">(visit.student_profile_id)},parseCanonicalId<"center">(centerId));
  })().catch(()=>{console.warn("PINORIA_AVATAR_BOOTSTRAP_VISIT_FAILED",context.requestId);});
  try { waitUntil(task); } catch { console.warn("PINORIA_AVATAR_BOOTSTRAP_SCHEDULE_FAILED",context.requestId); }
}

// A later Center role assignment can make an already-created Staff Person eligible.
// Resolve the actual staff link only after the role command committed.
export async function runStaffAvatarBootstrapForAccessUser(db:D1Database,context:RequestContext,userId:CanonicalId<"access_user">,centerId:CanonicalId<"center">) {
  if(context.environment!=="staging"||context.actor?.actorType!=="user"||context.actor.support)return;
  try {
    const row=await db.prepare("SELECT staff_member_id FROM access_users WHERE id=? AND status='active'").bind(userId).first<{staff_member_id:string|null}>();
    if(row?.staff_member_id)await runAvatarBootstrap(db,context,{kind:"STAFF",id:parseCanonicalId<"staff_member">(row.staff_member_id)},centerId);
  } catch { console.warn("PINORIA_AVATAR_BOOTSTRAP_ROLE_FAILED",context.requestId); }
}

export async function runStaffAvatarBootstrapForActiveCenters(db:D1Database,context:RequestContext,staffId:CanonicalId<"staff_member">) {
  if(context.environment!=="staging"||context.actor?.actorType!=="user"||context.actor.support)return;
  try {
    const now=new Date().toISOString();
    const rows=await db.prepare(`SELECT DISTINCT a.scope_id center_id FROM access_users u
      JOIN access_role_assignments a ON a.user_id=u.id AND a.status='active' AND a.scope_type='CENTER'
      JOIN access_roles r ON r.id=a.role_id AND r.status='active'
      JOIN centers c ON c.id=a.scope_id AND c.status='active'
      WHERE u.staff_member_id=? AND u.status='active' AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
      ORDER BY a.scope_id`).bind(staffId,now,now).all<{center_id:string}>();
    for(const row of rows.results) await runAvatarBootstrap(db,context,{kind:"STAFF",id:staffId},parseCanonicalId<"center">(row.center_id));
  } catch { console.warn("PINORIA_AVATAR_BOOTSTRAP_IDENTITY_FAILED",context.requestId); }
}
