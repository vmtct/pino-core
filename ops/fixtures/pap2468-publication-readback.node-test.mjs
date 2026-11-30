import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPublicationMetadataReadback,verifyPublicationMetadata} from './pap2468-publication-readback.mjs';
const id=n=>'00000000-0000-7000-8000-'+String(n).padStart(12,'0');
const target={environment:'staging',cell:'official-staging',databaseName:'pino-core-staging',databaseId:'a1eb92f1-66b8-4f03-a01b-73dfec1480f4',mediaBucket:'pino-member-media-staging',coreSha:'a'.repeat(40),teamSha:'b'.repeat(40)};
const fixture={producerReceipt:'PAP-2432#1',postId:id(1),personId:id(2),studentId:id(3),centerId:id(4),programKey:'AFTERSCHOOL',submittedVersion:4,editorialVersion:5,attachmentIds:[id(5)]};
function row(f,i=0){
 return {post_id:f.postId,subject_person_id:f.personId,student_id:f.studentId,center_id:f.centerId,program_key:f.programKey,submitted_version:f.submittedVersion,editorial_version:f.editorialVersion,attachment_id:f.attachmentIds[i],position:i+1,source_position:i+1,editorial_action:'PUBLISH',expected_media_count:f.attachmentIds.length,order_matches:1,submitted_pin_matches:1,protected_media_metadata_matches:1,editorial_audit_matches:1,submission_audit_matches:1};
}
function input(f=fixture){
 return {target:{...target},fixture:structuredClone(f),asOf:'2026-11-30T07:32:00.000Z',proof:{target:{...target},observedAt:'2026-11-30T07:31:34.733Z',bindingCheckedAt:'2026-11-30T07:30:45.727Z',coreDeploymentId:id(8),teamDeploymentId:id(9),bindingVerified:true,rows:f.attachmentIds.map((_,i)=>row(f,i)),meta:{changed_db:false,rows_written:0,changes:0}}};
}
test('fixed parameterized exact-scope SELECT; cannot create, update, or execute',()=>{
 const q=buildPublicationMetadataReadback(target,fixture);
 assert.match(q.sql,/^SELECT /);assert.equal(q.sql.includes(fixture.postId),false);assert.deepEqual(q.params,[target.mediaBucket,fixture.postId,fixture.personId,fixture.studentId,fixture.centerId,fixture.programKey]);
 assert.equal(q.mutationAuthorized,false);
 assert.throws(()=>buildPublicationMetadataReadback({...target,environment:'production'},fixture),/UNADMITTED_TARGET/);
 assert.throws(()=>buildPublicationMetadataReadback(target,{...fixture,postId:"' OR 1=1--"}),/INVALID_FIXTURE/);
});
test('actual metadata evidence can never authorize member or E2E',()=>{
 const i=input(),r=verifyPublicationMetadata(i);
 assert.equal(r.disposition,'PRODUCER_METADATA_VERIFIED');assert.equal(r.e2e,'NOT_RUN');assert.equal(r.readerEntitlement,'NOT_VERIFIED');assert.equal(r.protectedMediaBytes,'NOT_VERIFIED');assert.equal(r.mutationAuthorized,false);assert.equal(r.fixtureDisposition,'RETAIN');
 assert.match(r.evidenceDigest,/^[a-f0-9]{64}$/);assert.deepEqual(verifyPublicationMetadata(i),r);
});
test('MyTime SQL null relation and exact own Person',()=>{
 const f={...fixture,programKey:'MYTIME',studentId:null};const q=buildPublicationMetadataReadback(target,f);
 assert.match(q.sql,/p\.student_id IS NULL/);assert.equal(q.params.length,5);
 assert.equal(verifyPublicationMetadata(input(f)).disposition,'PRODUCER_METADATA_VERIFIED');
});
for(const [field,value] of Object.entries({post_id:id(99),subject_person_id:id(99),student_id:id(99),center_id:id(99),program_key:'MYTIME',submitted_version:3,editorial_version:6,editorial_action:'HIDE',attachment_id:id(99),position:2,source_position:0,expected_media_count:2,order_matches:0,submitted_pin_matches:0,protected_media_metadata_matches:0,editorial_audit_matches:0,submission_audit_matches:0})){
 test('reject mismatched '+field,()=>{const i=input();i.proof.rows[0][field]=value;assert.throws(()=>verifyPublicationMetadata(i));});
}
test('reject missing/duplicated rows and extra PII fields',()=>{
 for(const rows of [[],[row(fixture),row(fixture)],[{...row(fixture),caption:'not allowed'}]]){
  const i=input();i.proof.rows=rows;assert.throws(()=>verifyPublicationMetadata(i));
 }
});
test('two pins are valid only with exact order, distinct source positions and complete count',()=>{
 const f={...fixture,attachmentIds:[id(5),id(6)]};const i=input(f);
 assert.equal(verifyPublicationMetadata(i).attachmentCount,2);
 i.proof.rows[1].source_position=1;assert.throws(()=>verifyPublicationMetadata(i),/MEDIA_ORDER_MISMATCH/);
});
test('reject stale, future, changed target, and unproven bindings',()=>{
 for(const patch of [{bindingVerified:false},{observedAt:'2026-11-30T07:33:00.000Z'},{bindingCheckedAt:'2026-11-30T07:00:00.000Z'},{target:{...target,coreSha:'c'.repeat(40)}}]){
  const i=input();Object.assign(i.proof,patch);assert.throws(()=>verifyPublicationMetadata(i));
 }
});
test('reject uncertain readback write metadata',()=>{
 for(const patch of [{changed_db:true},{rows_written:1},{changes:1}]){
  const i=input();Object.assign(i.proof.meta,patch);assert.throws(()=>verifyPublicationMetadata(i),/NOT_READ_ONLY/);
 }
});
