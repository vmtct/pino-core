import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeCleanTargetTransport,collectHostedCleanTarget,requireCleanTargetContext,parseExactMigrationTree} from './greenfield-hosted-clean-target.mjs';
import {GREENFIELD_CANDIDATE_READ_SQL,GREENFIELD_POST_BOOTSTRAP_READ_SQL,GREENFIELD_POST_BOOTSTRAP_STATE,GREENFIELD_POST_REHEARSAL_V2_READ_SQL,GREENFIELD_POST_REHEARSAL_V2_STATE} from './greenfield-provider-observer.mjs';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',p='/accounts/'+account,candidate='b7c0f18c-afc2-4f2c-beed-949838d9bbfd',sha='a'.repeat(40),secret='synthetic-secret-token-never-output';
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REPOSITORY_ID:'1332939115',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'vmtct/pino-core/.github/workflows/core-greenfield-clean-cutover-preflight.yml@refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,EXPECTED_SHA:sha,TARGET_CONFIRM:'REVIEW_CLEAN_CUTOVER_TARGET_ONLY',GITHUB_RUN_ID:'321',CF_PROD_TRAIN_TOKEN:secret};
const noAuthority=r=>['releaseAuthorized','deployable','providerMutationAuthorized','providerEvidenceVerified','rollbackAuthorized','reopenAuthorized','deleteAuthorized','legacyNonAccessVerified','continuousIsolationVerified'].every(k=>r[k]===false);
test('protected context exact and local/manual identity drift refuses before provider fetch',async()=>{assert.equal(requireCleanTargetContext(env).sourceSha,sha);let calls=0;for(const e of [{...env,GITHUB_ACTIONS:'false'},{...env,GITHUB_ACTOR_ID:'1'},{...env,GITHUB_RUN_ATTEMPT:'2'},{...env,TARGET_CONFIRM:'DEPLOY'},{...env,EXPECTED_SHA:'b'.repeat(40)}]){const r=await collectHostedCleanTarget({env:e,migrationNames:['0001_a.sql'],fetchImpl:async()=>{calls++;throw Error('unexpected')}});assert.equal(r.status,'HOLD');assert.ok(noAuthority(r));}assert.equal(calls,0);});
test('bounded transport permits fixed read-only candidate query, refuses changed SQL and arbitrary routes',async()=>{const seen=[];const request=makeCleanTargetTransport(secret,async(url,init)=>{seen.push({url,method:init.method,body:init.body,redirect:init.redirect});return Response.json({success:true,result:[]});});await request({method:'POST',path:p+'/d1/database/'+candidate+'/query',body:{sql:GREENFIELD_CANDIDATE_READ_SQL}});await request({method:'GET',path:p+'/workers/scripts/pino-core/deployments'});for(const a of [{method:'POST',path:p+'/d1/database/'+candidate+'/query',body:{sql:'DROP TABLE persons'}},{method:'POST',path:p+'/d1/database/2f26900d-ffa0-40aa-9d4e-01b72eb4bd71/query',body:{sql:GREENFIELD_CANDIDATE_READ_SQL}},{method:'DELETE',path:p+'/workers/scripts/pino-core/settings'},{method:'GET',path:p+'/workers/scripts/../secrets'},{method:'GET',path:p+'/r2/buckets/pino-media/objects',query:{per_page:1}},{method:'GET',path:p+'/tokens'},{method:'GET',path:p+'/d1/database',query:{page:2,per_page:100}}])await assert.rejects(request(a),/TARGET_PATH_FORBIDDEN/);assert.equal(seen.length,2);assert.equal(seen[0].redirect,'error');});
const live='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',stage='a1eb92f1-66b8-4f03-a01b-73dfec1480f4',v='11111111-1111-1111-1111-111111111111',d='22222222-2222-2222-2222-222222222222';
const liveBindings=[{name:'DB',type:'d1',id:live},{name:'MEDIA',type:'r2_bucket',bucket_name:'pino-media'},{name:'STAFF_DOCUMENTS',type:'r2_bucket',bucket_name:'pino-staff-documents-prod'}];
const workers=['pino-core','pino-core-dev','pino-core-staging'];
const buckets='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
function fixture(mutate=()=>{}){return async(url,init)=>{const path=new URL(url).pathname.replace('/client/v4'+p,'');const ok=(result,extra={})=>({success:true,result,...extra});let r;
 if(path==='/workers/scripts')r=ok(workers.map(id=>({id})));
 else if(path==='/d1/database')r=ok([{uuid:live,name:'pino-core-prod'},{uuid:candidate,name:'pino-core-cutover-20261127-pap1017'},{uuid:stage,name:'pino-core-staging'}],{result_info:{page:1,total_count:3}});
 else if(path==='/r2/buckets')r=ok({buckets:buckets.map(name=>({name}))},{result_info:{total_count:buckets.length}});
 else if(path.endsWith('/deployments'))r=ok({deployments:[{id:d,versions:[{version_id:v,percentage:100}]}]});
 else if(path.endsWith('/subdomain'))r=ok({enabled:false,previews_enabled:path.includes('pino-core-dev')});
 else if(path.includes('/workers/scripts/')&&(path.endsWith('/settings')||path.includes('/versions/'))){const bindings=path.includes('pino-core-staging')?[{name:'DB',type:'d1',id:stage}]:path.includes('pino-core-dev')?[{name:'MEDIA',type:'r2_bucket',bucket_name:'pino-media'}]:liveBindings;r=ok(path.endsWith('/settings')?{bindings}:{id:v,resources:{bindings},annotations:{'workers/message':'staging sha='+sha+' run=1'}});}
 else if(path==='/r2/buckets/pino-media/domains/custom')r=ok({domains:[{domain:'assets.pinohouse.art',enabled:true,status:{ssl:'active',ownership:'active'}}]});
 else if(path.endsWith('/objects'))r=ok([]);
 else if(path.endsWith('/domains/custom'))r=ok({domains:[]});
 else if(path.endsWith('/domains/managed'))r=ok({enabled:false});
 else if(path.endsWith('/time_travel/bookmark'))r=ok({bookmark:'fixture'});
 else if(path.endsWith('/query')){assert.equal(init.method,'POST');const v2=JSON.parse(init.body).sql===GREENFIELD_POST_REHEARSAL_V2_READ_SQL;const postBootstrap=v2||JSON.parse(init.body).sql===GREENFIELD_POST_BOOTSTRAP_READ_SQL;const row=results=>({success:true,results,meta:{changes:0,changed_db:false}});r=ok([row([{name:'0001_a.sql'}]),row([{quick_check:'ok'}]),row([]),...Array.from({length:21},(_,index)=>row([{n:postBootstrap ? ((v2?postV2Counts:postBootstrapCounts)[index]??0) : 0}])),...(postBootstrap ? [row([v2?{...postBootstrapReadback,retired_fixtures:6}:postBootstrapReadback])] : [])]);}
 else throw Error('unexpected fixture path');
 r=structuredClone(r);mutate(path,r);return Response.json(r);
};}
test('protected snapshot checks exact ledger and active binding census, keeps explicit residual gaps',async()=>{const r=await collectHostedCleanTarget({env,migrationNames:['0001_a.sql'],fetchImpl:fixture()});assert.equal(r.status,'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY',r.reason);assert.equal(r.activeBindingCensus.workerCount,3);assert.equal(r.activeBindingCensus.activeVersionCount,3);assert.deepEqual(r.activeBindingCensus.previewEnabledWorkers,['pino-core-dev']);assert.deepEqual(r.activeBindingCensus.targetRefs,[]);assert.ok(r.exactMigrationNameParity);assert.ok(r.missingProofs.includes('DIRECT_LEGACY_CREDENTIAL_NONACCESS'));assert.ok(noAuthority(r));assert.ok(!JSON.stringify(r).includes(secret));});
test('candidate ledger drift and active-version binding drift HOLD even when current settings clean',async()=>{const a=await collectHostedCleanTarget({env,migrationNames:['0002_b.sql'],fetchImpl:fixture()});assert.equal(a.status,'HOLD');assert.ok(noAuthority(a));const b=await collectHostedCleanTarget({env,migrationNames:['0001_a.sql'],fetchImpl:fixture((p,r)=>{if(p.includes('pino-core-dev/versions/'))r.result.resources.bindings.push({name:'DB',type:'d1',id:candidate});})});assert.equal(b.status,'HOLD');assert.equal(b.reason,'ACTIVE_CANDIDATE_REFERENCE');assert.ok(noAuthority(b));});
test('workflow is explicit manual read-only protected snapshot, no deploy capability',()=>{const w=readFileSync('.github/workflows/core-greenfield-clean-cutover-preflight.yml','utf8');assert.match(w,/workflow_dispatch:/);assert.match(w,/environment: production-train-pap1017/);assert.match(w,/github.run_attempt == 1/);assert.match(w,/CF_PROD_TRAIN_TOKEN: \$\{\{ secrets\.CF_PROD_TRAIN_TOKEN \}\}/);assert.doesNotMatch(w,/workflow_run:|schedule:|\bwrangler\b|\bdeploy\b|:\s*write\b/);});

