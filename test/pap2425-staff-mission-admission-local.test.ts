/// <reference types="vite/client" />
import {env} from 'cloudflare:test';
import {expect,it} from 'vitest';
import assignmentSql from '../ops/pap2425-staff-mission-persistence-candidate.sql?raw';
import ledgerSql from '../ops/pap2029-person-pls-contract-candidate.sql?raw';
import reconciliationSql from '../ops/pap2425-staff-training-pls-reconciliation-candidate.sql?raw';
import {createRequestContext} from '../src/app/request-context';
import {createStaffMissionAdmissionCandidate} from '../src/app/staff-mission-admission-candidate';
import {createStaffMissionReadCandidate} from '../src/app/staff-mission-read-candidate';
import {StaffMissionRegistrationCandidate} from '../src/modules/learning-mission/application/staff-mission-registration-candidate';
import {StaffMissionLifecycleCandidate} from '../src/modules/learning-mission/application/staff-mission-lifecycle-candidate';
import {ensurePermissionRegistry} from '../src/modules/access-control/application/permission-registry-sync';
import {ensureInitialCenter} from '../src/modules/center/application/bootstrap';
import {D1CenterRepository} from '../src/modules/center/infrastructure/d1/center-repository';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';

it('migrated local D1: actual admission, audited snapshot award and compensating reversal, fresh replay',async()=>{
 const db=env.DB,at=new Date().toISOString(),clock=()=>new Date(at),base=createRequestContext('development');
 const centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
 const staffId=createCanonicalId<'staff_member'>(),personId=createCanonicalId<'person'>(),actor=createCanonicalId<'access_user'>(),manager=createCanonicalId<'access_user'>();
 const missionId=createCanonicalId<'learning_mission'>(),membershipId=createCanonicalId<'staff_center_membership'>();
 const selfPrincipal:AccessPrincipal={userId:actor,staffMemberId:staffId,externalProvider:'staff_pin',externalSubject:'training-local',email:'training@pino.invalid'};
 const managerPrincipal:AccessPrincipal={userId:manager,staffMemberId:null,externalProvider:'local_password',externalSubject:'training-manager-local',email:'manager@pino.invalid'};
 const ctx={...base,actor:{actorType:'user' as const,actorId:actor,subject:selfPrincipal.externalSubject}};
 const managerCtx={...createRequestContext('development'),actor:{actorType:'user' as const,actorId:manager,subject:managerPrincipal.externalSubject}};
 await ensurePermissionRegistry(db,base);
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
 const input={centerId,missionId,idempotencyKey:'migrated-training-register'};
 await expect(registration.register(ctx,input)).rejects.toThrow();
 await db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','synthetic-training',?,?,?,?)").bind(membershipId,staffId,centerId,at,actor,at,actor).run();
 const assignment=await registration.register(ctx,input);
 expect(assignment).toMatchObject({personId,staffMemberId:staffId,plsValueSnapshot:60,missionVersion:3});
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
 const completed=await lifecycle.execute(managerCtx,command);
 expect(await lifecycle.execute(managerCtx,command)).toEqual(completed);
 expect(await boRead.listAssignments(boInput)).toMatchObject({items:[{id:assignment.id,status:'COMPLETED',version:2,cancelWindowOpen:false}]});
 const balance=()=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').bind(personId).first();
 expect(await balance()).toMatchObject({balance:60});
 await db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)').bind(createCanonicalId<'person_pls_event'>(),personId,centerId,manager,'QUICK_CHOICE',createCanonicalId(),-60,null,at).run();
 const reopen={...command,action:'REOPEN' as const,expectedVersion:2,reason:'Correct Training evidence',idempotencyKey:'migrated-training-reopen'};
 const reversed=await lifecycle.execute(managerCtx,reopen);
 expect(await lifecycle.execute(managerCtx,reopen)).toEqual(reversed);
 expect(await selfRead.listAssignments(readInput)).toMatchObject({items:[{id:assignment.id,status:'ASSIGNED',version:3,cancelWindowOpen:false}]});
 await db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id IN (?,?)").bind(selfView,managerView).run();
 await expect(selfRead.listCatalog({centerId})).rejects.toThrow();
 await expect(selfRead.listAssignments(readInput)).rejects.toThrow();
 await expect(boRead.listAssignments(boInput)).rejects.toThrow();
 expect(await balance()).toMatchObject({balance:-60});
 await lifecycle.execute(managerCtx,{...command,expectedVersion:3,idempotencyKey:'migrated-training-repeat-complete'});
 await lifecycle.execute(managerCtx,{...reopen,expectedVersion:4,idempotencyKey:'migrated-training-repeat-reopen'});
 await expect(selfLifecycle.execute(ctx,{...command,source:'TOS',action:'CANCEL',expectedVersion:5,idempotencyKey:'migrated-training-cancel'})).rejects.toThrow('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
 expect(await balance()).toMatchObject({balance:-60});
 expect(await db.prepare(reconciliationSql.replace('$environment','?')).bind('development').first()).toEqual({expected_events:2,unresolved_sources:0,duplicate_events:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0});
 await db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id IN (?,?)").bind(selfAssignment,managerAssignment).run();
 await expect(registration.register(ctx,input)).rejects.toThrow();
 await expect(lifecycle.execute(managerCtx,reopen)).rejects.toThrow();
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE source_kind IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL')").first()).toMatchObject({n:2});
},30000);
