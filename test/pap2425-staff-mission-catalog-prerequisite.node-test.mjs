import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {normalizeMissionDefinition} from '../src/modules/learning-mission/domain/mission-definition.ts';
import {prepareStaffMissionCatalogPrerequisite} from '../src/modules/learning-mission/application/staff-mission-catalog-prerequisite.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const root=id(1),parent=id(2),leaf=id(3),actor=id(4),now='2026-11-29T08:00:00Z';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0117_learning_mission_catalog_greenfield.sql','0212_learning_mission_category_metadata.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const add=(mid,code,category='Staff Training',link=null)=>sql.prepare(`INSERT INTO learning_missions(id,code,name,level,status,category,prerequisite_mission_id,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,1,'ACTIVE',?,?,?,?,?,?)`).run(mid,code,code,category,link,now,now,actor,actor);
 add(leaf,'LEAF');add(parent,'PRE','Staff Training',leaf);
 class Stmt{
  constructor(q,args=[]){this.q=q;this.args=args;}
  bind(...args){return new Stmt(this.q,args);}
  all(){return Promise.resolve({results:sql.prepare(this.q).all(...this.args)});}
  run(){return sql.prepare(this.q).get(...this.args);}
 }
 const db={prepare:q=>new Stmt(q)};
 const prepare=(overrides={})=>prepareStaffMissionCatalogPrerequisite(db,root,{...normalizeMissionDefinition({code:'TRAIN',name:'Train',level:1,status:'ACTIVE',plsValue:0,category:'Staff Training',prerequisiteMissionId:parent,...overrides}),category:overrides.category??'Staff Training'});
 return {sql,prepare};
}
test('canonical chain resolves and stale dependency invalidates guard',async()=>{
 const x=fixture();try{const p=await x.prepare();assert.equal(p.data.reconciliation,'READY');assert.equal(p.assertions.length,1);assert.equal(p.assertions[0].run().guard_ok,1);
 x.sql.prepare("UPDATE learning_missions SET status='INACTIVE',version=2 WHERE id=?").run(leaf);assert.throws(()=>p.assertions[0].run());assert.equal((await x.prepare()).data.reconciliation,'PENDING');
 }finally{x.sql.close();}
});
test('missing, wrong category, code-only and mismatched code stay pending',async()=>{
 const x=fixture();try{
 for(const o of [{prerequisiteMissionId:id(9)},{prerequisiteMissionId:null,prerequisiteCodeSnapshot:'PRE'},{prerequisiteCodeSnapshot:'OTHER'}])assert.equal((await x.prepare(o)).data.reconciliation,'PENDING');
 x.sql.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").run(leaf);assert.equal((await x.prepare()).data.reconciliation,'PENDING');
 }finally{x.sql.close();}
});
test('cycles, self-reference and unrelated diagnostics never promoted',async()=>{
 const x=fixture();try{
 const p=await x.prepare({pathKeySnapshot:'unknown'});assert.equal(p.data.reconciliation,'PENDING');assert.deepEqual(p.data.diagnostics,['PATH_UNRESOLVED']);
 assert.equal((await x.prepare({category:'PINO Afterschool'})).data.reconciliation,'PENDING');
 assert.equal((await x.prepare({prerequisiteMissionId:root})).data.reconciliation,'PENDING');
 x.sql.prepare('UPDATE learning_missions SET prerequisite_mission_id=? WHERE id=?').run(parent,leaf);
 assert.equal((await x.prepare()).data.reconciliation,'PENDING');
 }finally{x.sql.close();}
});
