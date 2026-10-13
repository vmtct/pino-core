import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrationFiles = readdirSync(new URL("../migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"));

for (const name of migrationFiles) {
  const sql = readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
  if (sql.includes("\r\n")) {
    throw new Error(`${name} uses CRLF line endings, which remote D1 migrations can misparse when triggers are present; migrations must use LF`);
  }
  if (/SELECT\s+CASE\s+WHEN[\s\S]*?RAISE\s*\(/i.test(sql)) {
    throw new Error(`${name} uses SELECT CASE WHEN ... RAISE(), which remote D1 rejects inside triggers; use SELECT RAISE() WHERE instead`);
  }
}

verifyWorkforceCoveragePopulatedUpgrade();
verifyPinoriaWorldDefinitionPopulatedUpgrade();
console.log(`Verified ${migrationFiles.length} migrations for remote D1 trigger portability, including populated Workforce and Pinoria World upgrades.`);

function verifyWorkforceCoveragePopulatedUpgrade() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,start_local_time TEXT NOT NULL,end_local_time TEXT NOT NULL);
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT NOT NULL,center_id TEXT NOT NULL,work_date TEXT NOT NULL,shift_template_id TEXT NOT NULL,time_basis TEXT NOT NULL,term_week_id TEXT,status TEXT NOT NULL,assigned_by_user_id TEXT NOT NULL,assigned_at TEXT NOT NULL,cancelled_by_user_id TEXT,cancelled_at TEXT,cancellation_reason TEXT,cancellation_mutation_id TEXT,replaces_assignment_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TRIGGER workforce_shift_assignment_cancel_only BEFORE UPDATE ON workforce_shift_assignments BEGIN
      SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_IMMUTABLE') WHERE NEW.id<>OLD.id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.center_id<>OLD.center_id OR NEW.work_date<>OLD.work_date OR NEW.shift_template_id<>OLD.shift_template_id OR NEW.term_week_id IS NOT OLD.term_week_id OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id OR NEW.assigned_at<>OLD.assigned_at OR NEW.replaces_assignment_id IS NOT OLD.replaces_assignment_id OR NEW.created_at<>OLD.created_at;
      SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_CANCEL_ONLY') WHERE NOT (OLD.status='ACTIVE' AND NEW.status='CANCELLED' AND NEW.cancelled_by_user_id IS NOT NULL AND NEW.cancelled_at IS NOT NULL AND NEW.cancellation_reason IS NOT NULL AND NEW.cancellation_mutation_id IS NOT NULL);
    END;
    INSERT INTO access_users VALUES('manager');
    INSERT INTO workforce_shift_templates VALUES('shift','17:30','21:00');
    INSERT INTO workforce_shift_assignments VALUES('active','staff-a','center','2026-10-06','shift','TEACHING_SESSIONS',NULL,'ACTIVE','manager','2026-01-01T00:00:00.000Z',NULL,NULL,NULL,NULL,NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
    INSERT INTO workforce_shift_assignments VALUES('cancelled','staff-b','center','2026-10-06','shift','TEACHING_SESSIONS',NULL,'CANCELLED','manager','2026-01-01T00:00:00.000Z','manager','2026-01-02T00:00:00.000Z','cancelled','mutation',NULL,'2026-01-01T00:00:00.000Z','2026-01-02T00:00:00.000Z');
  `);
  db.exec(readFileSync(new URL("../migrations/0107_workforce_shift_assignment_coverage.sql", import.meta.url),"utf8"));
  const rows=db.prepare("SELECT id,coverage_mode FROM workforce_shift_assignments ORDER BY id").all();
  if(rows.length!==2||rows.some(row=>row.coverage_mode!=="CLASSROOM_TIME")) throw new Error("0107 populated TEACHING_SESSIONS backfill failed");
  let restored=false; try{db.exec("UPDATE workforce_shift_assignments SET updated_at='2026-02-01T00:00:00.000Z' WHERE id='active'");}catch(error){restored=String(error).includes("WORKFORCE_ASSIGNMENT_CANCEL_ONLY");}
  if(!restored) throw new Error("0107 did not restore workforce_shift_assignment_cancel_only");

  const insertCoverage=(id,timeBasis,mode,start,end,source,decidedBy,decidedAt)=>db.prepare(`INSERT INTO workforce_shift_assignments(
    id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL,'ACTIVE','manager','2026-10-01T00:00:00.000Z',NULL,NULL,NULL,NULL,NULL,'2026-10-01T00:00:00.000Z','2026-10-01T00:00:00.000Z')`).run(
    id,`staff-${id}`,'center','2026-10-06','shift',timeBasis,mode,start,end,source,decidedBy,decidedAt,
  );
  let badFull=false; try{insertCoverage('bad-full','SHIFT_TEMPLATE','FULL_SHIFT','2026-10-06T18:00','2026-10-06T20:00',JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:'shift'}),'manager','2026-10-01T00:00:00.000Z');}catch(error){badFull=String(error).includes('WORKFORCE_FULL_SHIFT_COVERAGE_INVALID');}
  if(!badFull) throw new Error('0107 allowed semantically invalid FULL_SHIFT coverage');
  let badLegacy=false; try{insertCoverage('bad-legacy','TEACHING_SESSIONS','CLASSROOM_TIME',null,null,null,'manager','2026-10-01T00:00:00.000Z');}catch(error){badLegacy=String(error).includes('WORKFORCE_CLASSROOM_COVERAGE_INVALID');}
  if(!badLegacy) throw new Error('0107 allowed new TEACHING_SESSIONS coverage without provenance');
  insertCoverage('good-full','SHIFT_TEMPLATE','FULL_SHIFT','2026-10-06T17:30','2026-10-06T21:00',JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:'shift'}),'manager','2026-10-01T00:00:00.000Z');
  db.close();
}
function verifyPinoriaWorldDefinitionPopulatedUpgrade() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
  `);
  db.exec(readFileSync(new URL("../migrations/0102_pinoria_world_foundation_v1.sql", import.meta.url), "utf8"));

  const userId="00000000-0000-7000-8000-000000000001";
  const studentId="00000000-0000-7000-8000-000000000002";
  const worldUng="00000000-0000-7000-8000-000000000011";
  const sceneUng="00000000-0000-7000-8000-000000000012";
  const mediaUng="00000000-0000-7000-8000-000000000013";
  const worldGranted="00000000-0000-7000-8000-000000000021";
  const sceneGranted="00000000-0000-7000-8000-000000000022";
  const mediaGranted="00000000-0000-7000-8000-000000000023";
  const instanceId="00000000-0000-7000-8000-000000000024";

  db.prepare("INSERT INTO access_users VALUES(?)").run(userId);
  db.prepare("INSERT INTO student_profiles VALUES(?)").run(studentId);
  const insertWorld=db.prepare("INSERT INTO pinoria_worlds(id,world_key,display_name,world_type,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'CORE',?,'2026-10-01','2026-10-01')");
  const insertScene=db.prepare("INSERT INTO pinoria_world_scenes(id,world_id,character_layer_id,scene_key,display_name,sort_order,canvas_width,canvas_height,base_asset_key,created_at,updated_at) VALUES(?,?,?,?,?,0,1920,1080,'base.png','2026-10-01','2026-10-01')");
  const insertCharacter=db.prepare("INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,anchor,created_at,updated_at) VALUES(?,?,'character','Character','CHARACTER','BOTTOM_CENTER','2026-10-01','2026-10-01')");
  const insertMedia=db.prepare("INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,media_type,asset_key,created_at,updated_at) VALUES(?,?,'media','Media','MEDIA','PNG','media.png','2026-10-01','2026-10-01')");

  db.exec("BEGIN");
  insertWorld.run(worldUng,"world-one","World One",userId);
  insertScene.run(sceneUng,worldUng,sceneUng,"scene-one","Scene One");
  insertCharacter.run(sceneUng,sceneUng);
  insertMedia.run(mediaUng,sceneUng);
  insertWorld.run(worldGranted,"world-two","World Two",userId);
  insertScene.run(sceneGranted,worldGranted,sceneGranted,"scene-two","Scene Two");
  insertCharacter.run(sceneGranted,sceneGranted);
  insertMedia.run(mediaGranted,sceneGranted);
  db.prepare("INSERT INTO pinoria_world_instances(id,student_profile_id,world_id,display_label,status,granted_by_user_id,granted_at,created_at,updated_at) VALUES(?,?,?,'Granted','LIVE',?,'2026-10-01','2026-10-01','2026-10-01')").run(instanceId,studentId,worldGranted,userId);
  db.prepare("INSERT INTO pinoria_world_instance_scene_states(world_instance_id,scene_id,accessible,updated_by_user_id,updated_at) VALUES(?,?,1,?,'2026-10-01')").run(instanceId,sceneGranted,userId);
  db.prepare("INSERT INTO pinoria_world_instance_layer_unlocks(world_instance_id,layer_id,unlocked_by_user_id,unlocked_at) VALUES(?,?,?,'2026-10-01')").run(instanceId,mediaGranted,userId);
  db.exec("COMMIT");

  const migration=readFileSync(new URL("../migrations/0110_pinoria_world_definition_permissiveness.sql", import.meta.url),"utf8");
  if(/DROP TABLE\s+pinoria_world(?:s|_scenes)\b/i.test(migration)) throw new Error("0110 must not rebuild referenced Pinoria World parent tables");
  db.exec("BEGIN IMMEDIATE");
  try { db.exec(migration); db.exec("COMMIT"); } catch(error) { try{db.exec("ROLLBACK");}catch{} throw error; }

  const counts=db.prepare(`SELECT
    (SELECT count(*) FROM pinoria_worlds) worlds,
    (SELECT count(*) FROM pinoria_world_scenes) scenes,
    (SELECT count(*) FROM pinoria_world_scene_layers) layers,
    (SELECT count(*) FROM pinoria_world_instances) instances,
    (SELECT count(*) FROM pinoria_world_instance_scene_states) states,
    (SELECT count(*) FROM pinoria_world_instance_layer_unlocks) unlocks`).get();
  if(counts.worlds!==2||counts.scenes!==2||counts.layers!==4||counts.instances!==1||counts.states!==1||counts.unlocks!==1) throw new Error(`0110 populated upgrade lost Pinoria rows: ${JSON.stringify(counts)}`);

  const names=db.prepare("SELECT world_key,display_name FROM pinoria_worlds ORDER BY world_key").all();
  const sceneNames=db.prepare("SELECT scene_key,display_name FROM pinoria_world_scenes ORDER BY scene_key").all();
  if(names[0]?.display_name!=="World One"||names[1]?.display_name!=="World Two"||sceneNames[0]?.display_name!=="Scene One"||sceneNames[1]?.display_name!=="Scene Two") throw new Error("0110 did not preserve existing World/Scene display names");
  const runtime=db.prepare(`SELECT wi.id instance_id,s.id scene_id,l.id layer_id
    FROM pinoria_world_instances wi
    JOIN pinoria_world_instance_scene_states ss ON ss.world_instance_id=wi.id
    JOIN pinoria_world_scenes s ON s.id=ss.scene_id AND s.world_id=wi.world_id
    JOIN pinoria_world_instance_layer_unlocks u ON u.world_instance_id=wi.id
    JOIN pinoria_world_scene_layers l ON l.id=u.layer_id AND l.scene_id=s.id
    WHERE wi.id=?`).get(instanceId);
  if(runtime?.scene_id!==sceneGranted||runtime?.layer_id!==mediaGranted) throw new Error("0110 broke WorldInstance Scene/layer runtime lineage");
  if(db.prepare("PRAGMA foreign_key_check").all().length!==0) throw new Error("0110 populated upgrade left foreign-key violations");

  db.prepare("UPDATE pinoria_worlds SET display_name='' WHERE id=?").run(worldUng);
  db.prepare("UPDATE pinoria_world_scenes SET display_name='' WHERE id=?").run(sceneUng);
  if(db.prepare("SELECT display_name FROM pinoria_worlds WHERE id=?").get(worldUng)?.display_name!==""||db.prepare("SELECT display_name FROM pinoria_world_scenes WHERE id=?").get(sceneUng)?.display_name!=="") throw new Error("0110 did not relax World/Scene display-name completeness");
  db.close();
}
