// PAP-2702: native protected M4A custody preflight, read-only.
// No provider mutation, token creation, cleanup, deployment or release authority.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { m4BootstrapScope } from './core-cd-v2-m4-bootstrap.mjs';
import { collectM4BootstrapNativeInventory } from './core-cd-v2-bootstrap-adapter.mjs';
import { exactKeys, hashCanonical, sha, uuid } from './core-cd-v2-canonical.mjs';

export const CONTROL = Object.freeze({
  repo:'vmtct/pino-core', repoId:1332939115, environmentId:30497891356,
  environment:'core-cdv2-m4-bootstrap', workflow:'.github/workflows/core-cdv2-m4-bootstrap.yml',
  ciWorkflowId:333442995, founder:'vmtct',
  // Account-level bootstrap authority, distinct from the later Worker-specific writer.
  writerGroups:['e086da7e2179491d91ee5f35b3ca210a','09b2857d1c31407795e75e3fed8617a1','bf7481a1826f439697cb59a20b22293e'].sort(),
  readerGroups:['eb56a6953c034b9d97dd838155666f06','da1261c3d38544a4bba805b22566f8b6','192192df92ee43ac90f2aeeffce67e35','b4992e1108244f5d8bfbd5744320c2e1','477938ebf30f4bc781d5cb94a8710606'].sort()
});
const check=(p,r)=>{if(!p)throw Error(r);};
const same=(a,b)=>hashCanonical(a)===hashCanonical(b);
const tokenId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>0;
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
const canonicalTime=x=>Number.isFinite(time(x))&&new Date(time(x)).toISOString()===x;
const expectedCi=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck','Core Vitest shard 1/4','Core Vitest shard 2/4','Core Vitest shard 3/4','Core Vitest shard 4/4','validate'].sort();
const hold={hostedCreateAuthorized:false,cleanupAuthorized:false,productionAuthority:false};

