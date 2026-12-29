import test from 'node:test';
import {D1QuoteDraftRepository} from '../src/modules/acquisition/persistence/d1-quote-draft-repository.ts';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {QuoteLeaderAdmission,QUOTE_TOS_DRAFT_PERMISSIONS,quoteLeaderWriteFence} from '../src/modules/workforce/application/quote-leader-admission.ts';
import {IapQuoteDraftPolicy} from '../src/integrations/iap-quote-policy/iap-quote-draft-policy.ts';
import {D1IapQuoteIdentityBinding} from '../src/integrations/iap-quote-policy/d1-iap-quote-identity-binding.ts';
import {QuoteRecipientLabelReader,QuoteRecipientAdmission,quoteRecipientWriteFence} from '../src/modules/identity/application/quote-recipient-admission.ts';
import {QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE} from '../src/modules/access-control/application/quote-draft-commit-fence.ts';
// Synthetic executable command contract only; never imported by the serving application.
const candidateSchema=[
 'ALTER TABLE quotes ADD COLUMN center_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN creator_actor_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN creator_session_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN last_actor_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN last_session_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN last_responsibility_id TEXT;',
 'ALTER TABLE quotes ADD COLUMN recipient_json TEXT;',
 'CREATE TRIGGER candidate_scope_immutable BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NEW.center_id OR OLD.creator_actor_id IS NOT NEW.creator_actor_id OR OLD.creator_session_id IS NOT NEW.creator_session_id BEGIN SELECT RAISE(ABORT,\'immutable origin\'); END;',
 'CREATE TRIGGER candidate_scoped_insert BEFORE INSERT ON quotes WHEN NEW.center_id IS NOT NULL AND (NEW.creator_actor_id IS NULL OR NEW.creator_session_id IS NULL OR NEW.last_actor_id IS NOT NEW.creator_actor_id OR NEW.last_session_id IS NOT NEW.creator_session_id OR NEW.last_responsibility_id IS NULL OR NEW.recipient_json IS NULL OR NOT json_valid(NEW.recipient_json) OR NEW.status!=\'draft\' OR NEW.revision!=1 OR NEW.event!=\'CREATE\') BEGIN SELECT RAISE(ABORT,\'invalid scoped create\'); END;',
 'CREATE TRIGGER candidate_scoped_update BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NULL AND (OLD.status!=\'draft\' OR NEW.status!=\'draft\' OR OLD.locked_json IS NOT NULL OR NEW.locked_json IS NOT NULL OR NEW.event!=\'UPDATE\' OR NEW.revision!=OLD.revision+1 OR NEW.draft_version!=OLD.draft_version+1 OR NEW.last_actor_id IS NULL OR NEW.last_session_id IS NULL OR NEW.last_responsibility_id IS NULL OR NEW.recipient_json IS NULL OR NOT json_valid(NEW.recipient_json) OR json_extract(OLD.draft_json,\'$._createIntent.id\') IS NOT json_extract(NEW.draft_json,\'$._createIntent.id\') OR json_extract(OLD.draft_json,\'$._createIntent.fingerprint\') IS NOT json_extract(NEW.draft_json,\'$._createIntent.fingerprint\')) BEGIN SELECT RAISE(ABORT,\'draft only\'); END;',
 'CREATE UNIQUE INDEX candidate_scoped_create_intent ON quotes(json_extract(draft_json,\'$._createIntent.id\')) WHERE center_id IS NOT NULL;',
 'CREATE TABLE candidate_operator_audit(quote_id INTEGER NOT NULL REFERENCES quotes(id),revision INTEGER NOT NULL,center_id TEXT NOT NULL,actor_id TEXT NOT NULL,session_id TEXT NOT NULL,responsibility_id TEXT NOT NULL,event TEXT NOT NULL,PRIMARY KEY(quote_id,revision));',
 'CREATE TRIGGER candidate_audit_create AFTER INSERT ON quotes WHEN NEW.center_id IS NOT NULL BEGIN INSERT INTO candidate_operator_audit VALUES(NEW.id,NEW.revision,NEW.center_id,NEW.last_actor_id,NEW.last_session_id,NEW.last_responsibility_id,NEW.event); END;',
 'CREATE TRIGGER candidate_audit_update AFTER UPDATE ON quotes WHEN NEW.center_id IS NOT NULL BEGIN INSERT INTO candidate_operator_audit VALUES(NEW.id,NEW.revision,NEW.center_id,NEW.last_actor_id,NEW.last_session_id,NEW.last_responsibility_id,NEW.event); END;',
 'CREATE TRIGGER candidate_audit_immutable_update BEFORE UPDATE ON candidate_operator_audit BEGIN SELECT RAISE(ABORT,\'append only\'); END;',
 'CREATE TRIGGER candidate_audit_immutable_delete BEFORE DELETE ON candidate_operator_audit BEGIN SELECT RAISE(ABORT,\'append only\'); END;'
].join('\n');

