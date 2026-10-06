import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {verifyCoreProductionReleaseRequest} from './release-request.mjs';
import {attestCoreProductionPredecessor} from './release-receipt-attestation.mjs';

const SHA=/^[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const POSITIVE=/^[1-9][0-9]*$/;
function fail(code,detail=''){const e=new Error(detail||code);e.code=code;throw e}
function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));return value}
function digest(value){return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')}

export function verifyBootstrapProvenance({candidateSha,bootstrap}={}){
  if(!bootstrap||typeof bootstrap!=='object')fail('PREPROD_BOOTSTRAP_PROVENANCE_MISSING');
  if(String(bootstrap.candidateSha??'').toLowerCase()!==candidateSha)fail('PREPROD_BOOTSTRAP_SHA_MISMATCH');
  if(!POSITIVE.test(String(bootstrap.issue??''))||!POSITIVE.test(String(bootstrap.runId??''))||!POSITIVE.test(String(bootstrap.workflowId??'')))fail('PREPROD_BOOTSTRAP_AUTHORITY_INVALID');
  if(bootstrap.status!=='completed'||bootstrap.conclusion!=='success'||bootstrap.actor!=='vmtct')fail('PREPROD_BOOTSTRAP_NOT_SUCCESS');
  if(!HASH.test(String(bootstrap.custodyHash??''))||!HASH.test(String(bootstrap.startHash??'')))fail('PREPROD_BOOTSTRAP_HASH_INVALID');
  const finalVersionId=String(bootstrap.finalVersionId??'').trim();
  if(!finalVersionId)fail('PREPROD_BOOTSTRAP_FINAL_VERSION_MISSING');
  return {status:'PASS',issue:Number(bootstrap.issue),runId:Number(bootstrap.runId),workflowId:Number(bootstrap.workflowId),candidateSha,finalVersionId};
}

export function verifyRollbackPrerequisites({predecessorAttestation}={}){
  if(!predecessorAttestation||predecessorAttestation.traffic!=='100%'||!predecessorAttestation.workerVersion||!predecessorAttestation.deploymentId)fail('PREPROD_ROLLBACK_PREDECESSOR_INVALID');
  return {status:'PASS',workerVersion:predecessorAttestation.workerVersion,deploymentId:predecessorAttestation.deploymentId,sourceSha:predecessorAttestation.sourceSha};
}

function runChecked(exec,command,args,options,code){
  const result=exec(command,args,{encoding:'utf8',...options});
  if(result?.status!==0)fail(code,String(result?.stderr||result?.stdout||code).trim());
  return String(result?.stdout||'').trim();
}
export function verifyRuntimeCompatibility({compatibilityDate,workerdVersion}={}){
  const requested=String(compatibilityDate??'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!requested)fail('PREPROD_COMPATIBILITY_DATE_UNRESOLVED');
  const supported=String(workerdVersion??'').match(/^\d+\.(\d{4})(\d{2})(\d{2})\.\d+$/);
  if(!supported)fail('PREPROD_WORKERD_VERSION_UNRESOLVED',String(workerdVersion??''));
  const requestedDate=requested.slice(1).join(''),supportedDate=supported.slice(1).join('');
  if(requestedDate>supportedDate)fail('PREPROD_WORKERD_COMPATIBILITY_DATE_UNSUPPORTED',compatibilityDate+' > '+supported.slice(1).join('-'));
  return {requestedDate:compatibilityDate,supportedThrough:supported.slice(1).join('-'),workerdVersion};
}
function verifyInstalledRuntimeCompatibility(repoRoot){
  const config=fs.readFileSync(path.join(repoRoot,'wrangler.jsonc'),'utf8');
  const requested=config.match(/"compatibility_date"\s*:\s*"(\d{4}-\d{2}-\d{2})"/);
  if(!requested)fail('PREPROD_COMPATIBILITY_DATE_UNRESOLVED');
  const lock=JSON.parse(fs.readFileSync(path.join(repoRoot,'package-lock.json'),'utf8'));
  const wrangler=lock?.packages?.['node_modules/wrangler'];
  const workerdVersion=String(wrangler?.dependencies?.workerd??'');
  if(!workerdVersion)fail('PREPROD_WORKERD_PACKAGE_UNRESOLVED');
  return verifyRuntimeCompatibility({compatibilityDate:requested[1],workerdVersion});
}
function runRuntimeStartProbe(exec,repoRoot){
  const result=exec('timeout',['--signal=TERM','--kill-after=5s','20s','npx','--no-install','wrangler','dev','--local','--config','wrangler.jsonc','--env','production','--ip','127.0.0.1','--port','0'],{encoding:'utf8',cwd:repoRoot});
  const output=String(result?.stdout||'')+'\n'+String(result?.stderr||'');
  const ready=/Ready on http:\/\/127\.0\.0\.1:\d+/i.test(output);
  const boundedStop=result?.status===124;
  if(!ready||(!boundedStop&&result?.status!==0))fail('PREPROD_RUNTIME_START_FAILED',output.trim()||String(result?.error?.message||'PREPROD_RUNTIME_START_FAILED'));
  return {status:'PASS',mode:'wrangler dev --local',bounded:true};
}

export function simulatePreProductionRelease(input,{exec=spawnSync}={}){
  const candidateSha=String(input?.candidateSha??'').toLowerCase();
  if(!SHA.test(candidateSha))fail('PREPROD_CANDIDATE_SHA_INVALID');
  const request=verifyCoreProductionReleaseRequest({title:input.title,body:input.body});
  if(request.candidateSha!==candidateSha)fail('PREPROD_REQUEST_CANDIDATE_MISMATCH');
  const bootstrap=verifyBootstrapProvenance({candidateSha,bootstrap:input.bootstrap});
  if(bootstrap.issue!==request.bootstrapIssue)fail('PREPROD_BOOTSTRAP_REQUEST_MISMATCH');
  let predecessor;
  if(input.predecessor?.kind==='BOOTSTRAP'){
    const deploymentId=String(input.predecessor?.currentServing?.deploymentId??'').trim();
    const workerVersion=String(input.predecessor?.currentServing?.versionId??'').trim();
    if(!deploymentId||workerVersion!==bootstrap.finalVersionId)fail('PREPROD_BOOTSTRAP_PREDECESSOR_MISMATCH');
    predecessor={schemaVersion:1,kind:'PINO_CORE_BOOTSTRAP_PREDECESSOR_ATTESTATION',authorityKind:'BOOTSTRAP_FINAL_VERSION',sourceSha:candidateSha,deploymentId,workerVersion,traffic:'100%'};
  }else{
    predecessor=attestCoreProductionPredecessor({
    receiptBody:input.predecessor?.receiptBody,
    expectedSha:input.predecessor?.expectedSha,
    currentServing:input.predecessor?.currentServing,
    releaseRun:input.predecessor?.releaseRun,
      expectedWorkflowId:input.predecessor?.expectedWorkflowId,
    });
  }
  const rollback=verifyRollbackPrerequisites({predecessorAttestation:predecessor});
  const repoRoot=path.resolve(input.repoRoot||process.cwd());
  const runtimeCompatibility=verifyInstalledRuntimeCompatibility(repoRoot);
  const dryDir=fs.mkdtempSync(path.join(os.tmpdir(),'pino-preprod-release-sim-'));
  const toolchainArgs=['--no-install','wrangler','deploy','--dry-run','--config','wrangler.jsonc','--env','production','--outdir',dryDir];
  let runtimeStart;
  try{
    runChecked(exec,'npx',toolchainArgs,{cwd:repoRoot},'PREPROD_TOOLCHAIN_COMPATIBILITY_FAILED');
    runtimeStart=runRuntimeStartProbe(exec,repoRoot);
    if(input.runAuthenticatedSmoke===true){
      const smokeHelper=String(input.smokeHelperPath||'scripts/core-production-authenticated-bo-smoke.sh');
      runChecked(exec,'bash',[smokeHelper],{cwd:repoRoot,env:{...process.env,...input.smokeEnv}},'PREPROD_AUTHENTICATED_SMOKE_FAILED');
    }
  } finally { fs.rmSync(dryDir,{recursive:true,force:true}); }
  const evidenceBase={
    schemaVersion:1,kind:'PINO_PRE_PRODUCTION_RELEASE_SIMULATION',status:'PASS',
    candidateSha,request:{readinessEvidenceHash:request.readinessEvidenceHash,bootstrapIssue:request.bootstrapIssue,migrationAuthorityBundleHash:digest(request.migrationAuthorityBundleB64)},
    bootstrap,predecessor,rollback,
    toolchain:{status:'PASS',wrangler:'LOCKFILE_INSTALLED',config:'wrangler.jsonc',mode:'deploy --dry-run',runtimeCompatibility},runtimeStart,
    authenticatedServicePath:{status:input.runAuthenticatedSmoke===true?'PASS':'NOT_RUN',target:'CURRENT_SERVING_PREDECESSOR',purpose:'AUTH_AND_TEAM_SERVICE_BINDING_HEALTH',helper:'core-production-authenticated-bo-smoke.sh'},
    mutationAuthority:'NONE'
  };
  return {...evidenceBase,evidenceHash:digest(evidenceBase)};
}

function args(argv){const out={};for(let i=0;i<argv.length;i++){if(argv[i].startsWith('--'))out[argv[i].slice(2)]=argv[++i]}return out}
if(process.argv[1]&&process.argv[1].endsWith('pre-production-release-simulation.mjs')){
  try{
    const a=args(process.argv.slice(2));
    const input=JSON.parse(fs.readFileSync(a['input-file'],'utf8'));
    const result=simulatePreProductionRelease(input);
    process.stdout.write(JSON.stringify(result));
  }catch(error){console.error('PRE_PRODUCTION_RELEASE_SIMULATION: HOLD '+(error?.code||error?.message||String(error)));process.exit(1)}
}
