// PAP-2448 synthetic SQLite rehearsal on the actual numbered Core schema; never a live DB.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const id=n=>'019abf00-1111-7000-8000-'+String(n).padStart(12,'0');
const now='2026-11-29T03:00:00.000Z', launchAt='2026-11-29T03:00:01.000Z', expiry='2026-11-29T03:15:00.000Z';
const migrations=new URL('../migrations/',import.meta.url);
const schema=readFileSync(new URL('./pap2448-person-view-session-candidate.sql',import.meta.url),'utf8');
const hash=n=>n.toString(16).padStart(64,'0');
const ref=n=>'staff-password-verification:'+id(n);
function setup(){
  const db=new DatabaseSync(':memory:');
  for(const f of readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort())db.exec(readFileSync(new URL(f,migrations),'utf8'));
  db.exec('PRAGMA foreign_keys=ON');
  for(const n of [1,2])db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id(n),now,now);
  for(const n of [3,4])db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(id(n),now,now);
  db.exec(schema);
  return db;
}
function step(db,n,actor=1,at=now){
  db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'ACCESS_STAFF_PASSWORD_REVERIFIED','access_user',?,'succeeded','development',?)").run(id(n),at,id(n+100),id(actor),id(actor),JSON.stringify({proofRef:ref(n),verifiedAt:at}));
}
function issue(db,n,opts={}){
  db.prepare((opts.replace?"INSERT OR REPLACE":"INSERT")+" INTO access_person_view_sessions(id,actor_user_id,target_person_id,target_actor_id,target_actor_kind,target_access_user_id,surface,center_id,program,student_id,read_kind,read_person_id,reason,step_up_ref,launch_digest,issued_at,expires_at,state,version,transition_at,audit_id,request_id,environment) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PENDING_LAUNCH',1,?,?,?,'development')").run(id(n),id(opts.actor??1),id(3),id(5),opts.kind??'GUEST',opts.subject??null,opts.surface??'PINER',null,Object.hasOwn(opts,'program')?opts.program:'MYTIME',null,opts.readKind??'PINER_PRIVATE_PORTFOLIO',id(opts.readPerson??3),'Synthetic support',ref(opts.proof??10),opts.digest??hash(n),now,opts.expiry??expiry,now,id(opts.audit??n+200),id(n+300));
}
function activate(db,n,opts={}){
  const at=opts.at??launchAt;
  return db.prepare((opts.replace?"UPDATE OR REPLACE":"UPDATE")+" access_person_view_sessions SET state='ACTIVE',version=version+1,activated_at=?,transition_at=?,session_digest=?,audit_id=?,request_id=? WHERE id=? AND actor_user_id=? AND state='PENDING_LAUNCH' AND version=? AND launch_digest=? AND expires_at>?").run(at,at,hash(n+400),id(opts.audit??n+400),id(n+500),id(n),id(opts.actor??1),opts.version??1,opts.digest??hash(n),at).changes;
}
function revoke(db,n,at=expiry){
  return db.prepare("UPDATE access_person_view_sessions SET state='REVOKED',version=version+1,revoked_at=?,transition_at=?,audit_id=?,request_id=? WHERE id=? AND actor_user_id=? AND state IN ('PENDING_LAUNCH','ACTIVE')").run(at,at,id(n+600),id(n+700),id(n),id(1)).changes;
}
const count=(db,n)=>db.prepare("SELECT count(*) n FROM audit_events WHERE subject_type='person_view_session' AND subject_id=?").get(id(n)).n;
test('exact fresh step-up, one-use activation, revoke and audit without secrets',()=>{
  const db=setup();try{
    step(db,10); issue(db,20);
    assert.equal(count(db,20),1);
    assert.equal(activate(db,20,{digest:hash(99)}),0);
    assert.equal(activate(db,20,{actor:2}),0);
    assert.equal(activate(db,20,{version:2}),0);
    assert.equal(activate(db,20),1);
    assert.equal(activate(db,20),0);
    assert.equal(revoke(db,20),1);assert.equal(revoke(db,20),0);
    const row=db.prepare('SELECT state,version,expires_at FROM access_person_view_sessions WHERE id=?').get(id(20));
    assert.equal(row.state,'REVOKED');assert.equal(row.version,3);assert.equal(row.expires_at,expiry);
    const events=db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_type='person_view_session' AND subject_id=? ORDER BY occurred_at").all(id(20));
    assert.deepEqual(events.map(e=>e.action),['PERSON_VIEW_ISSUED','PERSON_VIEW_ACTIVATED','PERSON_VIEW_REVOKED']);
    for(const e of events){assert.ok(!e.payload_json.includes(hash(20)));assert.ok(!e.payload_json.includes('Synthetic support'));}
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close();}
});
test('missing, foreign, stale, future or reused step-up and invalid scope deny',()=>{
  const db=setup();try{
    assert.throws(()=>issue(db,20),/PERSON_VIEW_ISSUE_GUARD/);
    step(db,11,2);step(db,12,1,'2026-11-29T02:58:59.000Z');step(db,13,1,launchAt);
    for(const proof of [11,12,13])assert.throws(()=>issue(db,20,{proof}),/PERSON_VIEW_ISSUE_GUARD/);
    step(db,10);
    for(const opts of [{readPerson:4},{subject:id(1)},{program:'AFTERSCHOOL'},{program:null},{readKind:'TOS_SELF_PROFILE'},{digest:'plaintext'},{expiry:'2026-11-29T03:16:00.000Z'}])assert.throws(()=>issue(db,20,opts),/constraint|guard/i,JSON.stringify(opts));
    issue(db,20);assert.throws(()=>issue(db,21),/UNIQUE/);
    step(db,14);assert.throws(()=>issue(db,21,{proof:14,digest:hash(20)}),/UNIQUE/);
    assert.equal(count(db,21),0);
    step(db,15);
    assert.throws(()=>issue(db,20,{proof:15,digest:hash(999),replace:true}),/UNIQUE/);
    assert.equal(db.prepare('SELECT step_up_ref FROM access_person_view_sessions WHERE id=?').get(id(20)).step_up_ref,ref(10));
  }finally{db.close();}
});
test('expiry, immutable scope and revoke-before-launch',()=>{
  const db=setup();try{
    step(db,10); issue(db,20);
    assert.equal(activate(db,20,{at:expiry}),0);
    assert.throws(()=>db.prepare("UPDATE access_person_view_sessions SET target_person_id=?,read_person_id=?,state='REVOKED',version=2,revoked_at=?,transition_at=?,audit_id=?,request_id=? WHERE id=?").run(id(4),id(4),expiry,expiry,id(900),id(901),id(20)),/PERSON_VIEW_TRANSITION_GUARD/);
    assert.equal(db.prepare("SELECT target_person_id FROM access_person_view_sessions WHERE id=?").get(id(20)).target_person_id,id(3));
    assert.equal(count(db,20),1);
    assert.throws(()=>db.prepare("DELETE FROM access_person_view_sessions WHERE id=?").run(id(20)),/PERSON_VIEW_DELETE_FORBIDDEN/);
    assert.equal(revoke(db,20),1);assert.equal(activate(db,20),0);assert.equal(count(db,20),2);
  }finally{db.close();}
});
test('audit insertion failure rolls back state and digest consumption atomically',()=>{
  const db=setup();try{
    step(db,10);issue(db,20);
    assert.throws(()=>activate(db,20,{audit:10}),/UNIQUE/);
    assert.throws(()=>activate(db,20,{audit:10,replace:true}),/UNIQUE/);
    db.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='PERSON_VIEW_ACTIVATED' BEGIN SELECT RAISE(ABORT,'SYNTHETIC_AUDIT_FAILURE'); END;");
    assert.throws(()=>activate(db,20),/SYNTHETIC_AUDIT_FAILURE/);
    db.exec("DROP TRIGGER synthetic_audit_failure;");
    const row=db.prepare('SELECT state,version,session_digest FROM access_person_view_sessions WHERE id=?').get(id(20));
    assert.equal(row.state,'PENDING_LAUNCH');assert.equal(row.version,1);assert.equal(row.session_digest,null);assert.equal(count(db,20),1);
    assert.equal(activate(db,20),1);
    step(db,14);assert.throws(()=>issue(db,21,{proof:14,audit:10}),/UNIQUE/);
    assert.equal(db.prepare('SELECT count(*) n FROM access_person_view_sessions WHERE id=?').get(id(21)).n,0);
    assert.equal(count(db,21),0);
    step(db,15);
    assert.throws(()=>issue(db,20,{proof:15,digest:hash(999),replace:true}),/UNIQUE/);
    assert.equal(db.prepare('SELECT step_up_ref FROM access_person_view_sessions WHERE id=?').get(id(20)).step_up_ref,ref(10));
  }finally{db.close();}
});
