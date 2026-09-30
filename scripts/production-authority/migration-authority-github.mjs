import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {
  buildLineageMap,
  computeMigrationClosureDigest,
  isCanonicalMigrationRun,
  proveLineageCompatibility,
  sortRunsNewest,
  verifyMigrationAuthoritySnapshot,
} from './migration-authority.mjs';

function hold(message){const error=new Error(message);error.code='MIGRATION_AUTHORITY_HOLD';throw error;}
const SHA=/^[0-9a-f]{40}$/;

function ghApi(endpoint){
  const cp=spawnSync('gh',['api',endpoint],{encoding:'utf8',maxBuffer:32*1024*1024});
  if(cp.status!==0)hold('GitHub API failed for '+endpoint+': '+String(cp.stderr||cp.stdout||'unknown error').trim());
  try{return JSON.parse(String(cp.stdout||'{}'));}catch{hold('GitHub API returned invalid JSON for '+endpoint+'.');}
}
export const githubClient={api:ghApi};

function workflowRuns(payload){return Array.isArray(payload?.workflow_runs)?payload.workflow_runs:[];}
function hasEffectiveMigrate(jobs){
  return (jobs?.jobs??[]).some((job)=>job?.name==='migrate' && String(job?.started_at??'')!=='');
}
async function getJobs(client,repo,runId){
  return client.api('/repos/'+repo+'/actions/runs/'+runId+'/jobs?filter=latest&per_page=100');
}
async function getRun(client,repo,runId){return client.api('/repos/'+repo+'/actions/runs/'+runId);}
async function getWorkflow(client,repo,workflow){return client.api('/repos/'+repo+'/actions/workflows/'+workflow);}

function validateInputs({repo,candidate,workflow,displayPrefix,repoRoot}){
  if(repo!=='vmtct/pino-core')hold('Repository is not canonical vmtct/pino-core.');
  if(!SHA.test(candidate))hold('Candidate SHA is invalid.');
  if(!workflow||!displayPrefix||!repoRoot)hold('Migration authority selector input is incomplete.');
}
function classifyLineage({repoRoot,candidate,workflow,run}){
  if(run?.head_sha===candidate)return{isAncestor:true,closureUnchanged:true,changedPaths:[]};
  try{return proveLineageCompatibility({repoRoot,proofSha:String(run?.head_sha??''),candidate,workflow});}
  catch(error){return{unresolved:error};}
}
async function finalizeSelection({client,repo,candidate,workflow,displayPrefix,repoRoot,workflowMetadata,listRun,jobs,receiptFile}){
  const lineage=classifyLineage({repoRoot,candidate,workflow,run:listRun});
  if(lineage.unresolved)throw lineage.unresolved;
  const lineageMap=listRun.head_sha===candidate?{}:{[listRun.head_sha]:lineage};
  const run=await getRun(client,repo,Number(listRun.id));
  const authority=verifyMigrationAuthoritySnapshot({
    repo,candidate,workflow,displayPrefix,workflowMetadata,
    runs:{workflow_runs:[listRun]},effectiveRuns:{runIds:[Number(listRun.id)]},
    lineageMap,run,jobs,
  });
  const receipt={
    ...authority,
    schemaVersion:3,
    closureDigest:computeMigrationClosureDigest({repoRoot,candidate,workflow}),
    selectedCreatedAt:listRun.created_at??null,
    displayPrefix,
  };
  fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2)+'\n');
  return receipt;
}
async function scanExact({client,repo,candidate,workflow,displayPrefix,onEffective}){
  for(let page=1;;page+=1){
    const payload=await client.api('/repos/'+repo+'/actions/workflows/'+workflow+'/runs?event=issues&head_sha='+candidate+'&per_page=100&page='+page);
    const raw=workflowRuns(payload);
    for(const run of sortRunsNewest(raw).filter((item)=>item?.head_sha===candidate && isCanonicalMigrationRun(item,{displayPrefix}))){
      const jobs=await getJobs(client,repo,Number(run.id));
      if(hasEffectiveMigrate(jobs))return onEffective(run,jobs);
    }
    if(raw.length<100)return null;
  }
}
export async function selectAuthorityWithClient({client=githubClient,repo,candidate,workflow,displayPrefix,repoRoot=process.cwd(),receiptFile}){
  validateInputs({repo,candidate,workflow,displayPrefix,repoRoot});
  if(!receiptFile)hold('Missing immutable selection receipt path.');
  const workflowMetadata=await getWorkflow(client,repo,workflow);
  if(workflowMetadata?.state!=='active')hold('Canonical production migration workflow is not active.');
  const exact=await scanExact({
    client,repo,candidate,workflow,displayPrefix,
    onEffective:(run,jobs)=>finalizeSelection({client,repo,candidate,workflow,displayPrefix,repoRoot,workflowMetadata,listRun:run,jobs,receiptFile}),
  });
  if(exact)return exact;

  const lineageCache=new Map();
  for(let page=1;;page+=1){
    const payload=await client.api('/repos/'+repo+'/actions/workflows/'+workflow+'/runs?event=issues&per_page=100&page='+page);
    const raw=workflowRuns(payload);
    for(const run of sortRunsNewest(raw)){
      if(run?.head_sha===candidate || !isCanonicalMigrationRun(run,{displayPrefix}))continue;
      let lineage=lineageCache.get(run.head_sha);
      if(!lineage){lineage=classifyLineage({repoRoot,candidate,workflow,run});lineageCache.set(run.head_sha,lineage);}
      if(lineage.unresolved){
        const jobs=await getJobs(client,repo,Number(run.id));
        if(!hasEffectiveMigrate(jobs))continue;
        throw lineage.unresolved;
      }
      if(lineage.isAncestor!==true)continue;
      const jobs=await getJobs(client,repo,Number(run.id));
      if(!hasEffectiveMigrate(jobs))continue;
      return finalizeSelection({client,repo,candidate,workflow,displayPrefix,repoRoot,workflowMetadata,listRun:run,jobs,receiptFile});
    }
    if(raw.length<100)break;
  }
  hold('No effective production migration attempt exists on candidate lineage.');
}

