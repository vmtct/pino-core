import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collectGreenfieldSourceEvidence as collect} from './greenfield-source-preflight.mjs';
const sourceSha='a'.repeat(40),repo='vmtct/pino-core',names=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck',...Array.from({length:4},(_,i)=>'Core Vitest shard '+(i+1)+'/4'),'validate'];
function fixture(){
 const data={'git/ref/heads/main':{object:{sha:sourceSha}},['commits/'+sourceSha+'/pulls?per_page=100']:[{number:2,merge_commit_sha:sourceSha,merged_at:'2026-12-01T00:00:00Z',base:{ref:'main',repo:{full_name:repo}}}]};
 for(const [file,wid,id,event,jobs] of [['ci.yml',10,11,'push',names],['candidate-staging-deploy.yml',20,21,'workflow_run',['release']]]){
  const path='.github/workflows/'+file;data['actions/workflows/'+file]={path,id:wid,state:'active'};
  data['actions/workflows/'+file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100']={total_count:1,workflow_runs:[{id,workflow_id:wid,path,head_sha:sourceSha,head_branch:'main',head_repository:{full_name:repo},event,run_attempt:1,status:'completed',conclusion:'success'}]};
  data['actions/runs/'+id+'/attempts/1/jobs?per_page=100']={total_count:jobs.length,jobs:jobs.map(name=>({name,run_id:id,run_attempt:1,head_sha:sourceSha,status:'completed',conclusion:'success'}))};
 }
 const blobs={'migrations/0001_test.sql':'SELECT 1;','migrations/0002_test.sql':'SELECT 2;','wrangler.jsonc':'{}'};
 return {sourceSha,data,api:k=>structuredClone(data[k]),git:args=>args[0]==='ls-tree'?Buffer.from(Object.keys(blobs).filter(x=>x.startsWith('migrations/')).join('\n')+'\n'):Buffer.from(blobs[args[1].slice(41)])};
}
test('exact main PR and canonical CI/CD attempts yield source-only evidence',()=>{
 const r=collect(fixture());assert.equal(r.status,'SOURCE_EVIDENCE_ONLY');assert.equal(r.migrationCount,2);assert.equal(r.ci.runId,11);assert.equal(r.cd.runId,21);assert.equal(r.producer.kind,'LOCAL_READBACK');
 for(const k of ['providerEvidenceVerified','releaseAuthorized','deployable','rollbackAuthorized'])assert.equal(r[k],false);
 assert.match(r.schemaDigest,/^[a-f0-9]{64}$/);
});
const ci='actions/workflows/ci.yml/runs?head_sha='+sourceSha+'&branch=main&per_page=100',cd='actions/workflows/candidate-staging-deploy.yml/runs?head_sha='+sourceSha+'&branch=main&per_page=100',jobs='actions/runs/11/attempts/1/jobs?per_page=100';
for(const [label,change] of [
 ['main drift',f=>f.data['git/ref/heads/main'].object.sha='b'.repeat(40)],
 ['wrong PR',f=>f.data['commits/'+sourceSha+'/pulls?per_page=100'][0].base.ref='other'],
 ['wrong workflow',f=>f.data[ci].workflow_runs[0].workflow_id=100],
 ['unbounded run list',f=>f.data[ci].total_count=101],
 ['newer failed CI',f=>{f.data[ci].workflow_runs.push({...f.data[ci].workflow_runs[0],id:12,conclusion:'failure'});f.data[ci].total_count=2;}],
 ['old attempt',f=>f.data[jobs].jobs[0].run_attempt=2],
 ['wrong job source',f=>f.data[jobs].jobs[0].head_sha='b'.repeat(40)],
 ['missing job',f=>{f.data[jobs].jobs.pop();f.data[jobs].total_count--;}],
 ['CD skipped',f=>f.data[cd].workflow_runs[0].conclusion='skipped'],
 ['untrusted manual CD',f=>{f.data[cd].workflow_runs[0].event='workflow_dispatch';f.data[cd].workflow_runs[0].actor={login:'other'};}],
 ['foreign repo',f=>f.data[ci].workflow_runs[0].head_repository.full_name='other/repo'],
 ['late main drift',f=>{const prev=f.api;let n=0;f.api=k=>k==='git/ref/heads/main'&&++n===2?{object:{sha:'b'.repeat(40)}}:prev(k);}]
])test('source producer fails closed: '+label,()=>{const f=fixture();change(f);assert.throws(()=>collect(f));});
test('source evidence workflow is manual-only read-only and distinct from production/watchdog',()=>{
 const w=readFileSync(new URL('../../.github/workflows/core-greenfield-source-preflight.yml',import.meta.url),'utf8');
 for(const re of [/name: Core Greenfield Source Preflight/,/workflow_dispatch:/,/github\.actor == 'vmtct'/,/contents: read/,/actions: read/,/pull-requests: read/,/greenfield-source-preflight\.mjs/])assert.match(w,re);
 assert.match(w,/git archive/);assert.match(w,/greenfield-bundle-preflight\.mjs/);assert.match(w,/cmp .*greenfield-source-evidence-final/);
 assert.doesNotMatch(w,/secrets\.|contents: write|issues: write|actions: write|workflow_run:|wrangler |versions deploy|recover-worker-promotion/);
});

test("PAP-1017 exact process manifest registrations preserve default-deny and reviewer boundary",async()=>{
 const {findCodexInvocationViolations,PROCESS_LAUNCH_POLICY}=await import("../lib/codex-audit-boundary.mjs");
 const allowed={"greenfield-source-preflight.mjs":["git","gh"],"greenfield-operator-preflight.mjs":["git","gh"],"greenfield-bundle-preflight.mjs":["git","$NODE"]};
 for(const [name,executables] of Object.entries(allowed)){
  const path="scripts/production-authority/"+name;
  assert.deepEqual(PROCESS_LAUNCH_POLICY[path],{apis:["execFileSync"],executables});
  const source=readFileSync(new URL("./"+name,import.meta.url),"utf8");
  assert.deepEqual(findCodexInvocationViolations(path,source),[],path);
  for(const command of ["bash","powershell","cmd.exe","npx","codex","curl"]){
   const code='import {execFileSync} from "node:child_process"; execFileSync('+JSON.stringify(command)+', []);';
   assert.ok(findCodexInvocationViolations(path,code).length>0,command);
  }
  assert.ok(findCodexInvocationViolations(path,'import {spawnSync} from "node:child_process";spawnSync("git",[]);').length>0);
  assert.ok(findCodexInvocationViolations("scripts/production-authority/unregistered-"+name,source).length>0);
 }
});
