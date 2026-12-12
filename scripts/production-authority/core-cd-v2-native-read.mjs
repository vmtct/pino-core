// PAP-2697 WP06: bounded native GET transport factory. Source only.
// No implicit credential discovery, writes, dispatch, retries or mutation.
// Factory invocation with real credentials needs protected host admission.
import {check,positive,uuid,exactKeys,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
const ghBase='https://api.github.com',cfBase='https://api.cloudflare.com/client/v4';
const repo='/repos/vmtct/pino-core';
const id='[1-9][0-9]{0,18}';
const ghPath=new RegExp('^'+repo+'/(?:git/ref/heads/main|pulls/'+id+'|actions/workflows/(?:ci\\.yml|candidate-staging-deploy\\.yml)|actions/runs/'+id+'(?:/attempts/1/jobs\\?per_page=100|/artifacts\\?per_page=100)?)$');
const maxJson=64*1024*1024,maxZip=64*1024*1024;
const allowedRedirect=u=>u.protocol==='https:'&&u.port===''&&!u.username&&!u.password&&!u.hash&&(u.hostname==='objects.githubusercontent.com'||u.hostname.endsWith('.blob.core.windows.net')||u.hostname.endsWith('.actions.githubusercontent.com'));
function cleanToken(s){check(typeof s==='string'&&s.length>=8&&s.length<=4096&&!/[\x00-\x20\x7f]/.test(s),'READ_CREDENTIAL_FORMAT');return s;}
async function boundedBody(response,limit){
 const h=response.headers.get('content-length');
 if(h!==null)check(/^\d+$/.test(h)&&Number(h)<=limit,'RESPONSE_SIZE_LIMIT');
 check(response.body&&typeof response.body.getReader==='function','RESPONSE_BODY_MISSING');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;check(size<=limit,'RESPONSE_SIZE_LIMIT');chunks.push(Buffer.from(r.value));}}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 return Buffer.concat(chunks,size);
}
async function bodyJson(r){
 check(r.status===200,'NATIVE_GET_NOT_200');
 const contentType=r.headers.get('content-type')??'';
 check(/^(?:application\/(?:json|[a-z0-9.+-]+\+json))(?:\s*;|$)/i.test(contentType),'NATIVE_JSON_CONTENT_TYPE');
 const b=await boundedBody(r,maxJson);
 const t=b.toString('utf8');check(Buffer.from(t,'utf8').equals(b),'NATIVE_JSON_ENCODING');
 const o=JSON.parse(t);check(o&&typeof o==='object'&&!Array.isArray(o),'NATIVE_JSON_OBJECT_REQUIRED');
 return o;
}
export { cleanToken as validateNativeReadToken, boundedBody as readBoundedNativeBody };
function headers(token,github){return {Authorization:'Bearer '+token,Accept:'application/json',...(github?{'X-GitHub-Api-Version':'2022-11-28'}:{})};}
function requestPath(req){
 check(req?.method==='GET'&&typeof req.path==='string'&&req.query&&Object.keys(req.query).length===1,'CF_READ_REQUEST_SHAPE');
 const prefix='/accounts/'+BASELINE.accountId+'/workers/';
 const suffix=req.path.startsWith(prefix)?req.path.slice(prefix.length):'';
 if(suffix==='scripts/pino-core-staging/deployments'){
  check(req.query.per_page===2,'CF_DEPLOYMENT_QUERY');return req.path+'?per_page=2';
 }
 const m=/^workers\/pino-core-staging\/versions\/([0-9a-f-]+)$/.exec(suffix);
 check(m&&uuid(m[1])&&req.query.include==='modules','CF_EXACT_VERSION_QUERY');
 return req.path+'?include=modules';
}
function productionInventoryPath(req){
 exactKeys(req,['method','path','query'],'CF_UPLOAD_INVENTORY_REQUEST_SHAPE');
 const path='/accounts/'+BASELINE.accountId+'/workers/workers/'+BASELINE.worker+'/versions';
 check(req.method==='GET'&&req.path===path&&same(req.query,{page:1,per_page:100}),'CF_UPLOAD_INVENTORY_GET_ONLY');
 return path+'?page=1&per_page=100';
}
function productionModulesPath(req){
 exactKeys(req,['method','path','query'],'CF_UPLOAD_MODULE_REQUEST_SHAPE');
 const prefix='/accounts/'+BASELINE.accountId+'/workers/workers/'+BASELINE.worker+'/versions/';
 const id=typeof req.path==='string'&&req.path.startsWith(prefix)?req.path.slice(prefix.length):'';
 check(req.method==='GET'&&uuid(id)&&same(req.query,{include:'modules'}),'CF_UPLOAD_MODULE_EXACT_GET_ONLY');
 return req.path+'?include=modules';
}
function metadataPath(req){
 exactKeys(req,['method','path','query'],'CF_METADATA_REQUEST_SHAPE');
 check(req.method==='GET'&&typeof req.path==='string','CF_METADATA_GET_ONLY');
 const prefix='/accounts/'+BASELINE.accountId+'/workers/';
 const suffix=req.path.startsWith(prefix)?req.path.slice(prefix.length):'';
 if(/^scripts\/pino-core(?:-staging)?\/deployments$/.test(suffix)){
  check(same(req.query,{per_page:2}),'CF_METADATA_DEPLOYMENT_QUERY');return req.path+'?per_page=2';
 }
 if(/^scripts\/pino-core(?:-staging)?\/(?:settings|subdomain|schedules)$/.test(suffix)){
  check(same(req.query,{}),'CF_METADATA_SCRIPT_QUERY');return req.path;
 }
 const m=/^workers\/pino-core(?:-staging)?\/versions\/([0-9a-f-]+)$/.exec(suffix);
 check(m&&uuid(m[1])&&same(req.query,{}),'CF_METADATA_EXACT_VERSION_ONLY');return req.path;
}
export function createNativeReadTransport({githubReadToken,cloudflareReadToken,fetchImpl=globalThis.fetch,timeoutMs=30000}={}){
 const gh=cleanToken(githubReadToken),cf=cleanToken(cloudflareReadToken);
 check(typeof fetchImpl==='function'&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=60000,'READ_TRANSPORT_CONFIGURATION');
 async function request(url,hs){
  // Manual redirects ensure the authentication header never follows a redirect.
  try{return await fetchImpl(url,{method:'GET',headers:hs,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});}
  catch{throw Error('NATIVE_READ_TRANSPORT_FAILED_STOP');}
 }
 async function readGithub(path){
  check(typeof path==='string'&&ghPath.test(path),'GITHUB_GET_PATH_NOT_ALLOWED');
  return bodyJson(await request(ghBase+path,headers(gh,true)));
 }
 async function readCloudflare(req){return bodyJson(await request(cfBase+requestPath(req),headers(cf,false)));}
 async function rawCloudflare(path,limit){
  const r=await request(cfBase+path,headers(cf,false));
  check(r.status===200,'NATIVE_GET_NOT_200');
  check(/^(?:application\/(?:json|[a-z0-9.+-]+\+json))(?:\s*;|$)/i.test(r.headers.get('content-type')??''),'NATIVE_JSON_CONTENT_TYPE');
  // Preserve raw JSON number lexemes and duplicate-key evidence; never return
  // an automatically parsed metadata object to the strict decoder.
  return boundedBody(r,limit);
 }
 async function readCloudflareMetadata(req){return rawCloudflare(metadataPath(req),2*1024*1024);}
 async function readCloudflareUploadModules(req){return rawCloudflare(productionModulesPath(req),maxJson);}
 async function readCloudflareUploadInventory(req){return rawCloudflare(productionInventoryPath(req),2*1024*1024);}
 async function downloadZip(artifactId){
  check(positive(artifactId),'ARTIFACT_ID_REQUIRED');
  let r=await request(ghBase+repo+'/actions/artifacts/'+artifactId+'/zip',{...headers(gh,true),Accept:'application/octet-stream'});
  if([301,302,303,307,308].includes(r.status)){
   const loc=r.headers.get('location');check(typeof loc==='string'&&loc.length<=16384,'ARTIFACT_REDIRECT_MISSING');
   let u;try{u=new URL(loc);}catch{throw Error('ARTIFACT_REDIRECT_INVALID');}
   check(allowedRedirect(u),'ARTIFACT_REDIRECT_ORIGIN_NOT_ALLOWED');
   // Do not return/log signed URL. Never send GH/CF credentials to blob host.
   r=await request(u.href,{Accept:'application/octet-stream'});
  }
  check(r.status===200,'ARTIFACT_DOWNLOAD_NOT_200');
  return boundedBody(r,maxZip);
 }
 return Object.freeze({readGithub,readCloudflare,readCloudflareMetadata,readCloudflareUploadModules,readCloudflareUploadInventory,downloadZip,...noAuthority,protectedHostVerified:false});
}


