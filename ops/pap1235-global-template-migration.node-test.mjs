import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const at='2026-11-03T00:00:00.000Z';
const id=n=>`019a4000-0000-7000-8000-${String(n).padStart(12,'0')}`;
test('PAP-1235 populated full migration chain preserves all facts, FKs and time-history guards',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const name of readdirSync('migrations').filter(n=>/^\d+.*\.sql$/.test(n)&&n<'0163').sort()){
  db.exec('BEGIN');db.exec(readFileSync('migrations/'+name,'utf8'));db.exec('COMMIT');
 }
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap1235','Template migration','Asia/Ho_Chi_Minh','active',?,?)").run(id(1),at,at);
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic','active',?,?)").run(id(2),at,at);
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id(3),at,at);
 db.prepare("INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,'KEEP','Keep','08:00','09:00','ACTIVE',?,?)").run(id(4),id(1),at,at);
 db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,status,assigned_by_user_id,assigned_at,created_at,updated_at,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at)
 VALUES(?,?,?,'2027-01-04',?,'ACTIVE',?,?,?,?,'2027-01-04T08:00','2027-01-04T09:00',?,?,?)`).run(id(5),id(2),id(1),id(4),id(3),at,at,at,JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:id(4)}),id(3),at);
 db.prepare("INSERT INTO workforce_shift_leader_responsibilities(id,shift_assignment_id,center_id,shift_template_id,work_date,status,assigned_by_user_id,assigned_at,created_at,updated_at) VALUES(?,?,?,?,'2027-01-04','ACTIVE',?,?,?,?)").run(id(6),id(5),id(1),id(4),id(3),at,at,at);
 db.prepare("INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,'TERM','Term','2027-01-04','2027-01-10',?,?)").run(id(7),id(1),at,at);
 db.prepare("INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,'W01',1,'2027-01-04','2027-01-10','BUILD',?,?)").run(id(8),id(7),at,at);
 db.prepare("INSERT INTO workforce_week_controls(center_id,term_week_id,availability_registration_open,plan_created_at,plan_created_by_user_id,updated_at,updated_by_user_id,last_mutation_id) VALUES(?,?,1,?,?,?,?,?)").run(id(1),id(8),at,id(3),at,id(3),id(9));
 db.prepare("INSERT INTO workforce_availability_submissions(id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,created_at,updated_at) VALUES(?,?,?,?,'DRAFT',1,?,?,?)").run(id(10),id(2),id(1),id(8),id(11),at,at);
 db.prepare("INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at) VALUES(?,'2027-01-04',?,?)").run(id(10),id(4),at);
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
 const before=Object.fromEntries(tables.map(t=>[t,db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]));
 db.exec('BEGIN');db.exec(readFileSync('migrations/0163_workforce_global_shift_templates.sql','utf8'));db.exec('COMMIT');
 for(const name of tables){
  const rows=db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all();
  if(name==='workforce_shift_templates')for(const r of rows){assert.equal(r.scope_type,'CENTER');delete r.scope_type;}
  assert.deepEqual(rows,before[name],name+' preserved exactly');
 }
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
 assert.throws(()=>db.prepare("UPDATE workforce_shift_templates SET start_local_time='07:00' WHERE id=?").run(id(4)),/REFERENCED/);
 assert.throws(()=>db.prepare("UPDATE workforce_shift_templates SET scope_type='GLOBAL',center_id=NULL WHERE id=?").run(id(4)),/IMMUTABLE/);
 const insert=db.prepare("INSERT INTO workforce_shift_templates(id,scope_type,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,'Global','10:00','11:00','INACTIVE',?,?)");
 assert.throws(()=>insert.run(id(12),'GLOBAL',null,'KEEP',at,at),/CODE_CONFLICT/);
 insert.run(id(12),'GLOBAL',null,'GLOBAL',at,at);
 assert.throws(()=>insert.run(id(13),'CENTER',id(1),'GLOBAL',at,at),/CODE_CONFLICT/);
 assert.throws(()=>insert.run(id(14),'GLOBAL',id(1),'BAD',at,at),/CHECK/);
 db.close();
});