export function reviewNativePreflightAuthority(a,ctx,now){
  exactKeys(a,['kind','operationId','sourceSha','ciRunId','scopeSha256','environmentId','issuedAt','expiresAt','founder','bootstrapTokenId','readerTokenId'],'M4A_AUTHORITY_SHAPE');
  check(a.kind==='PINO_CDV2_M4A_PREFLIGHT_AUTHORITY_V1'&&uuid(a.operationId)&&sha(a.sourceSha)&&integer(a.ciRunId)&&
    a.scopeSha256===hashCanonical(m4BootstrapScope())&&a.environmentId===CONTROL.environmentId&&a.founder===CONTROL.founder,
    'M4A_AUTHORITY_IDENTITY');
  check(canonicalTime(a.issuedAt)&&canonicalTime(a.expiresAt)&&canonicalTime(now)&&time(a.issuedAt)<=time(now)&&time(now)<time(a.expiresAt)&&time(a.expiresAt)-time(a.issuedAt)<=3600000,'M4A_AUTHORITY_EXPIRY');
  check(tokenId(a.bootstrapTokenId)&&tokenId(a.readerTokenId)&&a.bootstrapTokenId!==a.readerTokenId,'M4A_TOKEN_SEPARATION');
  check(ctx.actions===true&&ctx.repository===CONTROL.repo&&ctx.repositoryId===CONTROL.repoId&&ctx.ref==='refs/heads/main'&&
    ctx.sha===a.sourceSha&&ctx.workflowSha===a.sourceSha&&ctx.workflowRef===CONTROL.repo+'/'+CONTROL.workflow+'@refs/heads/main'&&
    ctx.actor===CONTROL.founder&&ctx.triggeringActor===CONTROL.founder&&ctx.event==='workflow_dispatch'&&
    ctx.attempt===1&&integer(ctx.runId)&&ctx.operationId===a.operationId,'M4A_CONTEXT_DRIFT');
  return hashCanonical(a);
}
export function reviewNativeGitHub({authority:a,context:c,run,main,environment,branches,ci,jobs,operationRuns}){
  check(main?.object?.sha===a.sourceSha,'M4A_MAIN_DRIFT');
  check(run?.id===c.runId&&run?.run_attempt===1&&run?.head_sha===a.sourceSha&&run?.head_branch==='main'&&
    run?.event==='workflow_dispatch'&&run?.status==='in_progress'&&run?.path===CONTROL.workflow&&
    run?.repository?.id===CONTROL.repoId&&run?.head_repository?.id===CONTROL.repoId&&
    run?.actor?.login===CONTROL.founder&&run?.triggering_actor?.login===CONTROL.founder&&
    run?.display_title==='CDV2 M4A preflight '+a.operationId,'M4A_RUN_DRIFT');
  check(integer(run.workflow_id)&&time(run.created_at)>=time(a.issuedAt)&&time(run.created_at)<time(a.expiresAt),'M4A_RUN_WINDOW');
  check(Array.isArray(operationRuns?.workflow_runs)&&operationRuns.total_count===operationRuns.workflow_runs.length&&operationRuns.total_count<=100,'M4A_RUN_LIST_INCOMPLETE');
  const matching=operationRuns.workflow_runs.filter(r=>r.display_title===run.display_title);
  check(matching.length===1&&matching[0].id===run.id,'M4A_DUPLICATE_RUN');
  check(environment?.id===CONTROL.environmentId&&environment?.name===CONTROL.environment&&environment.can_admins_bypass===false&&
    environment.deployment_branch_policy?.protected_branches===false&&environment.deployment_branch_policy?.custom_branch_policies===true,'M4A_ENVIRONMENT_DRIFT');
  check(branches?.total_count===1&&branches.branch_policies?.length===1&&branches.branch_policies[0].name==='main'&&branches.branch_policies[0].type==='branch','M4A_BRANCH_POLICY_DRIFT');
  check(ci?.id===a.ciRunId&&ci.workflow_id===CONTROL.ciWorkflowId&&ci.run_attempt===1&&ci.head_sha===a.sourceSha&&
    ci.head_branch==='main'&&ci.status==='completed'&&ci.conclusion==='success'&&ci.repository?.id===CONTROL.repoId,'M4A_CI_DRIFT');
  check(jobs?.total_count===expectedCi.length&&jobs.jobs?.length===expectedCi.length&&
    same(jobs.jobs.map(j=>j.name).sort(),expectedCi)&&jobs.jobs.every(j=>j.status==='completed'&&j.conclusion==='success'),'M4A_CI_JOBS_DRIFT');
  return {runId:run.id,workflowId:run.workflow_id,attempt:1,ciRunId:ci.id,environmentId:environment.id,
    branchRuleId:branches.branch_policies[0].id,sourceSha:a.sourceSha,authoritySha256:hashCanonical(a)};
}
export function reviewNativeToken(policy,verified,id,groups,authority,now){
  check(verified?.id===id&&verified.status==='active'&&policy?.id===id,'M4A_TOKEN_IDENTITY');
  check(Number.isFinite(time(policy.expires_on))&&time(now)<time(policy.expires_on)&&
    time(policy.expires_on)>=time(authority.expiresAt)&&time(policy.expires_on)-time(authority.issuedAt)<=7200000,
    'M4A_TOKEN_EXPIRY');
  check(policy.not_before==null||time(policy.not_before)<=time(now),'M4A_TOKEN_NOT_ACTIVE');
  check(verified.expires_on===undefined||time(verified.expires_on)===time(policy.expires_on),'M4A_TOKEN_EXPIRY_DRIFT');
  check(Array.isArray(policy.policies)&&policy.policies.length===1,'M4A_TOKEN_POLICY_COUNT');
  const p=policy.policies[0], account='com.cloudflare.api.account.'+m4BootstrapScope().accountId;
  check(p.effect==='allow'&&same(p.resources,{[account]:'*'})&&Array.isArray(p.permission_groups)&&
    same(p.permission_groups.map(g=>g.id).sort(),groups),'M4A_TOKEN_POLICY_SCOPE');
  // Hash policy metadata, never return token IDs, emails or values in public evidence.
  return hashCanonical({id,expiresOn:policy.expires_on,notBefore:policy.not_before??null,
    permissionGroupIds:groups,resources:p.resources,condition:policy.condition??null});
}
async function boundedBytes(response,limit){
  const reader=response.body?.getReader();check(reader,'M4A_NATIVE_BODY_MISSING');
  const chunks=[];let n=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;check(n<=limit,'M4A_NATIVE_BODY_BOUND');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
  check(n>0,'M4A_NATIVE_BODY_EMPTY');return Buffer.concat(chunks,n);
}
export function nativeRequestUrl(origin,prefix,base,path,query={}){
  check(typeof path==='string'&&path.startsWith(base+'/')&&/^[a-zA-Z0-9_.\/-]+$/.test(path)&&!path.includes('..')&&!path.includes('?')&&!path.includes('#'),'M4A_NATIVE_PATH');
  check((origin==='https://api.cloudflare.com'&&prefix==='/client/v4')||(origin==='https://api.github.com'&&prefix===''),'M4A_NATIVE_ORIGIN');
  const url=new URL(origin+prefix+path);check(url.origin===origin,'M4A_NATIVE_ORIGIN');
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
  return url;
}
function fixedGet(origin,token,base,limit=2*1024*1024){
  check(typeof token==='string'&&token.length>=20&&token.length<=512&&!/[\r\n]/.test(token),'M4A_CREDENTIAL_MISSING');
  return async(path,query={})=>{
    const url=nativeRequestUrl(origin,origin==='https://api.cloudflare.com'?'/client/v4':'',base,path,query);
    const response=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
      redirect:'error',signal:AbortSignal.timeout(20000)});
    if([401,403].includes(response.status))throw Error('PROVIDER_STOP');
    check(response.ok,'M4A_NATIVE_READ_FAILED');
    const bytes=await boundedBytes(response,limit);
    let json;try{json=JSON.parse(bytes.toString('utf8'));}catch{throw Error('M4A_NATIVE_JSON');}
    return {status:response.status,bytes,json};
  };
}
const result=x=>{check(x?.json?.success===true&&Array.isArray(x.json.errors)&&x.json.errors.length===0,'M4A_PROVIDER_ENVELOPE');return x.json.result;};
const exactPage=(x,perPage)=>{const a=result(x),p=x.json.result_info;
  check(Array.isArray(a)&&p?.page===1&&p.per_page===perPage&&p.count===a.length&&p.total_count===a.length&&a.length<perPage,'M4A_SERVING_INVENTORY_INCOMPLETE');return a;};
