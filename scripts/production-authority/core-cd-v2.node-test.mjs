import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BASELINE, LEGACY, reconcileProductionConfig, assertCanonicalTarget, compareServingBaseline, reviewRoutineLane} from './core-cd-v2-baseline.mjs';
import {canonicalJson, hashCanonical, hashBytes, noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate, canonicalManifestBytes, parseCanonicalManifestBytes, reviewAuthorityShape, compareCandidateObservations} from './core-cd-v2-manifest.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url));
const config=()=>JSON.parse(read('wrangler.jsonc'));
const proposed=()=>JSON.parse(read('ops/core-cd-v2/wrangler-candidate.json'));
const H=(s='a')=>s.repeat(64), S=(s='a')=>s.repeat(40);
const U=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const closed=r=>Object.entries(noAuthority).forEach(([k,v])=>assert.equal(r[k],v,k));
const hold=r=>{assert.equal(r.status,'HOLD');closed(r)};
test('exact deterministic candidate bytes; development and staging identical',()=>{
 const source=config(), out=reconcileProductionConfig(source), target=proposed();
 assert.deepEqual(out.config,target); assert.equal(out.configSha256,hashBytes(read('ops/core-cd-v2/wrangler-candidate.json')));
 assert.deepEqual(source.env.staging,target.env.staging);
 assert.deepEqual({...source,env:undefined},{...target,env:undefined});
 assert.equal(source.env.production.d1_databases[0].database_id,LEGACY.dbId);
 assert.equal(target.env.production.d1_databases[0].database_id,BASELINE.d1.id);
 assert.deepEqual(target.env.production.secrets,source.env.production.secrets);
 closed(out);closed(assertCanonicalTarget(target));
});
for(const [name,change] of [
 ['old D1',c=>c.env.production.d1_databases[0].database_id=LEGACY.dbId],
 ['wrong D1 name',c=>c.env.production.d1_databases[0].database_name=LEGACY.dbName],
 ['old private docs',c=>c.env.production.r2_buckets[1].bucket_name=LEGACY.docs],
 ['missing member media',c=>c.env.production.r2_buckets.pop()],
 ['duplicate DB',c=>c.env.production.d1_databases.push(c.env.production.d1_databases[0])],
 ['preview database override',c=>c.env.production.d1_databases[0].preview_database_id=LEGACY.dbId],
 ['staging alias',c=>c.env.staging.d1_databases[0].database_id=BASELINE.d1.id],
 ['dev alias',c=>c.d1_databases[0].database_id=BASELINE.d1.id],
 ['preview URL enabled',c=>c.env.production.preview_urls=true],
 ['workers.dev enabled',c=>c.env.production.workers_dev=true],
 ['new route',c=>c.env.production.routes=['example.invalid/*']],
 ['extra service binding',c=>c.env.production.services=[{binding:'X',service:'other'}]],
 ['wrong ingress mode',c=>c.env.production.vars.PINO_GREENFIELD_INGRESS_MODE='HOLD'],
 ['secret in vars',c=>c.env.production.vars.PARENT_PIN_PEPPER='synthetic'],
 ['missing required secret name',c=>c.env.production.secrets.required.pop()],
 ['ZALO runtime-managed var',c=>c.env.production.vars.ZALO_APP_ID='123'],
 ['unreviewed feature flag',c=>c.env.production.vars.FEATURE_X='true'],
 ['R2 preview alias',c=>c.env.production.r2_buckets[0].preview_bucket_name='wrong']
])test('target rejects '+name,()=>{const c=proposed();change(c);assert.throws(()=>assertCanonicalTarget(c))});
const env=result=>({success:true,errors:[],result});
function provider(){
 const bindings=[{name:'DB',type:'d1',id:BASELINE.d1.id},{name:'CF_VERSION_METADATA',type:'version_metadata'},{name:'ZALO_APP_ID',type:'plain_text',text:'synthetic'}];
 for(const [name,bucket_name] of Object.entries(BASELINE.r2))bindings.push({name,type:'r2_bucket',bucket_name});
 for(const [name,text] of Object.entries(BASELINE.vars))bindings.push({name,type:'plain_text',text});
 for(const name of BASELINE.requiredSecretNames)bindings.push({name,type:'secret_text'});
 const predecessor={versionId:U(1),deploymentId:U(2)};
 return {accountId:BASELINE.accountId,worker:BASELINE.worker,expectedPredecessor:predecessor,deployments:env({deployments:[{id:U(2),versions:[{version_id:U(1),percentage:100}]}]}),version:env({id:U(1),metadata:{has_preview:true},resources:{bindings:structuredClone(bindings)}}),settings:env({bindings:structuredClone(bindings)}),subdomain:env({enabled:false,previews_enabled:false}),database:env({uuid:BASELINE.d1.id,name:BASELINE.d1.name}),privateBuckets:Object.fromEntries(['MEMBER_MEDIA','STAFF_DOCUMENTS'].map(k=>[k,{bucketName:BASELINE.r2[k],managed:env({enabled:false}),custom:env({domains:[]})}]))};
}
test('raw GET fixture comparison does not infer provider authority from has_preview',()=>{const r=compareServingBaseline(provider());assert.equal(r.status,'BASELINE_MATCH_FIXTURE_ONLY');closed(r)});
for(const [name,change] of [
 ['wrong account',x=>x.accountId='wrong'],
 ['wrong worker',x=>x.worker='pino-core-staging'],
 ['wrong predecessor',x=>x.deployments.result.deployments[0].id=U(9)],
 ['split traffic',x=>x.deployments.result.deployments[0].versions[0].percentage=95],
 ['old D1 version',x=>x.version.result.resources.bindings[0].id=LEGACY.dbId],
 ['D1 metadata drift',x=>x.database.result.name=LEGACY.dbName],
 ['conflicting D1 aliases',x=>x.settings.result.bindings[0].database_id=LEGACY.dbId],
 ['missing secret name',x=>x.version.result.resources.bindings.pop()],
 ['extra binding',x=>x.version.result.resources.bindings.push({name:'X',type:'plain_text'})],
 ['duplicate binding',x=>x.settings.result.bindings.push(x.settings.result.bindings[0])],
 ['live preview enabled',x=>x.subdomain.result.previews_enabled=true],
 ['private bucket public',x=>x.privateBuckets.MEMBER_MEDIA.managed.result.enabled=true],
 ['private custom domain',x=>x.privateBuckets.STAFF_DOCUMENTS.custom.result.domains=['example.invalid']],
 ['failed provider read',x=>x.version.success=false],
 ['incomplete envelope',x=>delete x.settings.errors]
])test('provider comparison HOLD: '+name,()=>{const x=provider();change(x);hold(compareServingBaseline(x))});
for(const name of ['core-production-release.yml','core-production-migrations-0135-0136.yml','production-runtime-secret-bootstrap.yml','production-release-recovery-watchdog.yml','pre-ga-production-reset.yml','core-greenfield-production-release.yml','prod-syllabus-reconciliation.yml','unknown.yml'])test('legacy/unknown lane HOLD: '+name,()=>hold(reviewRoutineLane({workflowPath:'.github/workflows/'+name,tier:'R1',config:proposed()})));
test('new lane remains review-only; structural and old targets HOLD',()=>{
 const w='.github/workflows/core-production-cd.yml';
 closed(reviewRoutineLane({workflowPath:w,tier:'R1',config:proposed()}));
 assert.equal(reviewRoutineLane({workflowPath:w,tier:'R1',config:proposed()}).status,'ROUTINE_LANE_CONTRACT_REVIEW_ONLY');
 hold(reviewRoutineLane({workflowPath:w,tier:'R3',config:proposed()}));
 hold(reviewRoutineLane({workflowPath:w,tier:'R1',config:config()}));
});
function manifest(){
 const sha=S(), run=(workflow,n)=>({workflow,workflowId:n,runId:n+10,attempt:1,sourceSha:sha,jobIds:[n+100,n+101],receiptSha256:H('b')});
 return {kind:'PINO_CORE_CD_V2_CANDIDATE_V1',schemaVersion:1,source:{repository:'vmtct/pino-core',ref:'refs/heads/main',sha,mergePr:10,mergeCommit:sha,controlSha:S('b')},ci:run('.github/workflows/ci.yml',1),staging:{run:run('.github/workflows/candidate-staging-deploy.yml',3),versionId:U(3),deploymentId:U(4),qualifiedBundleSha256:H(),configSha256:H('c'),acceptanceSha256:H('d'),securitySha256:H('e')},artifact:{bundleSha256:H(),modules:[{name:'index.js',sha256:H('c')}],lockfileSha256:H('d'),toolchain:{node:'24.19.0',wrangler:'4.0.0'},productionConfigSha256:hashBytes(read('ops/core-cd-v2/wrangler-candidate.json'))},target:{accountId:BASELINE.accountId,worker:BASELINE.worker,environment:BASELINE.environment,predecessorVersionId:U(1),predecessorDeploymentId:U(2),bindingContractSha256:hashCanonical(BASELINE)},migrations:{before:[{name:'0001_first.sql',sha256:H()}],delta:[],beforeHead:'0001_first.sql',classification:'NONE',qualificationSha256:null},features:{included:['FEATURE-1'],activeHolds:['FEATURE-2'],accepted:[{id:'FEATURE-1',sourceSha:sha,evidenceSha256:H('b')}],securityEvidenceSha256:H('e')},dependencies:[{id:'team',repository:'vmtct/pino-team-os',versionId:U(5),deploymentId:U(6),contractSha256:H('d')}],risk:{tier:'R1',safetyClass:'B',signals:['BOUNDED_RUNTIME_MUTATION'],structuralChange:false,qualificationSha256:H('f')},allowedActions:['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'],issuedAt:'2026-12-11T08:00:00.000Z',expiresAt:'2026-12-11T09:00:00.000Z'};
}
function r2(){
 const m=manifest();
 m.risk={...m.risk,tier:'R2',safetyClass:'C',signals:['DATABASE_OR_DATA_MIGRATION']};
 m.migrations={...m.migrations,delta:[{name:'0002_additive.sql',sha256:H('b')}],classification:'ADDITIVE_COMPATIBLE',qualificationSha256:H('f')};
 m.allowedActions.unshift('APPLY_EXACT_MIGRATIONS');return m;
}
function authority(m){return {kind:'PINO_CORE_CD_V2_AUTHORITY_V1',repository:'vmtct/pino-core',actor:'vmtct',issueNumber:12,sourceSha:m.source.sha,candidateSha256:validateCandidate(m).candidateSha256,issuedAt:'2026-12-11T08:10:00.000Z',expiresAt:'2026-12-11T08:55:00.000Z',allowedActions:[...m.allowedActions]}}
const NOW='2026-12-11T08:30:00.000Z';
function observe(m){return {manifest:m,independentlyReconstructedManifest:structuredClone(m),currentMainSha:m.source.sha,currentControlSha:m.source.controlSha,authority:authority(m),now:NOW}}
test('R1 and R2 canonical candidates, order-independent object keys and exact bytes',()=>{
 for(const m of [manifest(),r2()]){
  const v=validateCandidate(m);closed(v);
  const bytes=canonicalManifestBytes(m);
  assert.equal(v.candidateSha256,hashBytes(bytes));
  assert.deepEqual(parseCanonicalManifestBytes(bytes),JSON.parse(bytes.toString('utf8')));
  assert.equal(hashCanonical(Object.fromEntries(Object.entries(m).reverse())),v.candidateSha256);
  closed(reviewAuthorityShape(m,authority(m),NOW));
  const r=compareCandidateObservations(observe(m));assert.equal(r.status,'OFFLINE_COMPARISON_MATCH_ONLY');closed(r);
 }
});
test('raw canonical byte gate rejects duplicate key, alternate ordering and whitespace',()=>{
 const m=manifest(),b=canonicalManifestBytes(m);
 for(const x of [Buffer.concat([b,Buffer.from('\n')]),Buffer.from(JSON.stringify(m)),Buffer.from(b.toString().replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'))])assert.throws(()=>parseCanonicalManifestBytes(x));
 assert.throws(()=>canonicalJson({x:NaN}));assert.throws(()=>canonicalJson({x:1.2}));assert.throws(()=>canonicalJson(new Array(1)));
});
for(const [name,change] of [
 ['extra caller PASS',m=>m.pass=true],
 ['wrong repo',m=>m.source.repository='other/core'],
 ['wrong ref',m=>m.source.ref='refs/heads/other'],
 ['wrong merged SHA',m=>m.source.mergeCommit=S('c')],
 ['CI SHA drift',m=>m.ci.sourceSha=S('c')],
 ['CI attempt missing',m=>m.ci.attempt=0],
 ['duplicate job IDs',m=>m.ci.jobIds=[1,1]],
 ['Staging workflow alias',m=>m.staging.run.workflow=m.ci.workflow],
 ['different runtime bytes',m=>m.staging.qualifiedBundleSha256=H('b')],
 ['same target and staging config',m=>m.artifact.productionConfigSha256=m.staging.configSha256],
 ['malformed module path',m=>m.artifact.modules[0].name='../index.js'],
 ['duplicate module',m=>m.artifact.modules.push(m.artifact.modules[0])],
 ['wrong binding contract',m=>m.target.bindingContractSha256=H('c')],
 ['stage version alias',m=>m.target.predecessorVersionId=m.staging.versionId],
 ['R1 migration delta',m=>m.migrations.delta=[{name:'0002_new.sql',sha256:H()}]],
 ['wrong migration head',m=>m.migrations.beforeHead='0002_fake.sql'],
 ['duplicate migration number',m=>m.migrations.before.push({name:'0001_second.sql',sha256:H()} )],
 ['active feature hold',m=>m.features.activeHolds=['FEATURE-1']],
 ['no feature evidence',m=>m.features.accepted=[]],
 ['wrong feature source',m=>m.features.accepted[0].sourceSha=S('d')],
 ['dependency alias',m=>m.dependencies[0].versionId=m.target.predecessorVersionId],
 ['R3 ordinary release',m=>m.risk.tier='R3'],
 ['structural change',m=>m.risk.structuralChange=true],
 ['risk downgrade',m=>m.risk.safetyClass='A'],
 ['unknown risk signal',m=>m.risk.signals=['UNKNOWN']],
 ['unsafe extra action',m=>m.allowedActions.push('RESTORE_D1')],
 ['expiry beyond 24h',m=>m.expiresAt='2026-12-13T08:00:00.000Z']
])test('candidate rejects '+name,()=>{const m=manifest();change(m);assert.throws(()=>validateCandidate(m))});
for(const [name,change] of [
 ['unqualified R2',m=>m.migrations.qualificationSha256=null],
 ['destructive R2',m=>m.migrations.classification='DESTRUCTIVE'],
 ['R2 without exact migration action',m=>m.allowedActions.shift()],
 ['R2 downgraded legacy risk',m=>m.risk.safetyClass='B'],
 ['R2 renamed historical migration',m=>m.migrations.delta[0].name='0001_renamed.sql']
])test('R2 rejects '+name,()=>{const m=r2();change(m);assert.throws(()=>validateCandidate(m))});
for(const [name,change] of [
 ['current main drift',x=>x.currentMainSha=S('d')],
 ['current control drift',x=>x.currentControlSha=S('d')],
 ['missing independent reconstruction',x=>delete x.independentlyReconstructedManifest],
 ['dependency readback drift',x=>x.independentlyReconstructedManifest.dependencies[0].versionId=U(9)],
 ['independent module hash drift',x=>x.independentlyReconstructedManifest.artifact.modules[0].sha256=H('e')],
 ['wrong founder',x=>x.authority.actor='other'],
 ['wrong digest',x=>x.authority.candidateSha256=H('e')],
 ['expired authority',x=>x.now='2026-12-11T08:55:00.000Z'],
 ['future authority',x=>x.now='2026-12-11T08:09:00.000Z'],
 ['extra authority action',x=>x.authority.allowedActions.push('DELETE_RESOURCE')],
 ['missing approval',x=>delete x.authority]
])test('independent comparison HOLD: '+name,()=>{const x=observe(manifest());change(x);hold(compareCandidateObservations(x))});
