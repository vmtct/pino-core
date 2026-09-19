import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { SyllabusService } from "../src/modules/catalog/application/syllabus-service";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { StudentVisitService } from "../src/modules/participation/application/student-visit-service";
import { SessionLearningOwnerService } from "../src/modules/participation/application/session-learning-owner-service";
import { FounderPinoriaActivityService } from "../src/modules/pinoria/application/founder-pinoria-activity-service";
import { FounderPinoriaCompanionService } from "../src/modules/pinoria/application/founder-pinoria-companion-service";
import { PinoriaCompanionRitualService } from "../src/modules/pinoria/application/pinoria-companion-ritual-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id:string }
interface StaffRow { user_id:string; staff_member_id:string|null; user_status:string; staff_status:string|null }
interface PathRow { id:string; code:string; display_name:string; status:string; version:number }
interface SyllabusRow { id:string; path_program_id:string; title:string; publication_status:string; version:number }
interface ExistingSessionRow { id:string; primary_syllabus_id:string|null; status:string }
interface SpeciesRow {
  id:string; status:string; version:number; display_name:string; egg_asset_key:string;
  companion_asset_key:string; sigil_asset_key:string|null; presentation_profile_key:string; metadata_json:string;
}
interface CompanionRow {
  id:string; status:string; materialization_level:number; progression_state:string;
  stage_feed_count:number; readiness_rule_key:string|null; progression_version:number;
}
interface ActivityRow {
  id:string; handler_key:string; center_id:string|null; presentation_profile_key:string;
  config_json:string; status:string; starts_at:string; ends_at:string; version:number;
}

const CENTER_ID="019d1000-0001-7000-8000-000000000001";
const STUDENT_ID="019d2000-0001-7000-8000-000000000001";
const TARGET_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
assert(TARGET_EMAIL,"STAGING_STAFF_EMAIL_REQUIRED");
const PATH_CODE="pinoria-readiness-staging";
const PATH_NAME="Pinoria Readiness Staging";
const SYLLABUS_TITLE="Pinoria Readiness Staging Syllabus";
const RITUAL_SPECIES_KEY="pinoria-readiness-staging-mori-v1";
const RITUAL_ACTIVITY_KEY="pinoria-readiness-staging-ritual-v1";
const RITUAL_WINDOW_START="2026-01-01T00:00:00.000Z";
const RITUAL_WINDOW_END="2030-01-01T00:00:00.000Z";
const FIXTURE_SOURCE_KEY="pinoria-readiness-staging-fixture-v1";
const FIXTURES=[
  {localDate:"2026-08-30",starts:"14:10",ends:"14:40"},
  {localDate:"2026-08-30",starts:"15:10",ends:"15:40"},
] as const;
const context=createRequestContext("staging");
const platform=await getPlatformProxy<ProbeEnv>({
  configPath:"ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings:true,
  persist:false,
  envFiles:[],
});