const fence=(scope,recipient,at)=>{
 const w=quoteLeaderWriteFence(scope),r=quoteRecipientWriteFence(recipient,scope.centerId,at);
 return {sql:QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE+' AND '+w.sql+' AND '+r.sql,bindings:[scope.userId,scope.centerId,...w.bindings,...r.bindings]};
};
const json=(validated)=>{if(!validated||typeof validated!=='object'||Array.isArray(validated)||Object.hasOwn(validated,'_createIntent'))throw new Error('trusted canonical payload required');return JSON.stringify(validated)};
const projection='id,revision,draft_version,status';
const intentId="json_extract(draft_json,'$._createIntent.id')";
const intentFp="json_extract(draft_json,'$._createIntent.fingerprint')";
const unix=at=>Math.floor(at.getTime()/1000);
const actor=s=>[s.userId,s.sessionId,s.responsibilityId];

// The adapter is a trusted canonical IAP policy result, not raw browser input.
// This fixture intentionally does not certify canonical prices or register a route.
function createCandidate(db,scope,recipient,validated,key,at){
 if(scope.action!=='create'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(key))throw new Error('invalid create');
 const g=fence(scope,recipient,at),rec=JSON.stringify(recipient);
 const payload=json(validated),fp=createHash('sha256').update(JSON.stringify([payload,rec])).digest('hex');
 const draft=JSON.stringify({...validated,_createIntent:{id:key,fingerprint:fp}});
 const row=db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event,center_id,creator_actor_id,creator_session_id,last_actor_id,last_session_id,last_responsibility_id,recipient_json) SELECT 'draft',?,?,'CREATE',?,?,?,?,?,?,? WHERE "+g.sql+" AND NOT EXISTS (SELECT 1 FROM quotes WHERE "+intentId+"=?) RETURNING "+projection).get(draft,unix(at),scope.centerId,scope.userId,scope.sessionId,...actor(scope),rec,...g.bindings,key);
 if(row)return {outcome:'created',row};
 // Recovery uses current create admission; never reveals an ID for another actor/Center or a changed payload.
 const recovered=db.prepare("SELECT "+projection+" FROM quotes WHERE "+intentId+"=? AND "+intentFp+"=? AND center_id=? AND creator_actor_id=? AND status='draft' AND "+g.sql).get(key,fp,scope.centerId,scope.userId,...g.bindings);
 return recovered?{outcome:'recovered',row:recovered}:{outcome:'unavailable'};
}
function updateCandidate(db,scope,recipient,validated,id,revision,at){
 if(scope.action!=='update'||!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(revision)||revision<1)throw new Error('invalid update');
 const g=fence(scope,recipient,at);
 const row=db.prepare("UPDATE quotes SET draft_json=json_set(?,'$._createIntent',json_extract(draft_json,'$._createIntent')),draft_version=draft_version+1,revision=revision+1,event='UPDATE',updated_at=?,last_actor_id=?,last_session_id=?,last_responsibility_id=?,recipient_json=? WHERE id=? AND revision=? AND center_id=? AND status='draft' AND locked_json IS NULL AND "+g.sql+" RETURNING "+projection).get(json(validated),unix(at),...actor(scope),JSON.stringify(recipient),id,revision,scope.centerId,...g.bindings);
 return row?{outcome:'updated',row}:{outcome:'unavailable'};
}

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
  const commands=[],admissions=[];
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
   admissions.push({scope,recipient,update:await f.service.require(actor,'update',c)});
   commands.push(key=>f.exec('INSERT INTO synthetic_quote_intents SELECT ?,? WHERE '+QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE+' AND '+wf.sql+' AND '+rf.sql,key,c,actor.userId,c,...wf.bindings,...rf.bindings).changes);
  }
  // Exercise the exact IAP schema with candidate attribution columns, not a second quote table.
  f.sql.exec(readFileSync(new URL('./fixtures/pap2733-quote-continuity/legacy.sql',import.meta.url),'utf8'));
  const legacy=f.sql.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',1,'CREATE') RETURNING id").get();
  f.sql.exec(candidateSchema);
  const a=admissions[0],b=admissions[1], at=clock(), payload={policyFixture:'canonical-adapter-output'};
  const key='a1234567-1234-4234-8234-123456789abc';
  const ckey='b1234567-1234-4234-8234-123456789abc';
  const make=(x,k=key,p=payload)=>createCandidate(f.sql,x.scope,x.recipient,p,k,at);
  const edit=(x,record,revision=1)=>updateCandidate(f.sql,x.update,x.recipient,{policyFixture:'changed'},record,revision,at);
  const result=make(a);
  assert.equal(result.outcome,'created');assert.equal(result.row.id,legacy.id+1);
  assert.deepEqual(make(a),{outcome:'recovered',row:result.row});
  assert.equal(make(a,key,{policyFixture:'different'}).outcome,'unavailable');
  assert.equal(make(b).outcome,'unavailable');
  assert.equal(edit(b,result.row.id).outcome,'unavailable');
  assert.equal(edit(a,legacy.id).outcome,'unavailable');
  const editResult=edit(a,result.row.id);
  assert.equal(editResult.outcome,'updated');assert.equal(editResult.row.revision,2);
  assert.equal(edit(a,result.row.id).outcome,'unavailable');
  assert.equal(make(a).row.revision,2);
  const bresult=make(b,ckey);assert.equal(bresult.outcome,'created');
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM quotes').get().n,3);
  assert.deepEqual(f.sql.prepare('SELECT actor_id,session_id,event FROM candidate_operator_audit WHERE quote_id=? ORDER BY revision').all(result.row.id).map(r=>[r.actor_id,r.session_id,r.event]),[[a.scope.userId,a.scope.sessionId,'CREATE'],[a.scope.userId,a.scope.sessionId,'UPDATE']]);
  assert.throws(()=>f.sql.prepare('UPDATE candidate_operator_audit SET event=\'FORGED\'').run(),/append only/);
  assert.throws(()=>f.sql.prepare('UPDATE quotes SET center_id=?,revision=revision+1,draft_version=draft_version+1 WHERE id=?').run(b.scope.centerId,result.row.id),/immutable origin/);
  assert.throws(()=>f.sql.prepare("UPDATE quotes SET status='archived',event='ARCHIVE',revision=3 WHERE id=?").run(result.row.id),/draft only/);

  assert.equal(commands[0]('valid-a'),1);assert.equal(commands[1]('valid-b'),1);
  f.exec("UPDATE access_role_assignments SET status='revoked' WHERE user_id=?",id(1));
  assert.equal(commands[0]('revoked'),0);assert.equal(edit(a,result.row.id,2).outcome,'unavailable');assert.equal(make(a).outcome,'unavailable');assert.equal(commands[1]('disjoint'),1);
  f.exec("UPDATE access_role_assignments SET status='active' WHERE user_id=?",id(1));
  f.exec("UPDATE guardian_relationships SET status='INACTIVE' WHERE parent_user_id=?",id(11));
  assert.equal(commands[0]('guardian-revoked'),0);assert.equal(edit(a,result.row.id,2).outcome,'unavailable');
  f.exec("UPDATE guardian_relationships SET status='ACTIVE' WHERE parent_user_id=?",id(11));
  f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4));
  assert.equal(commands[0]('checkout'),0);assert.equal(edit(a,result.row.id,2).outcome,'unavailable');assert.equal(make(a).outcome,'unavailable');assert.equal(f.sql.prepare('SELECT revision FROM quotes WHERE id=?').get(result.row.id).revision,2);
  // A different active shift lead in the same Center can take over the draft, without changing origin.
  const nextActor=f.principal(40);
  f.exec("INSERT INTO access_users VALUES(?,?,'active')",nextActor.userId,nextActor.staffMemberId);
  f.exec("INSERT INTO workforce_staff_members VALUES(?,'active')",nextActor.staffMemberId);
  f.exec("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,'OPEN')",id(44),nextActor.staffMemberId,a.scope.centerId,id(45),a.scope.workDate);
  f.exec("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE')",id(45),nextActor.staffMemberId,a.scope.centerId,a.scope.workDate,id(47));
  f.exec("INSERT INTO workforce_shift_leader_responsibilities VALUES(?,?,?,?,?,'ACTIVE')",id(46),id(45),a.scope.centerId,a.scope.workDate,id(47));
  f.exec("INSERT INTO access_role_assignments VALUES(?,'pa','CENTER',?,'active','2000-01-01T00:00:00.000Z',NULL)",nextActor.userId,a.scope.centerId);
  const handoff={update:await f.service.require(nextActor,'update',a.scope.centerId),recipient:a.recipient};
  assert.equal(edit(handoff,result.row.id,2).row.revision,3);
  const origin=f.sql.prepare('SELECT creator_actor_id,last_actor_id,last_session_id FROM quotes WHERE id=?').get(result.row.id);
  assert.equal(origin.creator_actor_id,a.scope.userId);assert.equal(origin.last_actor_id,nextActor.userId);assert.equal(origin.last_session_id,id(44));
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM candidate_operator_audit WHERE quote_id=?').get(result.row.id).n,3);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM quote_audit WHERE quote_id=?').get(result.row.id).n,3);

  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM synthetic_quote_intents').get().n,3);
 }finally{f.close()}
});

