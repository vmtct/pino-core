// PAP-1017. Account-token metadata inventory only. No user-token fallback,
// credential values, token mutation, arbitrary URLs or writer-closure verdict.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',repo='vmtct/pino-core',workflow=repo+'/.github/workflows/core-greenfield-account-inventory.yml@refs/heads/main';
const sha=/^[a-f0-9]{40}$/,id=/^[a-f0-9]{32}$/,num=/^[1-9][0-9]{0,15}$/;
const need=(v,r)=>{if(!v)throw Error(r);};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const safeText=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const scalarTime=x=>x==null?null:(typeof x==='string'&&Number.isFinite(Date.parse(x))?x:undefined);
const noAuthority={releaseAuthorized:false,deployable:false,writerClosureVerified:false,providerMutationAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false};
const sortById=(a,b)=>a.id.localeCompare(b.id);
function normalizeResources(x,depth=0){
 need(plain(x)&&Object.keys(x).length>0&&Object.keys(x).length<=300&&depth<=3,'RESOURCE_SCOPE_INVALID');
 return Object.fromEntries(Object.keys(x).sort().map(k=>{
  need(safeText(k,256)&&!['__proto__','constructor','prototype'].includes(k),'RESOURCE_SCOPE_KEY_INVALID');
  const v=x[k];
  need(typeof v==='string'?safeText(v,256):plain(v),'RESOURCE_SCOPE_VALUE_INVALID');
  return [k,typeof v==='string'?v:normalizeResources(v,depth+1)];
 }));
}
function normalizeToken(t){
 need(plain(t)&&id.test(t.id)&&safeText(t.name,120)&&['active','disabled','expired'].includes(t.status)&&Array.isArray(t.policies)&&t.policies.length>0&&t.policies.length<=300,'TOKEN_METADATA_INVALID');
 const issuedOn=scalarTime(t.issued_on),expiresOn=scalarTime(t.expires_on),notBefore=scalarTime(t.not_before),modifiedOn=scalarTime(t.modified_on);
 need([issuedOn,expiresOn,notBefore,modifiedOn].every(x=>x!==undefined),'TOKEN_TIME_INVALID');
 const policies=t.policies.map(p=>{
  need(plain(p)&&id.test(p.id)&&['allow','deny'].includes(p.effect)&&Array.isArray(p.permission_groups)&&p.permission_groups.length>0&&p.permission_groups.length<=600,'TOKEN_POLICY_INVALID');
  const permissions=p.permission_groups.map(g=>{need(plain(g)&&id.test(g.id)&&(g.name===undefined||safeText(g.name,256)),'PERMISSION_GROUP_INVALID');return {id:g.id,name:g.name??null};}).sort(sortById);
  need(new Set(permissions.map(x=>x.id)).size===permissions.length,'PERMISSION_GROUP_DUPLICATE');
  return {id:p.id,effect:p.effect,permissions,resources:normalizeResources(p.resources)};
 }).sort(sortById);
 need(new Set(policies.map(x=>x.id)).size===policies.length,'POLICY_DUPLICATE');
 // Explicit projection: never retain token_prefix, token_suffix, values,
 // creator identity, last_used_on (this very read can change it), or raw response.
 return {id:t.id,name:t.name,status:t.status,issuedOn,expiresOn,notBefore,modifiedOn,hasIpRestriction:!!t.condition?.request_ip,policies};
}
async function collectPages(getPage){
 let expected=null;const tokens=[];
 for(let page=1;page<=20;page++){
  const r=await getPage(page);
  need(plain(r)&&r.success===true&&Array.isArray(r.errors)&&r.errors.length===0&&Array.isArray(r.result)&&plain(r.result_info),'TOKEN_LIST_FAILED');
  const n=r.result_info;
  need(n.page===page&&n.per_page===50&&n.count===r.result.length&&Number.isSafeInteger(n.total_count)&&n.total_count>=0&&n.total_count<=1000,'TOKEN_PAGE_METADATA_INVALID');
  if(expected===null)expected=n.total_count;
  need(expected===n.total_count&&r.result.length===Math.min(50,Math.max(0,expected-(page-1)*50)),'TOKEN_PAGE_DRIFT');
  tokens.push(...r.result.map(normalizeToken));
  if(tokens.length===expected){need(new Set(tokens.map(x=>x.id)).size===tokens.length,'TOKEN_DUPLICATE');return tokens.sort(sortById);}
 }
 throw Error('TOKEN_PAGE_LIMIT');
}
export async function collectAccountTokenInventory({getPage,sourceSha,runId,now=Date.now}={}){
 try{
  need(typeof getPage==='function'&&sha.test(sourceSha)&&typeof runId==='string'&&num.test(runId)&&Number.isSafeInteger(Number(runId)),'INVENTORY_CONTEXT_INVALID');
  const start=now(),first=await collectPages(getPage),second=await collectPages(getPage),end=now();
  need(digest(first)===digest(second),'TOKEN_INVENTORY_DRIFT');
  need(Number.isFinite(start)&&Number.isFinite(end)&&start<=end&&end-start<=120000,'INVENTORY_WINDOW_EXPIRED');
  const result={kind:'PINO_GREENFIELD_ACCOUNT_TOKEN_INVENTORY_V1',status:'REVIEW_ACCOUNT_TOKEN_METADATA_ONLY',sourceSha,runId,accountId:account,observedAt:new Date(end).toISOString(),tokenCount:second.length,tokens:second,missingCoverage:['USER_API_TOKENS','R2_DIRECT_CREDENTIALS_AND_PUBLISHERS','WORKER_BINDINGS_AND_PREVIEWS','GITHUB_AND_LOCAL_WRITER_USE','CONTINUOUS_WRITER_DRAIN'],...noAuthority};
  return {...result,evidenceHash:digest(result)};
 }catch(e){return {status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'TOKEN_INVENTORY_REVIEW_FAILED',...noAuthority};}
}
export function requireHostedInventoryContext(env){
 need(env.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===workflow&&env.GITHUB_RUN_ATTEMPT==='1'&&sha.test(env.GITHUB_SHA??'')&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&env.EXPECTED_SHA===env.GITHUB_SHA&&env.INVENTORY_CONFIRM==='REVIEW_ACCOUNT_TOKEN_METADATA_ONLY'&&num.test(env.GITHUB_RUN_ID??''),'PROTECTED_INVENTORY_CONTEXT_REQUIRED');
}
async function main(){
 const env=process.env;
 requireHostedInventoryContext(env);
 need(process.argv.length===2,'CLI_ARGUMENTS_FORBIDDEN');
 const token=env.CF_PROD_TRAIN_TOKEN;
 need(typeof token==='string'&&token.length>0&&!/[\x00-\x20\x7f]/.test(token),'INVENTORY_SECRET_MISSING');
 const getPage=async page=>{
  need(Number.isSafeInteger(page)&&page>=1&&page<=20,'TOKEN_PAGE_INVALID');
  const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/tokens?page='+page+'&per_page=50&direction=asc&include_expired=true';
  const response=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});
  need(response.ok,'ACCOUNT_TOKEN_METADATA_HTTP_'+response.status);
  const bytes=await response.text();
  need(bytes.length<=4*1024*1024,'TOKEN_RESPONSE_TOO_LARGE');
  return JSON.parse(bytes);
 };
 const r=await collectAccountTokenInventory({getPage,sourceSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID});
 const receipt=JSON.stringify(r);
 need(!receipt.includes(token),'INVENTORY_PROJECTION_CONTAINS_SECRET');
 process.stdout.write(receipt+'\n');
 if(r.status==='HOLD')process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{process.stdout.write(JSON.stringify({status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'INVENTORY_CLI_FAILED',...noAuthority})+'\n');process.exitCode=1;});
