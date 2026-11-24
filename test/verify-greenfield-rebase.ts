import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const migrationNames = readdirSync(new URL("../migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"))
  .sort();
assert.ok(migrationNames.includes("0102_pinoria_world_foundation_v1.sql"));
assert.ok(migrationNames.includes("0103_workforce_availability_registration_control.sql"));
assert.ok(migrationNames.includes("0104_pancake_conversation_deep_link.sql"));
assert.ok(migrationNames.includes("0111_pancake_operator_config_permissiveness.sql"));

const migrationSql = new Map<string, string>(migrationNames.map((name) => [
  name,
  readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"),
]));

verifyFreshChain();
verifyPinoriaSelfIdentityUpgrade();
verifyPinoriaWardF0HardeningUpgrade();
verifyPinoriaCompanionReadinessHardeningUpgrade();
verifySharedLearningSyllabusUpgrade();
verifySharedLearningSyllabusProfilesF1Upgrade();
verifyPinoHouseSyllabusChildProfilesUpgrade();
verifySharedLearningSyllabusProfilesF1MappedPathConflict();
verifySharedAcquisitionLeadUpgrade();
verifyWebCmsUpgrade();
verifyStaffPinRotationUpgrade();
verifyRitualPermissionRegistryReconcile();
verifyCompanionReadinessResourceUpgrade();
verifyWishReleasePhaseUpgrade();
verifyRepresentativeUpgrade();
verifyPostA0Upgrade();
verifyPopulatedA2Upgrade();
verifyPostA3Upgrade();
verifyPopulatedC0Upgrade();
verifyPopulated0034ClaimUpgrade();
verifyPopulatedParentAuthCompatibilityUpgrade();
verifyPopulatedLearningOwnerUpgrade();
verifyTermWeekWorkforceContainmentGuard();
verifyStaffPasswordResetChallengeBoundary();
verifyPinoriaWorldFoundationV1();
verifyWorkforceAvailabilityRegistrationControl();
verifyPancakeOperatorConfigUpgrade();
console.log("Verified fresh chain through 0111 including Pancake Operator Configuration Permissiveness and Workforce Availability Registration Control, Pinoria World Foundation V1, Pinoria Starter Onboarding, Specialty Foundation V1, Display Runtime Platform foundation, Staff password reset challenges, Workforce Week Control, Workforce Teaching Session Time Basis, Workforce Shift Role Assignment, Pancake external identity foundation, TermWeek Workforce containment, Subscription/Enrollment neutralization, Product Plan/Billing, and representative upgrade paths through Pinoria Ward, Workforce, Delivery, and existing representative domains.");



