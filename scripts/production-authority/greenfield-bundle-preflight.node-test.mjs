import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareGreenfieldBundle as prepare} from './greenfield-bundle-preflight.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),bytes=x=>Buffer.from(JSON.stringify(x));
function fixture(){
 const baseline={env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production'},secrets:{required:['SYNTHETIC_NAME']},d1_databases:[{binding:'DB',database_id:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',database_name:'old',migrations_dir:'migrations'}],r2_buckets:[{binding:'MEDIA',bucket_name:'pino-media'},{binding:'STAFF_DOCUMENTS',bucket_name:'pino-staff-documents-prod'}]},staging:{name:'unchanged'}}};
 const baselineConfig=bytes(baseline),migrations=[{name:'0001_fixture.sql',bytes:Buffer.from('SELECT 1;')}],lock=bytes({packages:{'node_modules/wrangler':{version:'4.124.0'}}});
 const e={kind:'PINO_GREENFIELD_SOURCE_PREFLIGHT_V1',status:'SOURCE_EVIDENCE_ONLY',repository:'vmtct/pino-core',sourceSha:'a'.repeat(40),baselineConfigDigest:hash(baselineConfig),schemaDigest:hash(JSON.stringify(migrations.map(m=>({name:m.name,sha256:hash(m.bytes)})))),migrationCount:1,migrationHead:migrations[0].name,producer:{kind:'LOCAL_READBACK'},releaseAuthorized:false,deployable:false,rollbackAuthorized:false,providerEvidenceVerified:false};
 return {baselineConfig,migrations,lock,gitLock:lock,sourceEvidence:{...e,evidenceHash:hash(JSON.stringify(e))},baseline};
}
test('bundle preparation changes only approved production storage delta',()=>{
 const f=fixture(),r=prepare(f),o=JSON.parse(r.config.toString()),p=o.env.production;
 assert.deepEqual(o.env.staging,f.baseline.env.staging);assert.deepEqual(p.secrets,f.baseline.env.production.secrets);assert.equal(p.d1_databases[0].database_id,'b7c0f18c-afc2-4f2c-beed-949838d9bbfd');assert.equal(p.r2_buckets[0].bucket_name,'pino-media');assert.equal(p.r2_buckets[1].bucket_name,'pino-staff-documents-cutover-pap1017');assert.equal(p.r2_buckets[2].bucket_name,'pino-member-media-cutover-pap1017');assert.equal(p.vars.MEMBER_MEDIA_BUCKET_IDENTITY,p.r2_buckets[2].bucket_name);assert.equal(p.vars.PINO_GREENFIELD_INGRESS_MODE,'HOLD');assert.equal(f.baseline.env.production.vars.PINO_GREENFIELD_INGRESS_MODE,undefined);assert.equal(r.expectedWrangler,'4.124.0');assert.equal(r.bindingConfigDigest,hash(r.config));
});
for(const [name,change] of [
 ['source receipt hash',f=>{f.sourceEvidence.evidenceHash='b'.repeat(64);}],
 ['authority claim',f=>{const {evidenceHash,...e}=f.sourceEvidence;e.releaseAuthorized=true;f.sourceEvidence={...e,evidenceHash:hash(JSON.stringify(e))};}],
 ['wrong lock',f=>{f.gitLock=Buffer.from('{}');}],
 ['wrong config',f=>{f.baselineConfig=Buffer.from('{}');}],
 ['wrong SQL',f=>{f.migrations[0].bytes=Buffer.from('SELECT 2;');}],
 ['duplicate ledger',f=>{f.migrations.push(f.migrations[0]);}],
 ['rehash exposed baseline',f=>{f.baseline.env.production.workers_dev=true;f.baselineConfig=bytes(f.baseline);const {evidenceHash,...e}=f.sourceEvidence;e.baselineConfigDigest=hash(f.baselineConfig);f.sourceEvidence={...e,evidenceHash:hash(JSON.stringify(e))};}],
 ['rehash wrong baseline DB',f=>{f.baseline.env.production.d1_databases[0].database_id='wrong';f.baselineConfig=bytes(f.baseline);const {evidenceHash,...e}=f.sourceEvidence;e.baselineConfigDigest=hash(f.baselineConfig);f.sourceEvidence={...e,evidenceHash:hash(JSON.stringify(e))};}]
])test('bundle preparation fails closed: '+name,()=>{const f=fixture();change(f);assert.throws(()=>prepare(f));});
