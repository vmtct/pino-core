import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const id=n=>'019abf00-1111-7000-8000-'+String(n).padStart(12,'0');
const at='2026-11-29T07:50:00.000Z',end='2026-11-29T08:05:00.000Z',originEnd='2026-11-29T09:00:00.000Z';
const hash=n=>n.toString(16).padStart(64,'0');
const path=new URL('../migrations/',import.meta.url);
function setup(){
  const db=new DatabaseSync(':memory:');
  for(const f of readdirSync(path).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort())db.exec(readFileSync(new URL(f,path),'utf8'));
  db.exec(readFileSync(new URL('./pap2455-person-view-origin-binding-candidate.sql',import.meta.url),'utf8'));
  db.exec('PRAGMA foreign_keys=ON');
  for(const n of [1,2]){
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id(n),at,at);
    db.prepare("INSERT INTO access_staff_password_credentials(user_id,login_identifier,password_hash,password_salt,iterations,configured_at,updated_at) VALUES(?,?,?,?,100000,?,?)").run(id(n),'synthetic-'+n+'@pino.invalid','a'.repeat(43),'b'.repeat(22),at,at);
  }
  db.prepare('INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)').run(id(3),at,at);
  session(db,11,1);session(db,12,2);session(db,13,1,'PIN');session(db,14,1,'PASSWORD','2026-11-29T08:00:00.000Z');
  return db;
}
function session(db,n,actor,kind='PASSWORD',expiry=originEnd){
  db.prepare("INSERT INTO access_staff_sessions(id,user_id,token_hash,authentication_method,issued_at,expires_at,last_used_at,created_at) VALUES(?,?,?,?,?,?,?,?)").run(id(n),id(actor),hash(n),kind,at,expiry,at,at);
}
function issue(db,n){
  const proof='staff-password-verification:'+id(n+100);
  db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'ACCESS_STAFF_PASSWORD_REVERIFIED','access_user',?,'succeeded','development',?)").run(id(n+100),at,id(n+200),id(1),id(1),JSON.stringify({proofRef:proof,verifiedAt:at}));
  db.prepare("INSERT INTO access_person_view_sessions(id,actor_user_id,target_person_id,target_actor_id,target_actor_kind,surface,program,read_kind,read_person_id,reason,step_up_ref,launch_digest,issued_at,expires_at,state,version,transition_at,audit_id,request_id,environment) VALUES(?,?,?,?,'GUEST','PINER','MYTIME','PINER_PRIVATE_PORTFOLIO',?,'Synthetic origin binding',?,?,?,?,'PENDING_LAUNCH',1,?,?,?,'development')").run(id(n),id(1),id(3),id(4),id(3),proof,hash(n),at,end,at,id(n+300),id(n+400));
}
function bind(db,n,origin=11,opts={}){
  db.prepare((opts.replace?'INSERT OR REPLACE':'INSERT')+' INTO access_person_view_origin_bindings(support_session_id,origin_session_id,actor_user_id,origin_expires_at,bound_at,environment) VALUES(?,?,?,?,?,?)').run(id(n),id(origin),id(opts.actor??1),opts.expiry??originEnd,opts.at??at,opts.env??'development');
}
function live(db,n,now=at){
  return db.prepare('SELECT support_session_id,origin_session_id,actor_user_id FROM access_person_view_current_origin_bindings WHERE support_session_id=? AND environment=? AND bound_at<=? AND support_expires_at>? AND origin_expires_at>?').get(id(n),'development',now,now,now);
}
test('exact durable origin binding, immutable identity, logout and replacement fail closed',()=>{
  const db=setup();try{
    issue(db,20);
    assert.equal(live(db,20),undefined);
    for(const [origin,opts] of [[12,{}],[13,{}],[14,{expiry:'2026-11-29T08:00:00.000Z'}],[11,{actor:2}],[11,{env:'staging'}],[11,{expiry:end}],[11,{at:'2026-11-29T07:50:01.000Z'}]])assert.throws(()=>bind(db,20,origin,opts),/PERSON_VIEW_ORIGIN_BINDING_DENIED/);
    bind(db,20);assert.equal(live(db,20).origin_session_id,id(11));
    assert.equal(live(db,20,end),undefined);
    assert.throws(()=>bind(db,20,11,{replace:true}),/PERSON_VIEW_ORIGIN_ALREADY_BOUND/);
    assert.throws(()=>db.prepare('UPDATE access_person_view_origin_bindings SET origin_session_id=? WHERE support_session_id=?').run(id(12),id(20)),/PERSON_VIEW_ORIGIN_IMMUTABLE/);
    assert.throws(()=>db.prepare('DELETE FROM access_person_view_origin_bindings WHERE support_session_id=?').run(id(20)),/PERSON_VIEW_ORIGIN_IMMUTABLE/);
    db.prepare('UPDATE access_staff_password_credentials SET password_change_required=1,version=version+1 WHERE user_id=?').run(id(1));
    assert.equal(live(db,20),undefined);
    db.prepare('UPDATE access_staff_password_credentials SET password_change_required=0,version=version+1 WHERE user_id=?').run(id(1));
    db.prepare("UPDATE access_staff_sessions SET revoked_at=?,revocation_reason='Synthetic logout',version=version+1 WHERE id=?").run(at,id(11));
    session(db,15,1);
    assert.equal(live(db,20),undefined);
    assert.throws(()=>bind(db,20,15,{replace:true}),/PERSON_VIEW_ORIGIN_ALREADY_BOUND/);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{db.close();}
});
test('failed binding rolls back support row and issue audit in same transaction',()=>{
  const db=setup();try{
    db.exec('BEGIN');
    try{issue(db,30);bind(db,30,12);db.exec('COMMIT');assert.fail('foreign actor admitted');}
    catch(e){db.exec('ROLLBACK');assert.match(String(e),/PERSON_VIEW_ORIGIN_BINDING_DENIED/);}
    assert.equal(db.prepare('SELECT count(*) n FROM access_person_view_sessions WHERE id=?').get(id(30)).n,0);
    assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE subject_type='person_view_session' AND subject_id=?").get(id(30)).n,0);
    db.exec('BEGIN');issue(db,30);bind(db,30);db.exec('COMMIT');
    assert.equal(live(db,30).actor_user_id,id(1));
    assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE subject_type='person_view_session' AND subject_id=?").get(id(30)).n,1);
  }finally{db.close();}
});