test('D1 repository adapter executes actual SQL with legacy history, read/commit fences and exact recovery',async()=>{
 const f=fixture();try{
  f.sql.exec([
   'CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);',
   'CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);CREATE TABLE access_permissions(id TEXT,permission_key TEXT);',
   'CREATE TABLE mytime_guest_identity_view(id TEXT,center_id TEXT,category TEXT);CREATE TABLE parent_user_identity_view(id TEXT,status TEXT);CREATE TABLE parent_center_affiliations(parent_user_id TEXT,center_id TEXT,status TEXT);',
   'CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);CREATE TABLE student_profiles(id TEXT,status TEXT);CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);',
   'CREATE TABLE subscriptions(id TEXT,student_profile_id TEXT,lifecycle TEXT);CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);CREATE TABLE running_classes(id TEXT,center_id TEXT);'
  ].join(''));
  f.exec("INSERT INTO access_permissions VALUES('quote','quote.operator.draft.manage'),('view','quote.operator.view')");
  f.exec("INSERT INTO access_roles VALUES('pa','pa','system','active')");
  f.exec("INSERT INTO access_role_permissions VALUES('pa','quote'),('pa','view')");
  const scopes=[];
  for(const o of [0,20]){
    const p=f.principal(o),center=id(3+o),parent=id(11+o),learner=id(12+o);
    f.exec("INSERT INTO access_role_assignments VALUES(?,'pa','CENTER',?,'active','2000-01-01T00:00:00.000Z',NULL)",p.userId,center);
    f.exec("INSERT INTO parent_user_identity_view VALUES(?,'ACTIVE')",parent);
    f.exec("INSERT INTO student_profiles VALUES(?,'ACTIVE')",learner);
    f.exec("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE','2000-01-01T00:00:00.000Z',NULL)",parent,learner);
    f.exec("INSERT INTO student_center_affiliations VALUES(?,?)",learner,center);
    scopes.push({create:await f.service.require(p,'create',center),read:await f.service.require(p,'read',center),list:await f.service.require(p,'list',center),update:await f.service.require(p,'update',center),recipient:{mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:parent,learnerId:learner}});
  }
  f.sql.exec(readFileSync(new URL('./fixtures/pap2733-quote-continuity/legacy.sql',import.meta.url),'utf8'));
  f.sql.exec(readFileSync(new URL('./fixtures/pap2733-quote-continuity/retention.sql',import.meta.url),'utf8'));
  const legacy=f.sql.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',1,'CREATE') RETURNING id").get();
  f.sql.exec(candidateSchema);
  f.sql.exec(readFileSync(new URL('./fixtures/pap2733-quote-continuity/scoped-d1-extension.sql',import.meta.url),'utf8'));
  await exerciseWorkerdQuoteRepository(f,scopes);
  const old=f.sql.prepare('SELECT * FROM quotes WHERE id=?').get(legacy.id);
  const db={prepare:q=>({bind:(...args)=>({first:async()=>f.sql.prepare(q).get(...args)??null,all:async()=>({results:f.sql.prepare(q).all(...args)})})})};
  const repo=new D1QuoteDraftRepository(db),a=scopes[0],b=scopes[1];
  const draft={policyVersion:'fixture-only',payload:{path:'J01'}},at=new Date();
  const make=(s,i,key)=>({scope:s.create,recipient:s.recipient,draft,at,id:id(i),intentId:key,fingerprint:'a'.repeat(64)});
  const ca=make(a,101,'a1234567-1234-4234-8234-123456789abc'),cb=make(b,102,'b1234567-1234-4234-8234-123456789abc');
  const made=await repo.create(ca);assert.equal(made.outcome,'created');assert.equal(made.row.id,ca.id);
  assert.equal((await repo.create({...ca,id:id(103)})).outcome,'recovered');assert.deepEqual(await repo.recover(ca),made.row);
  assert.equal(await repo.recover({...ca,fingerprint:'b'.repeat(64)}),null);
  assert.equal(await repo.create({...cb,intentId:ca.intentId}),null);
  assert.equal((await repo.create(cb)).outcome,'created');
  assert.deepEqual((await repo.list(a.list,10)).map(r=>r.id),[ca.id]);
  assert.deepEqual((await repo.list(b.list,10)).map(r=>r.id),[cb.id]);
  assert.equal(await repo.read(b.read,ca.id),null);
  await assert.rejects(repo.update({scope:a.read,id:ca.id,expectedRevision:1,recipient:a.recipient,draft,at}),e=>e.httpStatus===403);
  const update={scope:a.update,id:ca.id,expectedRevision:1,recipient:a.recipient,draft:{...draft,payload:{path:'J02'}},at};
  assert.equal((await repo.update(update)).revision,2);assert.equal(await repo.update(update),null);
  const detail=await repo.read(a.read,ca.id);assert.deepEqual(detail.draft.payload,{path:"J02"});assert.deepEqual(detail.recipient,a.recipient);assert.equal(detail.draft.policyVersion,"fixture-only");assert.equal("_createIntent" in detail.draft.payload,false);
  assert.equal((await repo.recover(ca)).revision,2);
  assert.equal(await repo.update({...update,scope:b.update,recipient:b.recipient,expectedRevision:2}),null);
  f.exec("UPDATE guardian_relationships SET status='INACTIVE' WHERE parent_user_id=?",id(11));
  assert.equal(await repo.read(a.read,ca.id),null);assert.deepEqual(await repo.list(a.list,10),[]);
  assert.equal(await repo.update({...update,expectedRevision:2,recipient:{mode:'NEW_PARENT_NEW_LEARNER',parentName:'P',learnerName:'L',intakeOnly:true}}),null);
  f.exec("UPDATE guardian_relationships SET status='ACTIVE' WHERE parent_user_id=?",id(11));
  f.exec("DELETE FROM access_role_permissions WHERE permission_id='view'");
  assert.deepEqual(await repo.list(a.list,10),[]);assert.equal(await repo.read(a.read,ca.id),null);
  f.exec("INSERT INTO access_role_permissions VALUES('pa','view')");
  f.exec("UPDATE access_role_assignments SET status='revoked' WHERE user_id=?",id(1));
  assert.equal(await repo.update({...update,expectedRevision:2}),null);assert.equal(await repo.recover(ca),null);
  f.exec("UPDATE access_role_assignments SET status='active' WHERE user_id=?",id(1));
  f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",id(4));
  assert.deepEqual(await repo.list(a.list,10),[]);assert.equal(await repo.update({...update,expectedRevision:2}),null);
  assert.deepEqual(f.sql.prepare('SELECT * FROM quotes WHERE id=?').get(legacy.id),old);
  const audit=f.sql.prepare("SELECT actor_id,session_id,event FROM candidate_operator_audit WHERE quote_id=(SELECT id FROM quotes WHERE core_id=?) ORDER BY revision").all(ca.id);
  assert.deepEqual(audit.map(r=>r.event),['CREATE','UPDATE']);
  assert.equal(audit[0].actor_id,a.create.userId);assert.equal(audit[1].session_id,a.create.sessionId);
  assert.throws(()=>f.exec('UPDATE quotes SET core_id=?,revision=revision+1,draft_version=draft_version+1,event=\'UPDATE\' WHERE core_id=?',id(999),ca.id),/immutable canonical identity/);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM quote_audit').get().n,4);
 }finally{f.close()}
});

