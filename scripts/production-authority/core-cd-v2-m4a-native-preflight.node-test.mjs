import test from 'node:test';
import assert from 'node:assert/strict';
import {hashCanonical} from './core-cd-v2-canonical.mjs';
import {m4BootstrapScope} from './core-cd-v2-m4-bootstrap.mjs';
import {CONTROL,nativeRequestUrl,reviewNativePreflightAuthority,reviewNativeGitHub,reviewNativeToken} from './core-cd-v2-m4a-native-preflight.mjs';
const now='2026-12-12T06:55:00.000Z',source='a'.repeat(40),op='11111111-1111-4111-8111-111111111111',reader='b'.repeat(32),writer='c'.repeat(32);
const ciNames=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck','Core Vitest shard 1/4','Core Vitest shard 2/4','Core Vitest shard 3/4','Core Vitest shard 4/4','validate'];
function fixture(){
 const authority={kind:'PINO_CDV2_M4A_PREFLIGHT_AUTHORITY_V1',operationId:op,sourceSha:source,ciRunId:22,scopeSha256:hashCanonical(m4BootstrapScope()),environmentId:CONTROL.environmentId,issuedAt:'2026-12-12T06:50:00.000Z',expiresAt:'2026-12-12T07:20:00.000Z',founder:'vmtct',bootstrapTokenId:writer,readerTokenId:reader};
 const context={actions:true,repository:CONTROL.repo,repositoryId:CONTROL.repoId,ref:'refs/heads/main',sha:source,workflowSha:source,workflowRef:CONTROL.repo+'/'+CONTROL.workflow+'@refs/heads/main',actor:'vmtct',triggeringActor:'vmtct',event:'workflow_dispatch',attempt:1,runId:33,operationId:op};
 const run={id:33,workflow_id:44,run_attempt:1,head_sha:source,head_branch:'main',event:'workflow_dispatch',status:'in_progress',path:CONTROL.workflow,repository:{id:CONTROL.repoId},head_repository:{id:CONTROL.repoId},actor:{login:'vmtct'},triggering_actor:{login:'vmtct'},display_title:'CDV2 M4A preflight '+op,created_at:'2026-12-12T06:54:00Z'};
 const native={authority,context,run,main:{object:{sha:source}},environment:{id:CONTROL.environmentId,name:CONTROL.environment,can_admins_bypass:false,deployment_branch_policy:{protected_branches:false,custom_branch_policies:true}},branches:{total_count:1,branch_policies:[{id:1,name:'main',type:'branch'}]},ci:{id:22,workflow_id:CONTROL.ciWorkflowId,run_attempt:1,head_sha:source,head_branch:'main',status:'completed',conclusion:'success',repository:{id:CONTROL.repoId}},jobs:{total_count:7,jobs:ciNames.map(name=>({name,status:'completed',conclusion:'success'}))},operationRuns:{total_count:1,workflow_runs:[run]}};
 const policy={id:writer,expires_on:'2026-12-12T07:30:00Z',policies:[{effect:'allow',permission_groups:CONTROL.writerGroups.map(id=>({id})),resources:{['com.cloudflare.api.account.'+m4BootstrapScope().accountId]:'*'}}]};
 return {authority,context,native,policy,verified:{id:writer,status:'active',expires_on:policy.expires_on}};
}
test('exact protected native authority and provenance',()=>{const f=fixture();assert.equal(reviewNativePreflightAuthority(f.authority,f.context,now),hashCanonical(f.authority));assert.equal(reviewNativeGitHub(f.native).runId,33);assert.match(reviewNativeToken(f.policy,f.verified,writer,CONTROL.writerGroups,f.authority,now),/^[a-f0-9]{64}$/);});
for(const [name,mutate,why] of [
 ['fork actor',f=>f.context.actor='other','M4A_CONTEXT_DRIFT'],
 ['wrong trigger actor',f=>f.context.triggeringActor='other','M4A_CONTEXT_DRIFT'],
 ['rerun',f=>f.context.attempt=2,'M4A_CONTEXT_DRIFT'],
 ['nonmain',f=>f.context.ref='refs/heads/dev','M4A_CONTEXT_DRIFT'],
 ['scope drift',f=>f.authority.scopeSha256='f'.repeat(64),'M4A_AUTHORITY_IDENTITY'],
 ['same credential',f=>f.authority.readerTokenId=writer,'M4A_TOKEN_SEPARATION'],
 ['expired',f=>f.authority.expiresAt=now,'M4A_AUTHORITY_EXPIRY']
])test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>reviewNativePreflightAuthority(f.authority,f.context,now),new RegExp(why));});
for(const [name,mutate,why] of [
 ['main changed',f=>f.native.main.object.sha='f'.repeat(40),'M4A_MAIN_DRIFT'],
 ['wrong workflow path',f=>f.native.run.path='other','M4A_RUN_DRIFT'],
 ['duplicate run',f=>{f.native.operationRuns.total_count=2;f.native.operationRuns.workflow_runs.push({...f.native.run,id:34})},'M4A_DUPLICATE_RUN'],
 ['incomplete runs',f=>f.native.operationRuns.total_count=2,'M4A_RUN_LIST_INCOMPLETE'],
 ['admin bypass',f=>f.native.environment.can_admins_bypass=true,'M4A_ENVIRONMENT_DRIFT'],
 ['wildcard branch',f=>f.native.branches.branch_policies[0].name='*','M4A_BRANCH_POLICY_DRIFT'],
 ['CI wrong source',f=>f.native.ci.head_sha='b'.repeat(40),'M4A_CI_DRIFT'],
 ['CI missing job',f=>f.native.jobs.jobs.pop(),'M4A_CI_JOBS_DRIFT'],
 ['CI failure',f=>f.native.jobs.jobs[0].conclusion='failure','M4A_CI_JOBS_DRIFT']
])test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>reviewNativeGitHub(f.native),new RegExp(why));});
for(const [name,mutate,why] of [
 ['unverified identity',f=>f.verified.id=reader,'M4A_TOKEN_IDENTITY'],
 ['disabled',f=>f.verified.status='disabled','M4A_TOKEN_IDENTITY'],
 ['unbounded expiry',f=>{f.policy.expires_on='2026-12-13T07:00:00Z';f.verified.expires_on=f.policy.expires_on},'M4A_TOKEN_EXPIRY'],
 ['wrong account',f=>f.policy.policies[0].resources={'com.cloudflare.api.account.*':'*'},'M4A_TOKEN_POLICY_SCOPE'],
 ['extra token admin scope',f=>f.policy.policies[0].permission_groups.push({id:'5bc3f8b21c554832afc660159ab75fa4'}),'M4A_TOKEN_POLICY_SCOPE'],
 ['multiple policies',f=>f.policy.policies.push(f.policy.policies[0]),'M4A_TOKEN_POLICY_COUNT'],
 ['read token used as writer',f=>f.policy.policies[0].permission_groups=CONTROL.readerGroups.map(id=>({id})),'M4A_TOKEN_POLICY_SCOPE']
])test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>reviewNativeToken(f.policy,f.verified,writer,CONTROL.writerGroups,f.authority,now),new RegExp(why));});
test('native REST URLs preserve Cloudflare client/v4 and GitHub API base',()=>{const a='/accounts/'+m4BootstrapScope().accountId;assert.equal(nativeRequestUrl('https://api.cloudflare.com','/client/v4',a,a+'/tokens/verify').href,'https://api.cloudflare.com/client/v4'+a+'/tokens/verify');assert.equal(nativeRequestUrl('https://api.github.com','','/repos/'+CONTROL.repo,'/repos/'+CONTROL.repo+'/actions/runs/33').href,'https://api.github.com/repos/'+CONTROL.repo+'/actions/runs/33');assert.throws(()=>nativeRequestUrl('https://api.cloudflare.com','',a,a+'/tokens/verify'),/M4A_NATIVE_ORIGIN/);assert.throws(()=>nativeRequestUrl('https://api.cloudflare.com','/client/v4',a,a+'/../tokens'),/M4A_NATIVE_PATH/);});