function verifyPinoriaWorldFoundationV1() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames) db.exec(requiredMigration(name));
  for (const table of ["pinoria_worlds","pinoria_world_scenes","pinoria_world_scene_layers","pinoria_world_instances","pinoria_world_instance_scene_states","pinoria_world_instance_layer_unlocks"]) assert.equal(scalar(db,"SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,table+" missing");
  for (const object of ["idx_pinoria_world_scene_one_character","idx_pinoria_world_instance_one_live","pinoria_world_character_layer_delete_guard","pinoria_world_instance_layer_membership_guard"]) assert.equal(scalar(db,"SELECT COUNT(*) FROM sqlite_master WHERE name=?",object),1,object+" missing");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyWorkforceAvailabilityRegistrationControl() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames) db.exec(requiredMigration(name));
  const column = db.prepare("PRAGMA table_info(workforce_week_controls)").all().find((row) => (row as { name: string }).name === "availability_registration_open") as { type: string; notnull: number; dflt_value: string } | undefined;
  assert.ok(column, "availability_registration_open missing");
  assert.equal(column.type, "INTEGER");
  assert.equal(column.notnull, 1);
  assert.equal(String(column.dflt_value), "0");
  assert.equal(scalar(db,"SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_workforce_week_controls_availability_registration'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyPancakeOperatorConfigUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0104_pancake_conversation_deep_link.sql")) db.exec(requiredMigration(name));
  const at = "2026-10-14T00:00:00.000Z";
  const externalIdentityId = "00000000-0000-7000-8000-000000011101";
  const channelId = "00000000-0000-7000-8000-000000011102";
  const conversationId = "00000000-0000-7000-8000-000000011103";
  db.exec(`
    INSERT INTO acquisition_external_identities(id,provider,provider_page_id,provider_customer_id,channel,created_at,last_seen_at)
      VALUES('${externalIdentityId}','PANCAKE','page-0111','customer-0111','FACEBOOK','${at}','${at}');
    INSERT INTO acquisition_pancake_channels(id,provider_page_id,channel,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version)
      VALUES('${channelId}','page-0111','FACEBOOK','Configured name',1,'MANUAL','${at}','${at}','${at}',1);
    INSERT INTO acquisition_pancake_conversations(id,channel_id,external_identity_id,provider_conversation_id,provider_deep_link,first_seen_at,last_seen_at,updated_at)
      VALUES('${conversationId}','${channelId}','${externalIdentityId}','conversation-0111',NULL,'${at}','${at}','${at}');
  `);

  db.exec(requiredMigration("0111_pancake_operator_config_permissiveness.sql"));

  assert.equal(db.prepare("SELECT display_name FROM acquisition_pancake_channels WHERE id=?").get(channelId)?.display_name, "Configured name");
  db.prepare("UPDATE acquisition_pancake_channels SET display_name='' WHERE id=?").run(channelId);
  assert.equal(db.prepare("SELECT display_name FROM acquisition_pancake_channels WHERE id=?").get(channelId)?.display_name, "");
  assert.throws(() => db.prepare("UPDATE acquisition_pancake_channels SET display_name=? WHERE id=?").run("x".repeat(121), channelId));
  assert.throws(() => db.prepare("UPDATE acquisition_pancake_channels SET provider_page_id='mutated-page' WHERE id=?").run(channelId), /ACQUISITION_PANCAKE_CHANNEL_KEY_IMMUTABLE/);
  assert.throws(() => db.prepare("DELETE FROM acquisition_pancake_channels WHERE id=?").run(channelId), /ACQUISITION_PANCAKE_CHANNEL_DELETE_FORBIDDEN/);
  assert.equal(scalar(db, "SELECT COUNT(*) FROM acquisition_pancake_conversations WHERE id=? AND channel_id=? AND external_identity_id=? AND provider_conversation_id='conversation-0111'", conversationId, channelId, externalIdentityId), 1);
  assert.equal(scalar(db, "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_acquisition_pancake_channels_channel'"), 1);
  for (const trigger of ["acquisition_pancake_channels_key_immutable", "acquisition_pancake_channels_no_delete", "acquisition_pancake_conversations_key_immutable", "acquisition_pancake_conversations_no_delete"]) {
    assert.equal(scalar(db, "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name=?", trigger), 1, `${trigger} missing after 0111`);
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}
function verifyTermWeekWorkforceContainmentGuard() {
  const baseMigrations = migrationNames.filter((name) => name <= "0013_workforce_shift_operations.sql");

  const seed = (kind: "availability" | "assignment") => {
    const db = new DatabaseSync(":memory:");
    for (const name of baseMigrations) db.exec(requiredMigration(name));
    db.exec(requiredMigration("0093_term_week_workforce_containment_guard.sql"));
    const at = "2026-09-26T00:00:00.000Z";
    const center = "00000000-0000-7000-8000-000000009301";
    const term = "00000000-0000-7000-8000-000000009302";
    const week = "00000000-0000-7000-8000-000000009303";
    const staff = "00000000-0000-7000-8000-000000009304";
    const user = "00000000-0000-7000-8000-000000009305";
    const template = "00000000-0000-7000-8000-000000009306";
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Guard Center','Asia/Ho_Chi_Minh','active',?,?)").run(center,"guard-"+kind,at,at);
    db.prepare("INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,'T','Guard Term','2026-09-01','2026-09-30',?,?)").run(term,center,at,at);
    db.prepare("INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,'W1',1,'2026-09-01','2026-09-07','standard',?,?)").run(week,term,at,at);
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Guard Staff','active',?,?)").run(staff,at,at);
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(user,staff,at,at);
    db.prepare("INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,'S1','Guard Shift','09:00','10:00','ACTIVE',?,?)").run(template,center,at,at);
    if (kind === "availability") {
      const submission = "00000000-0000-7000-8000-000000009307";
      db.prepare("INSERT INTO workforce_availability_submissions(id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,submitted_at,created_at,updated_at) VALUES(?,?,?,?,'DRAFT',1,?,NULL,?,?)").run(submission,staff,center,week,"00000000-0000-7000-8000-000000009308",at,at);
      db.prepare("INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at) VALUES(?,'2026-09-01',?,?)").run(submission,template,at);
    } else {
      db.prepare("INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
        .run("00000000-0000-7000-8000-000000009309",staff,center,"2026-09-01",template,week,user,at,at,at);
    }
    return { db, week };
  };

  for (const kind of ["availability", "assignment"] as const) {
    const { db, week } = seed(kind);
    assert.throws(
      () => db.prepare("UPDATE term_weeks SET start_date='2026-09-02',updated_at='2026-09-26T01:00:00.000Z' WHERE id=?").run(week),
      /TERM_WEEK_WORKFORCE_CONTAINMENT/,
      kind+" must remain contained by its TermWeek after date correction",
    );
    assert.equal((db.prepare("SELECT start_date FROM term_weeks WHERE id=?").get(week) as { start_date: string }).start_date,"2026-09-01");
    db.close();
  }
}

function verifyPinoriaSelfIdentityUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0080_pinoria_companion_readiness_preprod_hardening.sql")) db.exec(requiredMigration(name));
  const student = "00000000-0000-7000-8000-000000008601";
  const staff = "00000000-0000-7000-8000-000000008602";
  const character = "00000000-0000-7000-8000-000000008603";
  const at = "2026-09-07T00:00:00.000Z";
  const preset = db.prepare("SELECT id,config_json FROM pinoria_character_presets WHERE sort_order=1").get() as { id:string; config_json:string };
  db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Identity Upgrade',2018,'YEAR_ONLY','ACTIVE',?,?,1)").run(student,at,at);
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Identity Upgrade','active',?,?)").run(staff,at,at);
  db.prepare("INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").run(character,student,preset.id,preset.config_json,at,at);

  db.exec(requiredMigration("0086_pinoria_self_identity.sql"));

  const link=db.prepare("SELECT l.person_id personId,ps.id selfId,c.pinoria_self_id characterSelfId FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id JOIN pinoria_characters c ON c.student_profile_id=l.student_profile_id WHERE l.student_profile_id=?").get(student) as {personId:string;selfId:string;characterSelfId:string};
  assert.equal(link.characterSelfId,link.selfId);
  assert.equal(scalar(db,"SELECT COUNT(*) FROM persons"),1);
  assert.equal(scalar(db,"SELECT COUNT(*) FROM pinoria_selfs"),1);
  assert.equal(scalar(db,"SELECT COUNT(*) FROM person_staff_member_links WHERE staff_member_id=?",staff),0,"same display label must not infer Staff identity");
  assert.equal(scalar(db,"SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='person_identity_backfill_v0086'"),0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyPinoriaWardF0HardeningUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0078_workforce_staff_duty_f1.sql")) db.exec(requiredMigration(name));
  const item="00000000-0000-7000-8000-000000007901",variant="00000000-0000-7000-8000-000000007902",at="2026-09-06T00:00:00.000Z";
  db.prepare("INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,status,created_at,updated_at,version) VALUES(?,'ward-hardening-upgrade','Ward Hardening','HEADWEAR','COMMON','ACTIVE',?,?,1)").run(item,at,at);
  db.prepare("INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,version,render_mode,asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,'ward-hardening-upgrade-v1','Ward Hardening v1','ACTIVE',?,?,'{}',1,'LAYER','ward/hardening/v1.webp','{\"anchor\":\"HEAD\",\"zIndex\":10}','v1','checksum')").run(variant,item,at,at);
  db.exec(requiredMigration("0079_pinoria_ward_f0_preprod_hardening.sql"));
  assert.equal((db.prepare("SELECT default_variant_id defaultVariantId FROM pinoria_wearable_items WHERE id=?").get(item) as {defaultVariantId:string}).defaultVariantId,variant);
  assert.throws(()=>db.prepare("UPDATE pinoria_wearable_variants SET status='ARCHIVED' WHERE id=?").run(variant),/PINORIA_WARD_CATALOG_DEFAULT_VARIANT_IN_USE/);
  db.close();

  const invalidDb = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0078_workforce_staff_duty_f1.sql")) invalidDb.exec(requiredMigration(name));
  invalidDb.prepare("INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,status,created_at,updated_at,version) VALUES(?,'ward-hardening-invalid','Ward Hardening Invalid','HEADWEAR','COMMON','ACTIVE',?,?,1)").run("00000000-0000-7000-8000-000000007903",at,at);
  assert.throws(()=>invalidDb.exec(requiredMigration("0079_pinoria_ward_f0_preprod_hardening.sql")),/CHECK constraint failed/);
  invalidDb.close();
}

function verifyPinoriaCompanionReadinessHardeningUpgrade() {
  const applyThrough0079=(db:DatabaseSync)=>{for(const name of migrationNames.filter((name)=>name <= "0079_pinoria_ward_f0_preprod_hardening.sql"))db.exec(requiredMigration(name));db.exec("PRAGMA foreign_keys=OFF");};
  const at="2026-09-06T00:00:00.000Z",id=(suffix:string)=>`00000000-0000-7000-8000-${suffix.padStart(12,"0")}`;
  const seedCompanion=(db:DatabaseSync,companion:string,species:string,metadata:Record<string,unknown>)=>{
    const egg=id(`${Number(species.slice(-4))+1000}`),student=id(`${Number(species.slice(-4))+2000}`);
    db.prepare("INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,'Upgrade Species','egg.png','companion.png',NULL,'upgrade-profile',?,'ACTIVE',?,?,1)").run(species,`upgrade-${species.slice(-4)}`,JSON.stringify(metadata),at,at);
    db.prepare("INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,?,1)").run(egg,student,species,at,at,at,id(`${Number(species.slice(-4))+3000}`),'upgrade');
    db.prepare("INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')").run(companion,student,species,egg,at);
  };

  const db=new DatabaseSync(":memory:");applyThrough0079(db);
  const companion=id('8001'),species=id('8101');seedCompanion(db,companion,species,{catalogV1:null});
  db.prepare("INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,readiness_rule_snapshot_json,updated_at,version) VALUES(?,1,'GROWING',2,NULL,NULL,?,1)").run(companion,at);
  db.exec(requiredMigration("0080_pinoria_companion_readiness_preprod_hardening.sql"));
  const valid=JSON.stringify({schemaVersion:1,fromLevel:1,toLevel:2,requirements:[{kind:"FEED_FRUIT",amount:2}]});
  db.prepare("UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',readiness_rule_key='FEED_2',readiness_rule_snapshot_json=? WHERE companion_id=?").run(valid,companion);
  db.prepare("UPDATE pinoria_companion_progression SET state='GROWING',readiness_rule_key=NULL,readiness_rule_snapshot_json=NULL WHERE companion_id=?").run(companion);
  const invalid=[null,"{}",JSON.stringify({schemaVersion:1,fromLevel:1,toLevel:2,requirements:[]}),JSON.stringify({fromLevel:1,toLevel:2,requirements:[{kind:"FEED_FRUIT",amount:2}]}),JSON.stringify({schemaVersion:1,fromLevel:2,toLevel:3,requirements:[{kind:"FEED_FRUIT",amount:2}]}),JSON.stringify({schemaVersion:1,fromLevel:1,toLevel:2,requirements:[{kind:"FEED_FRUIT",amount:5}]}),JSON.stringify({schemaVersion:1,fromLevel:1,toLevel:2,requirements:[{kind:"CREDENTIAL",credentialKey:"WATER_SIGIL"}]})];
  for(const snapshot of invalid)assert.throws(()=>db.prepare("UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',readiness_rule_key='FEED_2',readiness_rule_snapshot_json=? WHERE companion_id=?").run(snapshot,companion),/PINORIA_COMPANION_READINESS_EVIDENCE_INVALID/);

  const catalogCompanion=id('8002'),catalogSpecies=id('8102');
  seedCompanion(db,catalogCompanion,catalogSpecies,{catalogV1:{schemaVersion:1,stages:[{level:1,label:'One',visualAssetKey:'1.png'},{level:2,label:'Two',visualAssetKey:'2.png'},{level:3,label:'Three',visualAssetKey:'3.png'},{level:4,label:'Four',visualAssetKey:'4.png'}],transitions:[{fromLevel:1,toLevel:2,requirements:[{kind:'FEED_FRUIT',amount:3}]},{fromLevel:2,toLevel:3,requirements:[{kind:'FEED_FRUIT',amount:5},{kind:'CREDENTIAL',credentialKey:'WATER_SIGIL'}]},{fromLevel:3,toLevel:4,requirements:[{kind:'FEED_FRUIT',amount:1}]}]}});
  db.prepare("INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,readiness_rule_snapshot_json,updated_at,version) VALUES(?,1,'GROWING',3,NULL,NULL,?,1)").run(catalogCompanion,at);
  const catalogSnapshot=JSON.stringify({schemaVersion:1,fromLevel:1,toLevel:2,requirements:[{kind:'FEED_FRUIT',amount:3}]});
  db.prepare("UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',readiness_rule_key='CATALOG_V1:3:NONE',readiness_rule_snapshot_json=? WHERE companion_id=?").run(catalogSnapshot,catalogCompanion);
  assert.throws(()=>db.prepare("UPDATE pinoria_companion_progression SET readiness_rule_key='FEED_2',readiness_rule_snapshot_json=? WHERE companion_id=?").run(valid,catalogCompanion),/PINORIA_COMPANION_READINESS_EVIDENCE_INVALID/);
  db.prepare("UPDATE pinoria_companion_progression SET materialization_level=3,state='GROWING',stage_feed_count=1,readiness_rule_key=NULL,readiness_rule_snapshot_json=NULL WHERE companion_id=?").run(catalogCompanion);
  const level3Snapshot=JSON.stringify({schemaVersion:1,fromLevel:3,toLevel:4,requirements:[{kind:'FEED_FRUIT',amount:1}]});
  db.prepare("UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',readiness_rule_key='CATALOG_V1:1:NONE',readiness_rule_snapshot_json=? WHERE companion_id=?").run(level3Snapshot,catalogCompanion);

  db.prepare("DELETE FROM pinoria_companion_progression WHERE companion_id=?").run(companion);
  assert.throws(()=>db.prepare("INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,readiness_rule_snapshot_json,updated_at,version) VALUES(?,1,'READY_FOR_RITUAL',2,'FEED_2',NULL,?,1)").run(companion,at),/PINORIA_COMPANION_READINESS_EVIDENCE_INVALID/);
  db.close();

  const invalidDb=new DatabaseSync(":memory:");applyThrough0079(invalidDb);seedCompanion(invalidDb,companion,species,{});
  invalidDb.prepare("INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,readiness_rule_snapshot_json,updated_at,version) VALUES(?,1,'READY_FOR_RITUAL',2,'FEED_2',NULL,?,1)").run(companion,at);
  assert.throws(()=>invalidDb.exec(requiredMigration("0080_pinoria_companion_readiness_preprod_hardening.sql")),/CHECK constraint failed/);
  invalidDb.close();
}

function verifySharedLearningSyllabusUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0060_toppi_session_attendance_settlement.sql")) db.exec(requiredMigration(name));
  const pathId = "00000000-0000-7000-8000-000000000061", legacyId = "00000000-0000-7000-8000-000000000062", at = "2026-09-01T00:00:00.000Z";
  db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").run(pathId, "upgrade-path", "Upgrade Path", at, at);
  db.prepare("INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)").run(legacyId, pathId, "Legacy remains", at, at);
  db.exec(requiredMigration("0061_shared_learning_syllabus_catalog.sql"));
  assert.equal((db.prepare("SELECT title FROM syllabi WHERE id=?").get(legacyId) as { title: string }).title, "Legacy remains");
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='learning_syllabi'").get());
  db.close();
}

function verifySharedLearningSyllabusProfilesF1Upgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0064_piano_repertoire_access_grants.sql")) db.exec(requiredMigration(name));
  const id=(n:number)=>`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`;
  const at="2026-09-02T00:00:00.000Z",user=id(964001),path=id(964002),syllabus=id(964003),version=id(964004);
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
  db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,'F1 Upgrade Path','ACTIVE',?,?,1)").run(path,"f1-upgrade-path",at,at);
  db.prepare("INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,'HOUSE_PATH',?,?,'ACTIVE',1,?,?)").run(syllabus,path,"f1-preserved",user,at);
  db.prepare("INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,1,'DRAFT','Preserved','[]',1,?,?,?)").run(version,syllabus,user,at,at);
  db.exec(requiredMigration("0065_shared_learning_syllabus_profiles_f1.sql"));
  assert.deepEqual({...db.prepare("SELECT owner_type ownerType,owner_id ownerId,code FROM learning_syllabi WHERE id=?").get(syllabus) as object},{ownerType:"HOUSE_PATH",ownerId:path,code:"f1-preserved"});
  assert.equal((db.prepare("SELECT syllabus_id syllabusId FROM learning_syllabus_versions WHERE id=?").get(version) as {syllabusId:string}).syllabusId,syllabus);
  assert.equal((db.prepare("SELECT COUNT(*) count FROM learning_curriculum_path_mappings").get() as {count:number}).count,2);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  assert.equal((db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE sql LIKE '%learning_syllabi_f1%'").get() as {count:number}).count,0);
  db.close();
}

function verifyPinoHouseSyllabusChildProfilesUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0065_shared_learning_syllabus_profiles_f1.sql")) db.exec(requiredMigration(name));
  db.exec(requiredMigration("0070_pino_house_syllabus_child_profiles.sql"));
  for (const table of ["piano_syllabus_profiles","art_syllabus_profiles","art_syllabus_profile_worksheets","little_piner_syllabus_profiles","little_piner_syllabus_profile_worksheets"]) {
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table), `${table} missing after 0066`);
  }
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  db.close();
}
function verifySharedLearningSyllabusProfilesF1MappedPathConflict() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0064_piano_repertoire_access_grants.sql")) db.exec(requiredMigration(name));
  const user="00000000-0000-7000-8000-000000964101",syllabus="00000000-0000-7000-8000-000000964102",version="00000000-0000-7000-8000-000000964103";
  const artPath="01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c",at="2026-09-02T00:00:00.000Z";
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
  db.prepare("INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,'HOUSE_PATH',?,'legacy-lp-art','ACTIVE',1,?,?)").run(syllabus,artPath,user,at);
  db.prepare("INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,1,'DRAFT','Legacy LP Art','[]',1,?,?,?)").run(version,syllabus,user,at,at);
  assert.throws(()=>db.exec(requiredMigration("0065_shared_learning_syllabus_profiles_f1.sql")),/UNIQUE constraint failed: learning_syllabi\./);
  assert.deepEqual({...db.prepare("SELECT owner_type ownerType,owner_id ownerId FROM learning_syllabi WHERE id=?").get(syllabus) as object},{ownerType:"HOUSE_PATH",ownerId:artPath});
  assert.equal((db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE name IN ('learning_curriculum_owners','learning_curriculum_path_mappings','learning_syllabus_profile_attachments')").get() as {count:number}).count,0);
  db.close();
}

function verifySharedAcquisitionLeadUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0065_shared_learning_syllabus_profiles_f1.sql")) db.exec(requiredMigration(name));
  const before = scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table'");
  db.exec(requiredMigration("0068_shared_acquisition_lead.sql"));
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table'"), before + 2);
  assertAcquisitionLeadBoundary(db);
  db.close();
}

function verifyWebCmsUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0069_workforce_center_network_presence.sql")) db.exec(requiredMigration(name));
  db.exec(requiredMigration("0072_public_web_editorial_cms.sql"));
  for (const table of ["web_cms_manifests","web_cms_slots","web_cms_revisions","web_cms_command_receipts"]) assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,table+" missing");
  for (const trigger of ["web_cms_receipt_revision_guard","web_cms_slot_revision_pointer_guard","web_cms_revision_immutable_update","web_cms_media_public_reference_guard"]) assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",trigger),1,trigger+" missing");
  assert.equal(scalar(db,"SELECT count(*) FROM web_cms_manifests"),3);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyStaffPinRotationUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0058_pinoria_wish_release_phase.sql")) db.exec(requiredMigration(name));
  const userId = "00000000-0000-7000-8000-000000000059";
  const at = "2026-08-30T00:00:00.000Z";
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,?,?,?)").run(userId, "active", at, at);
  db.prepare("INSERT INTO access_staff_pin_credentials(user_id,login_identifier,pin_hash,pin_salt,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version) VALUES(?,?,?,?,1,0,NULL,?,?,1)")
    .run(userId, "existing-staff@pino.invalid", "h".repeat(43), "s".repeat(22), at, at);
  db.exec(requiredMigration("0059_workforce_staff_pin_rotation.sql"));
  const row = db.prepare("SELECT credential_state credentialState,bootstrap_issued_at bootstrapIssuedAt,activated_at activatedAt FROM access_staff_pin_credentials WHERE user_id=?")
    .get(userId) as { credentialState: string; bootstrapIssuedAt: string | null; activatedAt: string | null };
  assert.deepEqual({ ...row }, { credentialState: "ACTIVE", bootstrapIssuedAt: null, activatedAt: null });
  db.close();
}

function verifyPopulatedLearningOwnerUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0042_pinoria_house_rollout.sql")) db.exec(requiredMigration(name));
  const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const at="2026-08-28T00:00:00.000Z",center=id(901),user=id(902),staff=id(903),replacement=id(904),path=id(905),student=id(906),session=id(907),syllabus=id(908),participation=id(909),attendance=id(910),diary=id(911);
  db.exec(`
    INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES('${center}','owner-upgrade','Owner Upgrade','Asia/Ho_Chi_Minh','active','${at}','${at}');
    INSERT INTO access_users(id,status,created_at,updated_at) VALUES('${user}','active','${at}','${at}');
    INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES('${staff}','Historical Owner','active','${at}','${at}');
    INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES('${replacement}','Replacement Owner','active','${at}','${at}');
    INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES('${path}','owner-path','Owner Path','ACTIVE','${at}','${at}',1);
    INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES('${student}','Owner Learner',2018,6,'YEAR_MONTH','ACTIVE','${at}','${at}',1);
    INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES('${syllabus}','${path}','Owner Syllabus','PUBLISHED',0,1,'${at}','${at}');
    INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES('${session}','${center}','${path}','2026-09-02','2026-09-02T09:00','2026-09-02T11:00','2026-09-02T02:00:00.000Z','2026-09-02T04:00:00.000Z','Asia/Ho_Chi_Minh','{}','SCHEDULED',1,'${user}','${at}','${at}');
    INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES('${participation}','${student}','${session}','AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT','${user}','Historical authority','2026-09-02T04:00:00.000Z','${at}');
    INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES('${attendance}','${participation}','PRESENT','2026-09-02T04:00:00.000Z','${user}','${at}','${at}',1);
    INSERT INTO classroom_diaries(id,session_participation_id,syllabus_id,learning_owner_staff_id,created_at,updated_at,version) VALUES('${diary}','${participation}','${syllabus}','${staff}','${at}','${at}',1);
  `);
  db.exec(requiredMigration("0043_session_learning_owner_authority.sql"));
  const owner=db.prepare("SELECT staff_member_id,assigned_by_user_id,assignment_source,change_reason,version FROM session_learning_owners WHERE session_id=?").get(session) as {staff_member_id:string;assigned_by_user_id:string|null;assignment_source:string;change_reason:string|null;version:number};
  assert.deepEqual({...owner},{staff_member_id:staff,assigned_by_user_id:null,assignment_source:"MIGRATION",change_reason:"Backfilled from pre-authority Classroom Diary",version:1});
  assert.throws(()=>db.prepare("UPDATE classroom_diaries SET learning_owner_staff_id=? WHERE id=?").run(replacement,diary),/DIARY_LEARNING_OWNER_MISMATCH/);
  db.close();
}

function verifyFreshChain() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames) db.exec(requiredMigration(name));
  assertE0Boundary(db);
  assertF1C2Z0Boundary(db);
  assertF1C3B1Boundary(db);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  for (const table of ["workforce_training_modules","workforce_training_module_versions","workforce_training_assignments","workforce_training_lesson_completions","workforce_training_assessment_results","workforce_training_signoffs","workforce_staff_qualifications"]) assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table), table);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  db.close();
}

function verifyRitualPermissionRegistryReconcile() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name < "0056")) db.exec(requiredMigration(name));
  const id = "00000000-0000-7000-8000-000000009956";
  db.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
    id,"pinoria.companion.ritual","pinoria","Companion ritual","Legacy staging metadata","mutation","TOS","[\"GLOBAL\"]",null,"2026-08-29T00:00:00.000Z","2026-08-29T00:00:00.000Z",
  );
  db.exec(requiredMigration("0056_pinoria_ritual_permission_registry_reconcile.sql"));
  const row=db.prepare(`SELECT domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy FROM access_permissions WHERE permission_key='pinoria.companion.ritual'`).get();
  assert.deepEqual({...row},{domain:"pinoria",display_label:"Advance Pinoria Companion materialization",description:"Commit a ready Companion materialization ritual for an authorized learner within Center scope.",access_kind:"mutation",surface_applicability:"TOS",allowed_scopes_json:"[\"GLOBAL\",\"CENTER\"]",contextual_policy:null});
  db.close();
}

function verifyCompanionReadinessResourceUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0056_pinoria_ritual_permission_registry_reconcile.sql")) db.exec(requiredMigration(name));
  const student = "00000000-0000-7000-8000-000000009957";
  const ledger = "00000000-0000-7000-8000-000000009958";
  const at = "2026-08-30T00:00:00.000Z";
  db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).run(student,"Readiness Upgrade Learner",at,at);
  db.prepare(`INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,created_at,updated_at) VALUES(?,'ENERGY_SEED',7,3,?,?)`).run(student,at,at);
  db.prepare(`INSERT INTO pinoria_resource_ledger(id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at) VALUES(?,?,'ENERGY_SEED',7,'ADMIN_COMPENSATION','MIGRATION_TEST','readiness-upgrade',7,?)`).run(ledger,student,at);
  db.exec(requiredMigration("0057_pinoria_companion_readiness.sql"));
  const wishWalletGuard = db.prepare(`SELECT sql FROM sqlite_master WHERE type='trigger' AND name='pinoria_wish_draw_wallet_guard'`).get() as { sql: string };
  assert.match(wishWalletGuard.sql,/NEW\.seed_spent/);
  assert.doesNotMatch(wishWalletGuard.sql,/NEW\.seed_spend\b/);
  assert.deepEqual({...db.prepare(`SELECT resource_type,balance,version,last_mutation_id FROM pinoria_resource_wallets WHERE student_profile_id=?`).get(student)},{resource_type:"ENERGY_SEED",balance:7,version:3,last_mutation_id:null});
  assert.deepEqual({...db.prepare(`SELECT id,resource_type,delta,reason,balance_after FROM pinoria_resource_ledger WHERE id=?`).get(ledger)},{id:ledger,resource_type:"ENERGY_SEED",delta:7,reason:"ADMIN_COMPENSATION",balance_after:7});
  db.prepare(`INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at) VALUES(?,'FRUIT',0,1,NULL,?,?)`).run(student,at,at);
  for (const table of ["pinoria_fruit_grant_events","pinoria_competency_credentials","pinoria_companion_feed_events"]) assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyWishReleasePhaseUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0057_pinoria_companion_readiness.sql")) db.exec(requiredMigration(name));
  const bearer="00000000-0000-7000-8000-000000009961";
  const set="00000000-0000-7000-8000-000000009962";
  const banner="00000000-0000-7000-8000-000000009963";
  const at="2026-08-30T00:00:00.000Z";
  db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,'release-upgrade-bearer','Release Upgrade Bearer','Keeper','ACTIVE',?,?,1)`).run(bearer,at,at);
  db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,'release-upgrade-set',?,'Release Upgrade Set','ACTIVE',?,?,1)`).run(set,bearer,at,at);
  db.prepare(`INSERT INTO pinoria_wish_banners(id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,starts_at,ends_at,created_at,updated_at,version) VALUES(?,'release-upgrade-banner','LIMITED_WARDROBE',?,?,'pinoria-wish-v1-draft','DRAFT','2026-09-01T00:00:00.000Z','2026-09-15T00:00:00.000Z',?,?,1)`).run(banner,bearer,set,at,at);
  db.exec(requiredMigration("0058_pinoria_wish_release_phase.sql"));
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='pinoria_wish_release_phases'"),1);
  assert.deepEqual({...db.prepare(`SELECT release_phase_id,featured_slot,release_role FROM pinoria_wish_banners WHERE id=?`).get(banner)},{release_phase_id:null,featured_slot:null,release_role:null});
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}
function verifyRepresentativeUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name < "0017")) db.exec(requiredMigration(name));
  seedRepresentativeProductionState(db);

  for (const trigger of [
    ["attendance_records", "attendance_immutable_delete"],
    ["booking_access_decisions", "booking_access_decisions_immutable_delete"],
    ["identity_promotions", "identity_promotions_immutable_delete"],
    ["student_trials", "student_trials_immutable_delete"],
  ] as const) {
    assert.throws(() => db.exec(`DELETE FROM ${trigger[0]}`), /immutable/i, `${trigger[1]} must guard pre-A0 deletes`);
  }

  db.exec(requiredMigration("0017_learner_delivery_greenfield_rebase.sql"));
  assertA0Boundary(db);
  assert.equal(scalar(db, "SELECT count(*) FROM legacy_id_mappings"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM audit_events"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM media_assets"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM access_role_assignments WHERE scope_type='PATH'"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM command_receipts WHERE command_scope='workforce.shift.publish'"), 2);
  assert.equal(scalar(db, "SELECT count(*) FROM command_receipts WHERE command_scope LIKE 'registration.%' OR command_scope LIKE 'booking.%' OR command_scope='attendance.record'"), 0);
  assert.throws(() => db.exec("DELETE FROM legacy_id_mappings"), /immutable/i);
  assert.throws(() => db.exec("DELETE FROM audit_events"), /append-only/i);
  db.exec(requiredMigration("0018_catalog_learning_space_running_class_foundation.sql"));
  assertA1Boundary(db);
  db.exec(requiredMigration("0019_delivery_calendar_occurrence_session.sql"));
  assertA2Boundary(db);
  db.exec(requiredMigration("0020_session_learning_space_capacity_snapshot.sql"));
  assertA21Boundary(db);
  db.exec(requiredMigration("0021_student_guardian_house_membership_foundation.sql"));
  assertB0Boundary(db);
  db.exec(requiredMigration("0022_subscription_service_units_specialty_entitlement.sql"));
  assertB1Boundary(db);
  db.exec(requiredMigration("0023_enrollment_recurring_seat_authority.sql"));
  assertB2Boundary(db);
  db.exec(requiredMigration("0024_registration_booking_dated_reservation.sql"));
  assertC0Boundary(db);
  db.exec(requiredMigration("0025_parent_contact_active_owner_uniqueness.sql"));
  assertC01Boundary(db);
  db.exec(requiredMigration("0026_session_participation_attendance_settlement.sql"));
  assertC1ABoundary(db);
  db.exec(requiredMigration("0027_visit_diary_first_attendance_promotion.sql"));
  assertC1BBoundary(db);
  db.exec(requiredMigration("0028_piano_repertoire_progression_foundation.sql"));
  assertD0Boundary(db);
  db.exec(requiredMigration("0029_member_content_access_foundation.sql"));
  assertD1Boundary(db);
  db.exec(requiredMigration("0030_open_studio_listing_pass_foundation.sql"));
  db.exec(requiredMigration("0031_open_studio_pass_claim_admission.sql"));
  db.exec(requiredMigration("0032_attendance_diary_correction_closure.sql"));
  assertE0Boundary(db);
  db.exec(requiredMigration("0033_parent_authentication_session_foundation.sql"));
  assertF1C2ABoundary(db);
  db.exec(requiredMigration("0034_zalo_oa_token_lifecycle.sql"));
  assertF1C2Z0Boundary(db);
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assertF1C3B1Boundary(db, 1);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  const oldScope = db.prepare("SELECT scope_id FROM access_role_assignments WHERE scope_type='PATH'").get() as { scope_id: string };
  const newPath = "00000000-0000-7000-8000-000000000099";
  db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'new-path','New Path','ACTIVE','2026-08-20T02:00:00.000Z','2026-08-20T02:00:00.000Z',1)").run(newPath);
  assert.notEqual(oldScope.scope_id, newPath);
  assert.equal(scalar(db,"SELECT count(*) FROM access_role_assignments WHERE scope_id=?",newPath),0);
  db.close();
}

function verifyPostA0Upgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0017_learner_delivery_greenfield_rebase.sql")) db.exec(requiredMigration(name));
  assertA0Boundary(db);
  db.exec(requiredMigration("0018_catalog_learning_space_running_class_foundation.sql"));
  assertA1Boundary(db);
  db.exec(requiredMigration("0019_delivery_calendar_occurrence_session.sql"));
  assertA2Boundary(db);
  db.exec(requiredMigration("0020_session_learning_space_capacity_snapshot.sql"));
  assertA21Boundary(db);
  db.exec(requiredMigration("0021_student_guardian_house_membership_foundation.sql"));
  assertB0Boundary(db);
  db.exec(requiredMigration("0022_subscription_service_units_specialty_entitlement.sql"));
  assertB1Boundary(db);
  db.exec(requiredMigration("0023_enrollment_recurring_seat_authority.sql"));
  assertB2Boundary(db);
  db.exec(requiredMigration("0024_registration_booking_dated_reservation.sql"));
  assertC0Boundary(db);
  db.exec(requiredMigration("0025_parent_contact_active_owner_uniqueness.sql"));
  assertC01Boundary(db);
  db.exec(requiredMigration("0026_session_participation_attendance_settlement.sql"));
  assertC1ABoundary(db);
  db.exec(requiredMigration("0027_visit_diary_first_attendance_promotion.sql"));
  assertC1BBoundary(db);
  db.exec(requiredMigration("0028_piano_repertoire_progression_foundation.sql"));
  assertD0Boundary(db);
  db.exec(requiredMigration("0029_member_content_access_foundation.sql"));
  assertD1Boundary(db);
  db.exec(requiredMigration("0030_open_studio_listing_pass_foundation.sql"));
  db.exec(requiredMigration("0031_open_studio_pass_claim_admission.sql"));
  db.exec(requiredMigration("0032_attendance_diary_correction_closure.sql"));
  assertE0Boundary(db);
  db.exec(requiredMigration("0033_parent_authentication_session_foundation.sql"));
  assertF1C2ABoundary(db);
  db.exec(requiredMigration("0034_zalo_oa_token_lifecycle.sql"));
  assertF1C2Z0Boundary(db);
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assertF1C3B1Boundary(db);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  db.close();
}

