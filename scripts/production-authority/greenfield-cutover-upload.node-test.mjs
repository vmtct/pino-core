import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareCutoverUpload} from './greenfield-cutover-upload.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const core='a'.repeat(40), old='11111111-1111-1111-1111-111111111111', deployment='33333333-3333-3333-3333-333333333333';
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017',retainAllR2:true,legacyIdentityTransfer:false};
const authority={releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,providerEvidenceVerified:false};
const config={main:'src/index.ts',keep_vars:true,env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:target.memberMedia,PINO_GREENFIELD_INGRESS_MODE:'HOLD'},d1_databases:[{binding:'DB',database_id:target.candidateDb}],r2_buckets:[{binding:'MEDIA',bucket_name:target.media},{binding:'MEMBER_MEDIA',bucket_name:target.memberMedia},{binding:'STAFF_DOCUMENTS',bucket_name:target.staffDocuments}],secrets:{required:['STAFF_PASSWORD_PEPPER']}}}};
function fixture({cfg=config,bundle=Buffer.from('export default {fetch(){return new Response("fixture")}}'),changeManifest=x=>x,changeReview=x=>x}={}){
 const configBytes=Buffer.from(JSON.stringify(cfg)),bundleBytes=Buffer.from(bundle);
 const producer={runId:10,attempt:1,artifactId:11,archiveDigest:'sha256:'+'b'.repeat(64),sourceEvidenceHash:'c'.repeat(64),bundleEvidenceHash:'d'.repeat(64),schemaDigest:'e'.repeat(64),migrationCount:219,configDigest:hash(configBytes),bundleDigest:hash(bundleBytes)};
 const consumer={runId:12,attempt:1,artifactId:13,archiveDigest:'sha256:'+'f'.repeat(64),receiptHash:'1'.repeat(64)};
 const sourceManifest={source:{core},predecessor:{version:old,deployment},target,artifacts:{producer,consumer}};
 const manifest=changeManifest({kind:'PINO_GREENFIELD_RELEASE_MANIFEST_V1',mode:'GREENFIELD_CLEAN_CUTOVER',status:'IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY',sourceManifest,sourceManifestSha256:hash(JSON.stringify(sourceManifest)),...authority});
 const review=changeReview({kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:core,sourceEvidence:producer,reviewRunId:12,reviewAttempt:1,reviewArtifactId:13,reviewArchiveDigest:consumer.archiveDigest,reviewReceiptHash:consumer.receiptHash,apiProvenanceAttested:false,...authority});
 return {manifest,manifestSha256:hash(JSON.stringify(manifest)),runId:123,review,configBytes,bundleBytes};
}
test('prepares only exact pinned immutable bytes and fixed no-bundle upload arguments, no authority',()=>{
 const x=fixture(),r=prepareCutoverUpload(x);
 assert.equal(r.status,'CUTOVER_UPLOAD_INPUT_REVIEW_ONLY');assert.equal(r.releaseAuthorized,false);assert.equal(r.uploadAuthorized,false);
 assert.equal(r.bundleSha256,hash(x.bundleBytes));assert.equal(r.configSha256,hash(x.configBytes));
 assert.deepEqual(r.args.slice(0,9),['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict']);
 assert.ok(r.dryRunArgs.includes('--dry-run'));assert.ok(!r.args.includes('--dry-run'));assert.ok(!r.args.includes('--preview-alias'));
});
for(const [name,change] of [
 ['manifest digest drift',x=>({...x,manifestSha256:'0'.repeat(64)})],
 ['bundle bytes drift',x=>({...x,bundleBytes:Buffer.from('different')})],
 ['config bytes drift',x=>({...x,configBytes:Buffer.from('{}')})],
 ['review producer drift',()=>fixture({changeReview:r=>({...r,sourceEvidence:{...r.sourceEvidence,artifactId:999}})})],
 ['review receipt drift',()=>fixture({changeReview:r=>({...r,reviewReceiptHash:'2'.repeat(64)})})],
 ['wrong target even if pinned',()=>fixture({cfg:{...config,env:{production:{...config.env.production,d1_databases:[{binding:'DB',database_id:target.oldDb}]}}}})],
 ['open candidate even if exact config pinned',()=>fixture({cfg:{...config,env:{production:{...config.env.production,vars:{...config.env.production.vars,PINO_GREENFIELD_INGRESS_MODE:'OPEN'}}}}})],
 ['missing ingress HOLD',()=>{const cfg=structuredClone(config);delete cfg.env.production.vars.PINO_GREENFIELD_INGRESS_MODE;return fixture({cfg});}],
 ['preview enabled',()=>fixture({cfg:{...config,env:{production:{...config.env.production,preview_urls:true}}}})],
 ['route mutation configuration',()=>fixture({cfg:{...config,env:{production:{...config.env.production,routes:[{pattern:'example.com/*'}]}}}})],
 ['extra R2 alias',()=>fixture({cfg:{...config,env:{production:{...config.env.production,r2_buckets:[...config.env.production.r2_buckets,{binding:'EXTRA',bucket_name:target.media}]}}}})],
 ['authority assertion',()=>fixture({changeReview:r=>({...r,releaseAuthorized:true})})]
])test('HOLD: '+name,()=>assert.throws(()=>prepareCutoverUpload(change(fixture())),/^Error: CUTOVER_/));