async function nativeServingPins(read){
  const root='/accounts/'+m4BootstrapScope().accountId, name=m4BootstrapScope().name;
  const w=exactPage(await read(root+'/workers/workers',{page:1,per_page:100}),100);
  const d=exactPage(await read(root+'/d1/database',{page:1,per_page:1000}),1000);
  const r=await read(root+'/r2/buckets',{per_page:1000}),b=result(r)?.buckets;
  check(Array.isArray(b)&&r.json.result_info?.total_count===b.length&&b.length<1000&&!r.json.result_info?.cursor,'M4A_R2_INVENTORY_INCOMPLETE');
  const stable=(a,fn)=>a.filter(x=>x.name!==name).map(fn).sort((a,b)=>a.name.localeCompare(b.name));
  const workers=stable(w,x=>{check(tokenId(x.id)&&typeof x.name==='string'&&
    (x.deployed_on===null||Number.isFinite(time(x.deployed_on)))&&typeof x.subdomain?.enabled==='boolean'&&typeof x.subdomain?.previews_enabled==='boolean','M4A_WORKER_PIN_SHAPE');
    return {name:x.name,id:x.id,deployedOn:x.deployed_on,workersDev:x.subdomain.enabled,previews:x.subdomain.previews_enabled};});
  const databases=stable(d,x=>{check(uuid(x.uuid)&&typeof x.name==='string','M4A_D1_PIN_SHAPE');return {name:x.name,id:x.uuid,jurisdiction:x.jurisdiction??null};});
  const buckets=stable(b,x=>{check(typeof x.name==='string'&&typeof x.creation_date==='string','M4A_R2_PIN_SHAPE');return {name:x.name,createdAt:x.creation_date,jurisdiction:x.jurisdiction??null};});
  check(workers.some(x=>x.name==='pino-core')&&workers.some(x=>x.name==='pino-core-staging'),'M4A_CORE_PINS_MISSING');
  return hashCanonical({workers,databases,buckets});
}
function parseAuthority(raw){check(typeof raw==='string'&&raw.length>0&&raw.length<16000,'M4A_AUTHORITY_MISSING');try{return JSON.parse(raw);}catch{throw Error('M4A_AUTHORITY_JSON');}}
function contextFromEnv(e,event){return {actions:e.GITHUB_ACTIONS==='true',repository:e.GITHUB_REPOSITORY,repositoryId:Number(e.GITHUB_REPOSITORY_ID),ref:e.GITHUB_REF,sha:e.GITHUB_SHA,workflowSha:e.GITHUB_WORKFLOW_SHA,workflowRef:e.GITHUB_WORKFLOW_REF,actor:e.GITHUB_ACTOR,triggeringActor:e.GITHUB_TRIGGERING_ACTOR,event:e.GITHUB_EVENT_NAME,attempt:Number(e.GITHUB_RUN_ATTEMPT),runId:Number(e.GITHUB_RUN_ID),operationId:event?.inputs?.operation_id};}

