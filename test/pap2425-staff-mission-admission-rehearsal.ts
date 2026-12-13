/// <reference types="vite/client" />
import {env} from 'cloudflare:test';
import {expect} from 'vitest';
import assignmentSql from '../ops/pap2425-staff-mission-persistence-candidate.sql?raw';
import ledgerSql from '../ops/pap2029-person-pls-contract-candidate.sql?raw';
import fenceSql from '../ops/pap2029-person-pls-cutover-fence-candidate.sql?raw';
import activationSql from '../ops/pap2029-person-pls-empty-activation-candidate.sql?raw';
import reconciliationSql from '../ops/pap2425-staff-training-pls-reconciliation-candidate.sql?raw';
import {createRequestContext} from '../src/app/request-context';
import {createStaffMissionAdmissionCandidate} from '../src/app/staff-mission-admission-candidate';
import {createStaffMissionReadCandidate} from '../src/app/staff-mission-read-candidate';
import {dispatchStaffMissionCandidate,dispatchStaffMissionRuntime} from '../src/transport/staff-mission-candidate';
import {executeTosLearningAsPrincipal} from '../src/transport/tos/tos-transport';
import {executeBoAccessAsPrincipal} from '../src/transport/bo/bo-transport';
import {StaffMissionRegistrationCandidate} from '../src/modules/learning-mission/application/staff-mission-registration-candidate';
import {StaffMissionLifecycleCandidate} from '../src/modules/learning-mission/application/staff-mission-lifecycle-candidate';
import {ensurePermissionRegistry} from '../src/modules/access-control/application/permission-registry-sync';
import {ensureInitialCenter} from '../src/modules/center/application/bootstrap';
import {D1CenterRepository} from '../src/modules/center/infrastructure/d1/center-repository';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';

