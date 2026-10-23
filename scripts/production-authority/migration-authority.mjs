import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

function fail(message){const e=new Error(message);e.code='MIGRATION_AUTHORITY_HOLD';throw e;}
const SHA=/^[0-9a-f]{40}$/;

function git(repoRoot,args,{allowFailure=false}={}){
  const cp=spawnSync('git',['-C',repoRoot,...args],{encoding:'utf8'});
  if(cp.status!==0){
    if(allowFailure)return null;
    fail('Git lineage proof failed: '+String(cp.stderr||cp.stdout||args.join(' ')).trim());
  }
  return String(cp.stdout||'').trim();
}
function blob(repoRoot,sha,path){
  const out=git(repoRoot,['rev-parse',sha+':'+path],{allowFailure:true});
  return out&&/^[0-9a-f]{40,64}$/.test(out)?out:null;
}

// PAP-830: allow only three demonstrably migration-inert package script changes that
// occurred after the 2026-10-16 effective 0104-0113 D1 receipts. The complete
// dependency tree, every other npm script, and all SQL/workflow/helper blobs remain
// identity-checked. Any further package drift fails closed.
const HISTORICAL_PACKAGE_WORKFLOWS=new Set([
  'core-production-migration-0104.yml',
  'core-production-migration-0105.yml',
  'core-production-migrations-0106-0113.yml'
]);
const METADATA_TEST_OLD='verify-pr-feature-metadata.node-test.mjs';
const METADATA_TEST_NEW='verify-pr-jira-key.node-test.mjs';
const PORTABILITY_APPEND=' && node --test ops/pap665-replay-command-migration.node-test.mjs && node --import tsx --test ops/pap665-replay-sqlite-integration.node-test.ts';
export function verifyHistoricalMigrationPackageEquivalence(before,after){
  if(!before||!after||typeof before!=='object'||typeof after!=='object'
    ||Array.isArray(before)||Array.isArray(after)
    ||!before.scripts||!after.scripts
    ||typeof before.scripts!=='object'||typeof after.scripts!=='object')return false;
  const a=JSON.parse(JSON.stringify(before)),b=JSON.parse(JSON.stringify(after));
  const metadata=['verify:feature-contracts','test:delivery-governance'];
  for(const key of metadata){
    if(typeof a.scripts[key]!=='string'||typeof b.scripts[key]!=='string')return false;
    if(a.scripts[key]!==b.scripts[key] &&
      b.scripts[key]!==a.scripts[key].replace(METADATA_TEST_OLD,METADATA_TEST_NEW))return false;
    delete a.scripts[key];delete b.scripts[key];
  }
  const key='verify:migrations:portable';
  if(typeof a.scripts[key]!=='string'||typeof b.scripts[key]!=='string')return false;
  if(a.scripts[key]!==b.scripts[key] &&
    !(a.scripts[key]==='node scripts/verify-migration-portability.mjs'
      && b.scripts[key]===a.scripts[key]+PORTABILITY_APPEND))return false;
  delete a.scripts[key];delete b.scripts[key];
  return JSON.stringify(a)===JSON.stringify(b);
}
function proveHistoricPackageSemanticMatch({repoRoot,proofSha,candidate,workflow}){
  if(!HISTORICAL_PACKAGE_WORKFLOWS.has(workflow))return false;
  const oldSource=git(repoRoot,['show',proofSha+':package.json'],{allowFailure:true});
  const newSource=git(repoRoot,['show',candidate+':package.json'],{allowFailure:true});
  if(!oldSource||!newSource)return false;
  try{return verifyHistoricalMigrationPackageEquivalence(JSON.parse(oldSource),JSON.parse(newSource));}
  catch{return false;}
}
const MIGRATION_CLOSURES={
  'core-production-migrations-0081-0085.yml':['.github/workflows/core-production-migrations-0081-0085.yml','wrangler.jsonc','scripts/prod-migration-wave-0081-0085.mjs','migrations/0081_delivery_house_shared_syllabus_binding.sql','migrations/0082_workforce_unscheduled_checkin_exception.sql','migrations/0083_workforce_timekeeping_corrections.sql','migrations/0084_pinoria_ward_learner_f2.sql','migrations/0085_pinoria_ward_session_f3.sql'],
  'core-production-migrations-0086-0087.yml':['.github/workflows/core-production-migrations-0086-0087.yml','wrangler.jsonc','scripts/prod-migration-wave-0086-0087.mjs','migrations/0086_pinoria_self_identity.sql','migrations/0087_pinoria_unified_presence.sql'],
  'core-production-migration-0088.yml':['.github/workflows/core-production-migration-0088.yml','wrangler.jsonc','scripts/prod-migration-0088.mjs','migrations/0088_ai_data_change_sets.sql'],
  'core-production-migration-0089.yml':['.github/workflows/core-production-migration-0089.yml','wrangler.jsonc','scripts/prod-migration-0089.mjs','migrations/0089_tc_production_synthetic_registry.sql'],
  'core-production-migration-0090.yml':['.github/workflows/core-production-migration-0090.yml','wrangler.jsonc','scripts/prod-migration-0090.mjs','migrations/0090_membership_contractual_end.sql'],
  'core-production-migration-0091.yml':['.github/workflows/core-production-migration-0091.yml','wrangler.jsonc','scripts/prod-migration-0091.mjs','migrations/0091_product_plan_billing.sql'],
  'core-production-migration-0092.yml':['.github/workflows/core-production-migration-0092.yml','wrangler.jsonc','scripts/prod-migration-0092.mjs','migrations/0092_subscription_enrollment_neutralization.sql'],
  'core-production-migration-0094.yml':['.github/workflows/core-production-migration-0094.yml','wrangler.jsonc','scripts/prod-migration-0094.mjs','scripts/prod-migration-0093.mjs','migrations/0094_pancake_external_identity_foundation.sql','migrations/0093_term_week_workforce_containment_guard.sql'],
  'core-production-migrations-0095-0098.yml':['.github/workflows/core-production-migrations-0095-0098.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0094.mjs','scripts/prod-migration-wave-0095-0098.mjs','migrations/0095_access_staff_password_change_required.sql','migrations/0095_workforce_shift_role_assignment.sql','migrations/0096_workforce_teaching_session_time_basis.sql','migrations/0097_workforce_week_control.sql','migrations/0098_access_staff_password_reset_challenges.sql'],
  'core-production-migration-0099.yml':['.github/workflows/core-production-migration-0099.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0099.mjs','scripts/prod-migration-0094.mjs','migrations/0099_display_runtime_platform_foundation.sql'],
  'core-production-migration-0100.yml':['.github/workflows/core-production-migration-0100.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0100.mjs','scripts/prod-migration-0094.mjs','migrations/0100_specialty_foundation_v1.sql'],
  'core-production-migration-0101.yml':['.github/workflows/core-production-migration-0101.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0101.mjs','scripts/prod-migration-0100.mjs','migrations/0101_pinoria_starter_onboarding.sql'],
  'core-production-migration-0102.yml':['.github/workflows/core-production-migration-0102.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0102.mjs','migrations/0102_pinoria_world_foundation_v1.sql'],
  'core-production-migration-0103.yml':['.github/workflows/core-production-migration-0103.yml','wrangler.jsonc','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0103.mjs','migrations/0103_workforce_availability_registration_control.sql'],
  'core-production-migration-0104.yml':['.github/workflows/core-production-migration-0104.yml','wrangler.jsonc','package.json','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0104.mjs','scripts/prod-migration-0094.mjs','scripts/prod-migration-0093.mjs','migrations/0104_pancake_conversation_deep_link.sql','migrations/0094_pancake_external_identity_foundation.sql','migrations/0093_term_week_workforce_containment_guard.sql'],
  'core-production-migration-0105.yml':['.github/workflows/core-production-migration-0105.yml','wrangler.jsonc','package.json','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0105.mjs','migrations/0105_specialty_path_archive_fence.sql'],
  'core-production-migrations-0106-0113.yml':['.github/workflows/core-production-migrations-0106-0113.yml','wrangler.jsonc','package.json','scripts/assert-live-issue-authority.sh','scripts/prod-migration-0105.mjs','scripts/prod-migration-wave-0106-0113.mjs','migrations/0106_workforce_running_class_operational_responsibility.sql','migrations/0107_workforce_shift_assignment_coverage.sql','migrations/0108_workforce_staff_duty_space_instances.sql','migrations/0109_workforce_legacy_teacher_responsibility_bridge.sql','migrations/0110_pinoria_world_definition_permissiveness.sql','migrations/0111_pancake_operator_config_permissiveness.sql','migrations/0112_specialty_effect_path_archive_decoupling.sql','migrations/0113_specialty_definition_path_archive_decoupling.sql'],
  'core-production-migrations-0114-0123.yml':[".github/workflows/core-production-migrations-0114-0123.yml","wrangler.jsonc","package.json","scripts/assert-live-issue-authority.sh","scripts/prod-migration-wave-tr39.mjs","migrations/0114_ai_data_apply_attempt_provenance.sql","migrations/0115_pinoria_accessory_loadout_f1.sql","migrations/0116_workforce_shift_leader.sql","migrations/0117_learning_mission_catalog_greenfield.sql","migrations/0118_workforce_timekeeping_presence_truth.sql","migrations/0119_subscription_deferred_activation_contract_end.sql","migrations/0120_workforce_staff_compensation_history.sql","migrations/0121_workforce_duty_definition_registry.sql","migrations/0122_workforce_duty_target_identity.sql","migrations/0123_classroom_roster_inclusions.sql"],
  'core-production-migrations-0124-0133.yml':[".github/workflows/core-production-migrations-0124-0133.yml","wrangler.jsonc","package.json","scripts/assert-live-issue-authority.sh","scripts/prod-migration-wave-tr39.mjs","migrations/0124_payroll_manual_periods.sql","migrations/0125_sessionfree_classroom_booking_requests.sql","migrations/0126_payroll_daily_override_events.sql","migrations/0127_payroll_staff_settlements.sql","migrations/0128_payroll_extra_time_requests.sql","migrations/0129_payroll_extra_time_decisions.sql","migrations/0132_payroll_staff_adjustments.sql","migrations/0133_payroll_extra_decision_settlement_guard.sql"],
  'core-production-migrations-0135-0136.yml':[".github/workflows/core-production-migrations-0135-0136.yml","wrangler.jsonc","package.json","scripts/assert-live-issue-authority.sh","scripts/prod-migration-wave-tr39.mjs","migrations/0135_pinoria_tv_config_authority.sql","migrations/0136_pinoria_tv_replay_commands.sql"],
    'core-production-migrations-0137-0139.yml':['.github/workflows/core-production-migrations-0137-0139.yml','wrangler.jsonc','package.json','scripts/assert-live-issue-authority.sh','scripts/prod-migration-wave-tr39.mjs','migrations/0137_pinoria_tv_runtime_observations.sql','migrations/0138_pinoria_quick_choice_shop.sql','migrations/0139_bo_shared_public_views.sql'],
};
export function deriveMigrationClosurePaths({workflow}){
  const paths=MIGRATION_CLOSURES[workflow];
  if(!paths)fail('Unknown canonical migration workflow closure: '+workflow+'.');
  return [...paths];
}
export function proveLineageCompatibility({repoRoot,proofSha,candidate,workflow}){
  if(!SHA.test(proofSha)||!SHA.test(candidate))return{isAncestor:false,closureUnchanged:false,closurePaths:[],changedPaths:[]};
  const ancestor=spawnSync('git',['-C',repoRoot,'merge-base','--is-ancestor',proofSha,candidate],{encoding:'utf8'});
  if(ancestor.error||ancestor.status==null)fail('Cannot establish migration authority ancestry: git merge-base did not complete.');
  if(ancestor.status===1)return{isAncestor:false,closureUnchanged:false,closurePaths:[],changedPaths:[]};
  if(ancestor.status!==0)fail('Cannot establish migration authority ancestry: '+String(ancestor.stderr||ancestor.stdout||'git merge-base failed').trim());
  const closurePaths=deriveMigrationClosurePaths({repoRoot,candidate,workflow});
  const changedPaths=[],semanticallyEquivalentPaths=[];
  for(const path of closurePaths){
    const proofBlob=blob(repoRoot,proofSha,path);
    const candidateBlob=blob(repoRoot,candidate,path);
    if(proofBlob&&candidateBlob&&proofBlob===candidateBlob)continue;
    if(proofBlob&&candidateBlob&&path==='package.json'
      &&proveHistoricPackageSemanticMatch({repoRoot,proofSha,candidate,workflow})){
      semanticallyEquivalentPaths.push(path);
      continue;
    }
    changedPaths.push(path);
  }
  return{isAncestor:true,closureUnchanged:changedPaths.length===0,closurePaths,changedPaths,semanticallyEquivalentPaths};
}
export function buildLineageMap({repoRoot,candidate,workflow,runs,effectiveRunIds=[]}){
  const effective=new Set((effectiveRunIds??[]).map(Number));
  const out={};
  for(const run of runs??[]){
    const runId=Number(run?.id);
    const head=String(run?.head_sha??'');
    if(!effective.has(runId)||!SHA.test(head)||out[head])continue;
    out[head]=head===candidate
      ?{isAncestor:true,closureUnchanged:true,closurePaths:deriveMigrationClosurePaths({repoRoot,candidate,workflow}),changedPaths:[]}
      :proveLineageCompatibility({repoRoot,proofSha:head,candidate,workflow});
  }
  return out;
}
export function selectLatestCanonicalRun(runs,{candidate,displayPrefix,effectiveRunIds=[],lineageMap={}}){
  const effective=new Set((effectiveRunIds??[]).map(Number));
  const eligible=(runs??[]).filter((run)=>{
    const head=String(run?.head_sha??'');
    return effective.has(Number(run?.id)) &&
      run?.event==='issues' &&
      SHA.test(head) &&
      run?.actor?.login==='vmtct' &&
      typeof run?.display_title==='string' &&
      run.display_title.startsWith(displayPrefix) &&
      run.display_title.endsWith(' @ '+head);
  });
  const exact=eligible.filter((run)=>run?.head_sha===candidate);
  const matches=exact.length?exact:eligible.filter((run)=>lineageMap?.[run?.head_sha]?.isAncestor===true);
  matches.sort((a,b)=>String(a?.created_at??'').localeCompare(String(b?.created_at??''))||Number(a?.id??0)-Number(b?.id??0));
  return matches.at(-1)??null;
}
export function selectMigrationAuthority({candidate,displayPrefix,workflowMetadata,runs,effectiveRuns,lineageMap={}}){
  if(!SHA.test(candidate))fail('Candidate SHA is invalid.');
  if(workflowMetadata?.state!=='active')fail('Canonical production migration workflow is not active.');
  const workflowId=Number(workflowMetadata?.id);
  if(!Number.isInteger(workflowId)||workflowId<1)fail('Canonical migration workflow ID is invalid.');
  const latest=selectLatestCanonicalRun(runs?.workflow_runs,{candidate,displayPrefix,effectiveRunIds:effectiveRuns?.runIds??[],lineageMap});
  if(!latest)fail('No effective production migration attempt exists on candidate lineage.');
  const proofSha=String(latest.head_sha);
  const lineage=proofSha===candidate?{closureUnchanged:true,changedPaths:[]}:(lineageMap?.[proofSha]??{});
  if(lineage.closureUnchanged!==true)fail('Newest lineage production migration attempt has incompatible migration closure; exact candidate authority is required.');
  if(latest.status!=='completed'||latest.conclusion!=='success')fail('Newest effective lineage production migration attempt is not terminal success.');
  const runId=Number(latest.id);
  if(!Number.isInteger(runId)||runId<1)fail('Production migration run ID is invalid.');
  return{workflowId,runId,proofSha,authorityKind:proofSha===candidate?'MIGRATION_EXECUTION_EXACT':'MIGRATION_EXECUTION_LINEAGE_REUSE'};
}
export function verifyMigrationAuthoritySnapshot({repo,candidate,workflow,workflowMetadata,runs,effectiveRuns,run,jobs,displayPrefix,lineageMap={},expected=null}){
  if(repo!=='vmtct/pino-core')fail('Repository is not canonical vmtct/pino-core.');
  const selected=selectMigrationAuthority({candidate,displayPrefix,workflowMetadata,runs,effectiveRuns,lineageMap});
  const{workflowId,runId,proofSha,authorityKind}=selected;
  if(Number(run?.id)!==runId||run?.repository?.full_name!==repo||run?.event!=='issues'||run?.head_sha!==proofSha||run?.status!=='completed'||run?.conclusion!=='success'||run?.actor?.login!=='vmtct'||run?.triggering_actor?.login!=='vmtct'||Number(run?.workflow_id)!==workflowId)fail('Production migration run identity is not trusted.');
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
  return{schemaVersion:2,authorityKind,status:'PASS',candidateSha:candidate,proofSha,workflow,workflowId,runId,runAttempt,migrateJobId:migrateJob?.id??null,runCreatedAt:run?.created_at??null};
}


