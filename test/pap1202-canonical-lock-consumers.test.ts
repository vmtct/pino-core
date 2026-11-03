import {env} from 'cloudflare:test';
import {beforeAll,describe,expect,it} from 'vitest';
import {createRequestContext} from '../src/app/request-context';
import {createCanonicalId,type CanonicalId} from '../src/platform/ids/canonical-id';
import {ensureInitialCenter} from '../src/modules/center/application/bootstrap';
import {D1CenterRepository} from '../src/modules/center/infrastructure/d1/center-repository';
import {CenterService} from '../src/modules/center/application/center-service';
import {OperatingCycleService} from '../src/modules/operating-cycle/application/operating-cycle-service';
import {D1OperatingCycleRepository} from '../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository';
import {GlobalTermWeekRegistrationLockService} from '../src/modules/operating-cycle/application/global-termweek-registration-lock-service';
import {GLOBAL_WEEK_REGISTRATION_OPEN_SQL,GLOBAL_WEEK_REGISTRATION_CONTROL_OPEN_SQL} from '../src/modules/operating-cycle/application/global-week-registration-contract';
import {WorkforceWeekControlService} from '../src/modules/workforce/application/workforce-week-control-service';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';
const db=env.DB,auth={authorizeSurface:async()=>{},authorize:async()=>{}};
const lock=new GlobalTermWeekRegistrationLockService(db,auth),controls=new WorkforceWeekControlService(db,auth);
let actor:AccessPrincipal,week:CanonicalId<'term-week'>,other:CanonicalId<'term-week'>;
let centerA:CanonicalId<'center'>,centerB:CanonicalId<'center'>,seq=0;
function replay(){return {idempotencyKeyHash:(++seq).toString(16).padStart(64,'0'),requestFingerprint:(++seq).toString(16).padStart(64,'0')};}
async function set(locked:boolean,expectedVersion:number){return lock.set(createRequestContext('development'),actor,{...replay(),termWeekId:week,locked,expectedVersion,reason:'PAP-1202 consumer regression'});}
const snapshot=()=>db.prepare('SELECT * FROM workforce_week_controls WHERE term_week_id=? ORDER BY center_id').bind(week).all();
describe('PAP-1202 canonical Global Lock consumers',()=>{
 beforeAll(async()=>{
  centerA=(await ensureInitialCenter(new D1CenterRepository(db))).id;centerB=createCanonicalId<'center'>();
  const at='2026-11-01T00:00:00.000Z',userId=createCanonicalId<'access_user'>();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP1202 Center B','Asia/Ho_Chi_Minh','active',?,?)").bind(centerB,'pap1202-'+centerB,at,at).run();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,at,at).run();
  actor={userId,staffMemberId:null,externalProvider:'local_password',externalSubject:'pap1202',email:'pap1202@pino.invalid'};
  const cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),new CenterService(new D1CenterRepository(db)));
  const term=await cycles.createTerm({scopeType:'GLOBAL',centerId:centerA,code:'PAP1202-'+centerB,displayName:'PAP1202 shared term',startDate:'2026-11-01',endDate:'2026-12-31'});
  week=(await cycles.createTermWeek({termId:term.id,code:'W1',ordinal:1,startDate:'2026-11-30',endDate:'2026-12-06',rhythmKey:'BUILD'})).id;
  other=(await cycles.createTermWeek({termId:term.id,code:'W2',ordinal:2,startDate:'2026-12-07',endDate:'2026-12-13',rhythmKey:'BUILD'})).id;
  for(const [center,forced] of [[centerA,'FORCE_LOCKED'],[centerB,null]] as const)
   await db.prepare('INSERT INTO workforce_week_controls(center_id,term_week_id,availability_override,planning_override,availability_registration_open,plan_created_at,plan_created_by_user_id,version,updated_at,updated_by_user_id,last_mutation_id) VALUES(?,?,?,?,1,?,?,3,?,?,?)').bind(center,week,forced,forced,at,userId,at,userId,'pap1202-local-'+center).run();
 });
 it('ON blocks both Centers; OFF restores exact local FORCE_LOCKED/manual/Planning truth',async()=>{
  const before=(await snapshot()).results;await set(true,0);
  for(const center of [centerA,centerB])for(const decision of [await controls.availability(center,week),await controls.planning(center,week)])expect(decision).toMatchObject({state:'LOCKED',reason:'GLOBAL_WEEK_LOCK',globalWeekRegistrationLocked:true});
  expect(await lock.read(other)).toMatchObject({locked:false,version:0});
  expect((await snapshot()).results).toEqual(before);
  await set(false,1);expect((await snapshot()).results).toEqual(before);
  expect(await controls.availability(centerA,week)).toMatchObject({state:'LOCKED',reason:'MANUAL_LOCK',controlVersion:3});
  expect(await controls.planning(centerA,week)).toMatchObject({state:'LOCKED',reason:'MANUAL_LOCK',controlVersion:3});
  expect(await controls.availability(centerB,week)).toMatchObject({state:'OPEN',controlVersion:3});
 });
 it('atomic fences reject lock-after-read races for all four consumer write sites and multiple Centers',async()=>{
  for(const [site,sql] of [['week-control',GLOBAL_WEEK_REGISTRATION_CONTROL_OPEN_SQL],['availability',GLOBAL_WEEK_REGISTRATION_OPEN_SQL],['operational-planning',GLOBAL_WEEK_REGISTRATION_OPEN_SQL],['unscheduled-checkin',GLOBAL_WEEK_REGISTRATION_OPEN_SQL]] as const){
   for(const center of [centerA,centerB]){
    const before=(await snapshot()).results;
    // The first statement represents a competing lock committed after the caller's read.
    const statement=db.prepare('UPDATE workforce_week_controls AS wc SET version=version+1 WHERE center_id=? AND term_week_id=? AND '+sql);
    const result=await db.batch([db.prepare('UPDATE term_weeks SET global_week_registration_locked=1 WHERE id=?').bind(week),statement.bind(center,week,...(site==='week-control'?[]:[week]))]);
    expect(result[1]?.meta.changes,site).toBe(0);expect((await snapshot()).results).toEqual(before);
    await db.prepare('UPDATE term_weeks SET global_week_registration_locked=0 WHERE id=?').bind(week).run();
   }
  }
 });
 it('missing canonical week is denied by the write fence instead of interpreted as unlocked',async()=>{
  const missing=createCanonicalId<'term-week'>();const row=await db.prepare('SELECT '+GLOBAL_WEEK_REGISTRATION_OPEN_SQL+' permitted').bind(missing).first<{permitted:number}>();expect(row?.permitted).toBe(0);
 });
});
