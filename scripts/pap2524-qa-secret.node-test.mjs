import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepare} from './pap2524-qa-secret.mjs';
const cfg=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
const e={GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ID:'1',GITHUB_RUN_ATTEMPT:'2',RUNNER_TEMP:'/tmp',LESSON_M2_NOTION_TOKEN:'synthetic'};
test('only exact QA root and private ephemeral secret',async()=>{
 let count=0;
 await prepare(e,cfg,async(url,o)=>{
  assert.equal(url,'https://api.notion.com/v1/blocks/4398156e-326f-818f-b5fd-ee8985581e43/children?page_size=1');
  assert.equal(o.redirect,'error');assert.equal(o.method,'GET');
  return Response.json({object:'list',results:[{object:'block'}]});
 },(path,s,opt)=>{count++;assert.equal(opt.mode,384);assert.equal(opt.flag,'wx');assert.deepEqual(JSON.parse(s),{LESSON_M2_NOTION_TOKEN:'synthetic'})});
 assert.equal(count,1);
});
test('no secret write for missing grant, empty source or outage',async()=>{
 for(const req of [()=>new Response(null,{status:403}),()=>Response.json({object:'list',results:[]}),()=>{throw Error('private')}])
 await assert.rejects(prepare(e,cfg,req,assert.fail),/unreadable/);
});
test('wrong ref, repository or missing token fails before provider',async()=>{
 for(const x of [{GITHUB_REF:'refs/heads/dev'},{GITHUB_REPOSITORY:'other'},{LESSON_M2_NOTION_TOKEN:''}])
 await assert.rejects(prepare({...e,...x},cfg,assert.fail,assert.fail),/configuration rejected/);
});
test('production untouched, runtime opt-in only',()=>{
 assert.ok(!JSON.stringify(cfg.env.production).includes('LESSON_M2'));
 assert.ok(!cfg.env.staging.vars.LESSON_M2_RUNTIME);
 const y=readFileSync('.github/workflows/candidate-staging-deploy.yml','utf8');
 assert.ok(y.includes("if: vars.LESSON_M2_QA_ACTIVATE == '1'"));
 assert.ok(y.includes('--secrets-file "$lesson_file" --var LESSON_M2_RUNTIME:qa-private'));
});