export function verifyMigrationAuthorityReceipt({repo,repoRoot,candidate,workflow,displayPrefix,receipt,workflowMetadata,run,jobs}){
  if(repo!=='vmtct/pino-core')fail('Repository is not canonical vmtct/pino-core.');
  if(!SHA.test(candidate))fail('Candidate SHA is invalid.');
  if(!receipt||typeof receipt!=='object')fail('Migration authority receipt is missing.');
  if(receipt.workflow!==workflow)fail('Migration authority receipt workflow mismatch.');
  if(receipt.displayPrefix!==displayPrefix)fail('Migration authority receipt display prefix mismatch.');
  const workflowId=Number(receipt.workflowId),runId=Number(receipt.runId),runAttempt=Number(receipt.runAttempt),migrateJobId=Number(receipt.migrateJobId);
  const proofSha=String(receipt.proofSha??''),authorityKind=String(receipt.authorityKind??''),runCreatedAt=String(receipt.runCreatedAt??''),freshnessObservedAt=String(receipt.freshnessObservedAt??'');
  if(!Number.isInteger(workflowId)||workflowId<1||!Number.isInteger(runId)||runId<1||!Number.isInteger(runAttempt)||runAttempt<1||!Number.isInteger(migrateJobId)||migrateJobId<1)fail('Migration authority receipt identity is invalid.');
  if(!runCreatedAt||Number.isNaN(Date.parse(runCreatedAt))||!freshnessObservedAt||Number.isNaN(Date.parse(freshnessObservedAt)))fail('Migration authority receipt freshness timestamps are invalid.');
  if(!SHA.test(proofSha))fail('Migration authority receipt proof SHA is invalid.');
  if(!['MIGRATION_EXECUTION_EXACT','MIGRATION_EXECUTION_LINEAGE_REUSE'].includes(authorityKind))fail('Migration authority receipt kind is invalid.');
  if(workflowMetadata?.state!=='active'||Number(workflowMetadata?.id)!==workflowId)fail('Canonical migration workflow identity changed after readiness.');
  const expectedPath='.github/workflows/'+workflow;
  if(String(workflowMetadata?.path??'')!==expectedPath)fail('Canonical migration workflow path changed after readiness.');
  if(Number(run?.id)!==runId||run?.repository?.full_name!==repo||run?.event!=='issues'||run?.head_sha!==proofSha||run?.status!=='completed'||run?.conclusion!=='success'||run?.actor?.login!=='vmtct'||run?.triggering_actor?.login!=='vmtct'||Number(run?.workflow_id)!==workflowId||Number(run?.run_attempt)!==runAttempt)fail('Migration authority receipt run identity is not trusted.');
  if(typeof run?.display_title!=='string'||!run.display_title.startsWith(displayPrefix)||!run.display_title.endsWith(' @ '+proofSha))fail('Migration authority receipt run title is not canonical.');
  const migrateJobs=(jobs?.jobs??[]).filter((job)=>job?.name==='migrate');
  if(migrateJobs.length!==1)fail('Expected exactly one migrate job for receipt verification.');
  const migrateJob=migrateJobs[0];
  if(Number(migrateJob?.id)!==migrateJobId||migrateJob?.status!=='completed'||migrateJob?.conclusion!=='success'||String(migrateJob?.started_at??'')==='')fail('Migration authority receipt migrate job is not the exact terminal success.');
  if(proofSha===candidate){
    if(authorityKind!=='MIGRATION_EXECUTION_EXACT')fail('Exact-candidate migration receipt kind is inconsistent.');
  }else{
    if(authorityKind!=='MIGRATION_EXECUTION_LINEAGE_REUSE')fail('Ancestor migration receipt kind is inconsistent.');
    const lineage=proveLineageCompatibility({repoRoot,proofSha,candidate,workflow});
    if(lineage.isAncestor!==true||lineage.closureUnchanged!==true)fail('Migration authority receipt lineage or closure is no longer compatible.');
  }
  return{schemaVersion:4,status:'PASS',authorityKind,candidateSha:candidate,proofSha,workflow,displayPrefix,workflowId,runId,runAttempt,migrateJobId,runCreatedAt,freshnessObservedAt};
}