try{
  const db=platform.env.DB;
  assert(db,"STAGING_DB_BINDING_UNAVAILABLE");
  const center=await db.prepare(`SELECT id FROM centers WHERE id=? AND status='active'`).bind(CENTER_ID).first<{id:string}>();
  assert(center,"STAGING_CENTER_MISSING_OR_INACTIVE");
  const bootstrap=await db.prepare(`
    SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap,"STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const actorUserId=parseCanonicalId<"access_user">(bootstrap.founder_user_id);
  const staff=await db.prepare(`
    SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status
    FROM access_users u JOIN access_staff_password_credentials p ON p.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?
  `).bind(TARGET_EMAIL).first<StaffRow>();
  assert(
    staff&&staff.user_status==="active"&&staff.staff_member_id&&staff.staff_status==="active",
    "STAGING_TOS_OPERATOR_STAFF_UNAVAILABLE",
  );
  const staffMemberId=parseCanonicalId<"staff_member">(staff.staff_member_id);
  const catalog=await ensureSyntheticCatalog(db);
  const pathProgramId=catalog.pathProgramId;
  const syllabusId=catalog.syllabusId;
  const sessions=new SessionService(db);
  const owners=new SessionLearningOwnerService(db);
  const sessionIds:CanonicalId<"session">[]=[];
  for(const fixture of FIXTURES){
    const row=await db.prepare(`
      SELECT id,primary_syllabus_id,status FROM sessions
      WHERE center_id=? AND path_program_id=? AND local_date=?
        AND scheduled_starts_local=? AND scheduled_ends_local=?
      ORDER BY created_at,id LIMIT 1
    `).bind(
      CENTER_ID,pathProgramId,fixture.localDate,
      `${fixture.localDate}T${fixture.starts}`,`${fixture.localDate}T${fixture.ends}`,
    ).first<ExistingSessionRow>();
    let sessionId:CanonicalId<"session">;
    if(row){
      assert(row.status!=="CANCELLED",`STAGING_FIXTURE_SESSION_CANCELLED_${fixture.localDate}`);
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

  const ritual=await ensureSyntheticRitualRuntime(db,actorUserId);
  console.log(JSON.stringify({
    status:"PASS",
    centerId:CENTER_ID,
    studentProfileId:STUDENT_ID,
    pathProgramId,
    syllabusId,
    syllabusTitle:catalog.syllabusTitle,
    staffMemberId,
    sessionIds,
    visitId:ritual.visitId,
    speciesId:ritual.speciesId,
    companionId:ritual.companionId,
    activityId:ritual.activityId,
    progression:ritual.progression,
  }));
}finally{
  await platform.dispose();
}

async function ensureSyntheticCatalog(db:D1Database):Promise<{
  pathProgramId:CanonicalId<"path_program">;
  syllabusId:CanonicalId<"syllabus">;
  syllabusTitle:string;
}>{
  const paths=new PathProgramService(db);
  const pathRow=await db.prepare(`
    SELECT id,code,display_name,status,version FROM path_programs WHERE code=? LIMIT 1
  `).bind(PATH_CODE).first<PathRow>();
  let pathProgramId:CanonicalId<"path_program">;
  if(!pathRow){
    pathProgramId=(await paths.create(context,{code:PATH_CODE,displayName:PATH_NAME,status:"ACTIVE"})).id;
  }else{
    pathProgramId=parseCanonicalId<"path_program">(pathRow.id);
    if(pathRow.status!=="ACTIVE"||pathRow.display_name!==PATH_NAME){
      await paths.update(context,pathProgramId,{
        code:PATH_CODE,displayName:PATH_NAME,status:"ACTIVE",expectedVersion:pathRow.version,
      });
    }
  }
  const syllabi=new SyllabusService(db);
  const syllabusRow=await db.prepare(`
    SELECT id,path_program_id,title,publication_status,version
    FROM syllabi WHERE path_program_id=? AND title=? LIMIT 1
  `).bind(pathProgramId,SYLLABUS_TITLE).first<SyllabusRow>();
  let syllabusId:CanonicalId<"syllabus">;
  if(!syllabusRow){
    syllabusId=(await syllabi.create(context,{
      pathProgramId,title:SYLLABUS_TITLE,publicationStatus:"PUBLISHED",sortOrder:0,
    })).id;
  }else{
    assert(syllabusRow.path_program_id===pathProgramId,"STAGING_FIXTURE_SYLLABUS_PATH_DRIFT");
    syllabusId=parseCanonicalId<"syllabus">(syllabusRow.id);
    if(syllabusRow.publication_status!=="PUBLISHED"){
      await syllabi.update(context,syllabusId,{
        pathProgramId,title:SYLLABUS_TITLE,publicationStatus:"PUBLISHED",sortOrder:0,expectedVersion:syllabusRow.version,
      });
    }
  }
  return{pathProgramId,syllabusId,syllabusTitle:SYLLABUS_TITLE};
}

async function ensureSyntheticRitualRuntime(
  db:D1Database,
  actorUserId:CanonicalId<"access_user">,
):Promise<{
  visitId:CanonicalId<"student_visit">;
  speciesId:CanonicalId<"pinoria_companion_species">;
  companionId:CanonicalId<"pinoria_companion">;
  activityId:CanonicalId<"pinoria_activity_definition">;
  progression:{materializationLevel:number;state:string;stageFeedCount:number;readinessRuleKey:string|null;version:number};
}>{
  const studentId=parseCanonicalId<"student_profile">(STUDENT_ID);
  const centerId=parseCanonicalId<"center">(CENTER_ID);
  const learner=await db.prepare(`
    SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'
  `).bind(studentId).first<{id:string}>();
  assert(learner,"CROSS_APP_STAGING_LEARNER_REQUIRED");

  const visits=new StudentVisitService(db);
  let visit=await visits.getOpen(studentId,centerId);
  if(!visit){
    visit=await visits.checkInStudent(context,{
      studentProfileId:studentId,
      centerId,
      checkedInAt:new Date().toISOString(),
      recordedByUserId:actorUserId,
      reason:"Pinoria readiness staging fixture",
    });
  }

  const speciesService=new FounderPinoriaCompanionService(db);
  let speciesRow=await db.prepare(`
    SELECT id,status,version,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,
           presentation_profile_key,metadata_json
    FROM pinoria_companion_species WHERE species_key=?
  `).bind(RITUAL_SPECIES_KEY).first<SpeciesRow>();
  let speciesId:CanonicalId<"pinoria_companion_species">;
  if(!speciesRow){
    const draft=await speciesService.createSpecies(context,{
      key:RITUAL_SPECIES_KEY,
      displayName:"Mori Readiness Staging",
      eggAssetKey:"pinoria/Companion/Egg-water.png",
      companionAssetKey:"pinoria/Companion/mori-sleep.png",
      sigilAssetKey:"pinoria/Companion/Sigil-mori.png",
      presentationProfileKey:"companion-ritual-v1",
      metadata:{},
    });
    const active=await speciesService.setSpeciesStatus(context,draft.id,draft.version,"ACTIVE");
    speciesId=active.id;
  }else{
    assert(speciesRow.display_name==="Mori Readiness Staging","STAGING_RITUAL_SPECIES_NAME_DRIFT");
    assert(speciesRow.egg_asset_key==="pinoria/Companion/Egg-water.png","STAGING_RITUAL_SPECIES_EGG_ASSET_DRIFT");
    assert(speciesRow.companion_asset_key==="pinoria/Companion/mori-sleep.png","STAGING_RITUAL_SPECIES_COMPANION_ASSET_DRIFT");
    assert(speciesRow.sigil_asset_key==="pinoria/Companion/Sigil-mori.png","STAGING_RITUAL_SPECIES_SIGIL_ASSET_DRIFT");
    assert(speciesRow.presentation_profile_key==="companion-ritual-v1","STAGING_RITUAL_SPECIES_PROFILE_DRIFT");
    assert(speciesRow.metadata_json==="{}","STAGING_RITUAL_SPECIES_METADATA_DRIFT");
    speciesId=parseCanonicalId<"pinoria_companion_species">(speciesRow.id);
    if(speciesRow.status==="DRAFT"){
      await speciesService.setSpeciesStatus(context,speciesId,speciesRow.version,"ACTIVE");
      speciesRow={...speciesRow,status:"ACTIVE",version:speciesRow.version+1};
    }
    assert(speciesRow.status==="ACTIVE","STAGING_RITUAL_SPECIES_STATUS_DRIFT");
  }

  let companion=await db.prepare(`
    SELECT c.id,c.status,p.materialization_level,p.state progression_state,p.stage_feed_count,
           p.readiness_rule_key,p.version progression_version
    FROM pinoria_companions c
    JOIN pinoria_companion_progression p ON p.companion_id=c.id
    WHERE c.student_profile_id=? AND c.species_id=?
  `).bind(studentId,speciesId).first<CompanionRow>();
  let companionId:CanonicalId<"pinoria_companion">;
  if(!companion){
    const at=new Date().toISOString();
    const eggId=createCanonicalId<"pinoria_companion_egg">();
    companionId=createCanonicalId<"pinoria_companion">();
    await db.batch([
      db.prepare(`
        INSERT INTO pinoria_companion_eggs(
          id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version
        ) VALUES(?,?,?,'HATCHED',?,?,?,?,?,2)
      `).bind(eggId,studentId,speciesId,at,at,at,visit.id,FIXTURE_SOURCE_KEY),
      db.prepare(`
        INSERT INTO pinoria_companions(
          id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status
        ) VALUES(?,?,?,?,?,'ACTIVE')
      `).bind(companionId,studentId,speciesId,eggId,at),
      db.prepare(`
        INSERT INTO pinoria_companion_progression(
          companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version
        ) VALUES(?,1,'GROWING',0,NULL,?,1)
      `).bind(companionId,at),
    ]);
    companion={
      id:companionId,status:"ACTIVE",materialization_level:1,progression_state:"GROWING",
      stage_feed_count:0,readiness_rule_key:null,progression_version:1,
    };
  }else{
    companionId=parseCanonicalId<"pinoria_companion">(companion.id);
  }
  assert(companion.status==="ACTIVE","STAGING_RITUAL_COMPANION_STATUS_DRIFT");
  assert(companion.materialization_level===1,"STAGING_RITUAL_COMPANION_LEVEL_DRIFT");
  assert(companion.progression_state==="GROWING","STAGING_RITUAL_COMPANION_STATE_DRIFT");
  assert(companion.stage_feed_count===0,"STAGING_RITUAL_COMPANION_FEED_DRIFT");
  assert(companion.readiness_rule_key===null,"STAGING_RITUAL_COMPANION_RULE_DRIFT");

  const activityService=new FounderPinoriaActivityService(db);
  const activityInput={
    key:RITUAL_ACTIVITY_KEY,
    handlerKey:"COMPANION_RITUAL" as const,
    staffName:"Staging Companion Ritual",
    learnerName:"Mori Readiness Staging",
    iconAssetKey:"pinoria/Companion/Sigil-mori.png",
    centerId,
    presentationProfileKey:"companion-ritual-v1",
    config:{speciesId},
    startsAt:RITUAL_WINDOW_START,
    endsAt:RITUAL_WINDOW_END,
  };
  let activityRow=await db.prepare(`
    SELECT id,handler_key,center_id,presentation_profile_key,config_json,status,starts_at,ends_at,version
    FROM pinoria_activity_definitions WHERE activity_key=?
  `).bind(RITUAL_ACTIVITY_KEY).first<ActivityRow>();
  let activityId:CanonicalId<"pinoria_activity_definition">;
  if(!activityRow){
    const created=await activityService.createDraft(context,activityInput);
    activityId=created.id;
    const validation=await activityService.validateDraft(activityId);
    assert(validation.valid,"STAGING_RITUAL_ACTIVITY_VALIDATION_FAILED");
    const scheduled=await activityService.schedule(context,activityId,created.version);
    const active=await activityService.activate(context,activityId,scheduled.version);
    assert(active.status==="ACTIVE","STAGING_RITUAL_ACTIVITY_ACTIVATION_FAILED");
  }else{
    activityId=parseCanonicalId<"pinoria_activity_definition">(activityRow.id);
    assert(activityRow.handler_key==="COMPANION_RITUAL","STAGING_RITUAL_ACTIVITY_HANDLER_DRIFT");
    assert(activityRow.center_id===CENTER_ID,"STAGING_RITUAL_ACTIVITY_CENTER_DRIFT");
    assert(activityRow.presentation_profile_key==="companion-ritual-v1","STAGING_RITUAL_ACTIVITY_PROFILE_DRIFT");
    assert(
      activityRow.starts_at===RITUAL_WINDOW_START&&activityRow.ends_at===RITUAL_WINDOW_END,
      "STAGING_RITUAL_ACTIVITY_WINDOW_DRIFT",
    );
    const config=JSON.parse(activityRow.config_json) as {speciesId?:unknown};
    assert(config.speciesId===speciesId,"STAGING_RITUAL_ACTIVITY_SPECIES_DRIFT");
    if(activityRow.status==="DRAFT"){
      const validation=await activityService.validateDraft(activityId);
      assert(validation.valid,"STAGING_RITUAL_ACTIVITY_VALIDATION_FAILED");
      const scheduled=await activityService.schedule(context,activityId,activityRow.version);
      activityRow={...activityRow,status:"SCHEDULED",version:scheduled.version};
    }
    if(activityRow.status==="SCHEDULED"){
      const active=await activityService.activate(context,activityId,activityRow.version);
      activityRow={...activityRow,status:active.status,version:active.version};
    }
    assert(activityRow.status==="ACTIVE","STAGING_RITUAL_ACTIVITY_STATUS_DRIFT");
  }

  const availability=await new PinoriaCompanionRitualService(db).availability(studentId,centerId,speciesId);
  assert(!availability.eligible,"STAGING_RITUAL_NEGATIVE_FIXTURE_UNEXPECTEDLY_ELIGIBLE");
  assert(availability.reason?.code==="COMPANION_NOT_READY_FOR_RITUAL","STAGING_RITUAL_NEGATIVE_REASON_DRIFT");
  assert(availability.progression,"STAGING_RITUAL_PROGRESSION_MISSING");
  assert(availability.progression.materializationLevel===1,"STAGING_RITUAL_PROGRESSION_LEVEL_DRIFT");
  assert(availability.progression.state==="GROWING","STAGING_RITUAL_PROGRESSION_STATE_DRIFT");
  assert(availability.progression.stageFeedCount===0,"STAGING_RITUAL_PROGRESSION_FEED_DRIFT");
  assert(availability.progression.readinessRuleKey===null,"STAGING_RITUAL_PROGRESSION_RULE_DRIFT");

  return{
    visitId:visit.id,
    speciesId,
    companionId,
    activityId,
    progression:{
      materializationLevel:availability.progression.materializationLevel,
      state:availability.progression.state,
      stageFeedCount:availability.progression.stageFeedCount,
      readinessRuleKey:availability.progression.readinessRuleKey,
      version:availability.progression.version,
    },
  };
}

async function sha256(value:string){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
function assert(value:unknown,code:string):asserts value{if(!value)throw new Error(code);}
