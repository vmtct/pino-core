import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('./0117_learning_mission_catalog_greenfield.sql',import.meta.url),'utf8'));
db.prepare('INSERT INTO learning_missions(id,code,name,level,status,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?)').run('m1','ABC','Test',2,'ACTIVE',0,'now','now','u1','u1');
if(db.prepare('SELECT count(*) AS n FROM learning_missions').get().n!==1)throw Error('INSERT');
for(const [field,value] of [['pls_value',-1],['paper_size','LETTER'],['level',7]]) {
 let denied=false;try{db.prepare('UPDATE learning_missions SET '+field+'=? WHERE id=?').run(value,'m1')}catch{denied=true}
 if(!denied)throw Error('INVALID_ACCEPTED '+field);
}
let duplicate=false;try{db.prepare('INSERT INTO learning_missions(id,code,name,level,status,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?)').run('m2','abc','Duplicate',2,'ACTIVE',0,'now','now','u1','u1')}catch{duplicate=true}
if(!duplicate)throw Error('DUPLICATE_ACCEPTED');
let deleted=false;try{db.prepare('DELETE FROM learning_missions WHERE id=?').run('m1')}catch{deleted=true}
if(!deleted)throw Error('DELETE_ACCEPTED');
console.log('SQL_MIGRATION_TEST_PASS: 6 assertions');
db.close();