export function migrationFreshnessCandidates({candidate,workflow,displayPrefix,receipt,recentRuns}){
  if(!SHA.test(candidate))fail('Candidate SHA is invalid.');
  if(!receipt||typeof receipt!=='object')fail('Migration authority receipt is missing.');
  const observedAt=String(receipt.freshnessObservedAt??''),runCreatedAt=String(receipt.runCreatedAt??'');
  if(!observedAt||Number.isNaN(Date.parse(observedAt)))fail('Migration authority receipt freshness observation time is invalid.');
  if(!runCreatedAt||Number.isNaN(Date.parse(runCreatedAt)))fail('Migration authority receipt run creation time is invalid.');
  const total=Number(recentRuns?.total_count??0);
  if(!Number.isInteger(total)||total<0)fail('Migration freshness window count is invalid.');
  if(total>100)fail('Migration freshness window exceeded 100 runs; refresh Release Readiness before release.');
  const receiptRunId=Number(receipt.runId);
  const rows=(recentRuns?.workflow_runs??[]).filter(run=>{
    const head=String(run?.head_sha??'');
    if(run?.event!=='issues'||run?.actor?.login!=='vmtct'||!SHA.test(head)||typeof run?.display_title!=='string')return false;
    if(!run.display_title.startsWith(displayPrefix)||!run.display_title.endsWith(' @ '+head))return false;
    const created=String(run?.created_at??'');
    if(!created||created<observedAt)return false;
    return created>runCreatedAt||(created===runCreatedAt&&Number(run?.id??0)>receiptRunId);
  });
  return{schemaVersion:1,status:'PASS',workflow,receiptRunId,freshnessObservedAt:observedAt,runCreatedAt,candidateRunIds:rows.map(x=>Number(x.id)).filter(x=>Number.isInteger(x)&&x>0)};
}
export function verifyMigrationAuthorityFreshness({repoRoot,candidate,workflow,displayPrefix,receipt,recentRuns,jobsByRun={}}){
  const candidates=migrationFreshnessCandidates({candidate,workflow,displayPrefix,receipt,recentRuns});
  for(const run of recentRuns?.workflow_runs??[]){
    if(!candidates.candidateRunIds.includes(Number(run?.id)))continue;
    const jobs=jobsByRun?.[String(run.id)];
    if(!jobs)fail('Missing jobs snapshot for newer canonical migration run '+run.id+'.');
    const migrateJobs=(jobs?.jobs??[]).filter(job=>job?.name==='migrate');
    if(migrateJobs.length>1)fail('Newer canonical migration run has duplicate migrate jobs: '+run.id+'.');
    const migrateJob=migrateJobs[0];
    if(!migrateJob||String(migrateJob?.started_at??'')==='')continue;
    const head=String(run?.head_sha??'');
    let onCandidateLineage=false;
    if(head===candidate)onCandidateLineage=true;
    else {
      const lineage=proveLineageCompatibility({repoRoot,proofSha:head,candidate,workflow});
      onCandidateLineage=lineage.isAncestor===true;
    }
    if(onCandidateLineage)fail('Migration authority receipt was superseded by newer effective canonical run '+run.id+'.');
  }
  return{schemaVersion:1,status:'PASS',workflow,receiptRunId:candidates.receiptRunId,checkedNewerCanonicalRuns:candidates.candidateRunIds.length};
}

