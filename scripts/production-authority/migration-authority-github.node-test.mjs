import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {revalidateAuthorityWithClient,selectAuthorityWithClient} from './migration-authority-github.mjs';

function g(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8'}).trim();}
function fixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pino-migauth-fast-'));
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
  g(dir,'add','.'); g(dir,'commit','-qm','candidate');
  const candidate=g(dir,'rev-parse','HEAD');
  g(dir,'checkout','-qb','sibling',proofSha);
  fs.mkdirSync(path.join(dir,'src'),{recursive:true});
  fs.writeFileSync(path.join(dir,'src/sibling.js'),'export const sibling=1;\n');
  g(dir,'add','.'); g(dir,'commit','-qm','sibling');
  const siblingSha=g(dir,'rev-parse','HEAD');
  g(dir,'checkout','-q',candidate);
  return{dir,proofSha,candidate,siblingSha};
}
const workflow='core-production-migration-0089.yml';
const prefix='Core production migration 0089 #';
function listRun(id,sha,{created='2026-09-30T01:00:00Z',status='completed',conclusion='success'}={}){
  return{id,event:'issues',head_sha:sha,actor:{login:'vmtct'},display_title:prefix+id+' @ '+sha,created_at:created,status,conclusion};
}
function runDetail(run,{attempt=1}={}){
  return{...run,repository:{full_name:'vmtct/pino-core'},triggering_actor:{login:'vmtct'},workflow_id:88,run_attempt:attempt};
}
function effectiveJobs(id=1,{conclusion='success'}={}){return{jobs:[{id,name:'migrate',started_at:'2026-09-30T01:01:00Z',status:'completed',conclusion}]};}
const nonEffectiveJobs={jobs:[{id:9,name:'migrate',started_at:null,status:'completed',conclusion:'skipped'}]};

function fakeClient(map){
  const calls=[];
  return{calls,api:async(endpoint)=>{calls.push(endpoint);if(!(endpoint in map))throw new Error('Unexpected API '+endpoint);const value=map[endpoint];return typeof value==='function'?value():structuredClone(value);}};
}
function endpoints(candidate){
  return{
    wf:'/repos/vmtct/pino-core/actions/workflows/'+workflow,
    exact:'/repos/vmtct/pino-core/actions/workflows/'+workflow+'/runs?event=issues&head_sha='+candidate+'&per_page=100&page=1',
    all:'/repos/vmtct/pino-core/actions/workflows/'+workflow+'/runs?event=issues&per_page=100&page=1',
  };
}