test('exact checked Git source names reject checkout drift and ambiguous paths',()=>{const tree='migrations/0001_a.sql\nmigrations/0002_b.sql\n';assert.deepEqual(parseExactMigrationTree(tree,['0002_b.sql','0001_a.sql']),['0001_a.sql','0002_b.sql']);for(const [t,n] of [[tree,['0001_a.sql']],[tree,['0001_a.sql','0002_b.sql','0003_c.sql']],[tree+'migrations/0001_a.sql\n',['0001_a.sql','0002_b.sql']],['migrations/../0001_a.sql\n',['0001_a.sql']]])assert.throws(()=>parseExactMigrationTree(t,n));});
test('workflow captures and rechecks migration tree outside credential step',()=>{const w=readFileSync('.github/workflows/core-greenfield-clean-cutover-preflight.yml','utf8');const before=w.indexOf('git ls-tree'),credential=w.indexOf('CF_PROD_TRAIN_TOKEN:'),after=w.lastIndexOf('git ls-tree');assert.ok(before>=0&&before<credential&&after>credential);assert.ok(w.includes('cmp - "$RUNNER_TEMP/greenfield-exact-migration-tree.txt"'));});

const postBootstrapCounts=[4,4,4,4,3,1,3,3,0,0,0,0,1];
const postV2Counts=[7,7,7,7,6,1,6,6,0,0,0,0,1];
const postBootstrapReadback={
  approved_center:1,active_founder:1,retired_fixtures:3,active_grants:1,
  active_staff:0,open_sessions:0,external_identities:0,
};
const postBootstrapEnv={...env,TARGET_CONFIRM:'REVIEW_POST_BOOTSTRAP_TARGET_ONLY'};