function readReceipt(receiptFile){
  let receipt;
  try{receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));}catch{hold('Immutable migration authority receipt is unreadable.');}
  if(receipt?.schemaVersion!==3)hold('Immutable migration authority receipt schema is invalid.');
  if(typeof receipt?.selectedCreatedAt!=='string'||receipt.selectedCreatedAt==='')hold('Immutable migration authority receipt creation order is invalid.');
  return receipt;
}
function isNewerThanReceipt(run,receipt){
  const created=String(run?.created_at??'');
  if(!created)return false;
  const byTime=created.localeCompare(receipt.selectedCreatedAt);
  return byTime>0 || (byTime===0 && Number(run?.id??0)>Number(receipt.runId));
}
async function assertSelectedStillValid({client,repo,candidate,workflow,displayPrefix,repoRoot,workflowMetadata,receipt}){
  const run=await getRun(client,repo,Number(receipt.runId));
  const jobs=await getJobs(client,repo,Number(receipt.runId));
  const listRun={
    id:run.id,event:run.event,head_sha:run.head_sha,actor:run.actor,display_title:run.display_title,
    created_at:run.created_at,status:run.status,conclusion:run.conclusion,
  };
  const lineageMap=buildLineageMap({
    repoRoot,candidate,workflow,runs:[listRun],effectiveRunIds:[Number(receipt.runId)],
  });
  const authority=verifyMigrationAuthoritySnapshot({
    repo,candidate,workflow,displayPrefix,workflowMetadata,
    runs:{workflow_runs:[listRun]},effectiveRuns:{runIds:[Number(receipt.runId)]},
    lineageMap,run,jobs,
    expected:{runId:receipt.runId,workflowId:receipt.workflowId,runAttempt:receipt.runAttempt},
  });
  const digest=computeMigrationClosureDigest({repoRoot,candidate,workflow});
  if(run?.created_at!==receipt.selectedCreatedAt)hold('Production migration creation order changed before traffic promotion.');
  if(authority.proofSha!==receipt.proofSha)hold('Production migration proof SHA changed before traffic promotion.');
  if(authority.authorityKind!==receipt.authorityKind)hold('Production migration authority kind changed before traffic promotion.');
  if(digest!==receipt.closureDigest)hold('Production migration closure digest changed before traffic promotion.');
}
async function assertNoSupersedingExact({client,repo,candidate,workflow,displayPrefix,receipt}){
  for(let page=1;;page+=1){
    const payload=await client.api('/repos/'+repo+'/actions/workflows/'+workflow+'/runs?event=issues&head_sha='+candidate+'&per_page=100&page='+page);
    const raw=workflowRuns(payload);
    for(const run of sortRunsNewest(raw)){
      if(!isNewerThanReceipt(run,receipt))return;
      if(run?.head_sha!==candidate||!isCanonicalMigrationRun(run,{displayPrefix}))continue;
      const jobs=await getJobs(client,repo,Number(run.id));
      if(hasEffectiveMigrate(jobs))hold('Production migration evidence was superseded before traffic promotion.');
    }
    if(raw.length<100)break;
  }
}
async function assertNoSupersedingLineage({client,repo,candidate,workflow,displayPrefix,repoRoot,receipt}){
  const lineageCache=new Map();
  for(let page=1;;page+=1){
    const payload=await client.api('/repos/'+repo+'/actions/workflows/'+workflow+'/runs?event=issues&per_page=100&page='+page);
    const raw=workflowRuns(payload);
    for(const run of sortRunsNewest(raw)){
      if(!isNewerThanReceipt(run,receipt))return;
      if(run?.head_sha===candidate || !isCanonicalMigrationRun(run,{displayPrefix}))continue;
      let lineage=lineageCache.get(run.head_sha);
      if(!lineage){lineage=classifyLineage({repoRoot,candidate,workflow,run});lineageCache.set(run.head_sha,lineage);}
      if(lineage.unresolved){
        const jobs=await getJobs(client,repo,Number(run.id));
        if(!hasEffectiveMigrate(jobs))continue;
        throw lineage.unresolved;
      }
      if(lineage.isAncestor!==true)continue;
      const jobs=await getJobs(client,repo,Number(run.id));
      if(hasEffectiveMigrate(jobs))hold('Production migration evidence was superseded before traffic promotion.');
    }
    if(raw.length<100)break;
  }
}

