// Same hosted scenarios, actual migrations/SQL and AccessService, no Workerd dependency.
import { after, before, test } from "node:test";
import { backup, DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existingPersonGuestCases } from "./helpers/pap2445-existing-person-cases";

const directory=mkdtempSync(join(tmpdir(),"pap2445-sqlite-"));
const base=join(directory,"schema.sqlite");
const shared=process.env.PAP2445_SHARED_SQLITE==="1";
before(async()=>{
 const sqlite=new DatabaseSync(":memory:");
 try{
  sqlite.exec("PRAGMA foreign_keys=ON");
  const migrations=new URL("../migrations/",import.meta.url);
  for(const file of readdirSync(migrations).filter(f=>f.endsWith(".sql")).sort())sqlite.exec(readFileSync(new URL(file,migrations),"utf8"));
  await backup(sqlite,base);
 }finally{sqlite.close();}
});
after(()=>{rmSync(directory,{recursive:true,force:true});});
for(const [i,scenario] of existingPersonGuestCases.entries())void test(scenario.name,async()=>{
 const path=shared?base:join(directory,`case-${i}.sqlite`);
 if(!shared)copyFileSync(base,path);
 const sqlite=new DatabaseSync(path);
 try{
  sqlite.exec("PRAGMA foreign_keys=ON");
  type Statement={sql:string;values:(string|number|null)[]};
  const prepare=(sql:string,values:Statement["values"]=[])=>({sql,values,
   bind:(...bound:Statement["values"])=>prepare(sql,bound),
   first:(column?:string)=>{const row=sqlite.prepare(sql).get(...values);return Promise.resolve(column?row?.[column]??null:row?{...row}:null);},
   all:()=>Promise.resolve({success:true,results:sqlite.prepare(sql).all(...values).map(row=>({...row})),meta:{}}),
   run:()=>Promise.resolve({success:true,results:[],meta:{changes:Number(sqlite.prepare(sql).run(...values).changes)}}),
  });
  const db={prepare,batch:(statements:Statement[])=>{
   sqlite.exec("BEGIN IMMEDIATE");
   try{const results=statements.map(s=>({success:true,results:[],meta:{changes:Number(sqlite.prepare(s.sql).run(...s.values).changes)}}));sqlite.exec("COMMIT");return Promise.resolve(results);}
   catch(error){sqlite.exec("ROLLBACK");throw error;}
  }} as unknown as D1Database;
  await scenario.run(db);
 }finally{sqlite.close();}
});