export async function runNativePreflight(env=process.env){
  const authority=parseAuthority(env.CDV2_M4A_PREFLIGHT_AUTHORITY),event=JSON.parse(await readFile(env.GITHUB_EVENT_PATH,'utf8')),context=contextFromEnv(env,event);
  const observedAt=new Date().toISOString();reviewNativePreflightAuthority(authority,context,observedAt);
  const base='/repos/'+CONTROL.repo,gh=fixedGet('https://api.github.com',env.GITHUB_TOKEN,base),g=async(path,query)=>(await gh(base+path,query)).json;
  const run=await g('/actions/runs/'+context.runId);check(integer(run.workflow_id),'M4A_WORKFLOW_ID');
  const main=await g('/git/ref/heads/main'),environment=await g('/environments/'+CONTROL.environment),
    branches=await g('/environments/'+CONTROL.environment+'/deployment-branch-policies',{per_page:100}),
    ci=await g('/actions/runs/'+authority.ciRunId),
    jobs=await g('/actions/runs/'+authority.ciRunId+'/jobs',{per_page:100,filter:'latest'}),
    operationRuns=await g('/actions/workflows/'+run.workflow_id+'/runs',{event:'workflow_dispatch',head_sha:authority.sourceSha,per_page:100,created:'>='+authority.issuedAt});
  const admission=reviewNativeGitHub({authority,context,run,main,environment,branches,ci,jobs,operationRuns});
  const root='/accounts/'+m4BootstrapScope().accountId;
  // Credential access only after exact native source/run/environment/CI verification.
  const reader=fixedGet('https://api.cloudflare.com',env.CDV2_M4A_READER_TOKEN,root);
  const writer=fixedGet('https://api.cloudflare.com',env.CDV2_M4A_BOOTSTRAP_TOKEN,root);
  const readVerified=result(await reader(root+'/tokens/verify'));
  const writeVerified=result(await writer(root+'/tokens/verify'));
  const readerPolicy=result(await reader(root+'/tokens/'+authority.readerTokenId));
  const writerPolicy=result(await reader(root+'/tokens/'+authority.bootstrapTokenId));
  const readerPolicySha256=reviewNativeToken(readerPolicy,readVerified,authority.readerTokenId,CONTROL.readerGroups,authority,observedAt);
  const writerPolicySha256=reviewNativeToken(writerPolicy,writeVerified,authority.bootstrapTokenId,CONTROL.writerGroups,authority,observedAt);
  const servingPinsSha256=await nativeServingPins(reader);
  const native=await collectM4BootstrapNativeInventory(async q=>{check(q.method==='GET','M4A_READ_METHOD');return reader(q.path,q.query);},servingPinsSha256,new Date().toISOString());
  check(Object.values(native.identities).every(x=>x===null),'M4A_PREEXISTING_RESOURCE');
  check(await nativeServingPins(reader)===servingPinsSha256,'M4A_SERVING_DRIFT');
  reviewNativePreflightAuthority(authority,context,new Date().toISOString());
  const receipt={kind:'PINO_CDV2_M4A_NATIVE_PREFLIGHT_V1',status:'NATIVE_READ_ONLY_PREFLIGHT',operationId:authority.operationId,admission,readerPolicySha256,writerPolicySha256,servingPinsSha256,nativeInventorySha256:hashCanonical(native.inventory),nativeResponseSha256:native.nativeResponseSha256,observedAt:new Date().toISOString(),...hold};
  const out=join(env.RUNNER_TEMP,'m4a-preflight.json');
  await writeFile(out,JSON.stringify(receipt),{flag:'wx',mode:0o600});
  // Only sanitized digest; no raw provider responses or credential metadata.
  console.log('M4A_NATIVE_PREFLIGHT_ONLY '+hashCanonical(receipt));
  return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  runNativePreflight().catch(e=>{const m=String(e?.message||'');console.error(/^[A-Z][A-Z0-9_:]+$/.test(m)?m:'M4A_NATIVE_HOLD');process.exitCode=1;});
}