function verifyPopulatedA2Upgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0019_delivery_calendar_occurrence_session.sql")) db.exec(requiredMigration(name));
  const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const at="2026-08-23T00:00:00.000Z",center=id(401),user=id(402),path=id(403),space=id(404),runningClass=id(405);
  db.exec(`
    INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES('${center}','a21-center','A2.1 Center','Asia/Ho_Chi_Minh','active','${at}','${at}');
    INSERT INTO access_users(id,status,created_at,updated_at) VALUES('${user}','active','${at}','${at}');
    INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES('${path}','a21-path','A2.1 Path','ACTIVE','${at}','${at}',1);
    INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES('${space}','${center}','a21-room','A2.1 Room',8,10,'ACTIVE',1,'${at}','${at}');
    INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES('${runningClass}','${center}','${path}','${space}','A2.1 Class',3,'09:00','11:00','FIXED_COHORT',NULL,5,7,'ACTIVE',1,'${at}','${at}');
    INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES('${id(406)}','${center}','${path}','${space}','${runningClass}','2026-09-02','2026-09-02T09:00','2026-09-02T11:00','2026-09-02T02:00:00.000Z','2026-09-02T04:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'delivery-occurrence-resolver.v1','{}',5,7,'SCHEDULED',1,'${user}','${at}','${at}');
    INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES('${id(407)}','${center}','${path}','${space}',NULL,'2026-09-03','2026-09-03T09:00','2026-09-03T10:00','2026-09-03T02:00:00.000Z','2026-09-03T03:00:00.000Z','Asia/Ho_Chi_Minh',NULL,NULL,NULL,'[]',NULL,NULL,'SCHEDULED',1,'${user}','${at}','${at}');
    INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES('${id(408)}','${center}','${path}',NULL,NULL,'2026-09-04','2026-09-04T09:00','2026-09-04T10:00','2026-09-04T02:00:00.000Z','2026-09-04T03:00:00.000Z','Asia/Ho_Chi_Minh',NULL,NULL,NULL,'[]',NULL,NULL,'SCHEDULED',1,'${user}','${at}','${at}');
  `);
  db.exec(requiredMigration("0020_session_learning_space_capacity_snapshot.sql"));
  assert.equal(scalar(db,"SELECT count(*) FROM sessions WHERE learning_space_id IS NOT NULL AND learning_space_optimal_concurrent_capacity=8 AND learning_space_hard_concurrent_capacity=10"),2);
  assert.equal(scalar(db,"SELECT count(*) FROM sessions WHERE learning_space_id IS NULL AND learning_space_optimal_concurrent_capacity IS NULL AND learning_space_hard_concurrent_capacity IS NULL"),1);
  assert.equal(scalar(db,"SELECT optimal_concurrent_capacity FROM sessions WHERE id=?",id(406)),5);
  assertA21Boundary(db);
  db.exec(requiredMigration("0021_student_guardian_house_membership_foundation.sql"));
  assertB0Boundary(db);
  db.exec(requiredMigration("0022_subscription_service_units_specialty_entitlement.sql"));
  assertB1Boundary(db);
  db.exec(requiredMigration("0023_enrollment_recurring_seat_authority.sql"));
  assertB2Boundary(db);
  db.exec(requiredMigration("0024_registration_booking_dated_reservation.sql"));
  assertC0Boundary(db);
  db.exec(requiredMigration("0025_parent_contact_active_owner_uniqueness.sql"));
  assertC01Boundary(db);
  db.exec(requiredMigration("0026_session_participation_attendance_settlement.sql"));
  assertC1ABoundary(db);
  db.exec(requiredMigration("0027_visit_diary_first_attendance_promotion.sql"));
  assertC1BBoundary(db);
  db.exec(requiredMigration("0028_piano_repertoire_progression_foundation.sql"));
  assertD0Boundary(db);
  db.exec(requiredMigration("0029_member_content_access_foundation.sql"));
  assertD1Boundary(db);
  db.exec(requiredMigration("0030_open_studio_listing_pass_foundation.sql"));
  db.exec(requiredMigration("0031_open_studio_pass_claim_admission.sql"));
  db.exec(requiredMigration("0032_attendance_diary_correction_closure.sql"));
  assertE0Boundary(db);
  db.exec(requiredMigration("0033_parent_authentication_session_foundation.sql"));
  assertF1C2ABoundary(db);
  db.exec(requiredMigration("0034_zalo_oa_token_lifecycle.sql"));
  assertF1C2Z0Boundary(db);
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assertF1C3B1Boundary(db);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  db.close();
}

function verifyPostA3Upgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0020_session_learning_space_capacity_snapshot.sql")) db.exec(requiredMigration(name));
  assertA21Boundary(db);
  db.exec(requiredMigration("0021_student_guardian_house_membership_foundation.sql"));
  assertB0Boundary(db);
  seedPostB0CommercialReferences(db);
  db.exec(requiredMigration("0022_subscription_service_units_specialty_entitlement.sql"));
  assertB1Boundary(db);
  seedAndAssertB1Ledger(db);
  db.exec(requiredMigration("0023_enrollment_recurring_seat_authority.sql"));
  assertB2Boundary(db);
  db.exec(requiredMigration("0024_registration_booking_dated_reservation.sql"));
  assertC0Boundary(db);
  db.exec(requiredMigration("0025_parent_contact_active_owner_uniqueness.sql"));
  assertC01Boundary(db);
  db.exec(requiredMigration("0026_session_participation_attendance_settlement.sql"));
  assertC1ABoundary(db);
  db.exec(requiredMigration("0027_visit_diary_first_attendance_promotion.sql"));
  assertC1BBoundary(db);
  db.exec(requiredMigration("0028_piano_repertoire_progression_foundation.sql"));
  assertD0Boundary(db);
  db.exec(requiredMigration("0029_member_content_access_foundation.sql"));
  assertD1Boundary(db);
  db.exec(requiredMigration("0030_open_studio_listing_pass_foundation.sql"));
  db.exec(requiredMigration("0031_open_studio_pass_claim_admission.sql"));
  db.exec(requiredMigration("0032_attendance_diary_correction_closure.sql"));
  assertE0Boundary(db);
  db.exec(requiredMigration("0033_parent_authentication_session_foundation.sql"));
  assertF1C2ABoundary(db);
  db.exec(requiredMigration("0034_zalo_oa_token_lifecycle.sql"));
  assertF1C2Z0Boundary(db);
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assertF1C3B1Boundary(db);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  db.close();
}

