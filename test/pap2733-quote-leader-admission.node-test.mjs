import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {QuoteLeaderAdmission,QUOTE_TOS_DRAFT_PERMISSIONS,quoteLeaderWriteFence} from '../src/modules/workforce/application/quote-leader-admission.ts';
import {QuoteRecipientAdmission,quoteRecipientWriteFence} from '../src/modules/identity/application/quote-recipient-admission.ts';
import {QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE} from '../src/modules/access-control/application/quote-draft-commit-fence.ts';
const id=n=>('01800000-0000-7000-8000-'+String(n).padStart(12,'0'));
const schema=`CREATE TABLE access_users(id TEXT,staff_member_id TEXT,status TEXT);
CREATE TABLE workforce_staff_members(id TEXT,status TEXT);
CREATE TABLE workforce_timekeeping_sessions(id TEXT,staff_member_id TEXT,center_id TEXT,assignment_id TEXT,work_date TEXT,status TEXT);
CREATE TABLE centers(id TEXT,status TEXT);
CREATE TABLE workforce_shift_assignments(id TEXT,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT);
CREATE TABLE workforce_shift_leader_responsibilities(id TEXT,shift_assignment_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT);`;
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(schema);
 const exec=(q,...args)=>sql.prepare(q).run(...args);
 const date='2026-12-28',calls=[];
 for(const offset of [0,20]){
  const x=n=>id(n+offset);
  exec('INSERT INTO access_users VALUES(?,?,?)',x(1),x(2),'active');
  exec('INSERT INTO workforce_staff_members VALUES(?,?)',x(2),'active');
  exec('INSERT INTO centers VALUES(?,?)',x(3),'active');
  exec('INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,?)',x(4),x(2),x(3),x(5),date,'OPEN');
  exec('INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,?)',x(5),x(2),x(3),date,x(7),'ACTIVE');
  exec('INSERT INTO workforce_shift_leader_responsibilities VALUES(?,?,?,?,?,?)',x(6),x(5),x(3),date,x(7),'ACTIVE');
 }
 const db={prepare:q=>({bind:(...args)=>({all:async()=>({results:sql.prepare(q).all(...args)})})})};
 const access={validatePrincipal:async p=>p,authorize:async(p,key,res)=>{calls.push(['action',key,res]);},authorizeSurface:async(p,s,res,proof)=>{calls.push(['surface',s,res,proof]);}};
 const principal=(offset=0)=>({userId:id(1+offset),staffMemberId:id(2+offset),externalProvider:'local_password',externalSubject:'fixture',email:'fixture@example.test'});
 return {sql,exec,db,access,calls,principal,service:new QuoteLeaderAdmission(db,access),close:()=>sql.close()};
}
test('same native leadership relationship in two synthetic Centers for all draft actions',async()=>{const f=fixture();try{for(const off of [0,20])for(const a of Object.keys(QUOTE_TOS_DRAFT_PERMISSIONS)){const p=f.principal(off),s=await f.service.require(p,a,id(3+off));assert.equal(s.centerId,id(3+off));assert.equal(s.sessionId,id(4+off));assert.equal(s.action,a);assert.equal(f.calls.at(-2)[1],QUOTE_TOS_DRAFT_PERMISSIONS[a]);assert.equal(f.calls.at(-1)[1],'TOS');assert(Object.isFrozen(s))}}finally{f.close()}});
for(const [name,q,...args] of [
 ['user suspended',"UPDATE access_users SET status='suspended' WHERE id=?",id(1)],
 ['staff disabled',"UPDATE workforce_staff_members SET status='inactive' WHERE id=?",id(2)],
 ['center inactive',"UPDATE centers SET status='inactive' WHERE id=?",id(3)],
 ['checkout',"UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4)],
 ['assignment canceled',"UPDATE workforce_shift_assignments SET status='CANCELLED' WHERE id=?",id(5)],
 ['responsibility canceled',"UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED' WHERE id=?",id(6)],
 ['missing assignment',"UPDATE workforce_timekeeping_sessions SET assignment_id=NULL WHERE id=?",id(4)],
 ['wrong date',"UPDATE workforce_shift_leader_responsibilities SET work_date='2026-12-27' WHERE id=?",id(6)],
 ['wrong template',"UPDATE workforce_shift_leader_responsibilities SET shift_template_id=? WHERE id=?",id(30),id(6)],
 ['wrong assigned staff',"UPDATE workforce_shift_assignments SET staff_member_id=? WHERE id=?",id(22),id(5)],
 ['wrong assignment center',"UPDATE workforce_shift_assignments SET center_id=? WHERE id=?",id(23),id(5)],
 ['wrong responsibility center',"UPDATE workforce_shift_leader_responsibilities SET center_id=? WHERE id=?",id(23),id(6)],
 ['wrong user binding',"UPDATE access_users SET staff_member_id=? WHERE id=?",id(22),id(1)],
 ['ambiguous active leaders',"INSERT INTO workforce_shift_leader_responsibilities VALUES(?,?,?,?,?,?)",id(8),id(5),id(3),'2026-12-28',id(7),'ACTIVE']
])test(name,async()=>{const f=fixture();try{f.exec(q,...args);await assert.rejects(f.service.require(f.principal(),'create',id(3)),e=>e.httpStatus===403)}finally{f.close()}});
for(const a of ['issue','send','revoke','archive','unknown','__proto__'])test('lifecycle held: '+a,async()=>{const f=fixture();try{await assert.rejects(f.service.require(f.principal(),a,id(3)),e=>e.httpStatus===403);assert.deepEqual(f.calls,[])}finally{f.close()}});
test('cross-center and unauthenticated staff denied',async()=>{const f=fixture();try{await assert.rejects(f.service.require(f.principal(),'list',id(23)),e=>e.httpStatus===403);await assert.rejects(f.service.require({...f.principal(),staffMemberId:null},'list',id(3)),e=>e.httpStatus===403);await assert.rejects(f.service.require(f.principal(),'list','fake'),e=>e.httpStatus===403)}finally{f.close()}});
test('explicit quote permission denial is not overridden by valid shift',async()=>{const f=fixture();try{const s=new QuoteLeaderAdmission(f.db,{...f.access,authorize:async()=>{throw Error('permission denied')}});await assert.rejects(s.require(f.principal(),'create',id(3)),/permission denied/)}finally{f.close()}});
test('surface denial is not overridden by valid shift',async()=>{const f=fixture();try{const s=new QuoteLeaderAdmission(f.db,{...f.access,authorizeSurface:async()=>{throw Error('surface denied')}});await assert.rejects(s.require(f.principal(),'read',id(3)),/surface denied/)}finally{f.close()}});
test('leadership cancellation during asynchronous check fails closed',async()=>{const f=fixture();try{const s=new QuoteLeaderAdmission(f.db,{...f.access,authorizeSurface:async()=>{f.exec("UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED' WHERE id=?",id(6))}});await assert.rejects(s.require(f.principal(),'read',id(3)),e=>e.httpStatus===403)}finally{f.close()}});
test('checkout after earlier successful read requires fresh denial',async()=>{const f=fixture();try{await f.service.require(f.principal(),'list',id(3));f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4));await assert.rejects(f.service.require(f.principal(),'update',id(3)),e=>e.httpStatus===403)}finally{f.close()}});