export async function rehearseStaffMissionAdmission(personMode:boolean){
 const db=env.DB,at=new Date().toISOString(),clock=()=>new Date(at),base=createRequestContext('development');
 const centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
 const staffId=createCanonicalId<'staff_member'>(),personId=createCanonicalId<'person'>(),actor=createCanonicalId<'access_user'>(),manager=createCanonicalId<'access_user'>();
 const missionId=createCanonicalId<'learning_mission'>(),membershipId=createCanonicalId<'staff_center_membership'>();
 const selfPrincipal:AccessPrincipal={userId:actor,staffMemberId:staffId,externalProvider:'staff_pin',externalSubject:'training-local',email:'training@pino.invalid'};
 const managerPrincipal:AccessPrincipal={userId:manager,staffMemberId:null,externalProvider:'local_password',externalSubject:'training-manager-local',email:'manager@pino.invalid'};
 const ctx={...base,actor:{actorType:'user' as const,actorId:actor,subject:selfPrincipal.externalSubject}};
 const managerCtx={...createRequestContext('development'),actor:{actorType:'user' as const,actorId:manager,subject:managerPrincipal.externalSubject}};
 await ensurePermissionRegistry(db,base);
 expect(await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('staff_mission_assignment_candidates','candidate_person_pls_events','candidate_person_pls_cutover_control')").first()).toEqual({n:0});
 for(const sql of [assignmentSql,ledgerSql])await db.batch(sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic Training Staff','active',?,?)").bind(staffId,at,at),
  db.prepare('INSERT INTO persons(id,created_at,updated_at) VALUES(?,?,?)').bind(personId,at,at),
  db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(staffId,personId,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actor,staffId,at,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(manager,at,at),
  db.prepare("INSERT INTO learning_missions(id,code,name,level,status,category,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,'TRAINQA','Training QA',1,'ACTIVE','Staff Training',60,?,?,?,?,3)").bind(missionId,at,at,actor,actor),
 ]);
 const role=async(user:string,scope:'GLOBAL'|'CENTER',keys:string[])=>{
  const r=createCanonicalId<'access_role'>(),a=createCanonicalId<'access_role_assignment'>();
  await db.batch([
   db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").bind(r,r,'Synthetic Training role',at,at),
   ...keys.map(key=>db.prepare('INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?').bind(r,at,key)),
   db.prepare('INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,created_at) VALUES(?,?,?,?,?,?,?)').bind(a,user,r,scope,scope==='GLOBAL'?null:centerId,at,at),
  ]);return a;
 };
 const selfAssignment=await role(actor,'GLOBAL',['staff.mission_assignment.register_self','staff.mission_assignment.cancel_self']);
 const selfView=await role(actor,'GLOBAL',['staff.mission_assignment.view_self']);
 const managerAssignment=await role(manager,'CENTER',['team.bo.access','staff.mission_assignment.complete','staff.mission_assignment.reopen']);
 const managerView=await role(manager,'CENTER',['staff.mission_assignment.view']);
 const selfRead=createStaffMissionReadCandidate(db,ctx,selfPrincipal),boRead=createStaffMissionReadCandidate(db,managerCtx,managerPrincipal);
 await expect(selfRead.listCatalog({centerId})).rejects.toThrow();
 await expect(selfRead.listAssignments({centerId,surface:'TOS'})).rejects.toThrow();
 await expect(boRead.listAssignments({centerId,surface:'BO'})).resolves.toMatchObject({items:[],nextCursor:null});
 const self=createStaffMissionAdmissionCandidate(db,ctx,selfPrincipal),bo=createStaffMissionAdmissionCandidate(db,managerCtx,managerPrincipal);
 const registration=new StaffMissionRegistrationCandidate(db,self.registration,clock),lifecycle=new StaffMissionLifecycleCandidate(db,bo.lifecycle,clock),selfLifecycle=new StaffMissionLifecycleCandidate(db,self.lifecycle,clock);
 const path='learning/staff-mission-assignments',catalog='learning/staff-mission-catalog';
 if(personMode){
  const query={method:'GET',path:catalog,body:{centerId}};
  await expect(dispatchStaffMissionRuntime(db,ctx,selfPrincipal,'TOS',query)).rejects.toMatchObject({httpStatus:409});
  for(const sql of [fenceSql,activationSql])await db.batch(sql.trim().split(/;\s*\n(?=CREATE |INSERT INTO )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  await expect(dispatchStaffMissionRuntime(db,ctx,selfPrincipal,'TOS',query)).rejects.toMatchObject({httpStatus:409});
  await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=2 WHERE mode='LEGACY' AND epoch=1").run();
  await expect(dispatchStaffMissionRuntime(db,ctx,selfPrincipal,'TOS',query)).rejects.toMatchObject({httpStatus:409});
  await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='PERSON',epoch=3 WHERE mode='DRAIN' AND epoch=2").run();
  expect(await db.prepare("SELECT mode,epoch FROM candidate_person_pls_cutover_control WHERE id=1").first()).toMatchObject({mode:'PERSON',epoch:3});
  await expect(dispatchStaffMissionRuntime(db,{...ctx,environment:'production'},selfPrincipal,'TOS',query)).rejects.toMatchObject({httpStatus:403});
 }
 const runtime=personMode?dispatchStaffMissionRuntime:dispatchStaffMissionCandidate;
 const parent=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string)=>executeTosLearningAsPrincipal(env,{method,path,body:{centerId,...body},...(idempotencyKey===undefined?{}:{idempotencyKey})},selfPrincipal);
 const tos=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string)=>runtime(db,ctx,selfPrincipal,'TOS',{method,path,body:{centerId,...body},...(idempotencyKey===undefined?{}:{idempotencyKey})});
 const boRequest=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string)=>runtime(db,managerCtx,managerPrincipal,'BO',{method,path,resource:{centerId},body,...(idempotencyKey===undefined?{}:{idempotencyKey})});
 const boParent=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string,selectedCenter:string=centerId)=>executeBoAccessAsPrincipal(env,{method,path,resource:{centerId:selectedCenter},body,...(idempotencyKey===undefined?{}:{idempotencyKey})},managerPrincipal);
 const input={centerId,missionId,idempotencyKey:'migrated-training-register'};
 await expect(tos('GET',catalog,{})).rejects.toMatchObject({httpStatus:403});
 await expect(registration.register(ctx,input)).rejects.toThrow();
 await db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','synthetic-training',?,?,?,?)").bind(membershipId,staffId,centerId,at,actor,at,actor).run();
 const assignment=await registration.register(ctx,input);
 expect(assignment).toMatchObject({personId,staffMemberId:staffId,plsValueSnapshot:60,missionVersion:3});
 const registrationReplay=await tos('POST',path,{missionId},input.idempotencyKey);
 expect(registrationReplay).toMatchObject({status:200,body:{data:{id:assignment.id,plsValueSnapshot:60}}});
 expect(registrationReplay?.body.data).not.toHaveProperty('personId');
 if(personMode){
  expect(await parent('GET',catalog,{})).toMatchObject({status:200,body:{data:{items:[{id:missionId,plsValue:60}]}}});
  expect(await parent('GET',path,{})).toMatchObject({status:200,body:{data:{items:[{id:assignment.id,cancelWindowOpen:true}]}}});
  expect(await parent('POST',path,{missionId},input.idempotencyKey)).toMatchObject({status:200,body:{data:{id:assignment.id,plsValueSnapshot:60}}});
  expect((await parent('POST',path+'/'+assignment.id+'/complete',{expectedVersion:1},'parent-wrong-surface')).status).toBe(404);
  expect((await parent('GET',catalog,{centerId:createCanonicalId<'center'>()})).status).toBe(403);
  expect(await boParent('GET',path,{})).toMatchObject({status:200,body:{data:{items:[{id:assignment.id,status:'ASSIGNED'}]}}});
  expect(await boParent('GET',path+'/'+assignment.id,{})).toMatchObject({status:200,body:{data:{items:[{id:assignment.id,staffDisplayLabel:'Synthetic Training Staff'}]}}});
  expect((await boParent('GET',path,{},undefined,createCanonicalId<'center'>())).status).toBe(403);
  expect((await boParent('POST',path+'/'+assignment.id+'/cancel',{expectedVersion:1},'parent-bo-cancel')).status).toBe(404);
 }else{
  expect((await parent('GET',catalog,{})).status).toBe(409);
  expect((await boParent('GET',path,{})).status).toBe(409);
 }
 expect(await tos('GET',catalog,{})).toMatchObject({status:200,body:{data:{items:[{id:missionId,plsValue:60}]}}});
 expect(await tos('GET',path,{})).toMatchObject({status:200,body:{data:{items:[{id:assignment.id,cancelWindowOpen:true}]}}});
 expect(await boRequest('GET',path+'/'+assignment.id,{})).toMatchObject({status:200,body:{data:{items:[{id:assignment.id,staffDisplayLabel:'Synthetic Training Staff'}]}}});
 await expect(boRequest('GET',path+'/'+createCanonicalId<'staff_mission_assignment'>(),{})).rejects.toMatchObject({httpStatus:404});
 await expect(tos('POST',path+'/'+assignment.id+'/complete',{expectedVersion:1},'transport-wrong-surface')).rejects.toMatchObject({httpStatus:404});
 const readInput={centerId,surface:'TOS' as const};
 const boInput={centerId,surface:'BO' as const};
 expect(await selfRead.listCatalog({centerId})).toMatchObject({items:[{id:missionId,plsValue:60}],nextCursor:null});
 const own=await selfRead.listAssignments(readInput);
 expect(own).toMatchObject({items:[{id:assignment.id,plsValueSnapshot:60,status:'ASSIGNED',cancelWindowOpen:true}],nextCursor:null});
 expect(own.items[0]).not.toHaveProperty('personId');
 expect(await boRead.listAssignments({...boInput,assignmentId:assignment.id})).toMatchObject({items:[{id:assignment.id,staffDisplayLabel:'Synthetic Training Staff'}]});
 expect(await boRead.listAssignments({...boInput,afterId:assignment.id,limit:1})).toMatchObject({items:[],nextCursor:null});
 expect(await boRead.listAssignments({...boInput,assignmentId:createCanonicalId<'staff_mission_assignment'>()})).toMatchObject({items:[]});
 await expect(selfRead.listAssignments(boInput)).rejects.toThrow();
 await expect(boRead.listAssignments(readInput)).rejects.toThrow();
 await expect(boRead.listAssignments({...boInput,centerId:createCanonicalId<'center'>()})).rejects.toThrow();
 expect(await registration.register(ctx,input)).toEqual(assignment);
 await db.prepare('UPDATE learning_missions SET pls_value=90,version=4 WHERE id=?').bind(missionId).run();
 expect(await selfRead.listCatalog({centerId})).toMatchObject({items:[{id:missionId,plsValue:90,version:4}]});
 expect(await selfRead.listAssignments(readInput)).toMatchObject({items:[{id:assignment.id,plsValueSnapshot:60}]});
 const command={centerId,assignmentId:assignment.id,source:'BO' as const,action:'COMPLETE' as const,expectedVersion:1,idempotencyKey:'migrated-training-complete'};
 await expect(selfLifecycle.execute(ctx,command)).rejects.toThrow();
 if(personMode)expect(await boParent('POST',path+'/'+assignment.id+'/complete',{expectedVersion:1},command.idempotencyKey)).toMatchObject({status:200,body:{data:{version:2,statusAfter:'COMPLETED'}}});
 const completed=await lifecycle.execute(managerCtx,command);
 expect(await lifecycle.execute(managerCtx,command)).toEqual(completed);
 expect(await boRequest('POST',path+'/'+assignment.id+'/complete',{expectedVersion:1},command.idempotencyKey)).toMatchObject({status:200,body:{data:completed}});
 expect(await boRead.listAssignments(boInput)).toMatchObject({items:[{id:assignment.id,status:'COMPLETED',version:2,cancelWindowOpen:false}]});
 const balance=()=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').bind(personId).first();
 expect(await balance()).toMatchObject({balance:60});
 // Historical unfenced synthetic debt proof only; clean PERSON activation never creates retired Quick Choice commerce.
 if(!personMode)await db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)').bind(createCanonicalId<'person_pls_event'>(),personId,centerId,manager,'QUICK_CHOICE',createCanonicalId(),-60,null,at).run();
 const reopen={...command,action:'REOPEN' as const,expectedVersion:2,reason:'Correct Training evidence',idempotencyKey:'migrated-training-reopen'};
 if(personMode)expect(await boParent('POST',path+'/'+assignment.id+'/reopen',{expectedVersion:2,reason:reopen.reason},reopen.idempotencyKey)).toMatchObject({status:200,body:{data:{version:3,statusAfter:'ASSIGNED'}}});
 const reversed=await lifecycle.execute(managerCtx,reopen);
 expect(await lifecycle.execute(managerCtx,reopen)).toEqual(reversed);
 expect(await boRequest('POST',path+'/'+assignment.id+'/reopen',{expectedVersion:2,reason:reopen.reason},reopen.idempotencyKey)).toMatchObject({status:200,body:{data:reversed}});
 expect(await selfRead.listAssignments(readInput)).toMatchObject({items:[{id:assignment.id,status:'ASSIGNED',version:3,cancelWindowOpen:false}]});
 await db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id IN (?,?)").bind(selfView,managerView).run();
 await expect(selfRead.listCatalog({centerId})).rejects.toThrow();
 await expect(selfRead.listAssignments(readInput)).rejects.toThrow();
 await expect(boRead.listAssignments(boInput)).rejects.toThrow();
 expect(await balance()).toMatchObject({balance:personMode?0:-60});
 await expect(tos('GET',catalog,{})).rejects.toMatchObject({httpStatus:403});
 if(personMode)expect((await parent('GET',catalog,{})).status).toBe(403);
 await expect(boRequest('GET',path,{})).rejects.toMatchObject({httpStatus:403});
 if(personMode)expect((await boParent('GET',path,{})).status).toBe(403);
 expect(await boRequest('POST',path+'/'+assignment.id+'/complete',{expectedVersion:3},'migrated-training-repeat-complete')).toMatchObject({status:200,body:{data:{version:4,statusAfter:'COMPLETED'}}});
 expect(await boRequest('POST',path+'/'+assignment.id+'/reopen',{expectedVersion:4,reason:reopen.reason},'migrated-training-repeat-reopen')).toMatchObject({status:200,body:{data:{version:5,statusAfter:'ASSIGNED'}}});
 await expect(tos('POST',path+'/'+assignment.id+'/cancel',{expectedVersion:5},'transport-cancel-reopened')).rejects.toMatchObject({httpStatus:409});
 const zeroMission=createCanonicalId<'learning_mission'>();
 await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,category,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,'TRAINZERO','Training Zero',1,'ACTIVE','Staff Training',0,?,?,?,?,1)").bind(zeroMission,at,at,actor,actor).run();
 const zeroRegistration=await (personMode?parent:tos)('POST',path,{missionId:zeroMission},'transport-register-zero');
 expect(zeroRegistration).toMatchObject({status:200,body:{data:{missionId:zeroMission,plsValueSnapshot:0}}});
 const zero=await db.prepare('SELECT id FROM staff_mission_assignment_candidates WHERE mission_id=? AND staff_member_id=?').bind(zeroMission,staffId).first<{id:string}>();
 expect(zero).not.toBeNull();
 expect(await (personMode?parent:tos)('POST',path+'/'+zero!.id+'/cancel',{expectedVersion:1},'transport-cancel-zero')).toMatchObject({status:200,body:{data:{version:2,statusAfter:'CANCELLED'}}});
 await expect(selfLifecycle.execute(ctx,{...command,source:'TOS',action:'CANCEL',expectedVersion:5,idempotencyKey:'migrated-training-cancel'})).rejects.toThrow('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
 expect(await balance()).toMatchObject({balance:personMode?0:-60});
 expect(await db.prepare(reconciliationSql.replace('$environment','?')).bind('development').first()).toEqual({expected_events:2,unresolved_sources:0,duplicate_events:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0});
 await db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id IN (?,?)").bind(selfAssignment,managerAssignment).run();
 await expect(registration.register(ctx,input)).rejects.toThrow();
 await expect(lifecycle.execute(managerCtx,reopen)).rejects.toThrow();
 await expect(tos('POST',path,{missionId},input.idempotencyKey)).rejects.toMatchObject({httpStatus:403});
 await expect(boRequest('POST',path+'/'+assignment.id+'/reopen',{expectedVersion:2,reason:reopen.reason},reopen.idempotencyKey)).rejects.toMatchObject({httpStatus:403});
 if(personMode)expect((await boParent('POST',path+'/'+assignment.id+'/reopen',{expectedVersion:2,reason:reopen.reason},reopen.idempotencyKey)).status).toBe(403);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE source_kind IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')").first()).toMatchObject({n:2});
}