function verifyPopulatedC0Upgrade(){
  const db=new DatabaseSync(":memory:");
  for(const name of migrationNames.filter(name=>name<="0024_registration_booking_dated_reservation.sql"))db.exec(requiredMigration(name));
  const id=(n:number)=>`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`,at="2026-08-23T00:00:00.000Z",retired="2026-08-23T01:00:00.000Z";
  db.exec(`
    INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES('${id(601)}','Historical Parent','ACTIVE','${at}','${at}',1),('${id(602)}','Active Parent','ACTIVE','${at}','${at}',1);
    INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES('${id(603)}','${id(601)}','PHONE','+84901234567',0,'${at}','${at}','${retired}');
    INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES('${id(604)}','${id(602)}','EMAIL','active@example.com',1,NULL,'${at}',NULL);
    INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES('${id(605)}','c01-center','C0.1 Center','Asia/Ho_Chi_Minh','active','${at}','${at}');
    INSERT INTO access_users(id,status,created_at,updated_at) VALUES('${id(606)}','active','${at}','${at}');
    INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES('${id(607)}','c01-path','C0.1 Path','ACTIVE','${at}','${at}',1);
    INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES('${id(608)}','${id(605)}','${id(607)}','2026-09-02','2026-09-02T09:00','2026-09-02T10:00','2026-09-02T02:00:00.000Z','2026-09-02T03:00:00.000Z','Asia/Ho_Chi_Minh','{}','SCHEDULED',1,'${id(606)}','${at}','${at}');
    INSERT INTO registrations(id,session_id,display_name,birth_year,birth_month,birth_precision,contact_type,normalized_contact_value,source_type,status,participation_starts_at_utc,participation_ends_at_utc,created_at,updated_at,version) VALUES('${id(609)}','${id(608)}','Matching Intake',2018,6,'YEAR_MONTH','PHONE','+84901234567','PUBLIC_ACQUISITION','SUBMITTED','2026-09-02T02:00:00.000Z','2026-09-02T03:00:00.000Z','${at}','${at}',1);
  `);
  db.exec(requiredMigration("0025_parent_contact_active_owner_uniqueness.sql"));
  assertC01Boundary(db);
  db.exec(requiredMigration("0026_session_participation_attendance_settlement.sql"));
  assertC1ABoundary(db);
  db.exec(`
    INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES('${id(611)}','Member Student',2018,6,'YEAR_MONTH','ACTIVE','${at}','${at}',1),('${id(612)}','Present Student',2018,7,'YEAR_MONTH','ACTIVE','${at}','${at}',1),('${id(613)}','Absent Student',2018,8,'YEAR_MONTH','ACTIVE','${at}','${at}',1);
    INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,created_at) VALUES('${id(618)}','${id(611)}','${at}','${id(619)}','${at}');
    INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES('${id(621)}','Migration Staff','active','${at}','${at}');
    INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES('${id(620)}','${id(607)}','Migration Syllabus','PUBLISHED',0,1,'${at}','${at}');
    INSERT INTO bookings(id,student_profile_id,session_id,booking_basis,status,participation_starts_at_utc,participation_ends_at_utc,capacity_status_at_admission,capacity_decision_json,confirmed_at,confirmed_by_user_id,created_at,updated_at,version) VALUES('${id(622)}','${id(611)}','${id(608)}','EXPLORE','CONFIRMED','2026-09-02T02:00:00.000Z','2026-09-02T03:00:00.000Z','AVAILABLE','{}','${at}','${id(606)}','${at}','${at}',2);
    INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES('${id(614)}','${id(612)}','${id(608)}','AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT','${id(606)}','Migration fixture','2026-09-02T03:00:00.000Z','${at}'),('${id(615)}','${id(613)}','${id(608)}','AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT','${id(606)}','Migration fixture','2026-09-02T03:00:00.000Z','${at}');
    INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES('${id(616)}','${id(614)}','PRESENT','2026-09-02T03:00:00.000Z','${id(606)}','${at}','${at}',1),('${id(617)}','${id(615)}','ABSENT','2026-09-02T03:00:00.000Z','${id(606)}','${at}','${at}',1);
  `);
  db.exec(requiredMigration("0027_visit_diary_first_attendance_promotion.sql"));
  assertC1BBoundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM student_profiles WHERE id IN (?, ?, ?)",id(611),id(612),id(613)),3);
  assert.equal(scalar(db,"SELECT count(*) FROM attendance_records WHERE id IN (?, ?)",id(616),id(617)),2);
  assert.equal(scalar(db,"SELECT count(*) FROM house_memberships WHERE id=?",id(618)),1);
  db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(?,?,'PHONE','+84901234567',0,NULL,?,NULL)`).run(id(610),id(602),retired);
  assert.equal(scalar(db,"SELECT count(*) FROM parent_contact_identifiers WHERE normalized_value='+84901234567'"),2);
  assert.equal(scalar(db,"SELECT count(*) FROM parent_contact_identifiers WHERE normalized_value='+84901234567' AND verified_at IS NOT NULL"),1);
  assert.equal(scalar(db,"SELECT count(*) FROM registrations WHERE normalized_contact_value='+84901234567'"),1);
  db.prepare(`INSERT INTO classroom_diaries(id,session_participation_id,syllabus_id,learning_owner_staff_id,learning_note,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)`).run(id(623),id(614),id(620),id(621),"Preserved C1B learning history",at,at);
  db.exec(requiredMigration("0028_piano_repertoire_progression_foundation.sql"));
  assertD0Boundary(db);
  db.exec(requiredMigration("0029_member_content_access_foundation.sql"));
  assertD1Boundary(db);
  db.exec(requiredMigration("0030_open_studio_listing_pass_foundation.sql"));
  db.exec(requiredMigration("0031_open_studio_pass_claim_admission.sql"));
  db.exec(requiredMigration("0032_attendance_diary_correction_closure.sql"));
  assertE0Boundary(db);
  const identityBeforeAuth = scalar(db,"SELECT count(*) FROM parent_users") + scalar(db,"SELECT count(*) FROM parent_contact_identifiers") + scalar(db,"SELECT count(*) FROM guardian_relationships");
  db.exec(requiredMigration("0033_parent_authentication_session_foundation.sql"));
  assertF1C2ABoundary(db);
  db.exec(requiredMigration("0034_zalo_oa_token_lifecycle.sql"));
  assertF1C2Z0Boundary(db);
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assertF1C3B1Boundary(db);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM parent_users") + scalar(db,"SELECT count(*) FROM parent_contact_identifiers") + scalar(db,"SELECT count(*) FROM guardian_relationships"),identityBeforeAuth);
  assert.equal(scalar(db,"SELECT count(*) FROM student_profiles WHERE id IN (?, ?, ?)",id(611),id(612),id(613)),3);
  assert.equal(scalar(db,"SELECT count(*) FROM classroom_diaries WHERE id=?",id(623)),1);
  assert.equal(scalar(db,"SELECT count(*) FROM classroom_diaries WHERE id=? AND record_state='ACTIVE' AND state_changed_at IS NULL",id(623)),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
}

function verifyPopulated0034ClaimUpgrade(){
  const db=new DatabaseSync(":memory:"),id=(n:number)=>`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`,at="2026-08-23T00:00:00.000Z";
  db.exec(`
    CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE parent_users(id TEXT PRIMARY KEY);
    CREATE TABLE open_studio_passes(id TEXT PRIMARY KEY); CREATE TABLE open_studio_listings(id TEXT PRIMARY KEY); CREATE TABLE sessions(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE bookings(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE registrations(id TEXT PRIMARY KEY,status TEXT,no_show_recorded_at TEXT);
    CREATE TABLE student_profiles(id TEXT PRIMARY KEY); CREATE TABLE session_participations(id TEXT,booking_id TEXT,registration_id TEXT);
    CREATE TABLE media_assets(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE syllabi(id TEXT PRIMARY KEY,thumbnail_media_asset_id TEXT,cover_media_asset_id TEXT);
    CREATE TABLE piano_repertoire_items(id TEXT PRIMARY KEY,thumbnail_media_asset_id TEXT,cover_media_asset_id TEXT);
    CREATE TABLE syllabus_practice_pages(id TEXT PRIMARY KEY,sheet_media_asset_id TEXT,worksheet_media_asset_id TEXT);
    CREATE TABLE open_studio_pass_claims(id TEXT PRIMARY KEY,open_studio_pass_id TEXT,open_studio_listing_id TEXT,participant_mode TEXT,booking_id TEXT,registration_id TEXT,student_profile_id TEXT,status TEXT,claimed_at TEXT,claimed_by_user_id TEXT,released_at TEXT,released_by_user_id TEXT,release_reason TEXT,consumed_at TEXT,consumption_reason TEXT,created_at TEXT);
    INSERT INTO access_users VALUES('${id(701)}');
    INSERT INTO open_studio_passes VALUES('${id(702)}'),('${id(703)}');
    INSERT INTO open_studio_listings VALUES('${id(704)}');
    INSERT INTO bookings VALUES('${id(705)}','CONFIRMED'),('${id(706)}','CANCELLED');
    INSERT INTO student_profiles VALUES('${id(707)}'),('${id(708)}');
    INSERT INTO media_assets VALUES('${id(711)}','ready');
    INSERT INTO open_studio_pass_claims VALUES('${id(709)}','${id(702)}','${id(704)}','OWNER','${id(705)}',NULL,'${id(707)}','RESERVED','${at}','${id(701)}',NULL,NULL,NULL,NULL,NULL,'${at}');
    INSERT INTO open_studio_pass_claims VALUES('${id(710)}','${id(703)}','${id(704)}','OWNER','${id(706)}',NULL,'${id(708)}','RELEASED','${at}','${id(701)}','2026-08-23T01:00:00.000Z','${id(701)}','Historical Staff release',NULL,NULL,'${at}');
  `);
  const bookingCount=scalar(db,"SELECT count(*) FROM bookings"),passCount=scalar(db,"SELECT count(*) FROM open_studio_passes");
  db.exec(requiredMigration("0035_open_studio_parent_actor_provenance.sql"));
  db.exec(requiredMigration("0036_protected_member_media_delivery.sql"));
  assertF1C3B1Boundary(db, 1);
  assert.deepEqual(db.prepare("SELECT status,reserved_actor_type,reserved_actor_id,released_actor_type,released_actor_id FROM open_studio_pass_claims ORDER BY id").all().map(row=>({...row})),[
    {status:"RESERVED",reserved_actor_type:"ACCESS_USER",reserved_actor_id:id(701),released_actor_type:null,released_actor_id:null},
    {status:"RELEASED",reserved_actor_type:"ACCESS_USER",reserved_actor_id:id(701),released_actor_type:"ACCESS_USER",released_actor_id:id(701)},
  ]);
  assert.equal(scalar(db,"SELECT count(*) FROM open_studio_pass_claims"),2);
  assert.equal(scalar(db,"SELECT count(*) FROM bookings"),bookingCount);
  assert.equal(scalar(db,"SELECT count(*) FROM open_studio_passes"),passCount);
  db.close();
}

function verifyPopulatedParentAuthCompatibilityUpgrade() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames.filter((name) => name <= "0036_protected_member_media_delivery.sql")) db.exec(requiredMigration(name));
  const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const at = "2026-08-24T00:00:00.000Z";
  const parentId = id(701), contactId = id(702), challengeId = id(703), sessionId = id(704);
  db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)")
    .run(parentId, "PBKDF2 Migration Parent", at, at);
  db.prepare("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(?,?,'PHONE','+84900000702',1,?,?,NULL)")
    .run(contactId, parentId, at, at);
  db.prepare(`INSERT INTO parent_auth_challenges(
    id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,
    attempt_count,max_attempts,issued_at,expires_at,consumed_at,created_at,version
  ) VALUES(?,?,?,?,?,'PBKDF2-HMAC-SHA-256',210000,0,5,?,?,?,?,1)`)
    .run(challengeId, parentId, contactId, "A".repeat(43), "B".repeat(22), at, "2026-08-24T00:15:00.000Z", "2026-08-24T00:01:00.000Z", at);
  db.prepare(`INSERT INTO parent_auth_sessions(
    id,parent_user_id,source_auth_challenge_id,token_hash,issued_at,expires_at,created_at,version
  ) VALUES(?,?,?,?,?,?,?,1)`)
    .run(sessionId, parentId, challengeId, "a".repeat(64), "2026-08-24T00:01:00.000Z", "2026-11-22T00:01:00.000Z", "2026-08-24T00:01:00.000Z");
  const challengeBefore = db.prepare("SELECT * FROM parent_auth_challenges WHERE id=?").get(challengeId);
  const sessionBefore = db.prepare("SELECT * FROM parent_auth_sessions WHERE id=?").get(sessionId);

  db.exec(requiredMigration("0037_parent_auth_pbkdf2_runtime_compatibility.sql"));

  assert.deepEqual(db.prepare("SELECT * FROM parent_auth_challenges WHERE id=?").get(challengeId), challengeBefore);
  assert.deepEqual(db.prepare("SELECT * FROM parent_auth_sessions WHERE id=?").get(sessionId), sessionBefore);
  assert.equal(scalar(db, "SELECT verifier_iterations FROM parent_auth_challenges WHERE id=?", challengeId), 210000);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assertF1C3B1Boundary(db);

  const insertCancelledChallenge = (challengeNumber: number, iterations: number) => db.prepare(`INSERT INTO parent_auth_challenges(
    id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,
    attempt_count,max_attempts,issued_at,expires_at,cancelled_at,cancellation_reason,created_at,version
  ) VALUES(?,?,?,?,?,'PBKDF2-HMAC-SHA-256',?,0,5,?,?,?,?,?,1)`)
    .run(id(challengeNumber), parentId, contactId, "C".repeat(43), "D".repeat(22), iterations, at, "2026-08-24T00:15:00.000Z", at, "MIGRATION_TEST", at);
  insertCancelledChallenge(705, 100000);
  for (const [challengeNumber, iterations] of [[706, 99999], [707, 100001], [708, 200000]] as const) {
    assert.throws(() => insertCancelledChallenge(challengeNumber, iterations), /CHECK constraint failed/);
  }
  db.exec(requiredMigration("0038_parent_pin_authentication.sql"));
  db.exec(requiredMigration("0039_student_birth_year_only_precision.sql"));
  db.exec(requiredMigration("0040_canonical_path_catalog_seed.sql"));
  db.exec(requiredMigration("0041_workforce_staff_onboarding_receipts.sql"));
  assert.deepEqual({ ...db.prepare("SELECT auth_method,source_auth_challenge_id,source_pin_credential_version,token_hash FROM parent_auth_sessions WHERE id=?").get(sessionId) }, {
    auth_method: "OTP", source_auth_challenge_id: challengeId, source_pin_credential_version: null, token_hash: "a".repeat(64),
  });
  for (const table of ["parent_pin_credentials", "parent_pin_change_sessions"]) assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table), 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assertStudentYearOnlyBoundary(db);
  assertStaffOnboardingReceiptBoundary(db);
  db.close();
}

function assertA0Boundary(db: DatabaseSync) {
  const disposable = [
    "parents", "students", "parent_contact_identifiers", "guardian_relationships",
    "lead_public_registrations", "identity_promotions", "parent_auth_sessions", "student_trials",
    "path_programs", "running_classes", "running_class_weekdays", "sessions", "session_access_offers",
    "syllabi", "subscriptions", "subscription_pauses", "enrollments", "bookings",
    "booking_access_decisions", "weekly_explore_claims", "upgrade_intents", "capacity_holds",
    "attendance_records",
  ];
  for (const table of disposable) {
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table), 0, `${table} remains`);
  }
  for (const table of [
    "legacy_id_mappings", "audit_events", "command_receipts", "media_assets", "centers",
    "terms", "term_weeks", "policy_streams", "access_users", "access_roles",
    "access_permissions", "access_role_assignments", "workforce_staff_members",
    "workforce_shift_templates", "workforce_shift_assignments", "workforce_timekeeping_sessions",
  ]) {
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table), 1, `${table} missing`);
  }
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE name='command_receipt_registration_state'"), 0);
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE name='idx_command_receipts_one_subject_command'"), 0);
}

function assertA1Boundary(db: DatabaseSync) {
  for (const table of ["path_programs","specialty_families","specialty_modules","specialty_prerequisites","syllabi","learning_spaces","running_classes","running_class_blocks"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  }
  for (const table of ["parents","students","running_class_weekdays","sessions","subscriptions","enrollments","bookings","attendance_records"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  }
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('running_classes') WHERE name IN ('recurrence_rule','is_rolling')"),0);
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('syllabi') WHERE name='curriculum_week'"),0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertA2Boundary(db: DatabaseSync) {
  for (const table of ["calendar_exclusions","sessions"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  }
  for (const table of ["projected_occurrences","occurrence_cache","recurrence_instance","future_occurrences","capacity_holds","bookings","registrations","attendances"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  }
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_sessions_recurring_occurrence'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertA21Boundary(db: DatabaseSync) {
  assertA2Boundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('sessions') WHERE name IN ('learning_space_optimal_concurrent_capacity','learning_space_hard_concurrent_capacity')"),2);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('session_capacity_snapshot_shape_insert','session_capacity_snapshot_shape_update','session_learning_space_capacity_snapshot_immutable')"),3);
}

function assertB0Boundary(db: DatabaseSync) {
  assertA21Boundary(db);
  for (const table of ["student_profiles","parent_users","parent_contact_identifiers","guardian_relationships","house_memberships"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  }
  for (const table of ["students","subscriptions","enrollments","registrations","attendances","attendance_records","open_studio_passes","parent_auth_sessions"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertB1Boundary(db: DatabaseSync) {
  assertA21Boundary(db);
  for (const table of ["student_profiles","parent_users","parent_contact_identifiers","guardian_relationships","house_memberships","subscriptions","service_unit_movements","subscription_pauses","renewal_grace_authorizations","specialty_entitlements"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  }
  for (const table of ["students","registrations","attendances","attendance_records","open_studio_passes","payments"]) {
    assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertB2Boundary(db:DatabaseSync){
  assertB1Boundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='enrollments'"),1,"enrollments missing");
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='view' AND name='enrollment_recurring_demands'"),1,"recurring demand view missing");
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='capacity_holds'"),0,"generic capacity holds must remain absent");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertC0Boundary(db:DatabaseSync){
  for(const table of ["student_profiles","subscriptions","enrollments","sessions","registrations","bookings"]){assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);}
  for(const view of ["dated_physical_demands","dated_capacity_breaches"]){assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='view' AND name=?",view),1,`${view} missing`);}
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='capacity_holds'"),0,"generic capacity holds must remain absent");
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name LIKE 'registration_capacity_%'"),2);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name LIKE 'booking_capacity_%'"),2);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertC01Boundary(db:DatabaseSync){
  assertC0Boundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_parent_contact_identifiers_value'"),0);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_parent_contact_identifiers_active_value' AND sql LIKE '%WHERE retired_at IS NULL%'"),1);
}

function assertC1ABoundary(db:DatabaseSync){
  assertC01Boundary(db);
  for(const table of ["session_participations","attendance_records"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('bookings') WHERE name='source_session_id'"),1);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name='session_attendance_cancellation_guard'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertC1BBoundary(db:DatabaseSync){
  assertC1ABoundary(db);
  for(const table of ["student_visits","classroom_diaries"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  for(const column of ["no_show_recorded_at","no_show_voided_at"])assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('registrations') WHERE name=?",column),1,`${column} missing`);
  for(const trigger of ["house_membership_attendance_guard","registration_settlement_cancellation_guard","booking_settlement_cancellation_guard"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",trigger),1,`${trigger} missing`);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertD0Boundary(db:DatabaseSync){
  assertC1BBoundary(db);
  for(const table of ["piano_progression_profiles","piano_progression_milestones","piano_repertoire_items","piano_repertoire_milestone_specs","syllabus_practice_pages","student_repertoire_progress","piano_milestone_achievements"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  assert.equal(scalar(db,"SELECT count(*) FROM piano_progression_profiles"),3);
  assert.equal(scalar(db,"SELECT count(*) FROM piano_progression_milestones"),16);
  assert.equal(scalar(db,"SELECT count(*) FROM piano_progression_milestones WHERE milestone_code IS NOT NULL"),10);
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('syllabi') WHERE name='piano_repertoire_item_id'"),1);
  for(const table of ["student_piano_level","student_level","piano_rank"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertD1Boundary(db:DatabaseSync){
  assertD0Boundary(db);
  for(const table of ["premium_access_grants","member_content_preview_assignments"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  for(const table of ["student_trials","member_content_access_state","student_content_access","practice_page_entitlements"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_member_content_one_active_preview'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertE0Boundary(db:DatabaseSync){
  assertD1Boundary(db);
  for(const table of ["open_studio_member_path_center_assignments","open_studio_member_center_assignments","open_studio_listings","open_studio_passes"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?","open_studio_pass_claims"),1,"open_studio_pass_claims missing");
  for(const trigger of ["open_studio_booking_cancel_guard","open_studio_registration_cancel_guard","open_studio_listing_terminal_claim_guard","open_studio_session_cancel_guard","open_studio_registration_no_show_guard","open_studio_participation_settlement_guard"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",trigger),1,`${trigger} missing`);
  for(const table of ["weekly_explore_claims","session_access_offers"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),0,`${table} must remain absent`);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_open_studio_monthly_path_issue'"),1);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_open_studio_baf_issue'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertF1C2ABoundary(db:DatabaseSync){
  assertE0Boundary(db);
  for(const table of ["parent_auth_challenges","parent_auth_sessions"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",table),1,`${table} missing`);
  for(const trigger of ["parent_auth_challenge_contact_owner_insert","parent_auth_challenge_update_guard","parent_auth_challenge_delete_guard","parent_auth_session_update_guard","parent_auth_session_delete_guard"])assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",trigger),1,`${trigger} missing`);
  const pinSchema=scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='parent_pin_credentials'")===1;
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",pinSchema?"parent_auth_session_lineage_insert":"parent_auth_session_challenge_owner_insert"),1,"Parent session lineage trigger missing");
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_parent_auth_challenge_one_open_contact'"),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function assertF1C2Z0Boundary(db:DatabaseSync){
  assertF1C2ABoundary(db);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='zalo_oa_token_states'"),1,"zalo_oa_token_states missing");
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('zalo_oa_token_states') WHERE name IN ('access_token_ciphertext','access_token_iv','refresh_token_ciphertext','refresh_token_iv','access_expires_at','token_version','refresh_lease_id','refresh_lease_expires_at')"),8);
  assert.equal(scalar(db,"SELECT count(*) FROM pragma_table_info('zalo_oa_token_states') WHERE name IN ('access_token','refresh_token','refresh_expires_at')"),0);
  assert.equal(scalar(db,"SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('zalo_oa_token_state_update_guard','zalo_oa_token_state_delete_guard')"),2);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function seedPostB0CommercialReferences(db:DatabaseSync){
  const id=(n:number)=>`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`,at="2026-08-23T00:00:00.000Z";
  db.exec(`
    INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES('${id(501)}','b1-chain-center','B1 Chain Center','Asia/Ho_Chi_Minh','active','${at}','${at}');
    INSERT INTO access_users(id,status,created_at,updated_at) VALUES('${id(502)}','active','${at}','${at}');
    INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,created_at,updated_at,version) VALUES('${id(503)}','B1 Chain Student',2018,6,NULL,'YEAR_MONTH','ACTIVE','${at}','${at}',1);
    INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES('${id(504)}','b1-chain-path','B1 Chain Path','ACTIVE','${at}','${at}',1);
    INSERT INTO specialty_families(id,path_program_id,code,display_name,status,created_at,updated_at,version) VALUES('${id(505)}','${id(504)}','b1-chain-family','B1 Chain Family','ACTIVE','${at}','${at}',1);
    INSERT INTO specialty_modules(id,family_id,code,display_name,level,status,created_at,updated_at,version) VALUES('${id(506)}','${id(505)}','b1-chain-module','B1 Chain Module',1,'ACTIVE','${at}','${at}',1);
    INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES('${id(507)}','${id(501)}','${id(504)}','2026-09-01','2026-09-01T18:00','2026-09-01T19:00','2026-09-01T11:00:00.000Z','2026-09-01T12:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,'${id(502)}','${at}','${at}');
  `);
}

function seedAndAssertB1Ledger(db:DatabaseSync){
  const id=(n:number)=>`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`,at="2026-08-23T00:00:00.000Z";
  db.exec(`
    INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,activated_at,created_at,updated_at,version) VALUES('${id(508)}','${id(503)}','${id(504)}','DRAFT','2026-09-01',2,NULL,'${at}','${at}',1);
    INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,actor_user_id,created_at) VALUES('${id(509)}','${id(508)}','PURCHASED',3,'${id(502)}','${at}');
    UPDATE subscriptions SET lifecycle='ACTIVE',activated_at='${at}',version=2 WHERE id='${id(508)}';
    INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,session_id,actor_user_id,created_at) VALUES('${id(510)}','${id(508)}','CONSUME',-1,'${id(507)}','${id(502)}','${at}');
    INSERT INTO specialty_entitlements(id,student_profile_id,specialty_module_id,source_type,source_subscription_id,granted_at,created_at) VALUES('${id(511)}','${id(503)}','${id(506)}','BUNDLED','${id(508)}','${at}','${at}');
  `);
  assert.equal(scalar(db,"SELECT sum(quantity_delta) FROM service_unit_movements WHERE subscription_id=?",id(508)),2);
  assert.equal(scalar(db,"SELECT count(*) FROM specialty_entitlements WHERE student_profile_id=?",id(503)),1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
}

function seedRepresentativeProductionState(db: DatabaseSync) {
  const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const at = "2026-08-20T02:00:00.000Z";
  const starts = "2026-08-20T03:00:00.000Z";
  const ends = "2026-08-20T05:00:00.000Z";
  const parent = id(1), student = id(2), guardian = id(3), registration = id(4);
  const path = id(5), session = id(6), booking = id(7), trial = id(8);

  db.exec(`
    INSERT INTO parents(id,display_name,created_at,updated_at) VALUES('${parent}','Mock Parent','${at}','${at}');
    INSERT INTO students(id,display_name,date_of_birth,created_at,updated_at) VALUES('${student}','Mock Learner','2018-01-01','${at}','${at}');
    INSERT INTO guardian_relationships(id,parent_id,student_id,relationship_kind,granted_at) VALUES('${guardian}','${parent}','${student}','mother','${at}');
    INSERT INTO path_programs(id,code,display_name,created_at,updated_at) VALUES('${path}','mock-path','Mock Path','${at}','${at}');
    INSERT INTO sessions(id,running_class_id,path_program_id,delivery_kind,flexible_home,starts_at,ends_at,booking_opens_at,booking_closes_at,capacity,status,created_at,updated_at)
      VALUES('${session}',NULL,NULL,'open_studio',0,'${starts}','${ends}','2026-08-19T00:00:00.000Z','2026-08-20T02:30:00.000Z',10,'open','${at}','${at}');
    INSERT INTO session_access_offers(session_id,offer_type,created_at) VALUES('${session}','explore','${at}');
    INSERT INTO lead_public_registrations(id,contact_name,child_name,status,promotion_claim_id,submitted_at,session_id,registration_status,canonical_student_id,student_association_type,confirmed_at)
      VALUES('${registration}','Mock Parent','Mock Learner','submitted','${id(9)}','${at}','${session}','confirmed','${student}','attendance_resolution','${at}');
    INSERT INTO identity_promotions(id,public_registration_id,parent_id,student_id,guardian_relationship_id,parent_resolution,student_resolution,evidence_reference,evidence_type,evidence_provenance,evidence_occurred_at,promoted_at)
      VALUES('${id(9)}','${registration}','${parent}','${student}','${guardian}','created','created','mock-evidence','attendance','founder_verified','${at}','${at}');
    INSERT INTO student_trials(id,student_id,activated_at,starts_on,ends_on,evidence_reference,evidence_type,evidence_provenance,evidence_occurred_at,created_request_id)
      VALUES('${trial}','${student}','${at}','2026-08-20','2026-08-27','mock-trial','attendance','founder_verified','${at}','${id(10)}');
    INSERT INTO bookings(id,student_id,session_id,requesting_parent_id,requested_actor_type,requested_actor_id,status,created_at,confirmed_at,created_request_id)
      VALUES('${booking}','${student}','${session}','${parent}','parent','${parent}','confirmed','${at}','${at}','${id(11)}');
    INSERT INTO booking_access_decisions(id,booking_id,policy_version,access_reason,evaluated_at,entitlement_effective_at,explore_week_starts_on,consumes_explore_quota,evidence_json)
      VALUES('${id(12)}','${booking}','a0-fixture','free_explore','${at}','${starts}','2026-08-17',1,'{}');
    INSERT INTO attendance_records(id,session_id,booking_id,student_id,attendance_status,occurred_at,on_premise,provenance_type,provenance_reference,command_key_hash,command_fingerprint,recorded_at,recorded_request_id)
      VALUES('${id(13)}','${session}','${booking}','${student}','attended','${ends}',1,'canonical_booking','${booking}','${"a".repeat(64)}','${"b".repeat(64)}','${ends}','${id(14)}');
  `);

  db.exec(`
    INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,metadata_json)
      VALUES('${id(20)}','mock','learner','legacy-1','student','${student}','${at}','{}');
    INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json)
      VALUES('${id(21)}','${at}','${id(22)}','system',NULL,'learner.mocked','student','${student}','succeeded','development','{}');
    INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,created_at,updated_at)
      VALUES('${id(23)}','r2','pino-media','mock/preserved.webp','image/webp','ready','${at}','${at}');
    INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES('${id(24)}',NULL,'active','${at}','${at}');
    INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at)
      VALUES('${id(25)}','a0-preserved','A0 Preserved','custom','active','${at}','${at}');
    INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at)
      VALUES('${id(26)}','${id(24)}','${id(25)}','PATH','${path}','${at}','active','${at}');
  `);

  const receipt = db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,'{}',?)`);
  receipt.run(id(30), "workforce.shift.publish", "1".repeat(64), "a".repeat(64), "2".repeat(36), at);
  receipt.run(id(31), "workforce.shift.publish", "3".repeat(64), "b".repeat(64), "2".repeat(36), at);
  receipt.run(id(32), "registration.confirm", "4".repeat(64), "5".repeat(64), registration, at);
  receipt.run(id(33), "booking.create", "6".repeat(64), "7".repeat(64), booking, at);
  receipt.run(id(34), "attendance.record", "8".repeat(64), "9".repeat(64), id(13), at);
}

