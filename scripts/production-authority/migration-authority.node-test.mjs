import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {execFileSync} from 'node:child_process';
import {buildLineageMap,deriveMigrationClosurePaths,proveLineageCompatibility,selectLatestCanonicalRun,verifyMigrationAuthorityFreshness,verifyMigrationAuthorityReceipt,verifyMigrationAuthoritySnapshot} from './migration-authority.mjs';
const candidate='a'.repeat(40), displayPrefix='Core production migrations 0081-0085 #', workflow='core-production-migrations-0081-0085.yml';
const goodRun=(id=101,created='2026-09-19T01:00:00Z')=>({id,event:'issues',head_sha:candidate,actor:{login:'vmtct'},display_title:displayPrefix+id+' @ '+candidate,created_at:created,status:'completed',conclusion:'success'});
const base={repo:'vmtct/pino-core',candidate,workflow,displayPrefix,workflowMetadata:{id:77,state:'active'},runs:{workflow_runs:[goodRun()]},effectiveRuns:{runIds:[101]},run:{id:101,repository:{full_name:'vmtct/pino-core'},event:'issues',head_sha:candidate,status:'completed',conclusion:'success',actor:{login:'vmtct'},triggering_actor:{login:'vmtct'},workflow_id:77,run_attempt:1},jobs:{jobs:[{id:501,name:'migrate',status:'completed',conclusion:'success'}]}};
test('immutable creation order selects newest canonical run',()=>{const older={...goodRun(101,'2026-09-19T01:00:00Z'),updated_at:'2026-09-19T05:00:00Z'},newer={...goodRun(102,'2026-09-19T02:00:00Z'),updated_at:'2026-09-19T02:01:00Z'};assert.equal(selectLatestCanonicalRun([newer,older],{candidate,displayPrefix,effectiveRunIds:[101,102]}).id,102);});
test('accepts exact successful migration authority',()=>{const r=verifyMigrationAuthoritySnapshot(base);assert.equal(r.status,'PASS');assert.equal(r.runId,101);assert.equal(r.runAttempt,1);assert.equal(r.migrateJobId,501);});
test('rejects non-successful or duplicate migrate execution',()=>{for(const jobs of [{jobs:[{name:'migrate',status:'completed',conclusion:'skipped'}]},{jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]},{jobs:[]},{jobs:[{name:'migrate',status:'completed',conclusion:'success'},{name:'migrate',status:'completed',conclusion:'success'}]}])assert.throws(()=>verifyMigrationAuthoritySnapshot({...base,jobs}),/migrate job|Migrate job/i);});
test('revalidation rejects rerun drift',()=>{assert.throws(()=>verifyMigrationAuthoritySnapshot({...base,run:{...base.run,run_attempt:2},expected:{runId:101,workflowId:77,runAttempt:1}}),/reran/);});
test('revalidation binds exact run workflow attempt',()=>{assert.equal(verifyMigrationAuthoritySnapshot({...base,expected:{runId:101,workflowId:77,runAttempt:1}}).status,'PASS');});
test('exact receipt verifies without history enumeration',()=>{
  const receipt={workflow,displayPrefix,authorityKind:'MIGRATION_EXECUTION_EXACT',proofSha:candidate,workflowId:77,runId:101,runAttempt:1,migrateJobId:501,runCreatedAt:'2026-09-19T01:00:00Z',freshnessObservedAt:'2026-09-19T04:00:00Z'};
  const run={...goodRun(),repository:{full_name:'vmtct/pino-core'},triggering_actor:{login:'vmtct'},workflow_id:77,run_attempt:1};
  const result=verifyMigrationAuthorityReceipt({repo:'vmtct/pino-core',repoRoot:process.cwd(),candidate,workflow,displayPrefix,receipt,workflowMetadata:{id:77,state:'active',path:'.github/workflows/'+workflow},run,jobs:{jobs:[{id:501,name:'migrate',status:'completed',conclusion:'success',started_at:'2026-09-19T01:00:01Z'}]}});
  assert.equal(result.status,'PASS');assert.equal(result.runId,101);assert.equal(result.migrateJobId,501);
});
test('receipt verification rejects exact identity drift',()=>{
  const receipt={workflow,displayPrefix,authorityKind:'MIGRATION_EXECUTION_EXACT',proofSha:candidate,workflowId:77,runId:101,runAttempt:1,migrateJobId:501,runCreatedAt:'2026-09-19T01:00:00Z',freshnessObservedAt:'2026-09-19T04:00:00Z'};
  const run={...goodRun(),repository:{full_name:'vmtct/pino-core'},triggering_actor:{login:'vmtct'},workflow_id:77,run_attempt:1};
  const common={repo:'vmtct/pino-core',repoRoot:process.cwd(),candidate,workflow,displayPrefix,receipt,workflowMetadata:{id:77,state:'active',path:'.github/workflows/'+workflow},run,jobs:{jobs:[{id:501,name:'migrate',status:'completed',conclusion:'success',started_at:'2026-09-19T01:00:01Z'}]}};
  assert.throws(()=>verifyMigrationAuthorityReceipt({...common,run:{...run,run_attempt:2}}),/identity is not trusted/i);
  assert.throws(()=>verifyMigrationAuthorityReceipt({...common,jobs:{jobs:[{...common.jobs.jobs[0],id:999}]}}),/exact terminal success/i);
});
test('core release verifies immutable migration receipts once and freshness again at mutation edge',()=>{const s=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');assert.equal((s.match(/migration-authority\.mjs select/g)??[]).length,0);assert.equal((s.match(/migration-authority\.mjs verify-receipt/g)??[]).length,1);assert.match(s,/MIGRATION_AUTHORITY_BUNDLE_B64/);assert.match(s,/RELEASE_READINESS_EVIDENCE_HASH/);assert.match(s,/core-production-migrations-0081-0085\.yml/);assert.match(s,/core-production-migrations-0086-0087\.yml/);assert.match(s,/core-production-migration-0088\.yml/);assert.match(s,/core-production-migration-0089\.yml/);assert.match(s,/core-production-migration-0090\.yml/);assert.match(s,/core-production-migration-0091\.yml/);assert.match(s,/core-production-migration-0092\.yml/);assert.match(s,/core-production-migration-0094\.yml/);assert.match(s,/core-production-migrations-0095-0098\.yml/);assert.match(s,/core-production-migration-0099\.yml/);assert.match(s,/core-production-migration-0100\.yml/);assert.match(s,/core-production-migration-0101\.yml/);assert.match(s,/core-production-migration-0102\.yml/);assert.match(s,/core-production-migration-0103\.yml/);assert.match(s,/core-production-migration-0104\.yml/);assert.match(s,/core-production-migration-0105\.yml/);});
  test('core release derives migration receipt cardinality from canonical expected workflow inventory',()=>{const source=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');assert.match(source,/\(\[\.authorities\[\]\.workflow\] \| unique \| length\) == \(\$expected \| length\)/);assert.doesNotMatch(source,/unique \| length\) == 15/);});
test('newer canonical queued or cancelled submission does not supersede older effective successful authority',()=>{for(const newer of [{...goodRun(102,'2026-09-19T02:00:00Z'),status:'queued',conclusion:null},{...goodRun(102,'2026-09-19T02:00:00Z'),status:'completed',conclusion:'cancelled'}]){const result=verifyMigrationAuthoritySnapshot({...base,runs:{workflow_runs:[goodRun(),newer]},effectiveRuns:{runIds:[101]}});assert.equal(result.status,'PASS');assert.equal(result.runId,101);}});
test('newer successful but ineffective run does not supersede older effective successful authority',()=>{const newer=goodRun(102,'2026-09-19T02:00:00Z');const result=verifyMigrationAuthoritySnapshot({...base,runs:{workflow_runs:[goodRun(),newer]},effectiveRuns:{runIds:[101]}});assert.equal(result.status,'PASS');assert.equal(result.runId,101);});
test('newer effective run supersedes older authority',()=>{const newer=goodRun(102,'2026-09-19T02:00:00Z');assert.throws(()=>verifyMigrationAuthoritySnapshot({...base,runs:{workflow_runs:[goodRun(),newer]},effectiveRuns:{runIds:[101,102]}}),/identity is not trusted/i);});
test('in-progress newer effective run blocks release authority',()=>{const running={...goodRun(102,'2026-09-19T02:00:00Z'),status:'in_progress',conclusion:null};assert.throws(()=>verifyMigrationAuthoritySnapshot({...base,runs:{workflow_runs:[goodRun(),running]},effectiveRuns:{runIds:[101,102]}}),/not terminal success/i);});
test('unresolved ancestry on newer effective evidence holds instead of falling back to older success',()=>{const fixture=makeLineageRepo();try{const prefix='Core production migration 0089 #';const older={id:201,event:'issues',head_sha:fixture.proofSha,actor:{login:'vmtct'},display_title:prefix+'201 @ '+fixture.proofSha,created_at:'2026-09-29T01:00:00Z',status:'completed',conclusion:'success'};const missingSha='f'.repeat(40);const newer={id:202,event:'issues',head_sha:missingSha,actor:{login:'vmtct'},display_title:prefix+'202 @ '+missingSha,created_at:'2026-09-29T02:00:00Z',status:'completed',conclusion:'failure'};assert.throws(()=>buildLineageMap({repoRoot:fixture.dir,candidate:fixture.candidate,workflow:'core-production-migration-0089.yml',runs:[older,newer],effectiveRunIds:[201,202]}),/Cannot establish migration authority ancestry/i);}finally{fs.rmSync(fixture.dir,{recursive:true,force:true});}});
test('release and all migration workflows share one production concurrency group',()=>{const release=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');const migrationA=fs.readFileSync(new URL('../../.github/workflows/core-production-migrations-0081-0085.yml',import.meta.url),'utf8');const migrationB=fs.readFileSync(new URL('../../.github/workflows/core-production-migrations-0086-0087.yml',import.meta.url),'utf8');const migrationC=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0088.yml',import.meta.url),'utf8');const migrationD=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0089.yml',import.meta.url),'utf8');const migrationE=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0090.yml',import.meta.url),'utf8');const migrationF=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0091.yml',import.meta.url),'utf8');const migrationG=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0092.yml',import.meta.url),'utf8');const migrationH=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0093.yml',import.meta.url),'utf8');const migrationI=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0094.yml',import.meta.url),'utf8');const migrationJ=fs.readFileSync(new URL('../../.github/workflows/core-production-migrations-0095-0098.yml',import.meta.url),'utf8');const migrationK=fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0099.yml',import.meta.url),'utf8');for(const source of [release,migrationA,migrationB,migrationC,migrationD,migrationE,migrationF,migrationG,migrationH,migrationI,migrationJ,migrationK,fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0100.yml',import.meta.url),'utf8'),fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0101.yml',import.meta.url),'utf8'),fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0102.yml',import.meta.url),'utf8'),fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0103.yml',import.meta.url),'utf8'),fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0104.yml',import.meta.url),'utf8'),fs.readFileSync(new URL('../../.github/workflows/core-production-migration-0105.yml',import.meta.url),'utf8')])assert.match(source,/group: pino-core-production\n\s+cancel-in-progress: false/);});

