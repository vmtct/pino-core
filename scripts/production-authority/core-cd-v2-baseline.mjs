// PAP-2697 WP-01. Inert, offline post-greenfield target proposal.
import { check, same, hashCanonical, hashBytes, exactKeys, uuid, plain, noAuthority } from './core-cd-v2-canonical.mjs';
import { isDeepStrictEqual } from 'node:util';
export const BASELINE = Object.freeze({
  accountId:'952c3c8a236f8e4cbcf6ee10b86ad70c',
  worker:'pino-core', environment:'production',
  d1:Object.freeze({name:'pino-core-cutover-20261127-pap1017',id:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd'}),
  r2:Object.freeze({MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',MEMBER_MEDIA:'pino-member-media-cutover-pap1017'}),
  vars:Object.freeze({APP_ENV:'production',PINO_GREENFIELD_INGRESS_MODE:'OPEN',MEMBER_MEDIA_BUCKET_IDENTITY:'pino-member-media-cutover-pap1017',PARENT_OTP_PROVIDER:'zalo',PINER_HANDOFF_BASE_URL:'https://piner.pinohouse.art',ZALO_PARENT_OTP_TEMPLATE_ID:'627390'}),
  workersDev:false, previewUrls:false,
  requiredSecretNames:Object.freeze(['PARENT_PIN_PEPPER','STAFF_PIN_PEPPER','STAFF_PASSWORD_PEPPER','PINO_BOOTSTRAP_FOUNDER_EMAIL','PINO_BOOTSTRAP_FOUNDER_PASSWORD','STAFF_REGISTRATION_PII_KEY','PRACTICE_PUBLICATION_HMAC_KEY_V1'])
});
export const LEGACY = Object.freeze({
  dbId:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',dbName:'pino-core-prod',
  docs:'pino-staff-documents-prod'
});
const STAGING_DB='a1eb92f1-66b8-4f03-a01b-73dfec1480f4';
const stagedR2={MEDIA:'pino-media-staging',STAFF_DOCUMENTS:'pino-staff-documents-staging',LESSON_CONTENT:'pino-lesson-content-staging',MEMBER_MEDIA:'pino-member-media-staging'};
const one = (rows,name) => {
  check(Array.isArray(rows),'CONFIG_BINDINGS_MISSING');
  const matches=rows.filter(r=>r?.binding===name);
  check(matches.length===1,'CONFIG_BINDING_NOT_UNIQUE:'+name);
  return matches[0];
};
function storage(config, expectedDb, expectedR2) {
  check(config?.d1_databases?.length===1,'D1_INVENTORY_DRIFT');
  const db=one(config.d1_databases,'DB');
  exactKeys(db,['binding','database_id','database_name','migrations_dir'],'D1_BINDING_SHAPE');
  check(db.database_id===expectedDb.id && db.database_name===expectedDb.name && db.migrations_dir==='migrations','D1_TARGET_DRIFT');
  check(config.r2_buckets?.length===Object.keys(expectedR2).length,'R2_INVENTORY_DRIFT');
  for (const [k,v] of Object.entries(expectedR2)) {const b=one(config.r2_buckets,k);exactKeys(b,['binding','bucket_name'],'R2_BINDING_SHAPE');check(b.bucket_name===v,'R2_TARGET_DRIFT:'+k);}
}
function common(config) {
  const p=config?.env?.production, s=config?.env?.staging;
  check(p?.name===BASELINE.worker && p.vars?.APP_ENV==='production' && config.keep_vars===true,'PRODUCTION_CONFIG_IDENTITY');
  exactKeys(p,['name','workers_dev','preview_urls','version_metadata','vars','secrets','observability','d1_databases','r2_buckets'],'PRODUCTION_CONFIG_SHAPE');
  exactKeys(p.secrets,['required'],'SECRET_CONTRACT_SHAPE');
  check(p.workers_dev===false && p.preview_urls===false && !p.route && !p.routes?.length,'PRODUCTION_CONFIG_PERIMETER');
  check(s?.name==='pino-core-staging' && s.vars?.APP_ENV==='staging' && s.workers_dev===false && s.preview_urls===false,'STAGING_CONFIG_IDENTITY');
  storage(s,{id:STAGING_DB,name:'pino-core-staging'},stagedR2);
  check(s.vars.MEMBER_MEDIA_BUCKET_IDENTITY===stagedR2.MEMBER_MEDIA,'STAGING_MEMBER_MEDIA_DRIFT');
  const dev=one(config.d1_databases,'DB');
  check(uuid(dev.database_id) && ![STAGING_DB,LEGACY.dbId,BASELINE.d1.id].includes(dev.database_id),'DEV_D1_ALIAS');
  check(!(config.r2_buckets??[]).some(x=>[BASELINE.r2.STAFF_DOCUMENTS,BASELINE.r2.MEMBER_MEDIA,...Object.values(stagedR2)].includes(x.bucket_name)),'DEV_PRIVATE_STORAGE_ALIAS');
  check(isDeepStrictEqual(p.secrets?.required,BASELINE.requiredSecretNames),'REQUIRED_SECRET_NAMES_DRIFT');
  check(isDeepStrictEqual(p.version_metadata,{binding:'CF_VERSION_METADATA'}),'VERSION_METADATA_DRIFT');
  check(p.vars.PARENT_OTP_PROVIDER==='zalo' && p.vars.PINER_HANDOFF_BASE_URL==='https://piner.pinohouse.art' && p.vars.ZALO_PARENT_OTP_TEMPLATE_ID==='627390','STATIC_PRODUCTION_VAR_DRIFT');
  check(!Object.hasOwn(p.vars,'ZALO_APP_ID') && BASELINE.requiredSecretNames.every(k=>!Object.hasOwn(p.vars,k)),'RUNTIME_MANAGED_OR_SECRET_VAR_DRIFT');
  return p;
}
export function assertCanonicalTarget(config) {
  const p=common(config);
  storage(p,BASELINE.d1,BASELINE.r2);
  for (const [k,v] of Object.entries(BASELINE.vars)) check(p.vars[k]===v,'PRODUCTION_VAR_DRIFT:'+k);
  check(Object.keys(p.vars).sort().join('|')===['APP_ENV','PINER_HANDOFF_BASE_URL','PARENT_OTP_PROVIDER','ZALO_PARENT_OTP_TEMPLATE_ID','MEMBER_MEDIA_BUCKET_IDENTITY','PINO_GREENFIELD_INGRESS_MODE'].sort().join('|'),'UNREVIEWED_PRODUCTION_VAR');
  return {status:'TARGET_CONTRACT_MATCH_ONLY',bindingContractSha256:hashCanonical(BASELINE),...noAuthority};
}
export function reconcileProductionConfig(source) {
  const p=common(source);
  storage(p,{name:LEGACY.dbName,id:LEGACY.dbId},{MEDIA:BASELINE.r2.MEDIA,STAFF_DOCUMENTS:LEGACY.docs});
  check(Object.keys(p.vars).sort().join('|')===['APP_ENV','PINER_HANDOFF_BASE_URL','PARENT_OTP_PROVIDER','ZALO_PARENT_OTP_TEMPLATE_ID'].sort().join('|'),'LEGACY_PRODUCTION_VAR_DRIFT');
  const result=structuredClone(source), r=result.env.production;
  r.d1_databases[0]={...r.d1_databases[0],database_name:BASELINE.d1.name,database_id:BASELINE.d1.id};
  r.r2_buckets=r.r2_buckets.map(x=>x.binding==='STAFF_DOCUMENTS'?{...x,bucket_name:BASELINE.r2.STAFF_DOCUMENTS}:x);
  r.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:BASELINE.r2.MEMBER_MEDIA});
  Object.assign(r.vars,BASELINE.vars);
  assertCanonicalTarget(result);
  // Deep equality, not canonical digest: source Wrangler includes a decimal sampling rate.
  check(isDeepStrictEqual({...source,env:{...source.env,production:null}},{...result,env:{...result.env,production:null}}),'NON_PRODUCTION_CONFIG_CHANGED');
  const candidateBytes=Buffer.from(JSON.stringify(result,null,2)+'\n','utf8');
  return {status:'CONFIG_CANDIDATE_ONLY',config:result,configSha256:hashBytes(candidateBytes),bindingContractSha256:hashCanonical(BASELINE),...noAuthority};
}
function envelope(x, code) {
  check(x?.success===true && Array.isArray(x.errors) && x.errors.length===0 && plain(x.result),code);
  return x.result;
}
function observeBindings(rows) {
  check(Array.isArray(rows)&&rows.every(b=>plain(b)&&typeof b.name==='string'&&typeof b.type==='string'),'PROVIDER_BINDINGS_MISSING');
  check(new Set(rows.map(b=>b.name)).size===rows.length,'PROVIDER_BINDINGS_DUPLICATE');
  const by=new Map(rows.map(b=>[b.name,b]));
  const stores=rows.filter(b=>['d1','r2_bucket'].includes(b.type));
  check(stores.length===4,'PROVIDER_STORAGE_COUNT_DRIFT');
  const db=by.get('DB');
  check(db?.type==='d1' && (db.id??db.database_id)===BASELINE.d1.id && !(db.id&&db.database_id&&db.id!==db.database_id),'PROVIDER_D1_DRIFT');
  for(const [name,bucket] of Object.entries(BASELINE.r2))check(by.get(name)?.type==='r2_bucket'&&by.get(name).bucket_name===bucket,'PROVIDER_R2_DRIFT:'+name);
  for(const [name,value] of Object.entries(BASELINE.vars))check(by.get(name)?.type==='plain_text'&&by.get(name).text===value,'PROVIDER_VAR_DRIFT:'+name);
  for(const name of BASELINE.requiredSecretNames)check(by.get(name)?.type==='secret_text','PROVIDER_SECRET_NAME_MISSING:'+name);
  check(by.get('CF_VERSION_METADATA')?.type==='version_metadata','PROVIDER_VERSION_METADATA_DRIFT');
  const allowed=new Set(['DB','CF_VERSION_METADATA','ZALO_APP_ID',...Object.keys(BASELINE.r2),...Object.keys(BASELINE.vars),...BASELINE.requiredSecretNames]);
  check(rows.length===allowed.size&&rows.every(b=>allowed.has(b.name))&&by.get('ZALO_APP_ID')?.type==='plain_text','UNREVIEWED_PROVIDER_BINDING_NAME');
  check(!rows.some(b=>!['d1','r2_bucket','plain_text','secret_text','version_metadata'].includes(b.type)),'UNREVIEWED_PROVIDER_BINDING_TYPE');
  return {storage:{DB:BASELINE.d1.id,...BASELINE.r2},vars:BASELINE.vars,secretNames:BASELINE.requiredSecretNames};
}
// Compares independently obtained raw GET response fixtures. The caller must
// supply trusted provenance, freshness and full reverse-perimeter evidence later.
export function compareServingBaseline({accountId,worker,deployments,version,settings,subdomain,database,privateBuckets,expectedPredecessor}={}) {
  try {
    check(accountId===BASELINE.accountId && worker===BASELINE.worker,'PROVIDER_ACCOUNT_WORKER_DRIFT');
    check(uuid(expectedPredecessor?.versionId)&&uuid(expectedPredecessor?.deploymentId),'PREDECESSOR_INVALID');
    const d=envelope(deployments,'DEPLOYMENTS_READ_FAILED').deployments?.[0];
    check(d?.id===expectedPredecessor.deploymentId&&d.versions?.length===1&&d.versions[0].version_id===expectedPredecessor.versionId&&d.versions[0].percentage===100,'SERVING_PREDECESSOR_DRIFT');
    const v=envelope(version,'VERSION_READ_FAILED'),s=envelope(settings,'SETTINGS_READ_FAILED');
    check(v.id===expectedPredecessor.versionId,'VERSION_READBACK_DRIFT');
    check(same(observeBindings(v.resources?.bindings),observeBindings(s.bindings)),'SETTINGS_VERSION_DRIFT');
    const u=envelope(subdomain,'SUBDOMAIN_READ_FAILED');
    check(u.enabled===false&&u.previews_enabled===false,'PROVIDER_PREVIEW_PERIMETER_DRIFT');
    const db=envelope(database,'D1_READ_FAILED');
    check(db.uuid===BASELINE.d1.id&&db.name===BASELINE.d1.name,'D1_METADATA_DRIFT');
    check(plain(privateBuckets)&&Object.keys(privateBuckets).sort().join('|')==='MEMBER_MEDIA|STAFF_DOCUMENTS','PRIVATE_BUCKET_SET_DRIFT');
    for(const key of ['MEMBER_MEDIA','STAFF_DOCUMENTS']){
      const b=privateBuckets[key];
      check(b?.bucketName===BASELINE.r2[key],'PRIVATE_BUCKET_IDENTITY_DRIFT');
      check(envelope(b.managed,'R2_MANAGED_READ_FAILED').enabled===false,'R2_MANAGED_PUBLIC');
      const custom=envelope(b.custom,'R2_CUSTOM_READ_FAILED');
      check(Array.isArray(custom.domains)&&custom.domains.length===0,'R2_CUSTOM_DOMAIN_PRESENT');
    }
    return {status:'BASELINE_MATCH_FIXTURE_ONLY',bindingContractSha256:hashCanonical(BASELINE),...noAuthority};
  }catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}
const retired=new Set(['a-d-core-production-release.yml','train2-wfm-onb-core-production-release.yml','wfm-onb-core-production-candidate-release.yml','pre-ga-production-reset.yml','pre-ga-recovery-watchdog.yml']);
const protectedHistorical=new Set(['core-production-release.yml','production-release-recovery-watchdog.yml','production-runtime-secret-bootstrap.yml','production-live-durable-latch.yml']);
export function reviewRoutineLane({workflowPath,tier,config}={}) {
  const hold=reason=>({status:'HOLD',reason,...noAuthority});
  const prefix='.github/workflows/';
  if(typeof workflowPath!=='string'||!workflowPath.startsWith(prefix)||workflowPath.slice(prefix.length).includes('/'))return hold('LANE_IDENTITY_UNKNOWN');
  const name=workflowPath.slice(prefix.length);
  if(retired.has(name))return hold('RETIRED_LANE_NO_REPLAY');
  if(protectedHistorical.has(name)||/^core-production-migrations?-.+\.yml$/.test(name)||/^prod-.+\.yml$/.test(name))return hold('LEGACY_OR_SEPARATE_MUTATION_LANE');
  if(name.startsWith('core-greenfield-')||tier==='R3')return hold('STRUCTURAL_SEPARATE_GATE_REQUIRED');
  if(name!=='core-production-cd.yml'||!['R1','R2'].includes(tier))return hold('UNCLASSIFIED_LANE');
  try{assertCanonicalTarget(config);return {status:'ROUTINE_LANE_CONTRACT_REVIEW_ONLY',...noAuthority};}catch(e){return hold(e.message);}
}
