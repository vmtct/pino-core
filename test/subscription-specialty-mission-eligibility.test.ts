/** PAP-1494 / SPEC-UNLOCK: run actual D1 query in protected Vitest suite.
 * Dedicated ephemeral rehearsal binding; never touches the application DB. */
import {env} from "cloudflare:test";
import {describe,it,expect} from "vitest";
import {readSubscriptionSpecialtyMissionGates,prepareSubscriptionSpecialtyMissionWriteGuard,learnerPlans} from "../src/modules/learning-mission/application/subscription-specialty-mission-eligibility";

const id=(n:number)=>"019a0f22-1111-7111-8111-"+String(n).padStart(12,"0");
describe("PAP-1494 Subscription Specialty D1 projection",()=>{
 it("resolves exactly one qualifying Subscription during renewal overlap and never unions prerequisites",async()=>{
  const db=(env as unknown as {MIGRATION_REHEARSAL_DB:D1Database}).MIGRATION_REHEARSAL_DB;
  const schema=[
   "CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT)",
   "CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT)",
   "CREATE VIEW student_profile_identity_view AS SELECT id,status FROM student_profiles",
   "CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT)",
   "CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,path_program_id TEXT,lifecycle TEXT,service_starts_on TEXT,contractual_ends_on TEXT)",
   "CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT,name TEXT,level INTEGER,path_program_id TEXT,status TEXT,reconciliation_status TEXT,prerequisite_mission_id TEXT,prerequisite_code_snapshot TEXT,category TEXT)",
   "CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT,path_program_id TEXT)",
   "CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT,status TEXT,name TEXT)",
   "CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT)",
   "CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT,prerequisite_specialty_id TEXT)",
   "CREATE TABLE subscription_specialty_grants(subscription_id TEXT,specialty_id TEXT,effective_from_local_date TEXT,completed INTEGER,completed_at TEXT,PRIMARY KEY(subscription_id,specialty_id))"
  ];
  await db.batch(schema.map(sql=>db.prepare(sql)));
  const center=id(1),student=id(2),path=id(3),sub=id(4),second=id(5),mission=id(6),a=id(7),b=id(8),foreign=id(9);
  const runningClass=id(11);
  const scope={centerId:center,studentId:student,pathProgramId:path,localDate:"2026-11-14"};
  const subSql="INSERT INTO subscriptions VALUES(?,?,?,?,'ACTIVE','2026-11-01',NULL)";
  const insertGrant="INSERT INTO subscription_specialty_grants VALUES(?,?,'2026-11-01',?,?)";
  await db.batch([
   db.prepare("INSERT INTO centers VALUES(?,'active')").bind(center),
   db.prepare("INSERT INTO running_classes VALUES(?,?,?)").bind(runningClass,center,path),
   db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").bind(student),
   db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").bind(student,center),
   db.prepare(subSql).bind(sub,center,student,path),
   db.prepare(subSql).bind(foreign,center,student,id(10)),
   db.prepare("INSERT INTO learning_missions(id,code,name,level,path_program_id,status,reconciliation_status) VALUES(?,'ART-01','QA Mission',1,?,'ACTIVE','READY')").bind(mission,path),
   db.prepare("INSERT INTO learning_specialties_v2 VALUES(?,?,'ACTIVE','QA')").bind(a,path),
   db.prepare("INSERT INTO learning_specialties_v2 VALUES(?,?,'ACTIVE','QA')").bind(b,path),
   db.prepare("INSERT INTO learning_specialty_v2_mission_links VALUES(?,?)").bind(b,mission),
   db.prepare("INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)").bind(b,a),
   db.prepare(insertGrant).bind(sub,b,0,null),
   db.prepare(insertGrant).bind(foreign,a,1,"2026-11-13T00:00:00Z")
  ]);
  const read=async()=>(await readSubscriptionSpecialtyMissionGates(db,scope,[mission]))[0];
  expect(await read()).toEqual({missionId:mission,subscriptionResolution:"UNIQUE",specialtyAvailable:false,
   lockReasons:[{code:"PREREQUISITE_SPECIALTY_INCOMPLETE",relatedId:b}]});
  await db.prepare(insertGrant).bind(sub,a,1,"2026-11-14T00:00:00Z").run();
  expect((await read())?.specialtyAvailable).toBe(true);
  // Real D1 batch: stale policy must roll back preceding and following writes.
  await db.prepare("CREATE TABLE qa_selection_receipts(id TEXT PRIMARY KEY)").run();
  const guard=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
  expect(guard).not.toBeNull();
  await db.batch([guard!,db.prepare("INSERT INTO qa_selection_receipts VALUES('valid')")]);
  const stale=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
  expect(stale).not.toBeNull();
  await db.prepare("UPDATE subscription_specialty_grants SET completed=0 WHERE subscription_id=? AND specialty_id=?").bind(sub,a).run();
  await expect(db.batch([db.prepare("INSERT INTO qa_selection_receipts VALUES('before')"),stale!,
   db.prepare("INSERT INTO qa_selection_receipts VALUES('after')")])).rejects.toThrow(/integer overflow/i);
  expect((await db.prepare("SELECT id FROM qa_selection_receipts ORDER BY id").all()).results).toEqual([{id:"valid"}]);
  expect(await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission)).toBeNull();
  await db.prepare("UPDATE subscription_specialty_grants SET completed=1 WHERE subscription_id=? AND specialty_id=?").bind(sub,a).run();
  const definitionGuard=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
  expect(definitionGuard).not.toBeNull();
  await db.prepare("UPDATE learning_missions SET prerequisite_code_snapshot='NEW' WHERE id=?").bind(mission).run();
  await expect(db.batch([definitionGuard!,db.prepare("INSERT INTO qa_selection_receipts VALUES('wrong-definition')")])).rejects.toThrow(/integer overflow/i);
  expect((await db.prepare("SELECT id FROM qa_selection_receipts ORDER BY id").all()).results).toEqual([{id:"valid"}]);
  await db.prepare("UPDATE learning_missions SET prerequisite_code_snapshot=NULL WHERE id=?").bind(mission).run();
  for(const category of ['Staff Training','MyTime']){
   const before=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
   expect(before).not.toBeNull();
   await db.prepare('UPDATE learning_missions SET category=? WHERE id=?').bind(category,mission).run();
   expect(await read()).toBeUndefined();
   expect(await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission)).toBeNull();
   await expect(db.batch([before!,db.prepare("INSERT INTO qa_selection_receipts VALUES('wrong-category')")])).rejects.toThrow(/integer overflow/i);
   await db.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").bind(mission).run();
  }
  expect((await db.prepare("SELECT id FROM qa_selection_receipts ORDER BY id").all()).results).toEqual([{id:"valid"}]);
  await db.prepare(subSql).bind(second,center,student,path).run();
  const plan={schema:1,code:"QA-R1",revision:1,specialty:"QA",title:"QA",notes:"",
   stages:[{id:"s",name:"Stage",role:"Practice",order:"Free",units:1,optional:false,notes:"",
    lessons:[{id:"m",code:"ART-01",name:"QA Mission",sessions:1}]}]};
  const bucket={get:(key:string)=>Promise.resolve(key==="pathways/v1/"+b+"/current.json"?
   {etag:"v1",json:()=>Promise.resolve({version:1,path,plan,actor:"qa",at:"2026-11-14T00:00:00Z"})}:null)} as unknown as Pick<R2Bucket,"get">;
  const plans=()=>learnerPlans(db,bucket,{centerId:center,studentId:student,runningClassId:runningClass,localDate:scope.localDate});
  expect(await read()).toEqual({missionId:mission,subscriptionResolution:"UNIQUE",specialtyAvailable:true,lockReasons:[]});
  expect(await plans()).toEqual([{id:b,version:1,plan}]);
  const overlapGuard=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
  expect(overlapGuard).not.toBeNull();
  await db.batch([overlapGuard!,db.prepare("INSERT INTO qa_selection_receipts VALUES('overlap')")]);
  await db.prepare(insertGrant).bind(second,b,0,null).run();
  expect((await read())?.specialtyAvailable).toBe(true);
  expect(await plans()).toEqual([{id:b,version:1,plan}]);
  const staleOverlap=await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission);
  expect(staleOverlap).not.toBeNull();
  await db.prepare(insertGrant).bind(second,a,1,"2026-11-14T00:00:00Z").run();
  expect(await read()).toEqual({missionId:mission,subscriptionResolution:"AMBIGUOUS",specialtyAvailable:false,
   lockReasons:[{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}]});
  expect(await plans()).toEqual([]);
  expect(await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission)).toBeNull();
  await expect(db.batch([staleOverlap!,db.prepare("INSERT INTO qa_selection_receipts VALUES('ambiguous')")])).rejects.toThrow(/integer overflow/i);
  expect((await db.prepare("SELECT id FROM qa_selection_receipts ORDER BY id").all()).results).toEqual([{id:"overlap"},{id:"valid"}]);
  // A prerequisite on one subscription must not qualify a grant on another.
  await db.prepare("DELETE FROM subscription_specialty_grants WHERE subscription_id=? AND specialty_id=?").bind(second,b).run();
  await db.prepare("UPDATE subscription_specialty_grants SET completed=0 WHERE subscription_id=? AND specialty_id=?").bind(sub,a).run();
  expect((await read())?.specialtyAvailable).toBe(false);
  expect(await plans()).toEqual([]);
  expect(await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission)).toBeNull();
  // Positive same-Path grant, with a future competing grant and a foreign-Center grant.
  await db.prepare("UPDATE subscription_specialty_grants SET completed=1 WHERE subscription_id=? AND specialty_id=?").bind(sub,a).run();
  await db.prepare("INSERT INTO subscription_specialty_grants VALUES(?,?,'2026-11-15',0,NULL)").bind(second,b).run();
  const otherCenter=id(12),otherSub=id(13),otherClass=id(14);
  await db.batch([
   db.prepare("INSERT INTO centers VALUES(?,'active')").bind(otherCenter),
   db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").bind(student,otherCenter),
   db.prepare("INSERT INTO running_classes VALUES(?,?,?)").bind(otherClass,otherCenter,path),
   db.prepare(subSql).bind(otherSub,otherCenter,student,path),
   db.prepare(insertGrant).bind(otherSub,b,0,null),
   db.prepare(insertGrant).bind(otherSub,a,1,"2026-11-14T00:00:00Z"),
  ]);
  expect((await read())?.specialtyAvailable).toBe(true);
  expect(await plans()).toEqual([{id:b,version:1,plan}]);
  // Equivalent positive second Center, and deny mismatched running class / Path.
  expect((await readSubscriptionSpecialtyMissionGates(db,{...scope,centerId:otherCenter},[mission]))[0]?.specialtyAvailable).toBe(true);
  expect(await learnerPlans(db,bucket,{centerId:otherCenter,studentId:student,runningClassId:otherClass,localDate:scope.localDate})).toEqual([{id:b,version:1,plan}]);
  expect(await learnerPlans(db,bucket,{centerId:center,studentId:student,runningClassId:otherClass,localDate:scope.localDate})).toEqual([]);
  expect(await readSubscriptionSpecialtyMissionGates(db,{...scope,pathProgramId:id(10)},[mission])).toEqual([]);
  // Expired qualifying subscription and future renewal grant: no academic entitlement.
  await db.prepare("UPDATE subscriptions SET contractual_ends_on='2026-11-13' WHERE id=?").bind(sub).run();
  expect((await read())?.specialtyAvailable).toBe(false);
  expect(await plans()).toEqual([]);
  expect(await prepareSubscriptionSpecialtyMissionWriteGuard(db,scope,mission)).toBeNull();
  await db.prepare("DELETE FROM subscription_specialty_grants WHERE subscription_id=? AND specialty_id=?").bind(second,b).run();
  expect((await read())?.specialtyAvailable).toBe(false);
  expect(await plans()).toEqual([]);
 });
});
