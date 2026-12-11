// PAP-2697 WP-02: immutable runtime byte artifact producer/consumer.
// No filesystem traversal, extraction, credentials, provider calls or execution.
import {check,sha,digest,uuid,positive,exactKeys,canonicalJson,hashBytes,hashCanonical,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {assertCanonicalTarget} from './core-cd-v2-baseline.mjs';
const KIND='PINO_CORE_RUNTIME_BUNDLE_V1', maxFiles=2048, maxPayload=32*1024*1024, maxPack=48*1024*1024;
const types=['application/javascript+module','application/javascript','application/wasm','application/octet-stream','text/plain','application/json'];
const portableName=n=>typeof n==='string'&&n.length<=240&&/^[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*$/.test(n)&&!n.split('/').some(s=>s==='.'||s==='..'||s.endsWith('.')||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
function orderedModules(modules,mainModule){
 check(Array.isArray(modules)&&modules.length>0&&modules.length<=maxFiles&&portableName(mainModule),'MODULE_SET_REQUIRED');
 let total=0;
 const sorted=modules.map(x=>{
  exactKeys(x,['name','contentType','bytes'],'MODULE_INPUT_SHAPE');
  check(portableName(x.name)&&types.includes(x.contentType)&&Buffer.isBuffer(x.bytes),'MODULE_INPUT_INVALID');
  total+=x.bytes.length;check(total<=maxPayload,'MODULE_PAYLOAD_LIMIT');
  return {name:x.name,contentType:x.contentType,bytes:x.bytes};
 }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 check(unique(sorted.map(x=>x.name.toLowerCase())),'MODULE_DUPLICATE_OR_CASE_ALIAS');
 const lower=sorted.map(x=>x.name.toLowerCase());
 const set=new Set(lower);
 for(const name of lower){const parts=name.split('/');for(let i=1;i<parts.length;i++)check(!set.has(parts.slice(0,i).join('/')),'MODULE_PATH_PREFIX_ALIAS');}
 const entry=sorted.find(x=>x.name===mainModule);
 check(entry?.contentType==='application/javascript+module'&&entry.bytes.length>0,'MAIN_MODULE_INVALID');
 return sorted;
}
function fingerprint(mainModule,modules){
 const rows=orderedModules(modules,mainModule).map(m=>({name:m.name,contentType:m.contentType,size:m.bytes.length,sha256:hashBytes(m.bytes)}));
 const index={kind:'PINO_CORE_RUNTIME_MODULE_INDEX_V1',mainModule,modules:rows};
 return {index,bundleSha256:hashCanonical(index)};
}
export function buildRuntimePack({sourceSha,lockfileSha256,toolchain,mainModule,modules}={}){
 check(sha(sourceSha)&&digest(lockfileSha256),'PACK_SOURCE_IDENTITY');
 exactKeys(toolchain,['node','wrangler'],'PACK_TOOLCHAIN_SHAPE');
 check([toolchain.node,toolchain.wrangler].every(x=>typeof x==='string'&&/^\d+\.\d+\.\d+$/.test(x)),'PACK_TOOLCHAIN_VERSION');
 const ordered=orderedModules(modules,mainModule);
 const {index,bundleSha256}=fingerprint(mainModule,ordered);
 const pack={kind:KIND,sourceSha,lockfileSha256,toolchain,mainModule,modules:ordered.map(m=>({name:m.name,contentType:m.contentType,base64:m.bytes.toString('base64')}))};
 const bytes=Buffer.from(canonicalJson(pack),'utf8');
 check(bytes.length<=maxPack,'PACK_LIMIT');
 return {bytes,archiveSha256:hashBytes(bytes),bundleSha256,index,...noAuthority};
}
export function parseRuntimePack(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=maxPack,'PACK_BYTES_INVALID');
 const pack=JSON.parse(bytes.toString('utf8'));
 exactKeys(pack,['kind','sourceSha','lockfileSha256','toolchain','mainModule','modules'],'PACK_SHAPE');
 check(pack.kind===KIND&&Array.isArray(pack.modules)&&pack.modules.length<=maxFiles,'PACK_VERSION_OR_MODULE_LIMIT');
 const modules=pack.modules.map(m=>{
  exactKeys(m,['name','contentType','base64'],'PACK_MODULE_SHAPE');
  check(typeof m.base64==='string'&&m.base64.length<=Math.ceil(maxPayload/3)*4,'PACK_BASE64_LIMIT');
  const b=Buffer.from(m.base64,'base64');
  check(b.toString('base64')===m.base64,'PACK_BASE64_NONCANONICAL');
  return {name:m.name,contentType:m.contentType,bytes:b};
 });
 const result=buildRuntimePack({...pack,modules});
 check(result.bytes.equals(bytes),'PACK_ENCODING_OR_ORDER_DRIFT');
 return {...result,sourceSha:pack.sourceSha,lockfileSha256:pack.lockfileSha256,toolchain:pack.toolchain,mainModule:pack.mainModule,modules};
}
// Shapes require independently collected raw bytes. A hosted adapter must
// authenticate source provenance, archive download and provider version APIs,
// including complete module inventories; matching data is not authorization.
function artifactReview({manifest,archiveBytes,artifactReceipt,stagingReadback,productionConfigBytes,stagingConfigBytes}={}){
 const v=validateCandidate(manifest), p=parseRuntimePack(archiveBytes);
 check(p.sourceSha===manifest.source.sha&&p.lockfileSha256===manifest.artifact.lockfileSha256&&same(p.toolchain,manifest.artifact.toolchain),'PACK_MANIFEST_SOURCE_DRIFT');
 check(p.bundleSha256===manifest.artifact.bundleSha256&&p.bundleSha256===manifest.staging.qualifiedBundleSha256,'PACK_BUNDLE_DIGEST_DRIFT');
 check(same(p.index.modules.map(x=>({name:x.name,sha256:x.sha256})),manifest.artifact.modules),'PACK_MODULE_MANIFEST_DRIFT');
 exactKeys(artifactReceipt,['kind','sourceSha','workflowId','runId','attempt','artifactId','archiveSha256','bundleSha256','versionId','deploymentId','stagingConfigSha256'],'ARTIFACT_RECEIPT_SHAPE');
 const r=artifactReceipt,run=manifest.staging.run;
 check(r.kind==='PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1'&&r.sourceSha===manifest.source.sha&&r.workflowId===run.workflowId&&r.runId===run.runId&&r.attempt===run.attempt&&positive(r.artifactId),'ARTIFACT_RUN_IDENTITY');
 check(r.archiveSha256===p.archiveSha256&&r.bundleSha256===p.bundleSha256&&r.versionId===manifest.staging.versionId&&r.deploymentId===manifest.staging.deploymentId&&r.stagingConfigSha256===manifest.staging.configSha256,'ARTIFACT_RECEIPT_DRIFT');
 // The manifest's Staging run receipt digest binds this strict receipt shape;
 // the future producer must publish the exact canonical receipt bytes.
 check(hashCanonical(r)===run.receiptSha256,'ARTIFACT_RECEIPT_DIGEST_DRIFT');
 exactKeys(stagingReadback,['accountId','worker','versionId','deploymentId','trafficPercent','mainModule','modules','complete'],'STAGING_READBACK_SHAPE');
 check(stagingReadback.accountId===manifest.target.accountId&&stagingReadback.worker==='pino-core-staging'&&stagingReadback.versionId===r.versionId&&stagingReadback.deploymentId===r.deploymentId&&stagingReadback.trafficPercent===100&&stagingReadback.complete===true,'STAGING_VERSION_OR_TRAFFIC_DRIFT');
 check(stagingReadback.mainModule===p.mainModule&&fingerprint(stagingReadback.mainModule,stagingReadback.modules).bundleSha256===p.bundleSha256,'STAGING_RAW_RUNTIME_BYTES_DRIFT');
 check(Buffer.isBuffer(productionConfigBytes)&&Buffer.isBuffer(stagingConfigBytes)&&hashBytes(productionConfigBytes)===manifest.artifact.productionConfigSha256&&hashBytes(stagingConfigBytes)===manifest.staging.configSha256,'CONFIG_BYTES_DRIFT');
 // Config artifacts use the exact full Wrangler source document, not an
 // unbound generated subset. A provider adapter still proves effective config.
 const prod=JSON.parse(productionConfigBytes.toString('utf8')), stage=JSON.parse(stagingConfigBytes.toString('utf8'));
 assertCanonicalTarget(prod);
 check(stage?.env?.staging?.name==='pino-core-staging'&&stage.env.staging.vars?.APP_ENV==='staging'&&stage.env.staging.workers_dev===false&&stage.env.staging.preview_urls===false&&JSON.stringify(stage.env.staging)===JSON.stringify(prod.env.staging),'STAGING_CONFIG_CONTRACT_DRIFT');
 return {status:'RUNTIME_BYTES_MATCH_OFFLINE_ONLY',candidateSha256:v.candidateSha256,bundleSha256:p.bundleSha256,archiveSha256:p.archiveSha256,...noAuthority};
}
export function reviewRuntimeArtifact(input){
 try{return artifactReview(input)}catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}
export function reviewNonServingRuntimeBytes({manifest,archiveBytes,candidateReadback,observedPredecessor}={}){
 try{
  const v=validateCandidate(manifest),p=parseRuntimePack(archiveBytes);
  check(p.sourceSha===manifest.source.sha&&p.bundleSha256===manifest.artifact.bundleSha256&&p.lockfileSha256===manifest.artifact.lockfileSha256&&same(p.toolchain,manifest.artifact.toolchain)&&same(p.index.modules.map(x=>({name:x.name,sha256:x.sha256})),manifest.artifact.modules),'NON_SERVING_PACK_DRIFT');
  exactKeys(candidateReadback,['accountId','worker','versionId','trafficPercent','mainModule','modules','complete'],'NON_SERVING_READBACK_SHAPE');
  check(candidateReadback.accountId===manifest.target.accountId&&candidateReadback.worker===manifest.target.worker&&uuid(candidateReadback.versionId)&&![manifest.target.predecessorVersionId,manifest.staging.versionId,manifest.staging.deploymentId,manifest.target.predecessorDeploymentId].includes(candidateReadback.versionId)&&candidateReadback.trafficPercent===0&&candidateReadback.complete===true,'NON_SERVING_IDENTITY_OR_TRAFFIC_DRIFT');
  check(same(observedPredecessor,{versionId:manifest.target.predecessorVersionId,deploymentId:manifest.target.predecessorDeploymentId,trafficPercent:100}),'NON_SERVING_PREDECESSOR_DRIFT');
  check(candidateReadback.mainModule===p.mainModule&&fingerprint(candidateReadback.mainModule,candidateReadback.modules).bundleSha256===p.bundleSha256,'NON_SERVING_RAW_RUNTIME_BYTES_DRIFT');
  return {status:'NON_SERVING_BYTES_MATCH_OFFLINE_ONLY',candidateSha256:v.candidateSha256,bundleSha256:p.bundleSha256,versionId:candidateReadback.versionId,...noAuthority};
 }catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}

// Native Cloudflare exact-version content API: GET
// /accounts/{account_id}/workers/workers/{worker_id}/versions/{version_id}
// ?include=modules. Do not substitute content/v2 or "latest", neither binds
// the requested immutable version. Inputs must originate from the trusted
// read-only adapter; this function never issues network requests.
function cfResult(raw,code){
 check(raw?.success===true&&Array.isArray(raw.errors)&&raw.errors.length===0&&raw.result&&typeof raw.result==='object'&&!Array.isArray(raw.result),code);
 return raw.result;
}
function deploymentPin(raw){
 const r=cfResult(raw,'CF_DEPLOYMENTS_READ_FAILED');
 const d=r.deployments?.[0];
 check(uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&uuid(d.versions[0].version_id)&&d.versions[0].percentage===100,'CF_DEPLOYMENT_NOT_SOLE_SERVING');
 return {versionId:d.versions[0].version_id,deploymentId:d.id,trafficPercent:100};
}
function exactProviderModules({request,versionResponse,deploymentsBefore,deploymentsAfter,manifest,candidateVersionId=null,mode}={}){
 const v=validateCandidate(manifest);
 check(['STAGING','NON_SERVING_PRODUCTION'].includes(mode),'CF_READBACK_MODE');
 const staging=mode==='STAGING';
 const worker=staging?'pino-core-staging':manifest.target.worker;
 const accountId=manifest.target.accountId;
 const versionId=staging?manifest.staging.versionId:candidateVersionId;
 check(uuid(versionId)&&(!staging||candidateVersionId===null),'CF_EXACT_VERSION_ID');
 if(!staging)check(![manifest.target.predecessorVersionId,manifest.target.predecessorDeploymentId,manifest.staging.versionId,manifest.staging.deploymentId].includes(versionId),'CF_CANDIDATE_VERSION_ALIAS');
 exactKeys(request,['method','path','query'],'CF_MODULE_REQUEST_SHAPE');
 exactKeys(request.query,['include'],'CF_MODULE_QUERY_SHAPE');
 check(request.method==='GET'&&request.path==='/accounts/'+accountId+'/workers/workers/'+worker+'/versions/'+versionId&&request.query.include==='modules','CF_EXACT_VERSION_REQUEST_REQUIRED');
 const before=deploymentPin(deploymentsBefore),after=deploymentPin(deploymentsAfter);
 const expected=staging?{versionId:manifest.staging.versionId,deploymentId:manifest.staging.deploymentId,trafficPercent:100}:{versionId:manifest.target.predecessorVersionId,deploymentId:manifest.target.predecessorDeploymentId,trafficPercent:100};
 check(same(before,expected)&&same(before,after),'CF_BRACKETED_SERVING_DRIFT');
 const r=cfResult(versionResponse,'CF_VERSION_READ_FAILED');
 check(r.id===versionId&&typeof r.main_module==='string'&&Array.isArray(r.modules)&&r.modules.length>0&&r.modules.length<=maxFiles,'CF_VERSION_MODULES_MISSING');
 // Static assets and source maps are outside the current runtime-only pack
 // scope. Never silently discard a returned module or unknown payload.
 check(r.assets===undefined||r.assets===null,'CF_ASSETS_UNQUALIFIED');
 const modules=r.modules.map(m=>{
  exactKeys(m,['name','content_type','content_base64'],'CF_MODULE_ROW_SHAPE');
  check(typeof m.content_base64==='string'&&m.content_base64.length<=Math.ceil(maxPayload/3)*4,'CF_MODULE_BASE64_LIMIT');
  const bytes=Buffer.from(m.content_base64,'base64');
  check(bytes.toString('base64')===m.content_base64,'CF_MODULE_NONCANONICAL_BASE64');
  return {name:m.name,contentType:m.content_type,bytes};
 });
 const ordered=orderedModules(modules,r.main_module);
 const bundle=fingerprint(r.main_module,ordered);
 check(bundle.bundleSha256===manifest.artifact.bundleSha256&&same(bundle.index.modules.map(x=>({name:x.name,sha256:x.sha256})),manifest.artifact.modules),'CF_MODULE_MANIFEST_DRIFT');
 const readback={accountId,worker,versionId,trafficPercent:staging?100:0,mainModule:r.main_module,modules:ordered,complete:true};
 if(staging)readback.deploymentId=before.deploymentId;
 return {status:'CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY',candidateSha256:v.candidateSha256,bundleSha256:bundle.bundleSha256,readback,observedPredecessor:staging?null:before,...noAuthority};
}
export function decodeExactVersionModuleReadback(input){
 try{return exactProviderModules(input)}catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}