const read=(file)=>JSON.parse(fs.readFileSync(file,'utf8'));
function args(values){const out={};for(let i=0;i<values.length;i+=1){if(!values[i].startsWith('--'))continue;out[values[i].slice(2)]=values[++i];}return out;}

if(import.meta.url==='file://'+process.argv[1]){
  try{
    const[command,...rest]=process.argv.slice(2);const a=args(rest);
    if(command==='verify-receipt'){
      for(const key of['candidate','repo','workflow','display-prefix','receipt-file','workflow-file','run-file','jobs-file'])if(!a[key])fail('Missing --'+key+'.');
      const repoRoot=a['repo-root']??process.cwd();
      console.log(JSON.stringify(verifyMigrationAuthorityReceipt({
        repo:a.repo,repoRoot,candidate:a.candidate,workflow:a.workflow,displayPrefix:a['display-prefix'],
        receipt:read(a['receipt-file']),workflowMetadata:read(a['workflow-file']),run:read(a['run-file']),jobs:read(a['jobs-file'])
      })));
    }else if(command==='freshness-candidates'){
      for(const key of['candidate','workflow','display-prefix','receipt-file','recent-runs-file'])if(!a[key])fail('Missing --'+key+'.');
      console.log(JSON.stringify(migrationFreshnessCandidates({candidate:a.candidate,workflow:a.workflow,displayPrefix:a['display-prefix'],receipt:read(a['receipt-file']),recentRuns:read(a['recent-runs-file'])})));
    }else if(command==='verify-freshness'){
      for(const key of['candidate','workflow','display-prefix','receipt-file','recent-runs-file','jobs-dir'])if(!a[key])fail('Missing --'+key+'.');
      const repoRoot=a['repo-root']??process.cwd(),receipt=read(a['receipt-file']),recentRuns=read(a['recent-runs-file']);
      const candidates=migrationFreshnessCandidates({candidate:a.candidate,workflow:a.workflow,displayPrefix:a['display-prefix'],receipt,recentRuns});
      const jobsByRun={};for(const id of candidates.candidateRunIds){const file=a['jobs-dir'].replace(/[\\\\\/]$/,'')+'/'+id+'.json';if(!fs.existsSync(file))fail('Missing jobs snapshot for newer canonical migration run '+id+'.');jobsByRun[String(id)]=read(file);}
      console.log(JSON.stringify(verifyMigrationAuthorityFreshness({repoRoot,candidate:a.candidate,workflow:a.workflow,displayPrefix:a['display-prefix'],receipt,recentRuns,jobsByRun})));
    }else{
      for(const key of['candidate','display-prefix','workflow-file','runs-file','effective-runs-file'])if(!a[key])fail('Missing --'+key+'.');
      const runs=read(a['runs-file']),effectiveRuns=read(a['effective-runs-file']),workflowMetadata=read(a['workflow-file']);
      const workflow=a.workflow??String(workflowMetadata?.path??'').split('/').at(-1);
      if(!workflow)fail('Canonical migration workflow path is unavailable.');
      const repoRoot=a['repo-root']??process.cwd();
      const lineageMap=buildLineageMap({repoRoot,candidate:a.candidate,workflow,runs:runs?.workflow_runs,effectiveRunIds:effectiveRuns?.runIds??[]});
      const base={candidate:a.candidate,displayPrefix:a['display-prefix'],workflowMetadata,runs,effectiveRuns,lineageMap};
      if(command==='select')console.log(JSON.stringify(selectMigrationAuthority(base)));
      else if(command==='verify'){
        for(const key of['repo','run-file','jobs-file'])if(!a[key])fail('Missing --'+key+'.');
        const expected=a['expected-run-id']?{runId:a['expected-run-id'],workflowId:a['expected-workflow-id'],runAttempt:a['expected-run-attempt']}:null;
        console.log(JSON.stringify(verifyMigrationAuthoritySnapshot({...base,repo:a.repo,workflow,run:read(a['run-file']),jobs:read(a['jobs-file']),expected})));
      }else fail('Unknown command.');
    }
  }catch(error){console.error('PRODUCTION_MIGRATION_AUTHORITY: HOLD '+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