export async function revalidateAuthorityWithClient({client=githubClient,repo,candidate,workflow,displayPrefix,repoRoot=process.cwd(),receiptFile}){
  validateInputs({repo,candidate,workflow,displayPrefix,repoRoot});
  const receipt=readReceipt(receiptFile);
  if(receipt.candidateSha!==candidate || receipt.workflow!==workflow || receipt.displayPrefix!==displayPrefix)hold('Immutable migration authority receipt binding changed.');
  const workflowMetadata=await getWorkflow(client,repo,workflow);
  if(workflowMetadata?.state!=='active'||Number(workflowMetadata?.id)!==Number(receipt.workflowId))hold('Canonical migration workflow identity changed before traffic promotion.');
  await assertSelectedStillValid({client,repo,candidate,workflow,displayPrefix,repoRoot,workflowMetadata,receipt});
  if(receipt.authorityKind==='MIGRATION_EXECUTION_EXACT'){
    await assertNoSupersedingExact({client,repo,candidate,workflow,displayPrefix,receipt});
  }else if(receipt.authorityKind==='MIGRATION_EXECUTION_LINEAGE_REUSE'){
    await assertNoSupersedingExact({client,repo,candidate,workflow,displayPrefix,receipt});
    await assertNoSupersedingLineage({client,repo,candidate,workflow,displayPrefix,repoRoot,receipt});
  }else hold('Immutable migration authority kind is invalid.');
  return receipt;
}

function args(values){const out={};for(let i=0;i<values.length;i+=1){if(values[i].startsWith('--'))out[values[i].slice(2)]=values[++i];}return out;}
async function main(){
  const [command,...rest]=process.argv.slice(2),a=args(rest);
  for(const key of['repo','candidate','workflow','display-prefix','receipt-file'])if(!a[key])hold('Missing --'+key+'.');
  const input={repo:a.repo,candidate:a.candidate,workflow:a.workflow,displayPrefix:a['display-prefix'],receiptFile:a['receipt-file'],repoRoot:a['repo-root']??process.cwd()};
  const result=command==='select'?await selectAuthorityWithClient(input):command==='revalidate'?await revalidateAuthorityWithClient(input):hold('Unknown command.');
  console.log(JSON.stringify(result));
}
if(import.meta.url==='file://'+process.argv[1]){
  main().catch((error)=>{console.error('PRODUCTION_MIGRATION_AUTHORITY_FAST_SELECTOR: HOLD '+(error instanceof Error?error.message:String(error)));process.exit(1);});
}
