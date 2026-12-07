// PAP-1017: use existing protected Train credential for bounded, read-only fresh-target evidence.
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve,join,isAbsolute} from 'node:path';
import {collectGreenfieldProviderObservation,GREENFIELD_CANDIDATE_READ_SQL,GREENFIELD_POST_BOOTSTRAP_READ_SQL,GREENFIELD_POST_BOOTSTRAP_STATE,GREENFIELD_POST_REHEARSAL_V2_READ_SQL,GREENFIELD_POST_REHEARSAL_V2_STATE} from './greenfield-provider-observer.mjs';
const repo='vmtct/pino-core',account='952c3c8a236f8e4cbcf6ee10b86ad70c',candidate='b7c0f18c-afc2-4f2c-beed-949838d9bbfd';
const workflow=repo+'/.github/workflows/core-greenfield-clean-cutover-preflight.yml@refs/heads/main',confirm='REVIEW_CLEAN_CUTOVER_TARGET_ONLY',prefix='/accounts/'+account;
const postBootstrapConfirm='REVIEW_POST_BOOTSTRAP_TARGET_ONLY';
const postRehearsalV2Confirm='REVIEW_POST_REHEARSAL_V2_TARGET_ONLY';
const sha=/^[a-f0-9]{40}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,worker=/^[a-z0-9_][a-z0-9_-]*$/;
const privateBuckets=['pino-member-media-cutover-pap1017','pino-staff-documents-cutover-pap1017','pino-media-cutover-pap1017'];
const noAuthority=Object.freeze({releaseAuthorized:false,deployable:false,providerMutationAuthorized:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false,legacyNonAccessVerified:false,continuousIsolationVerified:false});
const need=(v,r)=>{if(!v)throw Error(r);};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hold=reason=>({kind:'PINO_GREENFIELD_CLEAN_TARGET_V1',status:'HOLD',reason,...noAuthority});
export function requireCleanTargetContext(e){
 need(e?.GITHUB_ACTIONS==='true'&&e.GITHUB_REPOSITORY===repo&&e.GITHUB_REPOSITORY_ID==='1332939115'&&e.GITHUB_ACTOR==='vmtct'&&e.GITHUB_ACTOR_ID==='56582243'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_WORKFLOW_REF===workflow&&e.GITHUB_RUN_ATTEMPT==='1'&&sha.test(e.GITHUB_SHA??'')&&e.GITHUB_WORKFLOW_SHA===e.GITHUB_SHA&&e.EXPECTED_SHA===e.GITHUB_SHA&&[confirm,postBootstrapConfirm,postRehearsalV2Confirm].includes(e.TARGET_CONFIRM)&&/^[1-9][0-9]{0,15}$/.test(e.GITHUB_RUN_ID??'')&&Number.isSafeInteger(Number(e.GITHUB_RUN_ID)),'PROTECTED_TARGET_CONTEXT_REQUIRED');
 return {repository:repo,workflowRef:workflow,sourceSha:e.GITHUB_SHA,runId:e.GITHUB_RUN_ID,runAttempt:1,accountId:account,confirm:e.TARGET_CONFIRM};
}
function exactQuery(a,b){return Object.keys(a??{}).length===Object.keys(b).length&&Object.keys(b).every(k=>a?.[k]===b[k]);}
export function makeCleanTargetTransport(token,fetchImpl=fetch,candidateState='BLANK'){
 need(['BLANK',GREENFIELD_POST_BOOTSTRAP_STATE,GREENFIELD_POST_REHEARSAL_V2_STATE].includes(candidateState),'INVALID_CANDIDATE_OBSERVATION_STATE');
 const expectedSql=candidateState===GREENFIELD_POST_REHEARSAL_V2_STATE?GREENFIELD_POST_REHEARSAL_V2_READ_SQL:candidateState===GREENFIELD_POST_BOOTSTRAP_STATE?GREENFIELD_POST_BOOTSTRAP_READ_SQL:GREENFIELD_CANDIDATE_READ_SQL;
 need(typeof token==='string'&&token.length>0&&token.length<=8192&&!/[\x00-\x20\x7f]/.test(token)&&typeof fetchImpl==='function','TARGET_CREDENTIAL_OR_TRANSPORT_INVALID');
 return async a=>{
  need(a&&typeof a.path==='string'&&a.path.startsWith(prefix+'/')&&Object.keys(a).every(k=>['method','path','query','body'].includes(k)),'TARGET_PATH_FORBIDDEN');
  const p=a.path.slice(prefix.length),q=a.query;
  const w=p.match(/^\/workers\/scripts\/([a-z0-9_][a-z0-9_-]*)\/(settings|deployments|subdomain|versions\/([a-f0-9-]{36}))$/);
  const b=p.match(/^\/r2\/buckets\/([a-z0-9-]+)\/(objects|domains\/custom|domains\/managed)$/);
  const workerRead=w&&(!w[3]||uuid.test(w[3]));
  const bucketRead=b&&(privateBuckets.includes(b[1])||(b[1]==='pino-media'&&b[2]==='domains/custom'))&&(b[2]==='objects'?exactQuery(q,{per_page:1}):q===undefined);
  const get=a.method==='GET'&&a.body===undefined&&((q===undefined&&(p==='/workers/scripts'||workerRead||p==='/d1/database/'+candidate+'/time_travel/bookmark'))||(p==='/d1/database'&&exactQuery(q,{page:1,per_page:100}))||(p==='/r2/buckets'&&exactQuery(q,{per_page:100}))||bucketRead);
  const query=a.method==='POST'&&p==='/d1/database/'+candidate+'/query'&&q===undefined&&Object.keys(a.body??{}).length===1&&a.body?.sql===expectedSql;
  need(get||query,'TARGET_PATH_FORBIDDEN');
  const url='https://api.cloudflare.com/client/v4'+a.path+(q?'?'+new URLSearchParams(Object.entries(q).map(([k,v])=>[k,String(v)])):'');
  const r=await fetchImpl(url,{method:a.method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(query?{'Content-Type':'application/json'}:{})},...(query?{body:JSON.stringify(a.body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
  need(r.ok===true&&r.body&&typeof r.body.getReader==='function','TARGET_PROVIDER_READ_FAILED');
  const reader=r.body.getReader(),chunks=[];let n=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;need(value instanceof Uint8Array,'TARGET_BODY_INVALID');n+=value.byteLength;need(n<=4*1024*1024,'TARGET_BODY_TOO_LARGE');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 };
}
async function inventory(request){
 const get=async p=>{const r=await request({method:'GET',path:prefix+p});need(r?.success===true,'ACTIVE_BINDINGS_READ_FAILED');return r;};
 const names=async()=>{const r=await get('/workers/scripts');need(Array.isArray(r.result)&&r.result.length>0&&r.result.length<=100&&r.result.every(x=>worker.test(x.id))&&new Set(r.result.map(x=>x.id)).size===r.result.length&&(!r.result_info||r.result_info.total_count===r.result.length),'ACTIVE_INVENTORY_INCOMPLETE');return r.result.map(x=>x.id).sort();};
 const first=await names(),rows=[];
 const deployments=async n=>{const d=(await get('/workers/scripts/'+n+'/deployments')).result?.deployments?.[0];need(uuid.test(d?.id??'')&&Array.isArray(d.versions)&&d.versions.length>=1&&d.versions.length<=10&&d.versions.every(v=>uuid.test(v.version_id)&&Number.isFinite(v.percentage)&&v.percentage>0)&&new Set(d.versions.map(v=>v.version_id)).size===d.versions.length&&Math.abs(d.versions.reduce((sum,v)=>sum+v.percentage,0)-100)<1e-8,'ACTIVE_TRAFFIC_UNPROVEN');return {deployment:d.id,versions:d.versions.map(v=>({id:v.version_id,traffic:v.percentage})).sort((a,b)=>a.id.localeCompare(b.id))};};
 for(let i=0;i<first.length;i+=5){
  rows.push(...await Promise.all(first.slice(i,i+5).map(async n=>{
   const before=await deployments(n),sub=(await get('/workers/scripts/'+n+'/subdomain')).result;
   need(typeof sub?.previews_enabled==='boolean','PREVIEW_CONFIG_UNPROVEN');
   const versions=await Promise.all(before.versions.map(async v=>{
    const r=(await get('/workers/scripts/'+n+'/versions/'+v.id)).result,b=r?.resources?.bindings;
    need(r?.id===v.id&&Array.isArray(b),'ACTIVE_VERSION_BINDINGS_UNPROVEN');
    const storage=b.filter(x=>['d1','r2_bucket'].includes(x.type)).map(x=>({name:x.name,type:x.type,value:x.type==='d1'?(x.id??x.database_id):x.bucket_name}));
    need(storage.every(x=>typeof x.name==='string'&&typeof x.value==='string'),'ACTIVE_STORAGE_IDENTITY_UNPROVEN');
    const targetRefs=storage.filter(x=>x.value===candidate||privateBuckets.includes(x.value));
    return {...v,targetRefs,sharedMedia:storage.some(x=>x.type==='r2_bucket'&&x.value==='pino-media')};
   }));
   need(hash(before)===hash(await deployments(n)),'ACTIVE_DEPLOYMENT_DRIFT');
   return {worker:n,deployment:before.deployment,versions,previewsEnabled:sub.previews_enabled};
  })));
 }
 need(hash(first)===hash(await names()),'ACTIVE_INVENTORY_DRIFT');
 return {workerCount:rows.length,activeVersionCount:rows.reduce((n,r)=>n+r.versions.length,0),targetRefs:rows.flatMap(r=>r.versions.flatMap(v=>v.targetRefs.map(b=>({worker:r.worker,version:v.id,...b})))),previewEnabledWorkers:rows.filter(r=>r.previewsEnabled).map(r=>r.worker),sharedMediaActiveWorkers:rows.filter(r=>r.versions.some(v=>v.sharedMedia)).map(r=>r.worker),inventoryDigest:hash(rows)};
}
export async function collectHostedCleanTarget({env,fetchImpl=fetch,migrationNames,clock=Date.now}={}){
 try{
  const context=requireCleanTargetContext(env),token=env.CF_PROD_TRAIN_TOKEN;
  const candidateState=context.confirm===postRehearsalV2Confirm?GREENFIELD_POST_REHEARSAL_V2_STATE:context.confirm===postBootstrapConfirm?GREENFIELD_POST_BOOTSTRAP_STATE:'BLANK';
  const request=makeCleanTargetTransport(token,fetchImpl,candidateState);
  need(Array.isArray(migrationNames)&&migrationNames.length>0&&migrationNames.every(n=>/^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n))&&new Set(migrationNames).size===migrationNames.length,'EXACT_MIGRATION_NAMES_REQUIRED');
  const start=clock(),p=await collectGreenfieldProviderObservation({request,accountId:account,expectedSourceSha:context.sourceSha,candidateState});
  need(p.status==='PROVIDER_SNAPSHOT_ONLY'&&p.stagingServing.sourceMatches===true,
   p.reasons?.includes('CANDIDATE_POST_BOOTSTRAP_STATE_DRIFT')?'CANDIDATE_POST_BOOTSTRAP_STATE_DRIFT':'TARGET_SNAPSHOT_HOLD');
  need(hash(p.ledger)===hash(migrationNames),'CANDIDATE_LEDGER_DRIFT');
  const census=await inventory(request);
  need(census.workerCount===p.workerSettingsCount&&census.targetRefs.length===0,'ACTIVE_CANDIDATE_REFERENCE');
  const end=clock();need(Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&end-start<=120000,'TARGET_SNAPSHOT_EXPIRED');
  const evidence={kind:'PINO_GREENFIELD_CLEAN_TARGET_V1',status:'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY',context,observedAt:new Date(end).toISOString(),observation:p,activeBindingCensus:census,exactMigrationNameParity:true,missingProofs:['PREVIEW_VERSION_TARGET_NONACCESS','DIRECT_LEGACY_CREDENTIAL_NONACCESS','SHARED_MEDIA_AND_EXTERNAL_EFFECT_SAFETY','EXCLUSIVE_CUTOVER_AND_RECOVERY','CANDIDATE_AUTHENTICATED_BOOTSTRAP'],...noAuthority};
  const receipt={...evidence,evidenceHash:hash(evidence)};
  need(!JSON.stringify(receipt).includes(token),'TARGET_SECRET_PROJECTION');
  return receipt;
 }catch(e){return hold(/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'CLEAN_TARGET_REVIEW_FAILED');}
}
export function parseExactMigrationTree(tree,workingNames){
 need(typeof tree==='string'&&tree.length>0&&tree.length<=1024*1024&&Array.isArray(workingNames),'TARGET_MIGRATION_TREE_INVALID');
 const paths=tree.trimEnd().split(/\r?\n/);
 need(paths.every(p=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(p))&&new Set(paths).size===paths.length,'TARGET_MIGRATION_TREE_INVALID');
 const names=paths.map(p=>p.slice('migrations/'.length)).sort();
 const actual=workingNames.filter(n=>n.endsWith('.sql')).sort();
 need(hash(names)===hash(actual),'TARGET_MIGRATION_CHECKOUT_DRIFT');
 return names;
}
async function main(){
 const e=process.env;requireCleanTargetContext(e);need(process.argv.length===2,'CLI_ARGUMENTS_FORBIDDEN');
 // Exact checkout and tree capture occur in the trusted workflow before credentials.
 need(typeof e.RUNNER_TEMP==='string'&&isAbsolute(e.RUNNER_TEMP)&&typeof e.GITHUB_WORKSPACE==='string'&&isAbsolute(e.GITHUB_WORKSPACE)&&resolve(process.cwd())===resolve(e.GITHUB_WORKSPACE),'TARGET_CHECKOUT_CONTEXT_REQUIRED');
 const tree=readFileSync(join(e.RUNNER_TEMP,'greenfield-exact-migration-tree.txt'),'utf8');
 const migrationNames=parseExactMigrationTree(tree,readdirSync(join(e.GITHUB_WORKSPACE,'migrations')));
 const r=await collectHostedCleanTarget({env:e,migrationNames});
 process.stdout.write(JSON.stringify(r)+'\n');if(r.status==='HOLD')process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{process.stdout.write(JSON.stringify(hold(/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'CLEAN_TARGET_CLI_FAILED'))+'\n');process.exitCode=1;});
