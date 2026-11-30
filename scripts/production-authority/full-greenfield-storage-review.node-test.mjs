import test from "node:test";
import assert from "node:assert/strict";
import {reviewFullGreenfieldStorage as review,reviewProposedGreenfieldBindings as projectionReview} from "./full-greenfield-storage-review.mjs";
const id=n=>n.repeat(8)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(12);
const mode="FULL_GREENFIELD_STORAGE_REVIEW", sourceSha="a".repeat(40),mediaBindingPolicy="RETAIN_PUBLIC_MEDIA",publicOrigin="https://assets.pinohouse.art";
const plan={mode,sourceSha,mediaBindingPolicy,retainAllR2:true,publicOrigin,unusedMedia:"unused-media",migrationCount:214,
baseline:{DB:id("1"),MEDIA:"legacy-media",STAFF_DOCUMENTS:"legacy-docs"},
target:{DB:id("2"),MEDIA:"legacy-media",MEMBER_MEDIA:"fresh-member",STAFF_DOCUMENTS:"fresh-docs"},
protected:{databases:[id("1"),id("3"),id("4")],buckets:["legacy-media","legacy-docs","unused-media","staging-media","dev-media","external-assets"]}};
const empty=name=>({name,objectCount:0,workerBindings:0,customDomains:0,managedPublic:false});
const observed={mode,sourceSha,mediaBindingPolicy,retainAllR2:true,deletedBucketCount:0,deletedObjectCount:0,currentMain:sourceSha,baseline:{...plan.baseline},baselineTraffic:100,target:{
DB:plan.target.DB,databaseBindings:0,migrationCount:214,foreignKeyViolations:0,quickCheck:"ok",identityBusinessCountsZero:true,
publicMedia:{name:plan.baseline.MEDIA,origin:publicOrigin,customDomainActive:true,existingConsumersPreserved:true},
unusedMedia:empty(plan.unusedMedia),buckets:["MEMBER_MEDIA","STAFF_DOCUMENTS"].map(binding=>({binding,...empty(plan.target[binding])}))}};
test("approved A yields only a nondeployable plan",()=>{
 const p=JSON.stringify(plan),o=JSON.stringify(observed),r=review(plan,observed);
 assert.equal(r.status,"PLAN_ONLY");assert.deepEqual(r.reasons,[]);
 for(const k of ["releaseAuthorized","deployable","rollbackAuthorized","deleteAuthorized"])assert.equal(r[k],false);
 assert.ok(r.missingProofs.includes("one-step-staff-registration-and-negative-acl"));assert.ok(r.missingProofs.includes("media-delivery"));
 assert.equal(JSON.stringify(plan),p);assert.equal(JSON.stringify(observed),o);
});
const cases=[
["old db",p=>p.target.DB=p.baseline.DB,"DATABASE_ISOLATION"],
["staging db",p=>p.target.DB=p.protected.databases[1],"PROTECTED_DATABASE_ALIAS"],
["new public media",p=>p.target.MEDIA="fresh-media","RETAIN_PUBLIC_MEDIA"],
["old documents",p=>p.target.STAFF_DOCUMENTS=p.baseline.STAFF_DOCUMENTS,"BUCKET_ISOLATION"],
["private public bucket alias",p=>p.target.MEMBER_MEDIA=p.target.MEDIA,"BUCKET_ISOLATION"],
["shared bucket",p=>p.target.MEMBER_MEDIA="external-assets","PROTECTED_BUCKET_ALIAS"],
["unused bucket reused",p=>p.target.MEMBER_MEDIA=p.unusedMedia,"UNUSED_MEDIA_UNPROVEN"],
["duplicate new bucket",p=>p.target.STAFF_DOCUMENTS=p.target.MEMBER_MEDIA,"BUCKET_ISOLATION"],
["missing inventory",p=>delete p.protected,"INVENTORY_MISSING"],
["legacy mode",p=>p.mode="FRESH_D1_PREFLIGHT","MODE_MISMATCH"],
["obsolete all-new profile",p=>p.mediaBindingPolicy="ALL_NEW","MODE_MISMATCH"],
["legacy bucket omitted",p=>p.protected.buckets=p.protected.buckets.filter(x=>x!==p.baseline.MEDIA),"PROTECTED_BUCKET_ALIAS"]];
for(const [name,mut,reason] of cases)test(name,()=>{const p=structuredClone(plan);mut(p);const r=review(p,observed);assert.equal(r.status,"HOLD");assert.ok(r.reasons.includes(reason),r.reasons.join(","));assert.equal(r.releaseAuthorized,false)});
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
["documents public",o=>o.target.buckets[1].managedPublic=true,"BUCKET_READBACK:STAFF_DOCUMENTS"],
["documents domain",o=>o.target.buckets[1].customDomains=1,"BUCKET_READBACK:STAFF_DOCUMENTS"],
["member not empty",o=>o.target.buckets[0].objectCount=1,"BUCKET_READBACK:MEMBER_MEDIA"],
["member shared",o=>o.target.buckets[0].workerBindings=1,"BUCKET_READBACK:MEMBER_MEDIA"],
["documents wrong name",o=>o.target.buckets[1].name="legacy-docs","BUCKET_READBACK:STAFF_DOCUMENTS"],
["public domain removed",o=>o.target.publicMedia.customDomainActive=false,"PUBLIC_MEDIA_READBACK"],
["shared consumer lost",o=>o.target.publicMedia.existingConsumersPreserved=false,"PUBLIC_MEDIA_READBACK"],
["unused media bound",o=>o.target.unusedMedia.workerBindings=1,"UNUSED_MEDIA_UNPROVEN"],
["unused media missing",o=>delete o.target.unusedMedia,"UNUSED_MEDIA_UNPROVEN"],
["bucket deleted",o=>o.deletedBucketCount=1,"R2_RETENTION_UNPROVEN"],
["object deletion unknown",o=>delete o.deletedObjectCount,"R2_RETENTION_UNPROVEN"]];
for(const [name,mut,reason] of drift)test(name,()=>{const o=structuredClone(observed);mut(o);const r=review(plan,o);assert.equal(r.status,"HOLD");assert.ok(r.reasons.includes(reason),r.reasons.join(","));assert.equal(r.releaseAuthorized,false);assert.equal(r.deleteAuthorized,false)});
test("malformed input remains HOLD",()=>assert.equal(review(null,null).status,"HOLD"));
const projected={...plan.target,MEMBER_MEDIA_BUCKET_IDENTITY:plan.target.MEMBER_MEDIA,publicOrigin,workersDev:false,previewUrls:false};
test("approved config projection is review only",()=>assert.deepEqual(projectionReview(plan,projected),{status:"REVIEW_BINDINGS_ONLY",reason:"APPROVED_PROJECTION_MATCH",releaseAuthorized:false,deployable:false}));
for(const patch of [{DB:plan.baseline.DB},{MEDIA:plan.unusedMedia},{STAFF_DOCUMENTS:plan.baseline.STAFF_DOCUMENTS},{MEMBER_MEDIA_BUCKET_IDENTITY:plan.target.MEDIA},{publicOrigin:"https://other.invalid"},{workersDev:true},{previewUrls:true},{extra:"x"}])test("projection rejects drift "+JSON.stringify(patch),()=>assert.equal(projectionReview(plan,{...projected,...patch}).status,"HOLD"));