test('post-bootstrap target mode accepts the exact retired fixture state',async()=>{
  const result=await collectHostedCleanTarget({env:postBootstrapEnv,migrationNames:['0001_a.sql'],fetchImpl:fixture()});
  assert.equal(result.status,'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY',result.reason);
  assert.equal(result.context.confirm,postBootstrapEnv.TARGET_CONFIRM);
  assert.equal(result.observation.candidateState,GREENFIELD_POST_BOOTSTRAP_STATE);
  assert.equal(result.observation.postBootstrapChecksVerified,true);
  assert.equal(result.observation.counts.access_users,4);
  assert.ok(noAuthority(result));
});

test('post-bootstrap target mode refuses extra data, another Center, active sessions or identities',async()=>{
  const drifts=[
    rows=>{rows[3].results[0].n++;},
    rows=>{rows.at(-1).results[0].approved_center=0;},
    rows=>{rows.at(-1).results[0].retired_fixtures=2;},
    rows=>{rows.at(-1).results[0].open_sessions=1;},
    rows=>{rows.at(-1).results[0].external_identities=1;},
    rows=>{rows.at(-1).results.push({...postBootstrapReadback});},
  ];
  for(const drift of drifts){
    const result=await collectHostedCleanTarget({
      env:postBootstrapEnv,migrationNames:['0001_a.sql'],
      fetchImpl:fixture((path,response)=>{if(path.endsWith('/query'))drift(response.result);}),
    });
    assert.equal(result.status,'HOLD');
    assert.equal(result.reason,'CANDIDATE_POST_BOOTSTRAP_STATE_DRIFT');
    assert.ok(noAuthority(result));
  }
});

