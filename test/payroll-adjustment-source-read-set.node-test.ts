import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {PayrollSourceReadSet} from "../src/modules/workforce/application/payroll-adjustment-source-read-set";
void test("PAP-1956 candidate read observations preserve actual typed rows and multiplicity",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE facts(scope TEXT,id TEXT,amount INTEGER,note TEXT); INSERT INTO facts VALUES('a','x',7,NULL),('a','x',7,NULL),('b','x',7,NULL)");
  const spec={sql:"SELECT id,amount,note FROM facts WHERE scope=? ORDER BY id",columns:["id","amount","note"]};
  const observed=db.prepare(spec.sql).all("a") as {id:string,amount:number,note:string|null}[];
  const readSet=new PayrollSourceReadSet();
  readSet.observe(spec,["a"],observed);
  const adapter={prepare:(sql:string)=>({bind:(...args:unknown[])=>({sql,args})})} as unknown as Pick<D1Database,"prepare">;
  const statement=readSet.assertions(adapter)[0] as unknown as {sql:string,args:Parameters<ReturnType<DatabaseSync["prepare"]>["get"]>};
  const check=()=>db.prepare(statement.sql).get(...statement.args);
  assert.equal(check()?.guard_ok,1);
  db.exec("UPDATE facts SET amount=8 WHERE scope='b'");
  assert.equal(check()?.guard_ok,1);
  db.exec("UPDATE facts SET note='changed' WHERE scope='a' AND rowid=1");
  assert.throws(check,/malformed JSON/i);
  db.exec("UPDATE facts SET note=NULL WHERE scope='a'; DELETE FROM facts WHERE rowid=1");
  assert.throws(check,/malformed JSON/i);
  db.exec("INSERT INTO facts VALUES('a','x',7,NULL)");
  assert.equal(check()?.guard_ok,1);
  // An empty result must also be observed, so a later phantom is rejected.
  const absent=new PayrollSourceReadSet();
  absent.observe(spec,["z"],[]);
  const empty=absent.assertions(adapter)[0] as unknown as typeof statement;
  assert.equal(db.prepare(empty.sql).get(...empty.args)?.guard_ok,1);
  db.exec("INSERT INTO facts VALUES('z','x',7,NULL)");
  assert.throws(()=>db.prepare(empty.sql).get(...empty.args),/malformed JSON/i);
 }finally{db.close();}
});
void test("PAP-1956 source observation rejects missing columns and invalid query shapes",()=>{
 const s=new PayrollSourceReadSet();
 assert.throws(()=>s.observe({sql:"DELETE FROM facts",columns:["id"]},[],[]));
 assert.throws(()=>s.observe({sql:"SELECT id FROM facts",columns:["id"]},[],[{value:1}]));
 assert.throws(()=>s.observe({sql:"SELECT id FROM facts",columns:["id","id"]},[],[]));
});

void test("PAP-1956 bounded read-set rejects oversized observations without silently truncating",()=>{
 const spec={sql:"SELECT id FROM facts WHERE id=?",columns:["id"]};
 const s=new PayrollSourceReadSet();
 for(let i=0;i<400;i++)s.observe(spec,[i],[{id:i}]);
 assert.throws(()=>s.observe(spec,[400],[{id:400}]),/PAYROLL_ADJUSTMENT_READ_SET_BUDGET_EXCEEDED/);
 assert.throws(()=>new PayrollSourceReadSet().observe(spec,Array(100).fill("x"),[]),/PAYROLL_ADJUSTMENT_READ_SET_BUDGET_EXCEEDED/);
 assert.throws(()=>new PayrollSourceReadSet().observe(spec,[],[{id:"é".repeat(500_001)}]),/PAYROLL_ADJUSTMENT_READ_SET_BUDGET_EXCEEDED/);
 assert.throws(()=>new PayrollSourceReadSet().observe({sql:"SELECT id FROM facts "+ " ".repeat(90_000),columns:["id"]},[],[]),/PAYROLL_ADJUSTMENT_READ_SET_BUDGET_EXCEEDED/);
});

void test("PAP-1956 identical repeated reads share one assertion, contradictory observations reject",()=>{
 const s=new PayrollSourceReadSet(),spec={sql:"SELECT id FROM facts WHERE scope=?",columns:["id"]};
 const adapter={prepare:(sql:string)=>({bind:(...args:unknown[])=>({sql,args})})} as unknown as Pick<D1Database,"prepare">;
 s.observe(spec,["a"],[{id:"x"},{id:"x"}]);
 s.observe(spec,["a"],[{id:"x"},{id:"x"}]);
 assert.equal(s.assertions(adapter).length,1);
 assert.throws(()=>s.observe(spec,["a"],[{id:"x"}]),/PAYROLL_ADJUSTMENT_SOURCE_READ_INVALID/);
 s.observe(spec,["b"],[]);
 s.observe(spec,["b"],[]);
 assert.equal(s.assertions(adapter).length,2);
 assert.throws(()=>s.observe(spec,["b"],[{id:"y"}]),/PAYROLL_ADJUSTMENT_SOURCE_READ_INVALID/);
});