function g(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8'}).trim();}
function makeLineageRepo(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pino-migauth-'));
  g(dir,'init','-q'); g(dir,'config','user.email','test@example.com'); g(dir,'config','user.name','PINO Test');
  fs.mkdirSync(path.join(dir,'.github/workflows'),{recursive:true});
  fs.mkdirSync(path.join(dir,'scripts'),{recursive:true});
  fs.mkdirSync(path.join(dir,'migrations'),{recursive:true});
  fs.mkdirSync(path.join(dir,'src'),{recursive:true});
  fs.writeFileSync(path.join(dir,'.github/workflows/core-production-migration-0089.yml'),'name: 0089\n');
  fs.writeFileSync(path.join(dir,'wrangler.jsonc'),'{}\n');
  fs.writeFileSync(path.join(dir,'scripts/prod-migration-0089.mjs'),'export const version=1;\n');
  fs.writeFileSync(path.join(dir,'migrations/0089_tc_production_synthetic_registry.sql'),'SELECT 1;\n');
  g(dir,'add','.'); g(dir,'commit','-qm','proof');
  const proofSha=g(dir,'rev-parse','HEAD');
  fs.writeFileSync(path.join(dir,'src/app.js'),'export const app=1;\n');
  g(dir,'add','.'); g(dir,'commit','-qm','app-only');
  const candidate=g(dir,'rev-parse','HEAD');
  return{dir,proofSha,candidate};
}

test('app-only descendant reuses migration closure but migration drift blocks',()=>{
  const fixture=makeLineageRepo();
  try{
    const compatible=proveLineageCompatibility({repoRoot:fixture.dir,proofSha:fixture.proofSha,candidate:fixture.candidate,workflow:'core-production-migration-0089.yml'});
    assert.equal(compatible.isAncestor,true); assert.equal(compatible.closureUnchanged,true);
    fs.writeFileSync(path.join(fixture.dir,'migrations/0089_tc_production_synthetic_registry.sql'),'SELECT 2;\n');
    g(fixture.dir,'add','.'); g(fixture.dir,'commit','-qm','migration-drift');
    const drifted=g(fixture.dir,'rev-parse','HEAD');
    const blocked=proveLineageCompatibility({repoRoot:fixture.dir,proofSha:fixture.proofSha,candidate:drifted,workflow:'core-production-migration-0089.yml'});
    assert.equal(blocked.closureUnchanged,false);
    assert.deepEqual(blocked.changedPaths,['migrations/0089_tc_production_synthetic_registry.sql']);
  }finally{fs.rmSync(fixture.dir,{recursive:true,force:true});}
});

test('ancestor successful authority verifies as lineage reuse; proven non-ancestor is false and unresolved ancestry holds',()=>{
  const fixture=makeLineageRepo();
  try{
    const lineage=proveLineageCompatibility({repoRoot:fixture.dir,proofSha:fixture.proofSha,candidate:fixture.candidate,workflow:'core-production-migration-0089.yml'});
    const prefix='Core production migration 0089 #', runId=201;
    const run={id:runId,event:'issues',head_sha:fixture.proofSha,actor:{login:'vmtct'},display_title:prefix+runId+' @ '+fixture.proofSha,created_at:'2026-09-29T00:00:00Z',status:'completed',conclusion:'success'};
    const result=verifyMigrationAuthoritySnapshot({repo:'vmtct/pino-core',candidate:fixture.candidate,workflow:'core-production-migration-0089.yml',displayPrefix:prefix,workflowMetadata:{id:88,state:'active'},runs:{workflow_runs:[run]},effectiveRuns:{runIds:[runId]},lineageMap:{[fixture.proofSha]:lineage},run:{...run,repository:{full_name:'vmtct/pino-core'},triggering_actor:{login:'vmtct'},workflow_id:88,run_attempt:1},jobs:{jobs:[{id:9,name:'migrate',status:'completed',conclusion:'success'}]}});
    assert.equal(result.authorityKind,'MIGRATION_EXECUTION_LINEAGE_REUSE');
    assert.equal(result.proofSha,fixture.proofSha); assert.equal(result.candidateSha,fixture.candidate);
    g(fixture.dir,'checkout','-qb','sibling',fixture.proofSha);
    fs.mkdirSync(path.join(fixture.dir,'src'),{recursive:true});
    fs.writeFileSync(path.join(fixture.dir,'src/sibling.js'),'export const sibling=1;\n');
    g(fixture.dir,'add','.'); g(fixture.dir,'commit','-qm','sibling');
    const siblingSha=g(fixture.dir,'rev-parse','HEAD');
    const noAncestor=proveLineageCompatibility({repoRoot:fixture.dir,proofSha:siblingSha,candidate:fixture.candidate,workflow:'core-production-migration-0089.yml'});
    assert.equal(noAncestor.isAncestor,false); assert.equal(noAncestor.closureUnchanged,false);
    assert.throws(()=>proveLineageCompatibility({repoRoot:fixture.dir,proofSha:'f'.repeat(40),candidate:fixture.candidate,workflow:'core-production-migration-0089.yml'}),/Cannot establish migration authority ancestry/i);
  }finally{fs.rmSync(fixture.dir,{recursive:true,force:true});}
});

test('exact candidate authority outranks a newer ancestor run',()=>{
  const ancestor='c'.repeat(40);
  const exactRun=goodRun(401,'2026-09-19T01:00:00Z');
  const newerAncestor={id:402,event:'issues',head_sha:ancestor,actor:{login:'vmtct'},display_title:displayPrefix+'402 @ '+ancestor,created_at:'2026-09-19T03:00:00Z',status:'completed',conclusion:'success'};
  const selected=selectLatestCanonicalRun([exactRun,newerAncestor],{candidate,displayPrefix,effectiveRunIds:[401,402],lineageMap:{[ancestor]:{isAncestor:true,closureUnchanged:true}}});
  assert.equal(selected.id,401);
});
test('release workflow uses exact receipts instead of migration history enumeration',()=>{
  const s=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  assert.doesNotMatch(s,/actions\/workflows\/core-production-migration[^'"]*runs\?event=issues&per_page=100/);
  assert.doesNotMatch(s,/workflow_runs:\[\.\[\]\?\.workflow_runs\[\]\?\]/);
  assert.equal((s.match(/migration-authority\.mjs verify-receipt/g)??[]).length,1);
  assert.equal((s.match(/migration-authority\.mjs freshness-candidates/g)??[]).length,2);
  assert.equal((s.match(/migration-authority\.mjs verify-freshness/g)??[]).length,2);
  assert.ok((s.match(/created=>=\$\{freshness_observed_at\}/g)??[]).length>=2);
  assert.ok((s.match(/fetch-depth: 0/g)??[]).length>=2);
  assert.match(s,/jobs\?filter=latest&per_page=100/);
});
test('core release binds immutable exact-main CI run id and attempt through the traffic mutation edge',()=>{
  const s=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  assert.match(s,/CORE_CI_RUN_ID=\$latest_ci_id/);
  assert.match(s,/CORE_CI_RUN_ATTEMPT=\$latest_ci_attempt/);
  const promote=s.indexOf('promotion_attempted=1');
  const pre=s.slice(Math.max(0,promote-6000),promote);
  assert.match(pre,/actions\/workflows\/ci\.yml\/runs\?head_sha=\$\{CORE_SHA\}/);
  assert.match(pre,/sort_by\(\.id\) \| last \/\/ empty/);
  assert.match(pre,/\.id==\$run_id and \.run_attempt==\$run_attempt/);
  assert.match(pre,/jobs\?filter=latest&per_page=100/);
  assert.doesNotMatch(s.slice(0,14000),/sort_by\(\.updated_at \/\/ \.run_started_at \/\/ \.created_at/);
});

test('all release migration waves prove complete workflow/config/verifier/SQL closure with no hidden local verifier imports',()=>{
  const workflows=[
    'core-production-migrations-0081-0085.yml',
    'core-production-migrations-0086-0087.yml',
    'core-production-migration-0088.yml',
    'core-production-migration-0089.yml',
    'core-production-migration-0090.yml',
    'core-production-migration-0091.yml',
    'core-production-migration-0092.yml',
    'core-production-migration-0094.yml',
    'core-production-migrations-0095-0098.yml',
    'core-production-migration-0099.yml',
    'core-production-migration-0100.yml',
    'core-production-migration-0101.yml',
    'core-production-migration-0102.yml',
    'core-production-migration-0103.yml',
    'core-production-migration-0104.yml',
    'core-production-migration-0105.yml',
  'core-production-migrations-0106-0113.yml',
  ];
  for(const workflowName of workflows){
    const closure=deriveMigrationClosurePaths({workflow:workflowName});
    assert.ok(closure.includes('.github/workflows/'+workflowName),workflowName+' must bind its workflow');
    assert.ok(closure.includes('wrangler.jsonc'),workflowName+' must bind production D1 config');
    const workflowSource=fs.readFileSync(new URL('../../.github/workflows/'+workflowName,import.meta.url),'utf8');
    const referenced=[...workflowSource.matchAll(/\b(?:migrations\/[A-Za-z0-9_./-]+\.sql|scripts\/prod-migration[A-Za-z0-9_./-]*\.mjs)\b/g)].map((m)=>m[0]);
    assert.ok(referenced.length>=2,workflowName+' must expose migration/verifier references');
    for(const ref of new Set(referenced))assert.ok(closure.includes(ref),workflowName+' closure misses '+ref);
    for(const verifier of closure.filter((entry)=>entry.startsWith('scripts/prod-migration')&&entry.endsWith('.mjs'))){
      const verifierSource=fs.readFileSync(new URL('../../'+verifier,import.meta.url),'utf8');
      const localImports=[
        ...verifierSource.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g),
        ...verifierSource.matchAll(/\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g),
        ...verifierSource.matchAll(/\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g),
      ].map((m)=>m[1]);
      assert.deepEqual(localImports,[],verifier+' gained a transitive local dependency; add recursive closure proof before reuse');
    }
  }
});


test('receipt freshness rejects newer effective running failed and successful attempts',()=>{
  const receipt={workflow,displayPrefix,authorityKind:'MIGRATION_EXECUTION_EXACT',proofSha:candidate,workflowId:77,runId:101,runAttempt:1,migrateJobId:501,runCreatedAt:'2026-09-19T01:00:00Z',freshnessObservedAt:'2026-09-19T04:00:00Z'};
  for(const state of [
    {status:'in_progress',conclusion:null},
    {status:'completed',conclusion:'failure'},
    {status:'completed',conclusion:'success'},
  ]){
    const newer={...goodRun(102,'2026-09-19T05:00:00Z'),...state};
    assert.throws(()=>verifyMigrationAuthorityFreshness({repoRoot:process.cwd(),candidate,workflow,displayPrefix,receipt,recentRuns:{total_count:1,workflow_runs:[newer]},jobsByRun:{'102':{jobs:[{id:902,name:'migrate',status:state.status,conclusion:state.conclusion,started_at:'2026-09-19T05:00:01Z'}]}}}),/superseded/i);
  }
});

test('receipt freshness ignores newer canonical attempt until migrate job starts',()=>{
  const receipt={workflow,displayPrefix,authorityKind:'MIGRATION_EXECUTION_EXACT',proofSha:candidate,workflowId:77,runId:101,runAttempt:1,migrateJobId:501,runCreatedAt:'2026-09-19T01:00:00Z',freshnessObservedAt:'2026-09-19T04:00:00Z'};
  const newer={...goodRun(102,'2026-09-19T05:00:00Z'),status:'queued',conclusion:null};
  const out=verifyMigrationAuthorityFreshness({repoRoot:process.cwd(),candidate,workflow,displayPrefix,receipt,recentRuns:{total_count:1,workflow_runs:[newer]},jobsByRun:{'102':{jobs:[{id:902,name:'migrate',status:'queued',conclusion:null,started_at:null}]}}});
  assert.equal(out.status,'PASS');
});

test('receipt freshness fails closed when observation window exceeds 100 runs',()=>{
  const receipt={workflow,displayPrefix,authorityKind:'MIGRATION_EXECUTION_EXACT',proofSha:candidate,workflowId:77,runId:101,runAttempt:1,migrateJobId:501,runCreatedAt:'2026-09-19T01:00:00Z',freshnessObservedAt:'2026-09-19T04:00:00Z'};
  assert.throws(()=>verifyMigrationAuthorityFreshness({repoRoot:process.cwd(),candidate,workflow,displayPrefix,receipt,recentRuns:{total_count:101,workflow_runs:[]},jobsByRun:{}}),/window exceeded/i);
});

test('PAP-830 package compatibility is exactly scoped to three post-2026-10-16 nonmigration script deltas',async()=>{
  const {verifyHistoricalMigrationPackageEquivalence}=await import('./migration-authority.mjs');
  const original={name:'pino-core',version:'1.0.0',dependencies:{sql:'fixed'},scripts:{
    'verify:feature-contracts':'node --test scripts/verify-pr-feature-metadata.node-test.mjs',
    'test:delivery-governance':'node --test scripts/verify-pr-feature-metadata.node-test.mjs',
    'verify:migrations:portable':'node scripts/verify-migration-portability.mjs',
    'verify:prod-migration-wave-0106-0113':'node scripts/prod-migration-wave-0106-0113.mjs verify-files migrations'
  }};
  const candidate=structuredClone(original);
  candidate.scripts['verify:feature-contracts']=candidate.scripts['verify:feature-contracts'].replace('verify-pr-feature-metadata.node-test.mjs','verify-pr-jira-key.node-test.mjs');
  candidate.scripts['test:delivery-governance']=candidate.scripts['test:delivery-governance'].replace('verify-pr-feature-metadata.node-test.mjs','verify-pr-jira-key.node-test.mjs');
  candidate.scripts['verify:migrations:portable']+=' && node --test ops/pap665-replay-command-migration.node-test.mjs && node --import tsx --test ops/pap665-replay-sqlite-integration.node-test.ts';
  assert.equal(verifyHistoricalMigrationPackageEquivalence(original,candidate),true);
  for(const tamper of [
    x=>{x.dependencies.sql='changed';},
    x=>{x.scripts['verify:prod-migration-wave-0106-0113']='true';},
    x=>{x.scripts['verify:migrations:portable']='true';},
    x=>{x.scripts['verify:feature-contracts']='true';},
    x=>{x.scripts['migrate:remote']='wrangler d1 migrations apply --remote';},
    x=>{x.version='2.0.0';}
  ]){
    const changed=structuredClone(candidate);
    tamper(changed);
    assert.equal(verifyHistoricalMigrationPackageEquivalence(original,changed),false);
  }
});