test('fast selector probes exact-head jobs newest-first and stops at first effective attempt',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const newer=listRun(302,f.candidate,{created:'2026-09-30T03:00:00Z'});
    const selected=listRun(301,f.candidate,{created:'2026-09-30T02:00:00Z'});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[newer,selected]},
      '/repos/vmtct/pino-core/actions/runs/302/jobs?filter=latest&per_page=100':nonEffectiveJobs,
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
    });
    const result=await selectAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    assert.equal(result.runId,301); assert.equal(result.authorityKind,'MIGRATION_EXECUTION_EXACT');
    assert.match(result.closureDigest,/^[0-9a-f]{64}$/);
    assert.equal(client.calls.filter((x)=>x.includes('/jobs?')).length,2);
    assert.equal(client.calls.some((x)=>x===e.all),false);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('effective failed exact attempt blocks instead of falling back',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const failed=listRun(302,f.candidate,{created:'2026-09-30T03:00:00Z',conclusion:'failure'});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[failed]},
      '/repos/vmtct/pino-core/actions/runs/302/jobs?filter=latest&per_page=100':effectiveJobs(32,{conclusion:'failure'}),
      '/repos/vmtct/pino-core/actions/runs/302':runDetail(failed),
    });
    await assert.rejects(()=>selectAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt}),/not terminal success|identity is not trusted/i);
    assert.equal(client.calls.some((x)=>x===e.all),false);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('lineage scan skips proven non-ancestors without jobs and stops at first effective ancestor',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const sibling=listRun(203,f.siblingSha,{created:'2026-09-30T04:00:00Z'});
    const selected=listRun(201,f.proofSha,{created:'2026-09-30T02:00:00Z'});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[]},[e.all]:{workflow_runs:[sibling,selected]},
      '/repos/vmtct/pino-core/actions/runs/201/jobs?filter=latest&per_page=100':effectiveJobs(21),
      '/repos/vmtct/pino-core/actions/runs/201':runDetail(selected),
    });
    const result=await selectAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    assert.equal(result.runId,201); assert.equal(result.authorityKind,'MIGRATION_EXECUTION_LINEAGE_REUSE');
    assert.equal(client.calls.some((x)=>x.includes('/runs/203/jobs?')),false);
    assert.equal(client.calls.filter((x)=>x.includes('/jobs?')).length,1);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('exact receipt revalidation checks selected attempt plus only superseding exact candidates',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const selected=listRun(301,f.candidate,{created:'2026-09-30T02:00:00Z'});
    const setup=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[selected]},
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
    });
    await selectAuthorityWithClient({client:setup,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    const newer=listRun(302,f.candidate,{created:'2026-09-30T03:00:00Z'});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[newer,selected]},
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/302/jobs?filter=latest&per_page=100':nonEffectiveJobs,
    });
    const result=await revalidateAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    assert.equal(result.runId,301);
    assert.equal(client.calls.some((x)=>x===e.all),false);
    assert.equal(client.calls.filter((x)=>x.includes('/jobs?')).length,2);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('mutation-edge rejects a newly effective exact attempt',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const selected=listRun(301,f.candidate,{created:'2026-09-30T02:00:00Z'});
    const setup=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[selected]},
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
    });
    await selectAuthorityWithClient({client:setup,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    const newer=listRun(302,f.candidate,{created:'2026-09-30T03:00:00Z',status:'in_progress',conclusion:null});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[newer,selected]},
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/302/jobs?filter=latest&per_page=100':{jobs:[{id:32,name:'migrate',started_at:'2026-09-30T03:01:00Z',status:'in_progress',conclusion:null}]},
    });
    await assert.rejects(()=>revalidateAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt}),/superseded/i);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});


test('mutation-edge rejects a newer effective lineage attempt before the selected lineage receipt',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const selected=listRun(201,f.proofSha,{created:'2026-09-30T02:00:00Z'});
    const setup=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[]},[e.all]:{workflow_runs:[selected]},
      '/repos/vmtct/pino-core/actions/runs/201/jobs?filter=latest&per_page=100':effectiveJobs(21),
      '/repos/vmtct/pino-core/actions/runs/201':runDetail(selected),
    });
    await selectAuthorityWithClient({client:setup,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    const newer=listRun(202,f.proofSha,{created:'2026-09-30T03:00:00Z',status:'in_progress',conclusion:null});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[]},[e.all]:{workflow_runs:[newer,selected]},
      '/repos/vmtct/pino-core/actions/runs/201':runDetail(selected),
      '/repos/vmtct/pino-core/actions/runs/201/jobs?filter=latest&per_page=100':effectiveJobs(21),
      '/repos/vmtct/pino-core/actions/runs/202/jobs?filter=latest&per_page=100':{jobs:[{id:22,name:'migrate',started_at:'2026-09-30T03:01:00Z',status:'in_progress',conclusion:null}]},
    });
    await assert.rejects(()=>revalidateAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt}),/superseded/i);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('mutation-edge rejects selected-run rerun attempt drift',async()=>{
  const f=fixture(); const receipt=path.join(f.dir,'receipt.json'); const e=endpoints(f.candidate);
  try{
    const selected=listRun(301,f.candidate,{created:'2026-09-30T02:00:00Z'});
    const setup=fakeClient({
      [e.wf]:{id:88,state:'active'},[e.exact]:{workflow_runs:[selected]},
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected),
    });
    await selectAuthorityWithClient({client:setup,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt});
    const client=fakeClient({
      [e.wf]:{id:88,state:'active'},
      '/repos/vmtct/pino-core/actions/runs/301':runDetail(selected,{attempt:2}),
      '/repos/vmtct/pino-core/actions/runs/301/jobs?filter=latest&per_page=100':effectiveJobs(31),
    });
    await assert.rejects(()=>revalidateAuthorityWithClient({client,repo:'vmtct/pino-core',candidate:f.candidate,workflow,displayPrefix:prefix,repoRoot:f.dir,receiptFile:receipt}),/reran/i);
  }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});