async function exerciseWorkerdQuoteRepository(f,scopes){
 const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('local-only')}}",compatibilityDate:"2025-01-01",d1Databases:{DB:"pap2733-synthetic-local-only"},d1Persist:false,host:"127.0.0.1",port:0}));
 try{
  const db=await mf.getD1Database("DB");
  const schema=f.sql.prepare("SELECT sql,name,type FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
  await db.batch(schema.map(x=>db.prepare(x.sql)));
  // Clone only our in-memory synthetic records. Triggers recreate the legacy CREATE audit.
  for(const {name,type} of schema){
   if(type!=='table'||['quote_audit','candidate_operator_audit'].includes(name))continue;
   const rows=f.sql.prepare('SELECT * FROM "'+name+'"').all();
   if(!rows.length)continue;
   const names=Object.keys(rows[0]),q='INSERT INTO "'+name+'"('+names.map(k=>'"'+k+'"').join(',')+') VALUES('+names.map(()=>'?').join(',')+')';
   await db.batch(rows.map(row=>db.prepare(q).bind(...names.map(k=>row[k]))));
  }
  const repo=new D1QuoteDraftRepository(db),[a,b]=scopes,draft={policyVersion:'fixture-only',payload:{path:'J01'}},at=new Date();
  const cmd=(s,n,recipient=s.recipient)=>({scope:s.create,recipient,draft,at,id:id(n),intentId:n.toString(16).padStart(8,'0')+'-1234-4234-8234-123456789abc',fingerprint:n.toString(16).padStart(64,'0')});
  await db.prepare("INSERT INTO parent_center_affiliations VALUES(?,?,'ACTIVE')").bind(id(11),a.create.centerId).run();
  await db.prepare("INSERT INTO mytime_guest_identity_view VALUES(?,?,'ADULT')").bind(id(13),a.create.centerId).run();
  const inputs=[cmd(a,201),cmd(a,202,{mode:'EXISTING_PARENT_NEW_LEARNER',parentId:id(11),learnerName:'Synthetic',intakeOnly:true}),cmd(a,203,{mode:'NEW_PARENT_NEW_LEARNER',parentName:'Synthetic',learnerName:'Synthetic',intakeOnly:true}),cmd(a,204,{mode:'INDEPENDENT_MYTIME',guestId:id(13),consultationOnly:true}),cmd(b,205)];
  for(const c of inputs){assert.equal((await repo.create(c)).outcome,'created');assert.equal((await repo.recover(c)).id,c.id)}
  assert.equal((await repo.list(a.list,20)).length,4);assert.equal((await repo.list(b.list,20)).length,1);
  assert.equal(await repo.read(b.read,inputs[0].id),null);
  const {dispatchQuoteDraftCandidate,QUOTE_DRAFT_CANDIDATE_PREFIX}=await import('../src/transport/tos/quote-draft-transport-candidate.ts');
  const {QuoteDraftService}=await import('../src/modules/acquisition/application/quote-draft-service.ts');
  const leader=new QuoteLeaderAdmission(db,f.access);
  const service=new QuoteDraftService(leader,new QuoteRecipientAdmission(db,leader),new IapQuoteDraftPolicy(new D1IapQuoteIdentityBinding(db)),repo);
  const scopedGet=(offset,suffix='')=>{
   const principal=f.principal(offset);
   const context={environment:'development',actor:{actorType:'user',actorId:principal.userId,subject:principal.externalSubject}};
   return dispatchQuoteDraftCandidate(service,context,principal,{surface:'TOS',mode:'development',leader},{method:'GET',path:QUOTE_DRAFT_CANDIDATE_PREFIX+suffix});
  };
  assert.deepEqual((await scopedGet(0)).body.data.map(x=>x.id).sort(),inputs.slice(0,4).map(x=>x.id).sort());
  assert.deepEqual((await scopedGet(20)).body.data.map(x=>x.id),[inputs[4].id]);
  await assert.rejects(scopedGet(20,'/'+inputs[0].id),e=>e.httpStatus===409);
  // Exercise ordered 3-learner family using actual Workerd SQL and the same recipient admission.
  const second=id(14),center=a.create.centerId;
  await db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").bind(second).run();
  await db.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE','2000-01-01T00:00:00.000Z',NULL)").bind(id(11),second).run();
  await db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").bind(second,center).run();
  const member=(learnerId)=>({kind:'EXISTING',learnerId});
  const intake={kind:'NEW',learnerName:'Third Learner'};
  const familyInput={mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:id(11),learners:[member(id(12)),member(second),intake]};
  const admission=new QuoteRecipientAdmission(db,f.service,()=>at);
  const admitted=await admission.resolve(f.principal(),center,familyInput);
  assert.deepEqual(admitted,familyInput);
  for(const malformed of [
   {...familyInput,learners:[]},{...familyInput,learners:[...familyInput.learners,intake]},
   {...familyInput,learners:[member(id(12)),member(id(12))]},
   {...familyInput,learners:[intake,member(id(12))]},
   {...familyInput,learners:[member(id(12)),{...intake,learnerId:second}]},
   {mode:'NEW_PARENT_NEW_LEARNER',parentName:'New Parent',learners:[intake,member(second)]}
  ])await assert.rejects(admission.resolve(f.principal(),center,malformed),e=>e.httpStatus===400);
  await assert.rejects(admission.resolve(f.principal(),center,{...familyInput,learners:[member(id(12)),member(id(32))]}),e=>e.httpStatus===403);
  const prospective={mode:'EXISTING_PARENT_NEW_LEARNER',parentId:id(11),learners:[intake,member(second)]};
  assert.deepEqual(await admission.resolve(f.principal(),center,prospective,'update'),prospective);
  const newFamily={mode:'NEW_PARENT_NEW_LEARNER',parentName:'New Parent',learners:[intake,{kind:'NEW',learnerName:'Sibling'}]};
  assert.deepEqual(await admission.resolve(f.principal(),center,newFamily),newFamily);
  const familyCommand=cmd(a,206,admitted);
  assert.equal((await repo.create(familyCommand)).outcome,'created');
  assert.equal((await repo.recover(familyCommand)).id,familyCommand.id);
  assert.deepEqual((await repo.read(a.read,familyCommand.id)).recipient,admitted);
  assert.equal(await repo.read(b.read,familyCommand.id),null);
  assert.equal((await repo.list(a.list,20)).length,5);
  await db.prepare("UPDATE guardian_relationships SET status='REVOKED' WHERE student_id=?").bind(second).run();
  assert.equal(await repo.read(a.read,familyCommand.id),null);
  assert.equal(await repo.recover(familyCommand),null);
  assert.equal(await repo.update({scope:a.update,id:familyCommand.id,expectedRevision:1,recipient:a.recipient,draft,at}),null);
  assert.equal(await repo.create(cmd(a,207,admitted)),null);
  assert.equal((await repo.list(a.list,20)).length,4);
  await db.prepare("UPDATE guardian_relationships SET status='ACTIVE' WHERE student_id=?").bind(second).run();
  assert.equal((await repo.read(a.read,familyCommand.id)).id,familyCommand.id);
  const original=inputs[0],update={scope:a.update,id:original.id,expectedRevision:1,recipient:original.recipient,draft:{...draft,payload:{path:'J02'}},at};
  assert.equal((await repo.update(update)).revision,2);assert.equal(await repo.update(update),null);
  const detail=await repo.read(a.read,original.id);assert.deepEqual(detail.draft.payload,{path:"J02"});assert.deepEqual(detail.recipient,original.recipient);assert.equal("_createIntent" in detail.draft.payload,false);
  await db.prepare("UPDATE mytime_guest_identity_view SET category='CHILD' WHERE id=?").bind(id(13)).run();
  assert.equal(await repo.read(a.read,inputs[3].id),null);
  await db.prepare("UPDATE guardian_relationships SET effective_until_exclusive='2000-01-02T00:00:00.000Z' WHERE parent_user_id=?").bind(id(11)).run();
  assert.equal(await repo.read(a.read,original.id),null);assert.equal(await repo.update({...update,expectedRevision:2}),null);
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?").bind(id(4)).run();
  assert.deepEqual(await repo.list(a.list,20),[]);assert.equal(await repo.recover(inputs[1]),null);
  assert.equal((await repo.list(b.list,20)).length,1);
  const audit=await db.prepare("SELECT COUNT(*) AS n FROM candidate_operator_audit").first();
  assert.equal(audit.n,7);
 }finally{await mf.dispose()}
}

