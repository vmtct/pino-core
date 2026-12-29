import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE as predicate} from '../src/modules/access-control/application/quote-draft-commit-fence.ts';
function f(){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);CREATE TABLE access_permissions(id TEXT,permission_key TEXT);CREATE TABLE synthetic_quote_intents(id TEXT PRIMARY KEY);");
 const run=(q,...a)=>db.prepare(q).run(...a);
 run("INSERT INTO access_permissions VALUES('quote','quote.operator.draft.manage'),('other','staff.profile.view_self')");
 for(const [actor,role,center] of [['a','manager','A'],['b','pa','B']]){
  run("INSERT INTO access_roles VALUES(?,?,'system','active')",role,role);
  run("INSERT INTO access_role_permissions VALUES(?,'quote')",role);
  run("INSERT INTO access_role_assignments VALUES(?,?,'CENTER',?,'active','2000-01-01T00:00:00.000Z',NULL)",actor,role,center);
 }
 const write=(key,actor,center)=>run('INSERT INTO synthetic_quote_intents SELECT ? WHERE '+predicate,key,actor,center).changes;
 return {db,run,write};
}
test('candidate permission admits explicit Manager and PA Center assignments, not foreign Centers',()=>{
 const x=f();try{assert.equal(x.write('a','a','A'),1);assert.equal(x.write('b','b','B'),1);assert.equal(x.write('cross','a','B'),0);assert.equal(x.write('unknown','z','A'),0)}finally{x.db.close()}
});
for(const [name,sql] of [
 ['revoked assignment',"UPDATE access_role_assignments SET status='revoked' WHERE user_id='a'"],
 ['inactive role',"UPDATE access_roles SET status='inactive' WHERE id='manager'"],
 ['removed permission',"DELETE FROM access_role_permissions WHERE role_id='manager'"],
 ['different permission',"UPDATE access_role_permissions SET permission_id='other' WHERE role_id='manager'"],
 ['expired assignment',"UPDATE access_role_assignments SET effective_until='2000-01-01T00:00:00.000Z' WHERE user_id='a'"],
 ['future assignment',"UPDATE access_role_assignments SET effective_from='2999-01-01T00:00:00.000Z' WHERE user_id='a'"],
 ['global assignment',"UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL WHERE user_id='a'"],
 ['Founder role',"UPDATE access_roles SET role_key='founder' WHERE id='manager'"],
])test('same-statement candidate denies '+name,()=>{const x=f();try{
 assert.equal(x.write('prior','a','A'),1);x.db.exec(sql);
 assert.equal(x.write('later','a','A'),0);
 assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM synthetic_quote_intents').get().n,1);
 }finally{x.db.close()}});