function assertF1C3B1Boundary(db: DatabaseSync, expectedLegacyPublic = 0) {
  const delivery = db.prepare("PRAGMA table_info(media_assets)").all().find((row) => (row as { name: string }).name === "delivery_class") as { notnull: number; dflt_value: string } | undefined;
  assert.ok(delivery);
  assert.equal(delivery.notnull, 1);
  assert.equal(delivery.dflt_value, "'PUBLIC'");
  assert.ok(db.prepare("PRAGMA table_info(syllabus_practice_pages)").all().some((row) => (row as { name: string }).name === "right_hand_worksheet_media_asset_id"));
  assert.ok(db.prepare("PRAGMA foreign_key_list(syllabus_practice_pages)").all().some((row) => (row as { table: string; from: string }).table === "media_assets" && (row as { from: string }).from === "right_hand_worksheet_media_asset_id"));
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('practice_page_media_class_insert','practice_page_media_class_update','piano_repertoire_public_media_insert','piano_repertoire_public_media_update','syllabus_public_media_insert','syllabus_public_media_update','media_asset_practice_reference_update','media_asset_public_reference_update')"), 8);
  assert.ok(scalar(db, "SELECT count(*) FROM media_assets WHERE delivery_class='PUBLIC'") >= expectedLegacyPublic);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

function assertStudentYearOnlyBoundary(db: DatabaseSync) {
  const legacyStudentPrecision = scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='student_profiles' AND sql LIKE '%YEAR_ONLY%'");
  const canonicalPersonPrecision = scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='persons' AND sql LIKE '%YEAR_ONLY%'");
  assert.equal(legacyStudentPrecision + canonicalPersonPrecision, 1, "YEAR_ONLY precision must have exactly one schema owner");
}

function assertAcquisitionLeadBoundary(db: DatabaseSync) {
  for (const table of ["acquisition_leads", "acquisition_intents"]) {
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table), 1, `${table} missing`);
  }
  for (const trigger of ["acquisition_leads_no_delete", "acquisition_intents_no_delete"]) {
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?", trigger), 1, `${trigger} missing`);
  }
  for (const index of ["idx_acquisition_intents_queue", "idx_acquisition_intents_lead"]) {
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='index' AND name=?", index), 1, `${index} missing`);
  }
  const fks = db.prepare("PRAGMA foreign_key_list('acquisition_intents')").all().map((row) => ({ ...(row as object) }));
  assert.equal(fks.length, 1);
  assert.equal((fks[0] as { table: string }).table, "acquisition_leads");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

function verifyStaffPasswordResetChallengeBoundary() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrationNames) db.exec(requiredMigration(name));
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='access_staff_password_reset_challenges'"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_access_staff_password_reset_active_user'"), 1);
  const fks = db.prepare("PRAGMA foreign_key_list('access_staff_password_reset_challenges')").all();
  assert.ok(fks.some((row) => (row as { table: string }).table === "access_users"));
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

function assertStaffOnboardingReceiptBoundary(db: DatabaseSync) {
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='workforce_staff_onboarding_commands'"), 1);
  assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_workforce_staff_onboarding_commands_actor'"), 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

function scalar(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): number {
  const row = db.prepare(sql).get(...params);
  assert.ok(row);
  return Number(Object.values(row)[0]);
}

function requiredMigration(name: string): string {
  const sql = migrationSql.get(name);
  assert.ok(sql, `Migration ${name} is missing`);
  return sql;
}