test('IAP identity binding derives only scoped labels and never fabricates renewal or independent parent',async()=>{
 const f=fixture();try{
  f.sql.exec([
   'CREATE TABLE parent_user_identity_view(id TEXT,status TEXT,display_name TEXT);CREATE TABLE parent_center_affiliations(parent_user_id TEXT,center_id TEXT,status TEXT);',
   'CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);CREATE TABLE student_profiles(id TEXT,status TEXT);CREATE TABLE student_profile_identity_view(id TEXT,status TEXT,display_name TEXT);CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);',
   'CREATE TABLE subscriptions(id TEXT,student_profile_id TEXT,lifecycle TEXT);CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);CREATE TABLE running_classes(id TEXT,center_id TEXT);',
   'CREATE TABLE mytime_guest_identity_view(id TEXT,center_id TEXT,category TEXT,name TEXT);'
  ].join(''));
  const center=id(3),other=id(23),parent=id(11),learner=id(12),guest=id(13),at=new Date('2026-12-29T00:00:00Z');
  f.exec("INSERT INTO parent_user_identity_view VALUES(?,'ACTIVE','Canonical Parent')",parent);
  f.exec("INSERT INTO student_profiles VALUES(?,'ACTIVE')",learner);
  f.exec("INSERT INTO student_profile_identity_view VALUES(?,'ACTIVE','Canonical Learner')",learner);
  f.exec("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE','2000-01-01T00:00:00.000Z',NULL)",parent,learner);
  f.exec("INSERT INTO student_center_affiliations VALUES(?,?)",learner,center);
  f.exec("INSERT INTO mytime_guest_identity_view VALUES(?,?,'ADULT','Canonical Guest')",guest,center);
  const pair={mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:parent,learnerId:learner};
  const reader=new QuoteRecipientLabelReader(f.db),binding=new D1IapQuoteIdentityBinding(f.db);
  const resolve=(recipient,centerId=center)=>reader.resolve(recipient,centerId,at);
  assert.deepEqual(await resolve(pair),{parentName:'Canonical Parent',learnerName:'Canonical Learner'});
  assert.equal(await resolve(pair,other),null);
  assert.equal(await resolve({...pair,learnerId:id(99)}),null);
  assert.deepEqual(await resolve({mode:'EXISTING_PARENT_NEW_LEARNER',parentId:parent,learnerName:'Intake',intakeOnly:true}),{parentName:'Canonical Parent',learnerName:'Intake'});
  assert.deepEqual(await resolve({mode:'NEW_PARENT_NEW_LEARNER',parentName:'Intake Parent',learnerName:'Intake Learner',intakeOnly:true}),{parentName:'Intake Parent',learnerName:'Intake Learner'});
  const independent={mode:'INDEPENDENT_MYTIME',guestId:guest,consultationOnly:true};
  assert.deepEqual(await resolve(independent),{parentName:null,learnerName:'Canonical Guest'});
  assert.deepEqual(await resolve({mode:'INDEPENDENT_MYTIME',learnerName:'Intake Guest',consultationOnly:true}),{parentName:null,learnerName:'Intake Guest'});
  assert.equal(await resolve(independent,other),null);
  const b=await binding.resolve({recipient:pair,centerId:center,at});
  assert.deepEqual(b,{parentName:'Canonical Parent',learnerName:'Canonical Learner',earlyRenewal:false,earlyRenewalDeadline:''});
  // Existing learner path/position must come from a separate verified academic supplier; no fake default.
  const quoteInput={firstDue:'2026-12-30',lines:[{program:'AC',pathId:'J01',position:1,start:'',end:'',weekdays:[],courseCount:2,installments:2,benefit:'standard'}]};
  await assert.rejects(new IapQuoteDraftPolicy(binding).validate(quoteInput,{recipient:pair,centerId:center,at}),e=>e.httpStatus===409);
  const trustedAcademic={resolve:async()=>({...b,academic:{program:'AC',pathId:'J01',position:1}})};
  const canonical=await new IapQuoteDraftPolicy(trustedAcademic).validate(quoteInput,{recipient:pair,centerId:center,at});
  assert.equal(canonical.payload.parentName,'Canonical Parent');assert.equal(canonical.payload.learners[0].name,'Canonical Learner');
  const multi={mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:parent,learners:[{kind:'EXISTING',learnerId:learner},{kind:'NEW',learnerName:'Sibling'}]};
  const family=await binding.resolve({recipient:multi,centerId:center,at});
  assert.deepEqual(family,{parentName:'Canonical Parent',learners:[{learnerName:'Canonical Learner',earlyRenewal:false,earlyRenewalDeadline:''},{learnerName:'Sibling',earlyRenewal:false,earlyRenewalDeadline:''}]});
  assert.equal(await binding.resolve({recipient:multi,centerId:other,at}),null);
  const consultation=await new IapQuoteDraftPolicy(binding).validate({firstDue:null,lines:[{program:'MYTIME',pathId:null,position:null,start:'',end:'',weekdays:[],courseCount:null,installments:null,benefit:null}]},{recipient:independent,centerId:center,at});
  assert.deepEqual(consultation.payload,{consultationOnly:true,program:'MYTIME',parentName:null,learnerName:'Canonical Guest'});
  f.exec("INSERT INTO student_profile_identity_view VALUES(?,'ACTIVE','Duplicate Learner')",learner);
  assert.equal(await resolve(pair),null);
  f.exec("DELETE FROM student_profile_identity_view WHERE display_name='Duplicate Learner'");
  f.exec("UPDATE guardian_relationships SET status='REVOKED' WHERE student_id=?",learner);
  assert.equal(await resolve(pair),null);
  f.exec("UPDATE mytime_guest_identity_view SET category='MINOR' WHERE id=?",guest);
  assert.equal(await resolve(independent),null);
  f.exec("UPDATE centers SET status='inactive' WHERE id=?",center);
  assert.equal(await resolve({mode:'NEW_PARENT_NEW_LEARNER',parentName:'P',learnerName:'L',intakeOnly:true}),null);
 }finally{f.close()}
});

