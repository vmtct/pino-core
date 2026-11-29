import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {prepareFreshD1BindingPlan} from './fresh-d1-binding-plan.mjs';
const config=JSON.parse(fs.readFileSync(new URL('../../wrangler.jsonc',import.meta.url),'utf8'));
const p=config.env.production,s=config.env.staging;
const req={mode:'FRESH_D1_PREFLIGHT',candidateDb:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',candidateName:'isolated-fixture',expectedOldDb:p.d1_databases[0].database_id,expectedStagingDb:s.d1_databases[0].database_id,memberMedia:'member-fixture',expectedLegacyMedia:p.r2_buckets.find(x=>x.binding==='MEDIA').bucket_name,expectedStaffDocuments:p.r2_buckets.find(x=>x.binding==='STAFF_DOCUMENTS').bucket_name,expectedStagingMemberMedia:s.r2_buckets.find(x=>x.binding==='MEMBER_MEDIA').bucket_name};
test('exact tracked config: plan is nondeployable, old data preserved, inputs unchanged',()=>{const before=JSON.stringify(config);const v=prepareFreshD1BindingPlan(config,req);assert.equal(v.status,'PLAN_ONLY');assert.equal(v.releaseAuthorized,false);assert.equal(v.deployable,false);assert.equal(v.registryTarget,req.candidateDb);assert.equal(v.intendedBindings.DB,req.candidateDb);assert.equal(v.recovery.retainDb,req.expectedOldDb);assert.deepEqual(v.preserveRequiredSecretNames,p.secrets.required);assert.equal(JSON.stringify(config),before);assert.equal(v.intendedMemberMediaIdentity,req.memberMedia);assert.equal(v.intendedBindings.MEDIA,req.expectedLegacyMedia)});
for(const [label,patch,err] of [
 ['normal mode',{mode:'NORMAL'},'MODE_NOT_PREFLIGHT'],
 ['live database alias',{candidateDb:req.expectedOldDb},'DATABASE_ISOLATION'],
 ['staging database alias',{candidateDb:req.expectedStagingDb},'DATABASE_ISOLATION'],
 ['dev database alias',{candidateDb:config.d1_databases[0].database_id},'DATABASE_ISOLATION'],
 ['stale database',{expectedOldDb:req.candidateDb},'DATABASE_BASELINE_DRIFT'],
 ['stale staging',{expectedStagingDb:req.candidateDb},'DATABASE_BASELINE_DRIFT'],
 ['live database name alias',{candidateName:p.d1_databases[0].database_name},'CANDIDATE_NAME_ALIAS'],
 ['invalid UUID',{candidateDb:'bogus'},'DATABASE_ISOLATION'],
 ['staging media alias',{memberMedia:req.expectedStagingMemberMedia},'MEMBER_MEDIA_ALIAS'],
 ['legacy media alias',{memberMedia:req.expectedLegacyMedia},'MEMBER_MEDIA_ALIAS'],
 ['staff documents alias',{memberMedia:req.expectedStaffDocuments},'MEMBER_MEDIA_ALIAS'],
 ['legacy media drift',{expectedLegacyMedia:'wrong'},'MEDIA_BASELINE_DRIFT']
])test(label,()=>assert.throws(()=>prepareFreshD1BindingPlan(config,{...req,...patch}),new RegExp(err)));
for(const [label,mut,err] of [
 ['preview exposed',c=>c.env.production.preview_urls=true,'PRODUCTION_PERIMETER'],
 ['wrong worker',c=>c.env.production.name='other','ENVIRONMENT_MISMATCH'],
 ['duplicate database',c=>c.env.production.d1_databases.push({...p.d1_databases[0]}),'BINDING_NOT_UNIQUE'],
 ['pre-existing member media',c=>c.env.production.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:'other-bucket'}),'MEMBER_MEDIA_ALREADY_BOUND'],
 ['missing secret contract',c=>delete c.env.production.secrets,'SECRET_CONTRACT_MISSING'],
 ['unexpected route',c=>c.env.production.routes=[{pattern:'example.invalid'}],'PRODUCTION_PERIMETER']
])test(label,()=>{const c=structuredClone(config);mut(c);assert.throws(()=>prepareFreshD1BindingPlan(c,req),new RegExp(err))});
