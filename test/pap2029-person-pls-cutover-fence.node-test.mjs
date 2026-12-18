// Isolated SQLite rehearsal only. Transition tests do not authorize live activation.
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../ops/pap2029-person-pls-cutover-fence-candidate.sql",import.meta.url),"utf8");
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT); CREATE TABLE pinoria_shop_purchases(id TEXT PRIMARY KEY); CREATE TABLE pinoria_wish_pls_debits(id TEXT PRIMARY KEY); CREATE TABLE pinoria_wish_pls_refunds(id TEXT PRIMARY KEY); CREATE TABLE candidate_person_pls_events(id TEXT PRIMARY KEY);");
 db.exec(sql);
 const mode=()=>db.prepare("SELECT mode,epoch FROM candidate_person_pls_cutover_control WHERE id=1").get();
 const transition=(from,epoch,to)=>db.prepare("UPDATE candidate_person_pls_cutover_control SET mode=?,epoch=epoch+1 WHERE id=1 AND mode=? AND epoch=?").run(to,from,epoch).changes;
 return {db,mode,transition};
}
const writes=["INSERT INTO command_receipts VALUES('toppi','pinoria.pls.toppi_practice.v1')","INSERT INTO pinoria_shop_purchases VALUES('shop')","INSERT INTO pinoria_wish_pls_debits VALUES('draw')","INSERT INTO pinoria_wish_pls_refunds VALUES('refund')"];
test("legacy remains available; drain and Person modes fence every old source",()=>{
 const {db,mode,transition}=fixture();try{
 assert.equal(mode().mode,"LEGACY");
 const nativeReceipt="INSERT INTO command_receipts VALUES('person-toppi','pinoria.pls.toppi_person.v1')";
 assert.throws(()=>db.exec(nativeReceipt),/PLS_PERSON_WRITE_FENCED/);
 for(const write of writes)db.exec(write);
 assert.throws(()=>db.exec("INSERT INTO candidate_person_pls_events VALUES('native')"),/PLS_PERSON_WRITE_FENCED/);
 assert.equal(transition("LEGACY",1,"DRAIN"),1);
 assert.throws(()=>db.exec(nativeReceipt),/PLS_PERSON_WRITE_FENCED/);
 for(const write of writes)assert.throws(()=>db.exec(write.replace(/'([^']+)'/,"'new-$1'")),/PLS_LEGACY_WRITE_FENCED/);
 assert.throws(()=>db.exec("INSERT INTO candidate_person_pls_events VALUES('native')"),/PLS_PERSON_WRITE_FENCED/);
 db.exec("INSERT INTO command_receipts VALUES('other','unrelated.command')");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM command_receipts").get().n,2);
 assert.equal(transition("DRAIN",1,"PERSON"),0);
 assert.equal(transition("DRAIN",2,"PERSON"),1);
 db.exec(nativeReceipt);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1'").get().n,1);
 for(const write of writes)assert.throws(()=>db.exec(write.replace(/'([^']+)'/,"'new-$1'")),/PLS_LEGACY_WRITE_FENCED/);
 db.exec("INSERT INTO candidate_person_pls_events VALUES('native')");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_wish_pls_debits").get().n,1);
 assert.throws(()=>transition("PERSON",3,"LEGACY"),/PLS_CUTOVER_TRANSITION_INVALID/);
 }finally{db.close()}
});
test("control cannot be replaced, deleted, skipped or advanced with stale epoch",()=>{
 const {db,mode,transition}=fixture();try{
 assert.throws(()=>db.exec("INSERT OR REPLACE INTO candidate_person_pls_cutover_control VALUES(1,'PERSON',3)"),/PLS_CUTOVER_CONTROL_IMMUTABLE/);
 assert.throws(()=>db.exec("DELETE FROM candidate_person_pls_cutover_control"),/PLS_CUTOVER_CONTROL_IMMUTABLE/);
 assert.throws(()=>transition("LEGACY",1,"PERSON"),/PLS_CUTOVER_TRANSITION_INVALID/);
 assert.throws(()=>db.exec("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=3"),/PLS_CUTOVER_TRANSITION_INVALID/);
 assert.equal(transition("LEGACY",2,"DRAIN"),0);
 assert.equal(mode().epoch,1);
 db.exec("BEGIN");
 assert.equal(transition("LEGACY",1,"DRAIN"),1);
 assert.throws(()=>db.exec(writes[2]),/PLS_LEGACY_WRITE_FENCED/);
 db.exec("ROLLBACK");
 assert.equal(mode().mode,"LEGACY");
 db.exec(writes[2]);
 }finally{db.close()}
});
