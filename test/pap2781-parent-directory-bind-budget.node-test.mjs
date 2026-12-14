// PAP-2781 / PAP-2168: production SQL, real SQLite, D1's 100-bind ceiling.
// Synthetic local data only; no Cloudflare/Staging access.
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ParentDirectoryReadService } from "../src/modules/identity/application/parent-directory-read-service.ts";

const id = n => "019a2781-0000-7000-8000-"+String(n).padStart(12,"0");
const now="2026-12-14T00:00:00.000Z", qa=id(1), pilot=id(2);
const qaIds=Array.from({length:105},(_,i)=>id(100+i)), pilotIds=[id(301),id(302)];
const contact=i=>"pap2781-"+String(i).padStart(3,"0")+"@example.invalid";
function fixture() {
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE centers(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);
    CREATE TABLE parent_user_identity_view(id TEXT PRIMARY KEY,display_name TEXT,version INTEGER,created_at TEXT,updated_at TEXT,status TEXT);
    CREATE TABLE student_profile_identity_view(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE parent_contact_identifiers(id TEXT PRIMARY KEY,parent_user_id TEXT,normalized_value TEXT,identifier_type TEXT,is_primary INTEGER,retired_at TEXT);
    CREATE TABLE parent_center_affiliations(parent_user_id TEXT,center_id TEXT,status TEXT);
    CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);
    CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
    CREATE TABLE subscriptions(id TEXT,student_profile_id TEXT,lifecycle TEXT);
    CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);
    CREATE TABLE running_classes(id TEXT,center_id TEXT);
  `);
  const center=sql.prepare("INSERT INTO centers VALUES(?,?,'active')");
  center.run(qa,"QA");center.run(pilot,"Pilot");
  const extra=Array.from({length:22},(_,i)=>id(500+i));
  for(let i=0;i<extra.length;i++)center.run(extra[i],"Extra "+i);
  const p=sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,1,?,?,'ACTIVE')");
  const c=sql.prepare("INSERT INTO parent_contact_identifiers VALUES(?,?,?,'EMAIL',1,NULL)");
  const a=sql.prepare("INSERT INTO parent_center_affiliations VALUES(?,?,'ACTIVE')");
  for(let i=0;i<qaIds.length;i++){p.run(qaIds[i],"QA Parent "+String(i).padStart(3,"0"),now,now);c.run(id(1000+i),qaIds[i],contact(i));a.run(qaIds[i],qa)}
  for(let i=0;i<pilotIds.length;i++){p.run(pilotIds[i],"Pilot Parent "+i,now,now);c.run(id(1300+i),pilotIds[i],"pilot-"+i+"@example.invalid");a.run(pilotIds[i],pilot)}
  const st=sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,'ACTIVE')");
  const gr=sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)");
  const sa=sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)");
  // QA Parent 0 has one current QA learner and a distinct pilot learner.
  // The same parent must not disclose pilot affiliation/count in a QA read.
  st.run(id(601));gr.run(qaIds[0],id(601),now);sa.run(id(601),qa);
  st.run(id(602));gr.run(qaIds[0],id(602),now);sa.run(id(602),pilot);
  // QA Parent 1 appears both directly and through a current subscription placement.
  st.run(id(603));gr.run(qaIds[1],id(603),now);
  sql.prepare("INSERT INTO subscriptions VALUES(?,?,'ACTIVE')").run(id(701),id(603));
  sql.prepare("INSERT INTO running_classes VALUES(?,?)").run(id(702),qa);
  sql.prepare("INSERT INTO enrollments VALUES(?,?,'2026-12-01',NULL)").run(id(701),id(702));
  // Revoked/expired relations must not add visibility.
  st.run(id(604));sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE','2026-01-01T00:00:00.000Z','2026-12-01T00:00:00.000Z')").run(pilotIds[0],id(604));sa.run(id(604),qa);
  const trace=[];
  const db={prepare(query){return {bind(...args){trace.push({query,count:args.length});assert.ok(args.length<=100,"D1 bind ceiling exceeded: "+args.length);return{
    async first(){return sql.prepare(query).get(...args)??null},
    async all(){return {results:sql.prepare(query).all(...args)}}
  }}}}};
  return {sql,extra,trace,reader:new ParentDirectoryReadService(db)};
}
for(const limit of [95,96,100]){
  test("PAP-2781 exact QA page "+limit+" keeps D1 budget and full authorized contact",async()=>{
    const f=fixture();try{
      const page=await f.reader.directory({centerIds:[qa],contactDisplayCenterId:qa,limit,offset:0,now});
      assert.equal(page.total,105);assert.equal(page.limit,limit);assert.equal(page.offset,0);
      assert.deepEqual(page.items.map(x=>x.id),qaIds.slice(0,limit));
      assert.ok(page.items.every((x,i)=>x.contactDisplay?.value===contact(i)&&x.centers.length===1&&x.centers[0]==="QA"));
      assert.equal(page.items[0].linkedStudentCount,1);assert.equal(page.items[1].linkedStudentCount,1);
      assert.ok(page.items.slice(2).every(x=>x.linkedStudentCount===0));assert.ok(f.trace.every(x=>x.count<=100));
    }finally{f.sql.close()}
  });
}
test("PAP-2781 exact 100 + 5 pagination, no duplicate or missing record",async()=>{
  const f=fixture();try{
    const a=await f.reader.directory({centerIds:[qa],contactDisplayCenterId:qa,limit:100,offset:0,now});
    const b=await f.reader.directory({centerIds:[qa],contactDisplayCenterId:qa,limit:100,offset:100,now});
    assert.equal(a.total,b.total);assert.equal(b.items.length,5);
    assert.deepEqual([...a.items,...b.items].map(x=>x.id),qaIds);
  }finally{f.sql.close()}
});
test("PAP-2781 multi-Center large scope, dedup, masked global and empty scopes",async()=>{
  const f=fixture();try{
    const both=[qa,pilot,...f.extra];
    const p=await f.reader.directory({centerIds:both,contactDisplayCenterId:qa,limit:100,now});
    const tail=await f.reader.directory({centerIds:both,contactDisplayCenterId:qa,limit:100,offset:100,now});
    assert.equal(p.total,107);
    const all=[...p.items,...tail.items];assert.equal(new Set(all.map(x=>x.id)).size,107);
    assert.ok(all.every(x=>x.contactDisplay===undefined&&x.maskedContact.includes("•••")));
    const cross=all.find(x=>x.id===qaIds[0]);assert.equal(cross.linkedStudentCount,2);assert.deepEqual([...cross.centers].sort(),["Pilot","QA"]);
    const global=await f.reader.directory({limit:100,now,contactDisplayCenterId:qa});assert.equal(global.total,107);assert.ok(global.items.every(x=>x.contactDisplay===undefined));
    const none=await f.reader.directory({centerIds:[],limit:100,now});assert.equal(none.total,0);assert.deepEqual(none.items,[]);
    const pilotOnly=await f.reader.directory({centerIds:[pilot],contactDisplayCenterId:pilot,limit:100,now});
    assert.equal(pilotOnly.total,3);assert.ok(pilotOnly.items.every(x=>x.centers.length===1&&x.centers[0]==="Pilot"));
    assert.ok(!pilotOnly.items.some(x=>x.id===qaIds[1]));assert.ok(f.trace.every(x=>x.count<=100));
  }finally{f.sql.close()}
});
