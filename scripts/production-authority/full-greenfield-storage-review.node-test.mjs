import test from "node:test";
import assert from "node:assert/strict";
import {reviewFullGreenfieldStorage as review} from "./full-greenfield-storage-review.mjs";
const id=n=>n.repeat(8)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(12);
const mode="FULL_GREENFIELD_STORAGE_REVIEW", sourceSha="a".repeat(40);
const plan={mode,sourceSha,migrationCount:214,baseline:{DB:id("1"),MEDIA:"legacy-media",STAFF_DOCUMENTS:"legacy-docs"},
target:{DB:id("2"),MEDIA:"fresh-media",MEMBER_MEDIA:"fresh-member",STAFF_DOCUMENTS:"fresh-docs"},
protected:{databases:[id("3"),id("4")],buckets:["staging-media","dev-media","external-assets"]}};
const observed={mode,sourceSha,currentMain:sourceSha,baseline:{...plan.baseline},baselineTraffic:100,target:{
DB:plan.target.DB,databaseBindings:0,migrationCount:214,foreignKeyViolations:0,quickCheck:"ok",identityBusinessCountsZero:true,
buckets:["MEDIA","MEMBER_MEDIA","STAFF_DOCUMENTS"].map(binding=>({binding,name:plan.target[binding],objectCount:0,workerBindings:0,customDomains:0,managedPublic:false}))}};
const cases=[
["old db",p=>p.target.DB=p.baseline.DB,"DATABASE_ISOLATION"],
["staging db",p=>p.target.DB=p.protected.databases[0],"PROTECTED_DATABASE_ALIAS"],
["old media",p=>p.target.MEDIA=p.baseline.MEDIA,"BUCKET_ISOLATION"],
["old documents",p=>p.target.STAFF_DOCUMENTS=p.baseline.STAFF_DOCUMENTS,"BUCKET_ISOLATION"],
["shared bucket",p=>p.target.MEMBER_MEDIA=p.protected.buckets[2],"PROTECTED_BUCKET_ALIAS"],
["duplicate new bucket",p=>p.target.STAFF_DOCUMENTS=p.target.MEDIA,"BUCKET_ISOLATION"],
["missing inventory",p=>delete p.protected,"INVENTORY_MISSING"],
["legacy mode",p=>p.mode="FRESH_D1_PREFLIGHT","MODE_MISMATCH"]];
test("all-new storage yields only a nondeployable plan with unresolved proofs",()=>{
 const p=JSON.stringify(plan),o=JSON.stringify(observed),r=review(plan,observed);
 assert.equal(r.status,"PLAN_ONLY");assert.deepEqual(r.reasons,[]);
 assert.equal(r.releaseAuthorized,false);assert.equal(r.deployable,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.deleteAuthorized,false);
 assert.ok(r.missingProofs.includes("one-step-staff-registration-and-negative-acl"));
 assert.equal(JSON.stringify(plan),p);assert.equal(JSON.stringify(observed),o);
});
for(const [name,mut,reason] of cases)test(name,()=>{const p=structuredClone(plan);mut(p);const r=review(p,observed);assert.equal(r.status,"HOLD");assert.ok(r.reasons.includes(reason));assert.equal(r.releaseAuthorized,false)});
const drift=[
["main drift",o=>o.currentMain="b".repeat(40),"SOURCE_DRIFT"],
["baseline drift",o=>o.baseline.DB=id("9"),"BASELINE_DRIFT:DB"],
["split traffic",o=>o.baselineTraffic=50,"BASELINE_TRAFFIC_DRIFT"],
["candidate bound",o=>o.target.databaseBindings=1,"CANDIDATE_DB_READBACK"],
["migration drift",o=>o.target.migrationCount=213,"CANDIDATE_SCHEMA_READBACK"],
["nonempty database",o=>o.target.identityBusinessCountsZero=false,"CANDIDATE_SCHEMA_READBACK"],
["foreign keys",o=>o.target.foreignKeyViolations=1,"CANDIDATE_SCHEMA_READBACK"],
["integrity",o=>o.target.quickCheck="bad","CANDIDATE_SCHEMA_READBACK"],
["missing bucket",o=>o.target.buckets.pop(),"BUCKET_READBACK_COUNT"],
["documents public",o=>o.target.buckets[2].managedPublic=true,"BUCKET_READBACK:STAFF_DOCUMENTS"],
["documents domain",o=>o.target.buckets[2].customDomains=1,"BUCKET_READBACK:STAFF_DOCUMENTS"],
["media not empty",o=>o.target.buckets[0].objectCount=1,"BUCKET_READBACK:MEDIA"],
["member shared",o=>o.target.buckets[1].workerBindings=1,"BUCKET_READBACK:MEMBER_MEDIA"],
["documents wrong name",o=>o.target.buckets[2].name="legacy-docs","BUCKET_READBACK:STAFF_DOCUMENTS"]];
for(const [name,mut,reason] of drift)test(name,()=>{const o=structuredClone(observed);mut(o);const r=review(plan,o);assert.equal(r.status,"HOLD");assert.ok(r.reasons.includes(reason));assert.equal(r.releaseAuthorized,false);assert.equal(r.deleteAuthorized,false)});
test("malformed input remains HOLD",()=>assert.equal(review(null,null).status,"HOLD"));
