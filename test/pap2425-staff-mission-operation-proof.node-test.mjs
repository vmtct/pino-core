import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequestContext} from '../src/app/request-context.ts';
import {getPermissionDefinition} from '../src/modules/access-control/domain/permission-registry.ts';
import {prepareStaffMissionOperationProof} from '../src/modules/access-control/application/staff-mission-operation-proof.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const user=id(1),staff=id(2),center=id(3),foreign=id(4),role=id(5),now='2020-01-01T00:00:00.000Z';
const principal={userId:user,staffMemberId:staff,externalProvider:'local_password',externalSubject:'fixture',email:'fixture@example.invalid'};
const ctx={...createRequestContext('development'),actor:{actorType:'user',actorId:user,subject:'fixture'}};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../migrations/0009_tos_access_control.sql',import.meta.url),'utf8'));
 sql.exec('CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE effects(id TEXT PRIMARY KEY)');
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(center,'active');sql.prepare('INSERT INTO centers VALUES(?,?)').run(foreign,'active');
 sql.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(user,staff,now,now);
 sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'fixture','Fixture','custom','active',?,?)").run(role,now,now);
 let sequence=10;
 const permission=key=>{const p=getPermissionDefinition(key);assert.ok(p);const pid=id(sequence++);
 sql.prepare('INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(pid,key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,now,now);
 sql.prepare('INSERT INTO access_role_permissions VALUES(?,?,?)').run(role,pid,now);return pid;};
 const assign=(scope='CENTER',cid=center,until=null)=>{const aid=id(sequence++);sql.prepare('INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,created_at) VALUES(?,?,?,?,?,?,?,?)').run(aid,user,role,scope,scope==='GLOBAL'?null:cid,now,until,now);return aid;};
 class Stmt{constructor(q,args=[]){this.q=q;this.args=args;}bind(...args){return new Stmt(this.q,args);}first(){return Promise.resolve(sql.prepare(this.q).get(...this.args)??null);}all(){return Promise.resolve({results:sql.prepare(this.q).all(...this.args)});}run(){return sql.prepare(this.q).get(...this.args);}}
 const db={prepare:q=>new Stmt(q)};
 const proof=(operation,opts={},p=principal,c=ctx)=>prepareStaffMissionOperationProof(db,c,p,{operation,centerId:center,targetStaffMemberId:staff,...opts});
 return {sql,permission,assign,proof};
}
test('self operation requires exact explicit permission, same Staff, matching Center or GLOBAL',async()=>{
 const x=fixture();try{x.permission('student.mission_assignment.execute');x.permission('workforce.training.progress_self');x.assign();
 await assert.rejects(()=>x.proof('REGISTER_SELF'));
 const pid=x.permission('staff.mission_assignment.register_self');const p=await x.proof('REGISTER_SELF');assert.equal(p.assertion.run().guard_ok,1);
 await assert.rejects(()=>x.proof('CANCEL_SELF'));await assert.rejects(()=>x.proof('REGISTER_SELF',{centerId:foreign}));
 await assert.rejects(()=>x.proof('REGISTER_SELF',{targetStaffMemberId:id(99)}));
 x.assign('GLOBAL');assert.equal((await x.proof('REGISTER_SELF',{centerId:foreign})).assertion.run().guard_ok,1);
 x.sql.prepare("UPDATE access_permissions SET allowed_scopes_json='[]' WHERE id=?").run(pid);assert.throws(()=>p.assertion.run());await assert.rejects(()=>x.proof('REGISTER_SELF'));
 }finally{x.sql.close();}
});
test('BO explicit CENTER-only operation and distinct BO access; no alias or support',async()=>{
 const x=fixture();try{x.permission('staff.mission_assignment.complete');x.assign('GLOBAL');await assert.rejects(()=>x.proof('COMPLETE'));
 x.assign();await assert.rejects(()=>x.proof('COMPLETE'));x.permission('team.bo.access');
 const p=await x.proof('COMPLETE',{targetStaffMemberId:id(99)});assert.equal(p.assertion.run().guard_ok,1);
 await assert.rejects(()=>x.proof('REOPEN'));await assert.rejects(()=>x.proof('COMPLETE',{centerId:foreign}));
 await assert.rejects(()=>x.proof('COMPLETE',{}, {...principal,externalProvider:'support'}));
 await assert.rejects(()=>x.proof('COMPLETE',{},principal,{...ctx,actor:{...ctx.actor,subject:'different'}}));
 }finally{x.sql.close();}
});
test('revoked, expired, archived, inactive, rebound or foreign grant fails atomic guard',async()=>{
 for(const mutate of [
 (x,a)=>x.sql.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").run(a),
 (x,a)=>x.sql.prepare("UPDATE access_role_assignments SET effective_until='2021-01-01T00:00:00.000Z' WHERE id=?").run(a),
 x=>x.sql.exec("UPDATE access_roles SET status='archived'"),
 x=>x.sql.exec("UPDATE access_users SET status='suspended'"),
 x=>x.sql.exec("UPDATE access_users SET staff_member_id=NULL"),
 x=>x.sql.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(center)]){
 const x=fixture();try{x.permission('staff.mission_assignment.cancel_self');const a=x.assign();const p=await x.proof('CANCEL_SELF');mutate(x,a);
 x.sql.exec('BEGIN');try{x.sql.exec("INSERT INTO effects VALUES('unexpected')");p.assertion.run();assert.fail('guard passed');}
 catch(e){x.sql.exec('ROLLBACK');assert.match(String(e),/malformed JSON/);}
 assert.equal(x.sql.prepare('SELECT COUNT(*) n FROM effects').get().n,0);await assert.rejects(()=>x.proof('CANCEL_SELF'));
 }finally{x.sql.close();}
 }
});
