import fs from 'node:fs';

function fail(message){const e=new Error(message);e.code='MIGRATION_AUTHORITY_HOLD';throw e;}

export function selectLatestCanonicalRun(runs,{candidate,displayPrefix,effectiveRunIds=null}){
  const effectiveIds=effectiveRunIds?new Set(effectiveRunIds.map(Number)):null;
  const matches=(runs??[]).filter((run)=>
    (!effectiveIds||effectiveIds.has(Number(run?.id))) &&
    run?.event==='issues' &&
    run?.head_sha===candidate &&
    run?.actor?.login==='vmtct' &&
    typeof run?.display_title==='string' &&
    run.display_title.startsWith(displayPrefix) &&
    run.display_title.endsWith(' @ '+candidate)
  );
  matches.sort((a,b)=>String(a?.created_at??'').localeCompare(String(b?.created_at??''))||Number(a?.id??0)-Number(b?.id??0));
  return matches.at(-1)??null;
}

export function selectMigrationAuthority({candidate,displayPrefix,workflowMetadata,runs,effectiveRuns}){
  if(!/^[0-9a-f]{40}$/.test(candidate))fail('Candidate SHA is invalid.');
  if(workflowMetadata?.state!=='active')fail('Canonical production migration workflow is not active.');
  const workflowId=Number(workflowMetadata?.id);
  if(!Number.isInteger(workflowId)||workflowId<1)fail('Canonical migration workflow ID is invalid.');
  const latest=selectLatestCanonicalRun(runs?.workflow_runs,{candidate,displayPrefix,effectiveRunIds:effectiveRuns?.runIds??[]});
  if(!latest)fail('No exact-SHA production migration attempt exists.');
  if(latest.status!=='completed'||latest.conclusion!=='success')fail('Newest exact-SHA production migration attempt is not terminal success.');
  const runId=Number(latest.id);
  if(!Number.isInteger(runId)||runId<1)fail('Production migration run ID is invalid.');
  return{workflowId,runId};
}

export function verifyMigrationAuthoritySnapshot({repo,candidate,workflow,workflowMetadata,runs,effectiveRuns,run,jobs,displayPrefix,expected=null}){
  if(repo!=='vmtct/pino-core')fail('Repository is not canonical vmtct/pino-core.');
  const{workflowId,runId}=selectMigrationAuthority({candidate,displayPrefix,workflowMetadata,runs,effectiveRuns});
  if(Number(run?.id)!==runId||run?.repository?.full_name!==repo||run?.event!=='issues'||run?.head_sha!==candidate||run?.status!=='completed'||run?.conclusion!=='success'||run?.actor?.login!=='vmtct'||run?.triggering_actor?.login!=='vmtct'||Number(run?.workflow_id)!==workflowId)fail('Production migration run identity is not trusted.');
  const runAttempt=Number(run?.run_attempt);
  if(!Number.isInteger(runAttempt)||runAttempt<1)fail('Production migration run attempt is invalid.');
  const migrateJobs=(jobs?.jobs??[]).filter((job)=>job?.name==='migrate');
  if(migrateJobs.length!==1)fail('Expected exactly one migrate job.');
  const migrateJob=migrateJobs[0];
  if(migrateJob?.status!=='completed'||migrateJob?.conclusion!=='success')fail('Migrate job is not terminal success.');
  if(expected){
    if(runId!==Number(expected.runId))fail('Production migration evidence was superseded before traffic promotion.');
    if(workflowId!==Number(expected.workflowId))fail('Canonical migration workflow identity changed before traffic promotion.');
    if(runAttempt!==Number(expected.runAttempt))fail('Production migration run changed or reran before traffic promotion.');
  }
  return{schemaVersion:1,authorityKind:'MIGRATION_EXECUTION',status:'PASS',candidateSha:candidate,workflow,workflowId,runId,runAttempt,migrateJobId:migrateJob?.id??null};
}

const read=(file)=>JSON.parse(fs.readFileSync(file,'utf8'));
function args(values){const out={};for(let i=0;i<values.length;i+=1){if(!values[i].startsWith('--'))continue;out[values[i].slice(2)]=values[++i];}return out;}

if(import.meta.url==='file://'+process.argv[1]){
  try{
    const[command,...rest]=process.argv.slice(2);const a=args(rest);
    for(const key of['candidate','display-prefix','workflow-file','runs-file','effective-runs-file'])if(!a[key])fail('Missing --'+key+'.');
    const base={candidate:a.candidate,displayPrefix:a['display-prefix'],workflowMetadata:read(a['workflow-file']),runs:read(a['runs-file']),effectiveRuns:read(a['effective-runs-file'])};
    if(command==='select')console.log(JSON.stringify(selectMigrationAuthority(base)));
    else if(command==='verify'){
      for(const key of['repo','workflow','run-file','jobs-file'])if(!a[key])fail('Missing --'+key+'.');
      const expected=a['expected-run-id']?{runId:a['expected-run-id'],workflowId:a['expected-workflow-id'],runAttempt:a['expected-run-attempt']}:null;
      console.log(JSON.stringify(verifyMigrationAuthoritySnapshot({...base,repo:a.repo,workflow:a.workflow,run:read(a['run-file']),jobs:read(a['jobs-file']),expected})));
    }else fail('Unknown command.');
  }catch(error){console.error('PRODUCTION_MIGRATION_AUTHORITY: HOLD '+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