test('same-statement workforce fence commits exactly one draft only during the verified shift',async()=>{
 const f=fixture();try{
  f.sql.exec('CREATE TABLE synthetic_quote_intent(id TEXT PRIMARY KEY, center_id TEXT NOT NULL)');
  const scope=await f.service.require(f.principal(),'create',id(3)), fence=quoteLeaderWriteFence(scope);
  const write=key=>f.exec('INSERT INTO synthetic_quote_intent SELECT ?,? WHERE '+fence.sql,key,scope.centerId,...fence.bindings).changes;
  assert.equal(write('valid'),1);
  f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4));
  assert.equal(write('checkout'),0);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM synthetic_quote_intent').get().n,1);
 }finally{f.close()}
});
for(const [label,change] of [
 ['reassigned session',f=>{f.exec("UPDATE workforce_timekeeping_sessions SET id=? WHERE id=?",id(9),id(4))}],
 ['duplicate leadership',f=>{f.exec('INSERT INTO workforce_shift_leader_responsibilities VALUES(?,?,?,?,?,?)',id(8),id(5),id(3),'2026-12-28',id(7),'ACTIVE')}],
 ['disabled actor',f=>{f.exec("UPDATE access_users SET status='suspended' WHERE id=?",id(1))}],
 ['canceled duty',f=>{f.exec("UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED' WHERE id=?",id(6))}]
])test('atomic workforce write denies '+label,async()=>{
 const f=fixture();try{
  const scope=await f.service.require(f.principal(),'update',id(3)),fence=quoteLeaderWriteFence(scope);
  f.sql.exec('CREATE TABLE synthetic_quote_intent(id TEXT PRIMARY KEY)');
  change(f);assert.equal(f.exec('INSERT INTO synthetic_quote_intent SELECT ? WHERE '+fence.sql,'draft',...fence.bindings).changes,0);
 }finally{f.close()}
});
test('read admission cannot be converted to a write fence',async()=>{const f=fixture();try{const s=await f.service.require(f.principal(),'read',id(3));assert.throws(()=>quoteLeaderWriteFence(s),e=>e.httpStatus===403)}finally{f.close()}});