test('isolated migration rollback preserves legacy schema, identity, sequence and audit at each stage',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const sql=name=>readFileSync(new URL('./fixtures/pap2733-quote-continuity/'+name+'.sql',import.meta.url),'utf8');
  db.exec(sql('legacy'));
  db.exec("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',123,'CREATE')");
  const snapshot=()=>JSON.stringify(['SELECT type,name,sql FROM sqlite_schema ORDER BY type,name','SELECT * FROM quotes','SELECT * FROM quote_audit','SELECT * FROM sqlite_sequence'].map(q=>db.prepare(q).all()));
  const original=snapshot();
  const steps=[sql('retention'),candidateSchema,sql('scoped-d1-extension')];
  for(let n=1;n<=steps.length;n++){
   db.exec('BEGIN IMMEDIATE');
   try{
    for(const step of steps.slice(0,n))db.exec(step);
    assert.throws(()=>db.exec(steps[0]),/already exists/);
   }finally{db.exec('ROLLBACK')}
   assert.equal(snapshot(),original);
  }
  db.exec('BEGIN IMMEDIATE');
  for(const step of steps)db.exec(step);
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT count(*) AS n FROM quotes WHERE center_id IS NULL AND core_id IS NULL AND id=1').get().n,1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM quote_audit WHERE quote_id=1 AND revision=1').get().n,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{db.close()}
});
test('Core migration matches the rehearsed quote schema, rejects existing stores and grants no access',()=>{
 const db=new DatabaseSync(':memory:'),reference=new DatabaseSync(':memory:');
 try{
  const migration=readFileSync(new URL('../migrations/0257_scoped_quote_drafts.sql',import.meta.url),'utf8');
  const sql=name=>readFileSync(new URL('./fixtures/pap2733-quote-continuity/'+name+'.sql',import.meta.url),'utf8');
  for(const step of [sql('legacy'),sql('retention'),candidateSchema,sql('scoped-d1-extension')])reference.exec(step);
  db.exec(migration);
  const portable=s=>s.replace('SELECT CASE WHEN OLD.locked_json',"SELECT RAISE(ABORT,'invalid retention tombstone') WHERE OLD.locked_json").replace("\n THEN RAISE(ABORT,'invalid retention tombstone') END;",';');
  const schema=conn=>conn.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name").all().map(row=>JSON.stringify({...row,sql:portable(row.sql)}).replaceAll('quote_scoped_','candidate_')).sort();
  assert.deepEqual(schema(db),schema(reference));
  assert.throws(()=>db.exec(migration),/already exists/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM quotes').get().n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();reference.close()}
});
test('server resolves Center from one open session and denies ambiguous duty even after admission',async()=>{
 const f=fixture();
 try{
  for(const off of [0,20])assert.equal(await f.service.resolveCenter(f.principal(off)),id(3+off));
  const p=f.principal(),scope=await f.service.require(p,'create',id(3)),guard=quoteLeaderWriteFence(scope);
  await assert.rejects(f.service.resolveCenter({...p,externalProvider:'support'}));
  f.exec("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,?)",id(41),id(2),id(23),id(25),'2026-12-28','OPEN');
  await assert.rejects(f.service.resolveCenter(p));
  await assert.rejects(f.service.require(p,'create',id(3)));
  assert.equal(f.sql.prepare('SELECT '+guard.sql+' AS eligible').get(...guard.bindings).eligible,0);
  f.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE staff_member_id=?",id(2));
  await assert.rejects(f.service.resolveCenter(p));
 }finally{f.close()}
});