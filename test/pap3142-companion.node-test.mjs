import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {companionRoute} from '../src/transport/founder/companion-v2.ts';

const id=n=>'019a0000-0000-7000-8000-'+String(n).padStart(12,'0');
const context={actor:{actorType:'founder',subject:'test'},environment:'staging',requestId:id(87)};
const family={id:'MAY',name:'Mây',gen:1,element:'WIND',kind:'Common',stars:1,active:true,hatchSessions:2,
 forms:[{name:'A',globalId:'MAY-01',genId:'G1'},{name:'B',globalId:'MAY-02',genId:'G2',from:'MAY-01',level:7}]};
const input={schema:'pinoria.companion.library.v1',version:0,library:[family],expectedVersions:{may:0}};
const bindings={forms:{'MAY-01':'a.png','MAY-02':'b.png'},eggAssetKey:'egg.png',presentationProfileKey:'hatch'};
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE audit_events(id PRIMARY KEY,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status);
 CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id,center_id);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id,center_id,checked_in_at,checked_out_at);
 CREATE TABLE session_participations(id PRIMARY KEY,student_profile_id,session_id);
 CREATE TABLE sessions(id PRIMARY KEY,center_id,status,delivered_at);
 CREATE TABLE attendance_records(session_participation_id,status,recorded_at);`);
 const old=readFileSync('migrations/0052_pinoria_companion_hatch_runtime.sql','utf8');
 sql.exec(old.slice(old.indexOf('CREATE TABLE pinoria_companion_species'),old.indexOf('CREATE TABLE pinoria_companions (')));
 sql.exec(readFileSync('migrations/0254_companion_catalog_v2.sql','utf8'));
 const db={prepare(q){
  const stmt=sql.prepare(q);
  return {bind(...params){return {run:()=>stmt.run(...params),first:()=>stmt.get(...params)??null,all:()=>({results:stmt.all(...params)})}},all(){return this.bind().all()}};
 },batch(stmts){sql.exec('BEGIN');try{const rows=stmts.map(s=>s.run());sql.exec('COMMIT');return rows}catch(e){sql.exec('ROLLBACK');throw e}}};
 const call=(op,body={},ctx=context)=>companionRoute(db,ctx,op==='catalog'?'GET':'POST','pinoria/companions/v2/'+op,body);
 const publish=async()=>{
   await call('drafts',input);
   const [row]=await call('catalog');
   return call('publish',{...bindings,revisionId:row.revisionId,expectedVersion:1});
 };
 return {sql,call,publish};
}
test('Founder only, production disabled, preview read-only, draft CAS and assets',async()=>{
 const {call}=setup();
 for(const ctx of [{...context,actor:{actorType:'user'}},{...context,environment:'production'}])await assert.rejects(call('catalog',{},ctx));
 assert.equal((await call('preview',input)).rows[0].action,'CREATE');
 assert.deepEqual(await call('catalog'),[]);
 await assert.rejects(call('drafts',{...input,library:[family,family]}));
 await call('drafts',input);
 const [row]=await call('catalog');
 assert.equal(row.status,'DRAFT');
 assert(!('active' in row.family));
 await assert.rejects(call('drafts',input));
 const request={...bindings,revisionId:row.revisionId,expectedVersion:1};
 await assert.rejects(call('publish',{...request,forms:{}}));
 await assert.rejects(call('publish',{...request,eggAssetKey:'spec:egg'}));
 await call('drafts',{...input,expectedVersions:{may:1},library:[{...family,name:'Mây mới'}]});
 await assert.rejects(call('publish',request));
 assert.equal((await call('catalog'))[0].version,2);
});
for(const n of [1,2])test('Center '+n+' • grant, replay, attendance corrections and hatch',async()=>{
 const {sql,call,publish}=setup(),{speciesId}=await publish();
 const student=id(n),center=id(n+10),other=id(13-n),owner={studentProfileId:student,centerId:center};
 sql.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(student);
 sql.prepare("INSERT INTO centers VALUES(?),(?)").run(center,other);
 sql.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(student,center);
 const q={...owner,kind:'EGG',sourceKey:'s1',speciesId};
 await assert.rejects(call('grants',{...q,centerId:other}));
 const {grantId}=await call('grants',q);
 assert.equal((await call('grants',q)).grantId,grantId);
 await assert.rejects(call('grants',{...q,kind:'DIRECT'}));
 await call('grants',{...q,kind:'DIRECT',sourceKey:'s2'});
 await call('grants',{...q,kind:'DIRECT',sourceKey:'s3'});
 assert.equal((await call('owned',owner)).length,3);
 const h={...owner,grantId};
 await assert.rejects(call('hatch',{...h,centerId:other}));
 await assert.rejects(call('hatch',{...h,studentProfileId:id(80)}));
 sql.exec("UPDATE pinoria_companion_grants SET granted_at='2020-01-01T00:00:00.000Z'");
 for(const i of [1,2,3,4,5,6]){
  const at=i===4?'2019-01-01T00:00:00.000Z':'2021-01-01T00:00:00.000Z';
  sql.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(i,i===3?other:center,i===5?'CANCELLED':'DELIVERED',at);
  sql.prepare('INSERT INTO session_participations VALUES(?,?,?)').run(i,i===6?id(90):student,i);
  sql.prepare('INSERT INTO attendance_records VALUES(?,?,?)').run(i,'PRESENT',at);
 }
 sql.exec("INSERT INTO session_participations SELECT 7,student_profile_id,1 FROM session_participations WHERE id=1;INSERT INTO attendance_records SELECT 7,status,recorded_at FROM attendance_records WHERE session_participation_id=1");
 await assert.rejects(call('hatch',h));
 sql.prepare('INSERT INTO student_visits VALUES(?,?,?,?,NULL)').run(id(34),student,center,'2021-01-01');
 sql.exec("UPDATE attendance_records SET status='ABSENT' WHERE session_participation_id=2");
 const egg=async()=> (await call('owned',owner)).find(r=>r.grantId===grantId);
 assert.equal((await egg()).creditedSessions,1);
 await assert.rejects(call('hatch',h));
 sql.exec("UPDATE attendance_records SET status='PRESENT' WHERE session_participation_id=2");
 assert.equal((await call('hatch',h)).instanceId,grantId);
 assert.equal((await call('hatch',h)).replay,true);
 assert.equal((await egg()).state,'OWNED');
 assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_companion_hatches').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get().n,6);
});

test('mixed draft batch rejects stale and duplicate references without partial writes',async()=>{
 const {call,sql}=setup();
 const second={...family,id:'SUN',forms:family.forms.map(f=>({...f,globalId:f.globalId.replace('MAY','SUN'),genId:f.genId+'s',from:f.from?.replace('MAY','SUN')}))};
 const both={...input,library:[family,second],expectedVersions:{may:0,sun:0}};
 await assert.rejects(call('drafts',{...both,instances:[]}));
 await assert.rejects(call('drafts',{...both,library:[family,{...second,forms:family.forms}]}));
 await call('drafts',both);
 await assert.rejects(call('drafts',{...both,expectedVersions:{may:1,sun:0},library:[{...family,name:'other'},second]}));
 assert.equal((await call('catalog'))[0].version,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get().n,2);
 assert.equal((await call('preview',{...both,expectedVersions:{may:1,sun:1}})).rows[0].action,'UNCHANGED');
});
test('single ownership for Guardian, no clock-based eggs',async()=>{
 const {call,sql}=setup();
 const guard={...family,kind:'Guardian',stars:4,hatchSessions:null,forms:family.forms.slice(0,1)};
 await call('drafts',{...input,library:[guard]});
 const [r]=await call('catalog');
 const {speciesId}=await call('publish',{...bindings,revisionId:r.revisionId,expectedVersion:1});
 sql.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(id(1));
 sql.prepare('INSERT INTO centers VALUES(?)').run(id(2));
 sql.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(id(1),id(2));
 const q={speciesId,centerId:id(2),studentProfileId:id(1),kind:'DIRECT',sourceKey:'g1'};
 await call('grants',q);
 await assert.rejects(call('grants',{...q,sourceKey:'g2'}));
 await assert.rejects(call('grants',{...q,kind:'EGG',sourceKey:'g3'}));
 assert.throws(()=>sql.prepare("INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,source_key) VALUES(?,?,?,'READY','now','now','clock')").run(id(50),id(1),speciesId),/COMPANION_ATTENDANCE_REQUIRED/);
});