test('one synthetic quote write composes current action ACL, exact active leadership and recipient relation',async()=>{
 const f=fixture();try{
  f.sql.exec([
   'CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);',
   'CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);CREATE TABLE access_permissions(id TEXT,permission_key TEXT);',
   'CREATE TABLE parent_user_identity_view(id TEXT,status TEXT);CREATE TABLE parent_center_affiliations(parent_user_id TEXT,center_id TEXT,status TEXT);',
   'CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);CREATE TABLE student_profiles(id TEXT,status TEXT);CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);',
   'CREATE TABLE subscriptions(id TEXT,student_profile_id TEXT,lifecycle TEXT);CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);CREATE TABLE running_classes(id TEXT,center_id TEXT);',
   'CREATE TABLE synthetic_quote_intents(id TEXT PRIMARY KEY,center_id TEXT NOT NULL);'
  ].join(''));
  f.exec("INSERT INTO access_permissions VALUES('quote','quote.operator.draft.manage')");
  f.exec("INSERT INTO access_roles VALUES('pa','pa','system','active')");
  f.exec("INSERT INTO access_role_permissions VALUES('pa','quote')");
  const clock=()=>new Date('2026-12-29T00:00:00.000Z');
  const commands=[];
  for(const o of [0,20]){
   const actor=f.principal(o),c=id(3+o),parent=id(11+o),learner=id(12+o);
   f.exec("INSERT INTO access_role_assignments VALUES(?,'pa','CENTER',?,'active','2000-01-01T00:00:00.000Z',NULL)",actor.userId,c);
   f.exec("INSERT INTO parent_user_identity_view VALUES(?,'ACTIVE')",parent);
   f.exec("INSERT INTO student_profiles VALUES(?,'ACTIVE')",learner);
   f.exec("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE','2000-01-01T00:00:00.000Z',NULL)",parent,learner);
   f.exec('INSERT INTO student_center_affiliations VALUES(?,?)',learner,c);
   const scope=await f.service.require(actor,'create',c), wf=quoteLeaderWriteFence(scope);
   const recipientDb={prepare:q=>({bind:(...args)=>({first:async()=>f.sql.prepare(q).get(...args)??null})})};
   const recipient=await new QuoteRecipientAdmission(recipientDb,f.service,clock).resolve(actor,c,{mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:parent,learnerId:learner});
   const rf=quoteRecipientWriteFence(recipient,c,clock());
   commands.push(key=>f.exec('INSERT INTO synthetic_quote_intents SELECT ?,? WHERE '+QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE+' AND '+wf.sql+' AND '+rf.sql,key,c,actor.userId,c,...wf.bindings,...rf.bindings).changes);
  }
  assert.equal(commands[0]('valid-a'),1);assert.equal(commands[1]('valid-b'),1);
  f.exec("UPDATE access_role_assignments SET status='revoked' WHERE user_id=?",id(1));
  assert.equal(commands[0]('revoked'),0);assert.equal(commands[1]('disjoint'),1);
  f.exec("UPDATE access_role_assignments SET status='active' WHERE user_id=?",id(1));
  f.exec("UPDATE guardian_relationships SET status='INACTIVE' WHERE parent_user_id=?",id(11));
  assert.equal(commands[0]('guardian-revoked'),0);
  f.exec("UPDATE guardian_relationships SET status='ACTIVE' WHERE parent_user_id=?",id(11));
  f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4));
  assert.equal(commands[0]('checkout'),0);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM synthetic_quote_intents').get().n,3);
 }finally{f.close()}
});