// Dedicated, bounded audit aperture. A read credential is supplied only by a
// future admitted host; this factory has no credential discovery or sender.
const auditIso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function nativeUploadAuditRequest({claimedAt,receivedAt}={}){
 check(auditIso(claimedAt)&&auditIso(receivedAt)&&Date.parse(receivedAt)>Date.parse(claimedAt)&&Date.parse(receivedAt)-Date.parse(claimedAt)<120000,'CF_UPLOAD_AUDIT_WINDOW');
 return {method:'GET',path:'/accounts/'+BASELINE.accountId+'/logs/audit',query:{since:claimedAt,before:new Date(Date.parse(receivedAt)+1).toISOString(),raw_method:['POST'],limit:100,direction:'asc'}};
}
export function createNativeAuditReadTransport({cloudflareAuditReadToken,fetchImpl=globalThis.fetch,timeoutMs=30000}={}){
 const token=cleanToken(cloudflareAuditReadToken);
 check(typeof fetchImpl==='function'&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=60000,'AUDIT_READ_TRANSPORT_CONFIGURATION');
 async function readCloudflareUploadAudit(req){
  exactKeys(req,['method','path','query'],'CF_UPLOAD_AUDIT_REQUEST_SHAPE');
  exactKeys(req.query,['since','before','raw_method','limit','direction'],'CF_UPLOAD_AUDIT_QUERY_SHAPE');
  check(auditIso(req.query.before),'CF_UPLOAD_AUDIT_BEFORE');
  const expected=nativeUploadAuditRequest({claimedAt:req.query.since,receivedAt:new Date(Date.parse(req.query.before)-1).toISOString()});
  check(same(req,expected),'CF_UPLOAD_AUDIT_GET_ONLY');
  const query=new URLSearchParams([['since',req.query.since],['before',req.query.before],['raw_method','POST'],['limit','100'],['direction','asc']]);
  let r;
  try{r=await fetchImpl(cfBase+req.path+'?'+query.toString(),{method:'GET',headers:headers(token,false),redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});}
  catch{throw Error('NATIVE_AUDIT_READ_TRANSPORT_FAILED_STOP');}
  check(r.status===200,'NATIVE_AUDIT_GET_NOT_200');
  check(/^(?:application\/(?:json|[a-z0-9.+-]+\+json))(?:\s*;|$)/i.test(r.headers.get('content-type')??''),'NATIVE_AUDIT_JSON_CONTENT_TYPE');
  return boundedBody(r,2*1024*1024);
 }
 return Object.freeze({readCloudflareUploadAudit,...noAuthority,protectedHostVerified:false});
}