test('transport modes only admit their own fixed read query against the exact candidate',async()=>{
  const fetchImpl=async()=>Response.json({success:true,result:[]});
  const blank=makeCleanTargetTransport(secret,fetchImpl);
  const post=makeCleanTargetTransport(secret,fetchImpl,GREENFIELD_POST_BOOTSTRAP_STATE);
  const request=sql=>({method:'POST',path:p+'/d1/database/'+candidate+'/query',body:{sql}});
  await assert.rejects(blank(request(GREENFIELD_POST_BOOTSTRAP_READ_SQL)),/TARGET_PATH_FORBIDDEN/);
  await assert.rejects(post(request(GREENFIELD_CANDIDATE_READ_SQL)),/TARGET_PATH_FORBIDDEN/);
  await assert.rejects(post(request(GREENFIELD_POST_BOOTSTRAP_READ_SQL+'; SELECT 1')),/TARGET_PATH_FORBIDDEN/);
  await post(request(GREENFIELD_POST_BOOTSTRAP_READ_SQL));
  assert.throws(()=>makeCleanTargetTransport(secret,fetchImpl,'OTHER'),/INVALID_CANDIDATE_OBSERVATION_STATE/);
});

test('v2 mode requires exactly six retired fixtures and rejects first generation or drift',async()=>{
  const v2Env={...env,TARGET_CONFIRM:'REVIEW_POST_REHEARSAL_V2_TARGET_ONLY'};
  const r=await collectHostedCleanTarget({env:v2Env,migrationNames:['0001_a.sql'],fetchImpl:fixture()});
  assert.equal(r.status,'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY',r.reason);
  assert.equal(r.observation.candidateState,GREENFIELD_POST_REHEARSAL_V2_STATE);
  assert.equal(r.observation.counts.access_users,7);
  assert.ok(noAuthority(r));
  for(const mutate of [rows=>{rows[3].results[0].n=4;},rows=>{rows.at(-1).results[0].retired_fixtures=5;},rows=>{rows.at(-1).results[0].open_sessions=1;}]){
    const hold=await collectHostedCleanTarget({env:v2Env,migrationNames:['0001_a.sql'],fetchImpl:fixture((path,response)=>{if(path.endsWith('/query'))mutate(response.result);})});
    assert.equal(hold.status,'HOLD');assert.ok(noAuthority(hold));
  }
  const req=sql=>({method:'POST',path:p+'/d1/database/'+candidate+'/query',body:{sql}});
  const fetchImpl=async()=>Response.json({success:true,result:[]});
  await assert.rejects(makeCleanTargetTransport(secret,fetchImpl,GREENFIELD_POST_BOOTSTRAP_STATE)(req(GREENFIELD_POST_REHEARSAL_V2_READ_SQL)),/TARGET_PATH_FORBIDDEN/);
  await assert.rejects(makeCleanTargetTransport(secret,fetchImpl,GREENFIELD_POST_REHEARSAL_V2_STATE)(req(GREENFIELD_POST_BOOTSTRAP_READ_SQL)),/TARGET_PATH_FORBIDDEN/);
  await makeCleanTargetTransport(secret,fetchImpl,GREENFIELD_POST_REHEARSAL_V2_STATE)(req(GREENFIELD_POST_REHEARSAL_V2_READ_SQL));
});
