import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { SessionLearningOwnerService } from "../src/modules/participation/application/session-learning-owner-service";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id:string }
interface StaffRow { user_id:string; staff_member_id:string|null; user_status:string; staff_status:string|null }
interface SyllabusRow { syllabus_id:string; path_program_id:string; title:string }
interface ExistingSessionRow { id:string; primary_syllabus_id:string|null; status:string }

const CENTER_ID="019d1000-0001-7000-8000-000000000001";
const TARGET_EMAIL="workforce-with-access-fa12eb40e2ae@pino.invalid";
const FIXTURES=[
  {localDate:"2026-08-30",starts:"14:10",ends:"14:40"},
  {localDate:"2026-08-31",starts:"14:10",ends:"14:40"},
] as const;
const context=createRequestContext("staging");
const platform=await getPlatformProxy<ProbeEnv>({configPath:"ops/wrangler.workforce-onboarding-staging.jsonc",remoteBindings:true,persist:false,envFiles:[]});

try{
  const db=platform.env.DB;
  assert(db,"STAGING_DB_BINDING_UNAVAILABLE");
  const center=await db.prepare(`SELECT id FROM centers WHERE id=? AND status='active'`).bind(CENTER_ID).first<{id:string}>();
  assert(center,"STAGING_CENTER_MISSING_OR_INACTIVE");
  const bootstrap=await db.prepare(`SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(bootstrap,"STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const actorUserId=parseCanonicalId<"access_user">(bootstrap.founder_user_id);
  const staff=await db.prepare(`
    SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status
    FROM access_users u JOIN access_user_external_identities i ON i.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE i.provider='cloudflare_access' AND i.normalized_email=?
  `).bind(TARGET_EMAIL).first<StaffRow>();
  assert(staff&&staff.user_status==='active'&&staff.staff_member_id&&staff.staff_status==='active',"STAGING_TOS_OPERATOR_STAFF_UNAVAILABLE");
  const staffMemberId=parseCanonicalId<"staff_member">(staff.staff_member_id);
  const syllabus=await db.prepare(`
    SELECT s.id syllabus_id,s.path_program_id,s.title
    FROM syllabi s JOIN path_programs p ON p.id=s.path_program_id
    WHERE s.publication_status='PUBLISHED' AND p.status='ACTIVE'
    ORDER BY s.sort_order,s.title,s.id LIMIT 1
  `).first<SyllabusRow>();
  assert(syllabus,"STAGING_PUBLISHED_SYLLABUS_MISSING");
  const pathProgramId=parseCanonicalId<"path_program">(syllabus.path_program_id);
  const syllabusId=parseCanonicalId<"syllabus">(syllabus.syllabus_id);
  const sessions=new SessionService(db);
  const owners=new SessionLearningOwnerService(db);
  const sessionIds:CanonicalId<"session">[]=[];
  for(const fixture of FIXTURES){
    const row=await db.prepare(`
      SELECT id,primary_syllabus_id,status FROM sessions
      WHERE center_id=? AND path_program_id=? AND local_date=?
        AND scheduled_starts_local=? AND scheduled_ends_local=?
      ORDER BY created_at,id LIMIT 1
    `).bind(CENTER_ID,pathProgramId,fixture.localDate,`${fixture.localDate}T${fixture.starts}`,`${fixture.localDate}T${fixture.ends}`).first<ExistingSessionRow>();
    let sessionId:CanonicalId<"session">;
    if(row){
      assert(row.status!=='CANCELLED',`STAGING_FIXTURE_SESSION_CANCELLED_${fixture.localDate}`);
      assert(row.primary_syllabus_id===syllabusId,`STAGING_FIXTURE_SYLLABUS_DRIFT_${fixture.localDate}`);
      sessionId=parseCanonicalId<"session">(row.id);
    }else{
      const created=await sessions.createStandalone(context,{
        centerId:parseCanonicalId<"center">(CENTER_ID),pathProgramId,localDate:fixture.localDate,
        windowStartsLocal:fixture.starts,windowEndsLocal:fixture.ends,primarySyllabusId:syllabusId,createdByUserId:actorUserId,
      });
      sessionId=created.id;
    }
    const owner=await owners.get(sessionId);
    if(owner)assert(owner.staffMemberId===staffMemberId,`STAGING_FIXTURE_OWNER_DRIFT_${fixture.localDate}`);
    else{
      const key=await sha256(`pinoria-readiness-owner:${sessionId}`);
      const fingerprint=await sha256(JSON.stringify({sessionId,staffMemberId,actorUserId}));
      await owners.assign(context,sessionId,{staffMemberId,actorUserId,idempotencyKeyHash:key,requestFingerprint:fingerprint});
    }
    sessionIds.push(sessionId);
  }
  console.log(JSON.stringify({status:"PASS",centerId:CENTER_ID,pathProgramId,syllabusId,syllabusTitle:syllabus.title,staffMemberId,sessionIds}));
}finally{await platform.dispose();}

async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}
function assert(value:unknown,code:string):asserts value{if(!value)throw new Error(code);}

