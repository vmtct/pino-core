import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewFullGreenfieldArtifacts as review} from './full-greenfield-artifacts-review.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),bytes=o=>Buffer.from(JSON.stringify(o)),id=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);
const base={env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production'},secrets:{required:['SYNTHETIC_REQUIRED_NAME']},d1_databases:[{binding:'DB',database_id:id('1'),database_name:'old-db',migrations_dir:'migrations'}],r2_buckets:[{binding:'MEDIA',bucket_name:'public-media'},{binding:'STAFF_DOCUMENTS',bucket_name:'old-docs'}]},staging:{name:'stage'}}};
const overlay=structuredClone(base),p=overlay.env.production;p.d1_databases[0].database_id=id('2');p.d1_databases[0].database_name='new-db';p.r2_buckets[1].bucket_name='fresh-docs';p.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:'fresh-member'});p.vars.MEMBER_MEDIA_BUCKET_IDENTITY='fresh-member';
const migrations=[{name:'0001_test.sql',bytes:Buffer.from('CREATE TABLE fixture (id INTEGER);')},{name:'0002_test.sql',bytes:Buffer.from('CREATE TABLE extra (id INTEGER);')}];
const baselineConfig=bytes(base),proposedConfig=bytes(overlay),bundle=Buffer.from('synthetic bundle');
const expected={mode:'FULL_GREENFIELD',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',retainAllR2:true,noLegacyIdentityTransfer:true,sourceSha:'a'.repeat(40),baseline:{DB:id('1'),MEDIA:'public-media',STAFF_DOCUMENTS:'old-docs'},target:{DB:id('2'),databaseName:'new-db',MEDIA:'public-media',STAFF_DOCUMENTS:'fresh-docs',MEMBER_MEDIA:'fresh-member'},unusedMedia:'unused-media',baselineConfigDigest:hash(baselineConfig),bindingConfigDigest:hash(proposedConfig),bundleDigest:hash(bundle),schemaDigest:hash(JSON.stringify(migrations.map(m=>({name:m.name,sha256:hash(m.bytes)})))),migrationCount:2};
const tables='access_users access_roles access_role_assignments access_staff_password_credentials persons centers workforce_staff_members workforce_staff_registration_requests parent_users student_profiles subscriptions running_classes access_bootstrap_state access_person_view_sessions delivery_opening_evidence_events delivery_checklist_item_revisions delivery_running_class_checklist_revisions delivery_class_checklist_snapshots pinoria_guest_house_visits pinoria_guest_house_visit_receipts'.split(' ');
const observed={sourceSha:expected.sourceSha,currentMain:expected.sourceSha,candidateDbId:id('2'),liveDbId:id('1'),databaseBindings:0,ledger:migrations.map(m=>m.name),quickCheck:'ok',foreignKeyViolations:0,temporaryRebuildTables:0,counts:Object.fromEntries(tables.map(k=>[k,0]))};
const good={expected,baselineConfig,proposedConfig,bundle,migrations,observed};
test('exact bytes and supplied blank ledger yield consistency only, no provenance or authority',()=>{
 const r=review(good);assert.equal(r.status,'REVIEW_ARTIFACT_CONSISTENCY_ONLY',r.reason);assert.equal(r.evidence.blankTables,20);
 for(const k of ['provenanceVerified','releaseAuthorized','deployable','rollbackAuthorized','reopenAuthorized','deleteAuthorized'])assert.equal(r[k],false);
});
for(const [label,patch] of [
 ['bad source',{observed:{...observed,currentMain:'b'.repeat(40)}}],
 ['legacy policy',{expected:{...expected,noLegacyIdentityTransfer:false}}],
 ['old DB alias',{expected:{...expected,target:{...expected.target,DB:id('1')}}}],
 ['old documents alias',{expected:{...expected,target:{...expected.target,STAFF_DOCUMENTS:'old-docs'}}}],
 ['bundle bytes',{bundle:Buffer.from('changed')}],
 ['config bytes',{proposedConfig:Buffer.from('{}')}],
 ['SQL bytes',{migrations:[migrations[0],{...migrations[1],bytes:Buffer.from('changed')}]}],
 ['ledger order',{observed:{...observed,ledger:[...observed.ledger].reverse()}}],
 ['missing count',{observed:{...observed,counts:{...observed.counts,pinoria_guest_house_visits:undefined}}}],
 ['nonblank',{observed:{...observed,counts:{...observed.counts,persons:1}}}],
 ['bound DB',{observed:{...observed,databaseBindings:1}}],
 ['foreign key error',{observed:{...observed,foreignKeyViolations:1}}],
 ['rebuild temp table',{observed:{...observed,temporaryRebuildTables:1}}]
])test('artifact review holds on '+label,()=>{const r=review({...good,...patch});assert.equal(r.status,'HOLD');assert.equal(r.releaseAuthorized,false);});
for(const [label,change] of [
 ['unrelated env',x=>x.env.staging.name='wrong'],
 ['public ingress',x=>x.env.production.workers_dev=true],
 ['secret declaration',x=>x.env.production.secrets.required=[]],
 ['unknown binding',x=>x.env.production.r2_buckets.push({binding:'EXTRA',bucket_name:'unapproved'})],
 ['old R2',x=>x.env.production.r2_buckets[1].bucket_name='old-docs'],
 ['wrong identity',x=>x.env.production.vars.MEMBER_MEDIA_BUCKET_IDENTITY='old-docs']
])test('rehashed unapproved config still holds: '+label,()=>{
 const x=structuredClone(overlay);change(x);const proposedConfig=bytes(x);const r=review({...good,proposedConfig,expected:{...expected,bindingConfigDigest:hash(proposedConfig)}});assert.equal(r.status,'HOLD');assert.equal(r.reason,'UNAPPROVED_CONFIG_DELTA');
});
