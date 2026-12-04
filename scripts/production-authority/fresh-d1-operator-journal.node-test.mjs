import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHostedGreenfieldRecovery,reviewHostedGreenfieldFrozenTransition,reviewRestGreenfieldRecovery,reviewRestGreenfieldFrozenTransition} from './greenfield-hosted-recovery-readback.mjs';

const restFlags=['releaseAuthorized','rollbackAuthorized','reopenAuthorized','deployable','downstreamPass','clearRecoveryHold','providerEvidenceVerified','hostedDurabilityVerified','providerMutationAuthorized','runtimeAdmitted','writerClosureVerified','producerAuthenticated','bindingIdentityVerified'];
function restHarness(context,getEntries,clock){
 const prefix='pap1017-q1-journal/v1/'+context.windowId+'/',token='synthetic-review-token',calls=[];
 let lockId='test-lock';
 const rows=()=>getEntries().map((entry,i)=>{const raw=canonical(entry);return {key:prefix+String(i+1).padStart(2,'0')+'.json',etag:entry.receiptHash,size:Buffer.byteLength(raw),raw};});
 const fetchImpl=async (url,options)=>{
  const u=new URL(url),base='/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/r2/buckets/pino-q1-journal-pap1017';
  assert.equal(u.origin,'https://api.cloudflare.com');assert.ok(u.pathname.startsWith(base));assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);
  const path=u.pathname.slice(base.length);calls.push(path);
  let result,result_info;
  switch(path){
   case '':result={name:'pino-q1-journal-pap1017',creation_date:'2026-12-04T09:21:42.305Z',jurisdiction:'default',storage_class:'Standard'};break;
   case '/domains/managed':result={enabled:false,bucketId:'6bc282b12f3145238ce619d9bc35656d'};break;
   case '/domains/custom':result={domains:[]};break;
   case '/lifecycle':result={rules:[]};break;
   case '/lock':result={rules:[{id:lockId,enabled:true,prefix:'pap1017-q1-journal/v1/',condition:{type:'Indefinite'}}]};break;
   case '/objects':assert.deepEqual([...u.searchParams],[['prefix',prefix],['per_page','10']]);result=rows().map(({raw,...row})=>row);result_info={is_truncated:false};break;
   default:{
    assert.ok(path.startsWith('/objects/'+prefix));const row=rows().find(x=>x.key===path.slice('/objects/'.length));
    if(!row)return new Response(null,{status:404});
    return new Response(row.raw,{headers:{etag:'"'+row.etag+'"','content-length':String(row.size)}});
   }
  }
  return Response.json({success:true,errors:[],result,...(result_info?{result_info}:{})});
 };
 return {input:{context,token,fetchImpl,clock},calls,changePolicy:()=>{lockId='different-valid-lock';}};
}
function assertRestHold(result){assert.equal(result.status,'HOLD',JSON.stringify(result));for(const k of restFlags)assert.equal(result[k],false);assert.ok(!JSON.stringify(result).includes('synthetic-review-token'));}
import {sealGreenfieldJournalReceipt,canonical} from './greenfield-journal-chain.mjs';
import {reviewQ1Journal,q1JournalReceiptDigest,reviewQ1FrozenTransition,q1FrozenEvidenceDigest,reviewQ1Watchdog,reviewQ1BlankSchema,reviewQ1Terminal,reviewFullGreenfieldTerminal,reviewFullGreenfieldFrozenTransition,reviewB1Aggregate,reviewQ1JournalRecovery,reviewFullGreenfieldJournalRecovery} from './fresh-d1-operator-journal.mjs';
const h=c=>c.repeat(64),u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(12);
const t=s=>'2026-11-29T06:'+s+':00.000Z';
const c={sourceSha:'a'.repeat(40),manifestHash:h('a'),authorizationHash:h('b'),windowId:u(1),oldDb:u(2),candidateDb:u(3),oldVersion:u(4),oldDeployment:u(5),candidateVersion:u(6),runId:123,runAttempt:1,windowStart:t('10'),windowEnd:t('30')};
const phases=['PREPARED','FROZEN','ARMED','PROMOTION_ATTEMPTED','PROMOTED_FROZEN','REOPEN_AUTHORIZED','REOPEN_ATTEMPTED','REOPENED','POST_REOPEN_VERIFIED'];
const unsigned=phases.map((phase,i)=>({...c,phase,sequence:i+1,at:t(String(10+i)),receiptHash:h(String(i+1)),previousReceiptHash:i?h(String(i)):null,...(i>=1?{fenceEvidenceHash:h('c'),zeroWrites:true}:{}),...(i>=4?{candidateDeployment:u(7),previousDeployment:c.oldDeployment,frozenReadbackHash:h('d')}:{}),...(i>=5?{reopenAuthorizationHash:h('e'),acknowledgedForwardOnly:true}:{}),...(i>=7?{reopenReadbackHash:h('f')}:{}),...(i===8?{smokeEvidenceHash:h('a'),authenticatedSmoke:'PASS',negativeAcl:'PASS',integrity:'PASS'}:{})}));
function seal(es){let prior=null;return es.map(e=>{const v={...e,previousReceiptHash:prior};v.receiptHash=q1JournalReceiptDigest(v);prior=v.receiptHash;return v})}
const events=seal(unsigned);
const obs=i=>({...c,currentMain:c.sourceSha,observedAt:events[i].at,latestReceiptHash:events[i].receiptHash,activeDb:i<4?c.oldDb:c.candidateDb,activeVersion:i<4?c.oldVersion:c.candidateVersion,activeDeployment:i<4?c.oldDeployment:u(7),traffic:100,fenceActive:i>=1&&i<7,continuousFence:true,oldWrites:0,candidateWrites:0,externalEffects:0,fenceEvidenceHash:h('c'),reopenReadbackHash:h('f'),smokeEvidenceHash:h('a')});
const run=(i,es=events.slice(0,i+1),o=obs(i),at=events[i].at)=>reviewQ1Journal(c,es,o,at);
const expected=['REVIEW_FREEZE_ONLY','REVIEW_ARM_ONLY','REVIEW_PROMOTION_ONLY','HOLD','REVIEW_REOPEN_ONLY','REVIEW_REOPEN_EXECUTION_ONLY','HOLD','REVIEW_POST_REOPEN_ONLY','REVIEW_TERMINAL_RECEIPT_ONLY'];
for(let i=0;i<phases.length;i++)test('journal '+phases[i],()=>{const r=run(i);assert.equal(r.status,expected[i]);assert.equal(r.downstreamPass,false);assert.equal(r.releaseAuthorized,false);assert.equal(r.reopenAuthorized,false);assert.equal(r.rollbackAuthorized,false)});
for(const [name,i,patch] of [
 ['sequence gap',2,{sequence:4}],['attempt drift',3,{runAttempt:2}],['manifest drift',4,{manifestHash:h('b')}],['broken predecessor',2,{previousReceiptHash:h('9')}],['duplicate receipt',3,{receiptHash:h('3')}],['missing arm fence',2,{fenceEvidenceHash:null}],['wrong deployment ancestry',4,{previousDeployment:u(9)}],['missing reopen authority',5,{reopenAuthorizationHash:null}],['missing forward-only acknowledgement',5,{acknowledgedForwardOnly:false}],['wrong reopen attempt authority',6,{reopenAuthorizationHash:h('d')}],['missing reopen readback',7,{reopenReadbackHash:null}],['missing login proof',8,{authenticatedSmoke:'NOT_RUN'}],['missing ACL proof',8,{negativeAcl:'FAIL'}],['missing integrity proof',8,{integrity:'NOT_RUN'}]
])test('journal rejects '+name,()=>assert.equal(run(i,events.slice(0,i+1).map((e,j)=>i===j?{...e,...patch}:e)).status,'HOLD'));
for(const [name,i,patch] of [
 ['old drift',2,{activeDb:c.candidateDb}],['positive writes',4,{candidateWrites:1}],['unknown external effects',4,{externalEffects:undefined}],['lost fence',5,{fenceActive:false}],['candidate drift',5,{activeDeployment:u(9)}],['unconfirmed reopen',7,{fenceActive:true}],['different smoke',8,{smokeEvidenceHash:h('b')}],['stale head',4,{currentMain:'b'.repeat(40)}],['receipt drift',4,{latestReceiptHash:h('9')}]
])test('journal readback rejects '+name,()=>assert.equal(run(i,undefined,{...obs(i),...patch}).status,'HOLD'));
test('journal stale readback holds',()=>assert.equal(run(4,undefined,undefined,t('16')).status,'HOLD'));
test('journal cannot skip freeze',()=>assert.equal(run(2,[events[0],events[2]]).status,'HOLD'));
test('journal expired window cannot reopen',()=>assert.equal(run(5,undefined,{...obs(5),observedAt:t('30')},t('30')).status,'HOLD'));
// Reseal semantic-negative cases so they cannot pass solely on the digest guard.
for(const [name,i,patch] of [
 ['wrong phase',2,{phase:'FROZEN'}],['source drift',2,{sourceSha:'b'.repeat(40)}],
 ['changed window',4,{windowEnd:t('40')}],['unknown field',1,{extra:true}],
 ['missing arm proof',2,{fenceEvidenceHash:null}],['wrong ancestry',4,{previousDeployment:u(9)}],
 ['reused release authority',5,{reopenAuthorizationHash:c.authorizationHash}],
 ['missing terminal smoke',8,{authenticatedSmoke:'NOT_RUN'}]
])test('resealed journal rejects '+name,()=>{
 const es=seal(events.slice(0,i+1).map((e,j)=>i===j?{...e,...patch}:e));
 assert.equal(run(i,es,{...obs(i),latestReceiptHash:es[i].receiptHash}).status,'HOLD');
});
test('receipt digest is deterministic across key order',()=>assert.equal(q1JournalReceiptDigest(Object.fromEntries(Object.entries(events[1]).reverse())),events[1].receiptHash));
test('receipt digest rejects nested and unknown fields',()=>{assert.equal(q1JournalReceiptDigest({...events[1],zeroWrites:{value:true}}),null);assert.equal(q1JournalReceiptDigest({...events[1],extra:'x'}),null)});
test('tampered timestamp with original hash rejected',()=>assert.equal(run(2,events.slice(0,3).map((e,i)=>i===1?{...e,at:t('10')}:e)).reason,'JOURNAL_CHAIN_INVALID'));
test('rehashed entire chain cannot match unchanged independently read latest head',()=>{
 const es=seal(events.slice(0,3).map((e,i)=>i===1?{...e,at:t('10')}:e));
 assert.equal(run(2,es).reason,'LATEST_RECEIPT_DRIFT');
});
test('window context must match independent readback',()=>assert.equal(reviewQ1Journal({...c,windowEnd:t('40')},events,obs(8),events[8].at).reason,'READBACK_DRIFT_OR_STALE'));
{
const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(12);
const h=c=>c.repeat(64);
const s=c=>c.repeat(40);
const t=x=>'2026-11-29T03:'+x+':00.000Z';
const keys=['schema','loginContinuity','negativeAcl','recovery','bindingPerimeter'];
const p={policy:'Q1',phase:'BEFORE_PROMOTION',coreSha:s('a'),runtimeManifestDigest:h('9'),inventoryHash:h('b'),schemaDigest:h('c'),identityManifestDigest:h('d'),windowId:u(1),windowStart:t('10'),windowEnd:t('30'),preflightNotBefore:t('00'),promotedAt:null,frozenOldVersion:u(2),frozenOldDeployment:u(3),candidateVersion:u(4),candidateDeployment:null,
 bindings:{'old-db':u(5),'candidate-db':u(6),'legacy-media':'legacy-bucket','staff-documents':'staff-bucket','candidate-member-media':'new-bucket'},
 writers:[
  {id:'rpc',category:'RPC',targets:['old-db','candidate-db'],proofHash:h('1')},
  {id:'http',category:'HTTP',targets:['old-db','candidate-db'],proofHash:h('2')},
  {id:'scheduled',category:'SCHEDULED',targets:['old-db','candidate-db'],proofHash:h('7')},
  {id:'direct',category:'DIRECT_D1',targets:['old-db','candidate-db'],proofHash:h('3')},
  {id:'ddl',category:'DDL',targets:['old-db','candidate-db'],proofHash:h('4')},
  {id:'media',category:'MEDIA',targets:['legacy-media','staff-documents','candidate-member-media'],proofHash:h('5')},
  {id:'external',category:'EXTERNAL',targets:['old-db','candidate-db'],proofHash:h('6')}
 ],absentCategories:[{category:'QUEUE',proofHash:h('8')}],
 externalEffects:[
  {kind:'ACCESS_KV',scope:'evaluator-keyset',sourceSha:s('b'),proofHash:h('a')},
  {kind:'ACCESS_POLICY',scope:'evaluator-policy',sourceSha:s('b'),proofHash:h('b')},
  {kind:'OUTBOUND_EMAIL',scope:'team-recovery-mail',sourceSha:s('c'),proofHash:h('c')},
  {kind:'EXTERNAL_BOUNDARY',scope:'piner-toppi-boundary',sourceSha:s('d'),proofHash:h('d')}
 ],evidenceHashes:Object.fromEntries(keys.map(k=>[k,h('e')]))};
const evidence=(k)=>({hash:p.evidenceHashes[k]??h('f'),coreSha:p.coreSha,windowId:p.windowId,schemaDigest:p.schemaDigest,identityManifestDigest:p.identityManifestDigest,candidateDb:p.bindings['candidate-db'],candidateVersion:p.candidateVersion,runtimeManifestDigest:p.runtimeManifestDigest,status:'PASS',scope:'ISOLATED_PRE_FREEZE',completedAt:t('09')});
const o={policy:p.policy,phase:p.phase,coreSha:p.coreSha,currentMain:p.coreSha,runtimeManifestDigest:p.runtimeManifestDigest,inventoryHash:p.inventoryHash,inventoryComplete:true,schemaDigest:p.schemaDigest,identityManifestDigest:p.identityManifestDigest,windowId:p.windowId,observedAt:t('13'),fencedAt:t('11'),drainedAt:t('12'),promotedAt:null,frozenOldVersionDb:p.bindings['old-db'],candidateVersionDb:p.bindings['candidate-db'],fenceStillActive:true,maintainedContinuously:true,laterWriteAuthorization:false,bindings:p.bindings,activeTraffic:100,activeVersion:p.frozenOldVersion,activeDeployment:p.frozenOldDeployment,activeDb:p.bindings['old-db'],candidateTraffic:0,oldAcceptedBusinessWrites:0,candidateAcceptedBusinessWrites:0,acceptedMediaWrites:0,unknownWriters:0,directPrivilegeFenceActive:true,
 writers:p.writers.map(w=>({...w,status:'FENCED_DRAINED',inFlight:0,acceptedBusinessWrites:0,continuous:true,windowId:p.windowId,coreSha:p.coreSha,observedAt:t('13'),fencedAt:t('11'),drainedAt:t('12')})),absentCategories:p.absentCategories.map(a=>({...a,status:'ABSENT_VERIFIED',windowId:p.windowId,coreSha:p.coreSha,observedAt:t('13')})),externalEffects:p.externalEffects.map(e=>({...e,runtimeManifestDigest:p.runtimeManifestDigest,windowId:p.windowId,coreSha:p.coreSha,observedAt:t('13'),status:'FENCED_DRAINED',inFlight:0,acceptedEffects:0,continuous:true})),evidence:Object.fromEntries(keys.map(k=>[k,evidence(k)]))};
const now='2026-11-29T03:13:30.000Z';
const postKeys=['servingReadback','readOnlySmoke','promotionReceipt'];
const post={...p,phase:'AFTER_PROMOTION_FROZEN',promotedAt:'2026-11-29T03:12:30.000Z',candidateDeployment:u(7),evidenceHashes:{...p.evidenceHashes,...Object.fromEntries(postKeys.map(k=>[k,h('f')]))}};
const postO={...o,phase:post.phase,promotedAt:post.promotedAt,activeVersion:p.candidateVersion,activeDeployment:post.candidateDeployment,activeDb:p.bindings['candidate-db'],candidateTraffic:100,evidence:{...o.evidence,...Object.fromEntries(postKeys.map(k=>[k,{...evidence(k),scope:'FROZEN_POST_PROMOTION',completedAt:t('13'),deploymentId:post.candidateDeployment}]))}};
function joint(plan,observation,after=false){
 const context={sourceSha:plan.coreSha,manifestHash:plan.runtimeManifestDigest,windowId:plan.windowId,oldDb:plan.bindings['old-db'],candidateDb:plan.bindings['candidate-db'],oldVersion:plan.frozenOldVersion,oldDeployment:plan.frozenOldDeployment,candidateVersion:plan.candidateVersion,authorizationHash:h('a'),runId:123,runAttempt:1,windowStart:plan.windowStart,windowEnd:plan.windowEnd};
 const stages=['PREPARED','FROZEN','ARMED','PROMOTION_ATTEMPTED','PROMOTED_FROZEN'].slice(0,after?5:3);
 const at=[t('10'),t('12'),'2026-11-29T03:12:10.000Z','2026-11-29T03:12:20.000Z',t('13')];
 let previous=null;
 const entries=stages.map((phase,i)=>{
   const e={...context,phase,sequence:i+1,at:at[i],previousReceiptHash:previous,...(i>=1?{fenceEvidenceHash:h('b'),zeroWrites:true}:{}),...(i===4?{candidateDeployment:plan.candidateDeployment,previousDeployment:context.oldDeployment,frozenReadbackHash:h('c')}: {})};
   e.receiptHash=q1JournalReceiptDigest(e);previous=e.receiptHash;return e;
 });
 const readback={...context,currentMain:context.sourceSha,observedAt:observation.observedAt,latestReceiptHash:previous,activeDb:observation.activeDb,activeVersion:observation.activeVersion,activeDeployment:observation.activeDeployment,traffic:observation.activeTraffic,fenceActive:true,continuousFence:true,oldWrites:0,candidateWrites:0,externalEffects:0,fenceEvidenceHash:h('b'),currentQ1EvidenceHash:q1FrozenEvidenceDigest(plan,observation)};
 return {context,entries,readback,plan,observation};
}
const preJoint=joint(p,o),postJoint=joint(post,postO,true);
const gfMode='FULL_GREENFIELD',gfKeys=['schema','bindingPerimeter','founderBootstrap','staffRegistration','negativeAcl','recovery','mediaDelivery','providerContracts'];
const gfBindings={...p.bindings,'candidate-staff-documents':'new-documents-bucket'};
const gfWriter=w=>w.category==='MEDIA'?{...w,targets:Object.keys(gfBindings).slice(2)}:w;
const gp={...p,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',noLegacyIdentityTransfer:true,retainAllR2:true,bindings:gfBindings,writers:p.writers.map(gfWriter),evidenceHashes:Object.fromEntries(gfKeys.map(k=>[k,h('e')]))};
const go={...o,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',noLegacyIdentityTransfer:true,retainAllR2:true,deletedBucketCount:0,deletedObjectCount:0,bindings:gfBindings,writers:o.writers.map(gfWriter),oldVersionR2:{MEDIA:gfBindings['legacy-media'],STAFF_DOCUMENTS:gfBindings['staff-documents']},candidateVersionR2:{MEDIA:gfBindings['legacy-media'],MEMBER_MEDIA:gfBindings['candidate-member-media'],STAFF_DOCUMENTS:gfBindings['candidate-staff-documents']},evidence:Object.fromEntries(gfKeys.map(k=>[k,{...evidence(k),hash:h('e'),mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'}]))};
function gfJoint(plan,observation,after=false){
 const v=joint(plan,observation,after);v.context={...v.context,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'};let previous=null;
 v.entries=v.entries.map(e=>{const x={...e,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',previousReceiptHash:previous};x.receiptHash=q1JournalReceiptDigest(x);previous=x.receiptHash;return x;});
 v.readback={...v.readback,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',latestReceiptHash:previous};return v;
}
const gfPreJoint=gfJoint(gp,go);
test('full greenfield armed journal distinct and nonauthorizing',()=>{
 const r=reviewFullGreenfieldFrozenTransition(gfPreJoint,now);assert.equal(r.status,'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY');assert.equal(r.releaseAuthorized,false);assert.equal(r.downstreamPass,false);
 assert.equal(reviewQ1FrozenTransition(gfPreJoint,now).status,'HOLD');assert.equal(reviewFullGreenfieldFrozenTransition(preJoint,now).status,'HOLD');
});
test('full greenfield mode is sealed into journal and independently read head',()=>{
 const bad={...gfPreJoint,entries:gfPreJoint.entries.map((e,i)=>i===1?{...e,mode:undefined}:e)};assert.equal(reviewFullGreenfieldFrozenTransition(bad,now).status,'HOLD');
 assert.equal(reviewFullGreenfieldFrozenTransition({...gfPreJoint,readback:{...gfPreJoint.readback,mode:undefined}},now).status,'HOLD');
});
test('full greenfield retention and delivery proof cannot be omitted even with updated evidence digest',()=>{
 for(const patch of [{deletedBucketCount:1},{evidence:{...go.evidence,mediaDelivery:null}}]){const observation={...go,...patch};const v={...gfPreJoint,observation,readback:{...gfPreJoint.readback,currentQ1EvidenceHash:q1FrozenEvidenceDigest(gp,observation)}};assert.equal(reviewFullGreenfieldFrozenTransition(v,now).status,'HOLD');}
});
const gfPost={...gp,phase:post.phase,promotedAt:post.promotedAt,candidateDeployment:post.candidateDeployment,evidenceHashes:{...gp.evidenceHashes,...Object.fromEntries(postKeys.map(k=>[k,h('f')]))}};
const gfPostO={...go,phase:postO.phase,promotedAt:postO.promotedAt,activeVersion:postO.activeVersion,activeDeployment:postO.activeDeployment,activeDb:postO.activeDb,candidateTraffic:100,evidence:{...go.evidence,...Object.fromEntries(postKeys.map(k=>[k,{...postO.evidence[k],mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'}]))}};
const gfPostJoint=gfJoint(gfPost,gfPostO,true);
test('approved A journal recovery binds same attempt and sealed frozen profile without authority',async()=>{
 const f=gfPostJoint,c=f.context,mode=gfMode,mediaBindingPolicy='RETAIN_PUBLIC_MEDIA';
 const profile={mode,mediaBindingPolicy},storage={retainAllR2:true,oldVersionR2:gfPostO.oldVersionR2,candidateVersionR2:gfPostO.candidateVersionR2};
 const run={...profile,id:c.runId,attempt:c.runAttempt,authorizationHash:c.authorizationHash,prePromotionEvidenceHash:f.entries[2].fenceEvidenceHash,postPromotionFenceEvidenceHash:f.entries[4].frozenReadbackHash};
 const armed={...profile,...storage,kind:'FULL_GREENFIELD_RECOVERY_ARMED',policy:'Q1',runId:run.id,runAttempt:run.attempt,authorizationHash:run.authorizationHash,sourceSha:c.sourceSha,windowId:c.windowId,runtimeManifestDigest:c.manifestHash,inventoryHash:gfPost.inventoryHash,oldDb:c.oldDb,candidateDb:c.candidateDb,oldVersion:c.oldVersion,oldDeploymentId:c.oldDeployment,candidateVersion:c.candidateVersion,prePromotionEvidenceHash:run.prePromotionEvidenceHash,armedAt:f.entries[2].at,candidateMarker:'PINO_CORE_FULL_GREENFIELD_RELEASE:'+c.sourceSha+':'+run.id+':'+run.attempt+':'+u(8)};
 const recoveryPlan={...profile,...storage,sourceSha:c.sourceSha,oldDb:c.oldDb,candidateDb:c.candidateDb,oldVersion:c.oldVersion,oldDeploymentId:c.oldDeployment,candidateVersion:c.candidateVersion,candidateMarker:armed.candidateMarker,writeFenceEvidenceHash:run.postPromotionFenceEvidenceHash};
 const recoveryObservation={...profile,...storage,sourceSha:c.sourceSha,oldVersionDb:c.oldDb,candidateVersionDb:c.candidateDb,currentDeploymentId:gfPost.candidateDeployment,currentVersion:c.candidateVersion,candidateDeploymentId:gfPost.candidateDeployment,previousDeploymentId:c.oldDeployment,candidateMarker:armed.candidateMarker,currentMarker:armed.candidateMarker,activeTraffic:100,activeDb:c.candidateDb,promotionAttempted:true,activeVersionR2:storage.candidateVersionR2,deletedBucketCount:0,deletedObjectCount:0,writeEvidence:{...profile,hash:run.postPromotionFenceEvidenceHash,sourceSha:c.sourceSha,candidateDb:c.candidateDb,oldDb:c.oldDb,candidateDeploymentId:gfPost.candidateDeployment,coversAllWriters:true,continuouslyQuiesced:true,fenceStillActive:true,candidateAcceptedWrites:0,oldAcceptedWrites:0,laterWriteAuthorization:false,windowId:c.windowId,runtimeManifestDigest:c.manifestHash,observedAt:gfPostO.observedAt,acceptedMediaWrites:0,unknownWriters:0,acceptedExternalEffects:0,deletedBucketCount:0,deletedObjectCount:0}};
 const recovery={plan:gfPost,observation:gfPostO,run,armed,recoveryPlan,recoveryObservation};
 const withDigest=(r,kind='FULL_GREENFIELD_Q1_JOURNALED_RECOVERY_V1')=>({frozen:{...f,readback:{...f.readback,currentRecoveryEvidenceHash:q1FrozenEvidenceDigest(r,{kind,journalHead:f.readback.latestReceiptHash})}},recovery:r});
 const good=withDigest(recovery),r=reviewFullGreenfieldJournalRecovery(good,now);
 assert.equal(r.status,'REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY',r.reason);
 for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','downstreamPass','clearRecoveryHold'])assert.equal(r[k],false);
 assert.equal(reviewQ1JournalRecovery(good,now).status,'HOLD');
 assert.equal(reviewFullGreenfieldJournalRecovery(withDigest(recovery,'Q1_JOURNALED_RECOVERY_V1'),now).status,'HOLD');
 for(const x of [{...recovery,run:{...run,attempt:run.attempt+1}},{...recovery,recoveryObservation:{...recoveryObservation,writeEvidence:{...recoveryObservation.writeEvidence,acceptedMediaWrites:1}}},{...recovery,armed:{...armed,mediaBindingPolicy:'ALL_NEW'}}])assert.equal(reviewFullGreenfieldJournalRecovery(withDigest(x),now).status,'HOLD');

 // Use the actual canonical Option A D1 IDs and exact persisted receipt shape.
 const exact=JSON.parse(JSON.stringify(good).replaceAll(c.oldDb,'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71').replaceAll(c.candidateDb,'b7c0f18c-afc2-4f2c-beed-949838d9bbfd'));
 const fc=exact.frozen.context,entries=[];
 for(const [i,e] of exact.frozen.entries.entries()){
  const fields=i===1?{fenceEvidenceHash:e.fenceEvidenceHash,zeroWrites:true}:i===2?{fenceEvidenceHash:e.fenceEvidenceHash}:i===4?{candidateDeployment:e.candidateDeployment,previousDeployment:e.previousDeployment,frozenReadbackHash:e.frozenReadbackHash,zeroWrites:true}:{};
  entries.push(sealGreenfieldJournalReceipt(fc,entries,e.phase,e.at,fields));
 }
 exact.frozen.entries=entries;
 const head=entries.at(-1).receiptHash;
 exact.frozen.readback.latestReceiptHash=head;
 exact.frozen.readback.currentQ1EvidenceHash=q1FrozenEvidenceDigest(exact.frozen.plan,exact.frozen.observation);
 exact.frozen.readback.currentRecoveryEvidenceHash=q1FrozenEvidenceDigest(exact.recovery,{kind:'FULL_GREENFIELD_Q1_JOURNALED_RECOVERY_V1',journalHead:head});
 assert.equal(reviewFullGreenfieldJournalRecovery(exact,now).status,'REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY');
 const prefix='pap1017-q1-journal/v1/'+fc.windowId+'/';
 let stored=entries.slice(),reads=0,observations=0;
 const objects=()=>stored.map((entry,i)=>{const raw=canonical(entry);return {key:prefix+String(i+1).padStart(2,'0')+'.json',etag:entry.receiptHash,size:Buffer.byteLength(raw),text:async()=>raw};});
 const bucket={async list(){reads++;return {truncated:false,objects:objects()};},async get(key){return objects().find(x=>x.key===key)??null;}};
 const evidence={readback:exact.frozen.readback,plan:exact.frozen.plan,observation:exact.frozen.observation,recovery:exact.recovery};
 const input={bucket,context:fc,clock:()=>now,observe:async request=>{observations++;assert.equal(request.head,head);assert.deepEqual(request.context,fc);return evidence;}};
 const verdict=await reviewHostedGreenfieldRecovery(input);
 assert.equal(verdict.status,'REVIEW_HOSTED_FULL_GREENFIELD_RECOVERY_ONLY',verdict.reason);
 assert.equal(verdict.head,head);assert.equal(reads,4);assert.equal(observations,1);
 for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','downstreamPass','clearRecoveryHold','deployable','providerEvidenceVerified','hostedDurabilityVerified'])assert.equal(verdict[k],false);
 for(const patch of [{entries},{readback:{...evidence.readback,latestReceiptHash:h('a')}},{readback:{...evidence.readback,currentMain:s('b')}},{recovery:{...exact.recovery,run:{...exact.recovery.run,attempt:2}}}]){
  assert.equal((await reviewHostedGreenfieldRecovery({...input,observe:async()=>({...evidence,...patch})})).status,'HOLD');
 }
 assert.equal((await reviewHostedGreenfieldRecovery({...input,observe:async()=>{throw Error('transport failed');}})).status,'HOLD');
 stored=entries.slice(0,4);const count=observations;
 assert.equal((await reviewHostedGreenfieldRecovery(input)).reason,'ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');
 assert.equal(observations,count);
 stored=entries.slice();
 const later=sealGreenfieldJournalReceipt(fc,entries,'REOPEN_AUTHORIZED',entries.at(-1).at,{candidateDeployment:entries[4].candidateDeployment,reopenAuthorizationHash:h('f'),frozenReadbackHash:entries[4].frozenReadbackHash,acknowledgedForwardOnly:true});
 assert.equal((await reviewHostedGreenfieldRecovery({...input,observe:async()=>{stored.push(later);return evidence;}})).reason,'RECOVERY_JOURNAL_CHANGED_DURING_OBSERVATION');
 assert.equal((await reviewHostedGreenfieldRecovery(input)).reason,'RECOVERY_JOURNAL_NOT_FROZEN');
 stored=entries.slice();
 assert.equal((await reviewHostedGreenfieldRecovery({...input,clock:()=> '2026-11-29T03:31:00.000Z'})).status,'HOLD');

 // The REST capability is used directly; observer cannot inject another reader.
 const rest=restHarness(fc,()=>stored,()=>now);
 const ri={...rest.input,observe:async request=>{assert.equal(request.head,head);return evidence;}};
 const rr=await reviewRestGreenfieldRecovery(ri);
 assert.equal(rr.status,'REVIEW_REST_FULL_GREENFIELD_RECOVERY_ONLY',rr.reason);
 assert.equal(rr.head,head);assert.equal(rest.calls.filter(x=>x==='/objects').length,4);
 for(const k of restFlags)assert.equal(rr[k],false);
 assertRestHold(await reviewRestGreenfieldRecovery({...ri,observe:async()=>({...evidence,entries})}));
 assertRestHold(await reviewRestGreenfieldRecovery({...ri,observe:async()=>{rest.changePolicy();return evidence;}}));
 assertRestHold(await reviewRestGreenfieldRecovery({...ri,observe:async()=>{throw Error('failure');}}));
});
test('hosted frozen transitions require exact persisted phase and independent full Q1 evidence',async()=>{
 function persisted(input){
  const exact=JSON.parse(JSON.stringify(input).replaceAll(input.context.oldDb,'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71').replaceAll(input.context.candidateDb,'b7c0f18c-afc2-4f2c-beed-949838d9bbfd'));
  const context=exact.context,entries=[];
  for(const [i,e] of exact.entries.entries()){
   const fields=i===1?{fenceEvidenceHash:e.fenceEvidenceHash,zeroWrites:true}:i===2?{fenceEvidenceHash:e.fenceEvidenceHash}:i===4?{candidateDeployment:e.candidateDeployment,previousDeployment:e.previousDeployment,frozenReadbackHash:e.frozenReadbackHash,zeroWrites:true}:{};
   entries.push(sealGreenfieldJournalReceipt(context,entries,e.phase,e.at,fields));
  }
  const readback={...exact.readback,latestReceiptHash:entries.at(-1).receiptHash,currentQ1EvidenceHash:q1FrozenEvidenceDigest(exact.plan,exact.observation)};
  return {context,entries,evidence:{readback,plan:exact.plan,observation:exact.observation}};
 }
 const armed=persisted(gfPreJoint),promoted=persisted(gfPostJoint);
 const re=sealGreenfieldJournalReceipt(promoted.context,promoted.entries,'REOPEN_AUTHORIZED',promoted.entries.at(-1).at,{candidateDeployment:promoted.entries[4].candidateDeployment,reopenAuthorizationHash:h('f'),frozenReadbackHash:promoted.entries[4].frozenReadbackHash,acknowledgedForwardOnly:true});
 const authorized={...promoted,entries:[...promoted.entries,re],evidence:{...promoted.evidence,readback:{...promoted.evidence.readback,latestReceiptHash:re.receiptHash,reopenAuthorizationHash:re.reopenAuthorizationHash,reopenAuthorizationReceiptHash:re.receiptHash}}};
 function harness(f,transition){
  let entries=f.entries.slice(),observations=0,lists=0;
  const prefix='pap1017-q1-journal/v1/'+f.context.windowId+'/';
  const objects=()=>entries.map((e,i)=>{const raw=canonical(e);return {key:prefix+String(i+1).padStart(2,'0')+'.json',etag:e.receiptHash,size:Buffer.byteLength(raw),text:async()=>raw};});
  const bucket={async list(){lists++;return {truncated:false,objects:objects()};},async get(key){return objects().find(x=>x.key===key)??null;}};
  const input={bucket,context:f.context,transition,clock:()=>now,observe:async request=>{observations++;assert.equal(request.head,f.entries.at(-1).receiptHash);assert.deepEqual(request.context,f.context);assert.equal(request.phase,f.entries.at(-1).phase);return f.evidence;}};
  return {input,setEntries:v=>{entries=v;},counts:()=>({observations,lists})};
 }
 const cases=[['PROMOTION',armed,'REVIEW_HOSTED_FULL_GREENFIELD_PROMOTION_ONLY'],['REOPEN_REVIEW',promoted,'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_ONLY'],['REOPEN_EXECUTION',authorized,'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY']];
 for(const [transition,f,status] of cases){
  const x=harness(f,transition),r=await reviewHostedGreenfieldFrozenTransition(x.input);
  assert.equal(r.status,status,r.reason);assert.equal(r.head,f.entries.at(-1).receiptHash);assert.equal(r.phase,f.entries.at(-1).phase);assert.deepEqual(x.counts(),{observations:1,lists:4});
  for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','deployable','downstreamPass','clearRecoveryHold','providerEvidenceVerified','hostedDurabilityVerified'])assert.equal(r[k],false);
  for(const other of cases.map(v=>v[0]).filter(v=>v!==transition)){
   const y=harness(f,other);assert.equal((await reviewHostedGreenfieldFrozenTransition(y.input)).reason,'TRANSITION_JOURNAL_PHASE_DRIFT');assert.equal(y.counts().observations,0);
  }
  for(const patch of [{entries:f.entries},{context:f.context},{readback:{...f.evidence.readback,latestReceiptHash:h('9')}},{observation:{...f.evidence.observation,acceptedExternalEffects:1,fenceStillActive:false}}]){
   assert.equal((await reviewHostedGreenfieldFrozenTransition({...x.input,observe:async()=>({...f.evidence,...patch})})).status,'HOLD');
  }
  assert.equal((await reviewHostedGreenfieldFrozenTransition({...x.input,clock:()=> '2026-11-29T03:31:00.000Z'})).status,'HOLD');
 }

 for(const [transition,f,status] of cases){
  let stored=f.entries.slice(),observations=0;
  const r=restHarness(f.context,()=>stored,()=>now);
  const input={...r.input,transition,observe:async request=>{observations++;assert.equal(request.head,f.entries.at(-1).receiptHash);return f.evidence;}};
  const verdict=await reviewRestGreenfieldFrozenTransition(input);
  assert.equal(verdict.status,status.replace('REVIEW_HOSTED_','REVIEW_REST_'),verdict.reason);
  assert.equal(verdict.head,f.entries.at(-1).receiptHash);assert.equal(observations,1);
  assert.equal(r.calls.filter(x=>x==='/objects').length,4);for(const k of restFlags)assert.equal(verdict[k],false);
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,observe:async()=>({...f.evidence,context:f.context})}));
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,token:'bad token'}));
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,transition:'__proto__'}));
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,observe:async()=>{r.changePolicy();return f.evidence;}}));
  let tick=0;
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,clock:()=>new Date(Date.parse(now)+(tick++>7?121000:0)).toISOString()}));
  const wrong=cases.find(x=>x[0]!==transition)[0],n=observations;
  assertRestHold(await reviewRestGreenfieldFrozenTransition({...input,transition:wrong}));assert.equal(observations,n);
 }
 const unresolved=restHarness(promoted.context,()=>promoted.entries.slice(0,4),()=>now);
 let invoked=false;
 const unresolvedResult=await reviewRestGreenfieldFrozenTransition({...unresolved.input,transition:'REOPEN_REVIEW',observe:async()=>{invoked=true;return promoted.evidence;}});
 assertRestHold(unresolvedResult);assert.equal(unresolvedResult.reason,'ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');assert.equal(invoked,false);
 const invalid=harness(armed,'__proto__');assert.equal((await reviewHostedGreenfieldFrozenTransition(invalid.input)).reason,'HOSTED_TRANSITION_INVALID');assert.deepEqual(invalid.counts(),{observations:0,lists:0});
 const attempt=harness(promoted,'REOPEN_REVIEW');attempt.setEntries(promoted.entries.slice(0,4));assert.equal((await reviewHostedGreenfieldFrozenTransition(attempt.input)).reason,'ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');assert.equal(attempt.counts().observations,0);
 const drift=harness(promoted,'REOPEN_REVIEW');assert.equal((await reviewHostedGreenfieldFrozenTransition({...drift.input,observe:async()=>{drift.setEntries(authorized.entries);return promoted.evidence;}})).reason,'TRANSITION_JOURNAL_CHANGED_DURING_OBSERVATION');
 const missing=harness(authorized,'REOPEN_EXECUTION');assert.equal((await reviewHostedGreenfieldFrozenTransition({...missing.input,observe:async()=>({...authorized.evidence,readback:{...authorized.evidence.readback,reopenAuthorizationReceiptHash:h('9')}})})).status,'HOLD');
});

test('full greenfield promotion cannot authorize reopen or legacy recovery',()=>{
 const r=reviewFullGreenfieldFrozenTransition(gfPostJoint,now);assert.equal(r.status,'REVIEW_FULL_GREENFIELD_REOPEN_ONLY');assert.equal(r.reopenAuthorized,false);assert.equal(r.rollbackAuthorized,false);
 assert.equal(reviewQ1JournalRecovery({frozen:gfPostJoint,recovery:{}},now).status,'HOLD');
 const e={...gfPostJoint.entries[4],phase:'REOPEN_AUTHORIZED',sequence:6,previousReceiptHash:gfPostJoint.entries[4].receiptHash,reopenAuthorizationHash:h('e'),acknowledgedForwardOnly:true};
 e.receiptHash=q1JournalReceiptDigest(e);const v={...gfPostJoint,entries:[...gfPostJoint.entries,e],readback:{...gfPostJoint.readback,latestReceiptHash:e.receiptHash,reopenAuthorizationHash:e.reopenAuthorizationHash,reopenAuthorizationReceiptHash:e.receiptHash}};
 const x=reviewFullGreenfieldFrozenTransition(v,now);assert.equal(x.status,'REVIEW_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY');assert.equal(x.reopenAuthorized,false);
 assert.equal(reviewFullGreenfieldFrozenTransition({...v,readback:{...v.readback,reopenAuthorizationHash:undefined}},now).status,'HOLD');
});

for(const [label,input,status] of [['armed',preJoint,'REVIEW_PROMOTION_ONLY'],['promoted',postJoint,'REVIEW_REOPEN_ONLY']])
 test('joint full Q1 '+label,()=>{const r=reviewQ1FrozenTransition(input,now);assert.equal(r.status,status);assert.equal(r.releaseAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.reopenAuthorized,false);assert.equal(r.downstreamPass,false)});
for(const [label,patch] of [
 ['wrong source',{coreSha:s('b')}],['wrong window',{windowId:u(9)}],['wrong manifest',{runtimeManifestDigest:h('8')}],
 ['wrong db',{bindings:{...p.bindings,'candidate-db':u(9)}}],['wrong candidate',{candidateVersion:u(9)}]
])test('joint context rejects '+label,()=>assert.equal(reviewQ1FrozenTransition({...preJoint,plan:{...p,...patch}},now).status,'HOLD'));
for(const [label,patch] of [
 ['missing inventory',{inventoryComplete:false}],['positive writes',{candidateAcceptedBusinessWrites:1}],
 ['missing evidence',{evidence:{}}],['lost fence',{fenceStillActive:false}],
 ['external effect',{externalEffects:o.externalEffects.map((e,i)=>i===0?{...e,acceptedEffects:1}:e)}]
])test('joint proof rejects '+label,()=>{const observation={...o,...patch};const input={...preJoint,observation,readback:{...preJoint.readback,currentQ1EvidenceHash:q1FrozenEvidenceDigest(p,observation)}};assert.equal(reviewQ1FrozenTransition(input,now).reason,'Q1_FULL_EVIDENCE_UNPROVEN')});
test('joint evidence digest mismatch',()=>assert.equal(reviewQ1FrozenTransition({...preJoint,readback:{...preJoint.readback,currentQ1EvidenceHash:h('f')}},now).reason,'Q1_EVIDENCE_DIGEST_DRIFT'));
test('joint readback timestamp differs',()=>assert.equal(reviewQ1FrozenTransition({...preJoint,observation:{...o,observedAt:'2026-11-29T03:13:01.000Z'}},now).reason,'Q1_JOURNAL_CONTEXT_DRIFT'));
test('joint candidate deployment drift',()=>assert.equal(reviewQ1FrozenTransition({...postJoint,plan:{...post,candidateDeployment:u(9)}},now).reason,'Q1_JOURNAL_CONTEXT_DRIFT'));
test('joint cannot use journal attempt as permission',()=>{const entries=postJoint.entries.slice(0,4);assert.equal(reviewQ1FrozenTransition({...postJoint,entries,readback:{...postJoint.readback,latestReceiptHash:entries[3].receiptHash}},now).reason,'JOURNAL_STAGE_NOT_ELIGIBLE')});
test('joint evidence hash stable across object key order',()=>assert.equal(q1FrozenEvidenceDigest(Object.fromEntries(Object.entries(p).reverse()),o),q1FrozenEvidenceDigest(p,o)));
test('joint evidence digest rejects undefined',()=>assert.equal(q1FrozenEvidenceDigest({...p,bad:undefined},o),null));
test('authorized reopen requires fresh full frozen proof and independent exact approval readback',()=>{
 const entry={...postJoint.entries[4],phase:'REOPEN_AUTHORIZED',sequence:6,previousReceiptHash:postJoint.entries[4].receiptHash,reopenAuthorizationHash:h('e'),acknowledgedForwardOnly:true};
 entry.receiptHash=q1JournalReceiptDigest(entry);
 const input={...postJoint,entries:[...postJoint.entries,entry],readback:{...postJoint.readback,latestReceiptHash:entry.receiptHash,reopenAuthorizationHash:entry.reopenAuthorizationHash,reopenAuthorizationReceiptHash:entry.receiptHash}};
 const r=reviewQ1FrozenTransition(input,now);assert.equal(r.status,'REVIEW_REOPEN_EXECUTION_ONLY');assert.equal(r.reopenAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.downstreamPass,false);
 for(const [label,patch] of [['missing separate authority',{reopenAuthorizationHash:undefined}],['initial authority reused',{reopenAuthorizationHash:input.context.authorizationHash}],['wrong authorization receipt',{reopenAuthorizationReceiptHash:h('9')}],['unknown effects',{externalEffects:undefined}],['fence lost',{fenceActive:false}],['stale evidence digest',{currentQ1EvidenceHash:h('f')}]]){
 const v=reviewQ1FrozenTransition({...input,readback:{...input.readback,...patch}},now);assert.equal(v.status,'HOLD',label);assert.equal(v.reopenAuthorized,false,label)}
 const observation={...postO,externalEffects:postO.externalEffects.map((e,i)=>i===0?{...e,acceptedEffects:1}:e)};
 assert.equal(reviewQ1FrozenTransition({...input,observation,readback:{...input.readback,currentQ1EvidenceHash:q1FrozenEvidenceDigest(post,observation)}},now).status,'HOLD');
 assert.equal(reviewQ1FrozenTransition(input,'2026-11-29T03:15:00.000Z').status,'HOLD');
 assert.equal(reviewQ1JournalRecovery({frozen:input,recovery:{}},now).status,'HOLD');
});
test('journaled recovery binds the exact armed attempt and independently read evidence',()=>{
 const run={id:postJoint.context.runId,attempt:postJoint.context.runAttempt,authorizationHash:postJoint.context.authorizationHash,prePromotionEvidenceHash:postJoint.entries[2].fenceEvidenceHash,postPromotionFenceEvidenceHash:postJoint.entries[4].frozenReadbackHash};
 const c=postJoint.context;
 const armed={kind:'FRESH_D1_RECOVERY_ARMED',policy:'Q1',runId:run.id,runAttempt:run.attempt,authorizationHash:run.authorizationHash,sourceSha:c.sourceSha,windowId:c.windowId,runtimeManifestDigest:c.manifestHash,inventoryHash:post.inventoryHash,oldDb:c.oldDb,candidateDb:c.candidateDb,oldVersion:c.oldVersion,oldDeploymentId:c.oldDeployment,candidateVersion:c.candidateVersion,prePromotionEvidenceHash:run.prePromotionEvidenceHash,armedAt:postJoint.entries[2].at,candidateMarker:'PINO_CORE_PRODUCTION_RELEASE:'+c.sourceSha+':'+run.id+':'+run.attempt+':'+u(8)};
 const recoveryPlan={mode:'FRESH_D1',sourceSha:c.sourceSha,oldDb:c.oldDb,candidateDb:c.candidateDb,oldVersion:c.oldVersion,oldDeploymentId:c.oldDeployment,candidateVersion:c.candidateVersion,candidateMarker:armed.candidateMarker,writeFenceEvidenceHash:run.postPromotionFenceEvidenceHash};
 const recoveryObservation={mode:'FRESH_D1',sourceSha:c.sourceSha,oldVersionDb:c.oldDb,candidateVersionDb:c.candidateDb,currentDeploymentId:post.candidateDeployment,currentVersion:c.candidateVersion,candidateDeploymentId:post.candidateDeployment,previousDeploymentId:c.oldDeployment,candidateMarker:armed.candidateMarker,currentMarker:armed.candidateMarker,activeTraffic:100,activeDb:c.candidateDb,promotionAttempted:true,writeEvidence:{hash:run.postPromotionFenceEvidenceHash,sourceSha:c.sourceSha,candidateDb:c.candidateDb,oldDb:c.oldDb,candidateDeploymentId:post.candidateDeployment,coversAllWriters:true,continuouslyQuiesced:true,fenceStillActive:true,candidateAcceptedWrites:0,oldAcceptedWrites:0,laterWriteAuthorization:false,windowId:c.windowId,runtimeManifestDigest:c.manifestHash,observedAt:postO.observedAt}};
 const recovery={plan:post,observation:postO,run,armed,recoveryPlan,recoveryObservation};
 const withDigest=(r,f=postJoint)=>({frozen:{...f,readback:{...f.readback,currentRecoveryEvidenceHash:q1FrozenEvidenceDigest(r,{kind:'Q1_JOURNALED_RECOVERY_V1',journalHead:f.readback.latestReceiptHash})}},recovery:r});
 const good=withDigest(recovery);
 assert.equal(reviewQ1JournalRecovery(good,now).status,'REVIEW_JOURNALED_RECOVERY_ONLY');
 for(const [label,r] of [['wrong run',{...recovery,run:{...run,id:124}}],['wrong attempt',{...recovery,run:{...run,attempt:2}}],['wrong auth',{...recovery,run:{...run,authorizationHash:h('f')}}],['wrong armed time',{...recovery,armed:{...armed,armedAt:t('12')}}],['wrong pre fence',{...recovery,run:{...run,prePromotionEvidenceHash:h('9')}}],['wrong post proof',{...recovery,run:{...run,postPromotionFenceEvidenceHash:h('9')}}],['other frozen observation',{...recovery,observation:{...postO,activeTraffic:99}}],['positive writes',{...recovery,recoveryObservation:{...recoveryObservation,writeEvidence:{...recoveryObservation.writeEvidence,candidateAcceptedWrites:1}}}],['wrong ancestry',{...recovery,recoveryObservation:{...recoveryObservation,previousDeploymentId:u(9)}}],['unknown attempt',{...recovery,recoveryObservation:{...recoveryObservation,promotionAttempted:false}}]]){const x=reviewQ1JournalRecovery(withDigest(r),now);assert.equal(x.status,'HOLD',label);assert.equal(x.rollbackAuthorized,false,label);}
 assert.equal(reviewQ1JournalRecovery({...good,frozen:{...good.frozen,readback:{...good.frozen.readback,currentRecoveryEvidenceHash:h('9')}}},now).status,'HOLD');
 assert.equal(reviewQ1JournalRecovery(withDigest(recovery,{...postJoint,entries:postJoint.entries.slice(0,4)}),now).status,'HOLD');
 for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','downstreamPass','clearRecoveryHold'])assert.equal(reviewQ1JournalRecovery(good,now)[k],false);
});
test('watchdog mode isolation and fresh frozen review',()=>{
 const make=(f,mode='FRESH_D1')=>{
   const intent={...f.context,mode,...(mode==='LEGACY_SAME_D1'?{candidateDb:f.context.oldDb}:{})};
   const marker={...intent,markerHash:h('e')};
   const readback={...f.readback,...intent,markerHash:marker.markerHash,oldVersionDb:intent.oldDb,candidateVersionDb:intent.candidateDb};
   return {intent,marker,readback,frozen:f};
 };
 const before=make(preJoint),after=make(postJoint),legacy=make(preJoint,'LEGACY_SAME_D1');
 assert.equal(reviewQ1Watchdog(before,now).status,'REVIEW_BASELINE_ONLY');
 assert.equal(reviewQ1Watchdog(after,now).status,'REVIEW_FROZEN_RECOVERY_EVIDENCE_ONLY');
 assert.equal(reviewQ1Watchdog(legacy,now).status,'REVIEW_LEGACY_PATH_ONLY');
 for(const [name,input] of [
  ['unknown mode',{...before,intent:{...before.intent,mode:undefined}}],
  ['legacy-looking fresh marker',{...before,marker:{...before.marker,mode:'LEGACY_SAME_D1'}}],
  ['different run',{...before,marker:{...before.marker,runId:124}}],
  ['different attempt',{...before,readback:{...before.readback,runAttempt:2}}],
  ['wrong marker hash',{...before,readback:{...before.readback,markerHash:h('f')}}],
  ['wrong legacy DB',{...legacy,readback:{...legacy.readback,candidateVersionDb:u(9)}}],
  ['wrong fresh DB',{...before,readback:{...before.readback,candidateVersionDb:u(9)}}],
  ['legacy recovered receipt',{...after,terminalReceipt:{status:'WATCHDOG_RECOVERED'}}],
  ['legacy success receipt',{...after,terminalReceipt:{status:'PASS'}}],
  ['missing frozen proof',{...after,frozen:null}],
  ['wrong current deployment',{...after,readback:{...after.readback,activeDeployment:u(9)}}],
  ['wrong current traffic',{...after,readback:{...after.readback,traffic:50}}],
  ['uncertain attempted promotion',{...after,frozen:{...after.frozen,entries:after.frozen.entries.slice(0,4)}}],
  ['lost fence',{...after,frozen:{...after.frozen,observation:{...after.frozen.observation,fenceStillActive:false}}}]
 ]){const r=reviewQ1Watchdog(input,now);assert.equal(r.status,'HOLD',name);assert.equal(r.clearRecoveryHold,false,name);assert.equal(r.rollbackAuthorized,false,name);}
 for(const input of [before,after,legacy]){const r=reviewQ1Watchdog(input,now);assert.equal(r.releaseAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.clearRecoveryHold,false);assert.equal(r.downstreamPass,false);}
 assert.equal(reviewQ1Watchdog(after,'2026-11-29T03:16:00.000Z').status,'HOLD');
});
}
test('current schema review rejects stale epochs and carried support sessions',()=>{
 const current={sha:'a'.repeat(40),digest:h('a'),migrationTree:'b'.repeat(40),schemaEpoch:156,authEpoch:112,names:['0213_acquisition_website_interest.sql','0214_person_view_support_sessions.sql']};
 const source={...current};
 const expected={...current,candidateDbId:u(2),liveDbId:u(3)};
 const counts=Object.fromEntries(['access_users','access_staff_password_credentials','parent_users','persons','workforce_staff_members','centers','access_roles','access_role_assignments','student_profiles','subscriptions','running_classes','access_person_view_sessions'].map(k=>[k,0]));
 const observed={...expected,ledger:current.names,foreignKeyViolations:0,counts,carriedSupportSessionCount:0};
 const input={source,expected,observed,current};
 assert.deepEqual(reviewQ1BlankSchema(input),{status:'REVIEW_SCHEMA_ONLY',reason:'SCHEMA_EVIDENCE_CONSISTENT',releaseAuthorized:false});
 for(const [label,patch] of [
  ['stale epoch',{schemaEpoch:155}],['stale auth',{authEpoch:111}],['stale tree',{migrationTree:'c'.repeat(40)}],
  ['missing migration',{ledger:[current.names[0]]}],['missing support count',{counts:{...counts,access_person_view_sessions:undefined}}],
  ['support rows',{counts:{...counts,access_person_view_sessions:1}}],['missing carry evidence',{carriedSupportSessionCount:undefined}],
  ['carried support',{carriedSupportSessionCount:1}],['existing user',{counts:{...counts,access_users:1}}],
  ['wrong candidate',{candidateDbId:u(3)}],['FK violations',{foreignKeyViolations:1}]
 ]){const r=reviewQ1BlankSchema({...input,observed:{...observed,...patch}});assert.equal(r.status,'HOLD',label);assert.equal(r.releaseAuthorized,false);}
 assert.equal(reviewQ1BlankSchema({...input,source:{...source,names:[current.names[0]]}}).status,'HOLD');
});
test('terminal review requires complete post-reopen proof and never grants downstream authority',()=>{
 const evidence=Object.fromEntries(['authenticatedSmoke','negativeAcl','integrity','bindingPerimeter','loginContinuity'].map((k,i)=>[k,{status:'PASS',sourceSha:c.sourceSha,manifestHash:c.manifestHash,windowId:c.windowId,runId:c.runId,runAttempt:c.runAttempt,candidateDb:c.candidateDb,candidateVersion:c.candidateVersion,candidateDeployment:u(7),hash:h(String(i+1)),completedAt:t('18')}]));
 const digest=q1FrozenEvidenceDigest(evidence,{kind:'POST_REOPEN_EVIDENCE_V1'});
 const entries=seal(events.map((e,i)=>i===8?{...e,smokeEvidenceHash:digest}:e));
 const readback={...obs(8),latestReceiptHash:entries[8].receiptHash,smokeEvidenceHash:digest,unresolvedRecoveryCount:0};
 const terminal={...c,kind:'FRESH_D1_TERMINAL_REVIEW_V1',mode:'FRESH_D1',journalHead:entries[8].receiptHash,candidateDeployment:u(7),reopenAuthorizationHash:entries[5].reopenAuthorizationHash,reopenReadbackHash:entries[7].reopenReadbackHash,smokeEvidenceHash:digest,unresolvedRecoveryCount:0,servingDb:c.candidateDb,servingVersion:c.candidateVersion,traffic:100,observedAt:readback.observedAt,fenceActive:false,evidence};
 const input={context:c,entries,readback,terminal};
 const r=reviewQ1Terminal(input,t('18'));assert.equal(r.status,'REVIEW_TERMINAL_CONSISTENCY_ONLY');for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','downstreamPass','clearRecoveryHold'])assert.equal(r[k],false);
 for(const [label,patch] of [['legacy mode',{mode:'LEGACY_SAME_D1'}],['wrong run',{runId:124}],['wrong attempt',{runAttempt:2}],['wrong journal',{journalHead:h('9')}],['old DB',{servingDb:c.oldDb}],['wrong deployment',{candidateDeployment:u(9)}],['unresolved recovery',{unresolvedRecoveryCount:1}],['frozen',{fenceActive:true}],['wrong reopen auth',{reopenAuthorizationHash:c.authorizationHash}],['missing proof',{evidence:{...evidence,loginContinuity:undefined}}],['pre-reopen proof',{evidence:{...evidence,authenticatedSmoke:{...evidence.authenticatedSmoke,completedAt:t('16')}}}],['digest drift',{evidence:{...evidence,integrity:{...evidence.integrity,hash:h('9')}}}]]){const v=reviewQ1Terminal({...input,terminal:{...terminal,...patch}},t('18'));assert.equal(v.status,'HOLD',label);assert.equal(v.downstreamPass,false,label)}
 assert.equal(reviewQ1Terminal({...input,entries:entries.slice(0,8),readback:{...readback,latestReceiptHash:entries[7].receiptHash}},t('18')).status,'HOLD');
 assert.equal(reviewQ1Terminal({...input,readback:{...readback,unresolvedRecoveryCount:1}},t('18')).status,'HOLD');
 assert.equal(reviewQ1Terminal(input,t('20')).status,'HOLD');
});
test('B1 aggregates require exact verified distinct principals and supported primary-method coverage',()=>{
 const scopes=['FOUNDER','STAFF_MANAGER','PINER'];
 const expected={inventoryHash:h('a'),notBefore:t('10'),scopes:scopes.map((scope,i)=>({scope,sourceSha:'a'.repeat(40),deploymentId:u(i+1),principalSetDigest:h('b'),entitlementDigest:h('c'),total:i+1,methods:[i===2?'PIN':'PASSWORD']}))};
 const observed={inventoryHash:expected.inventoryHash,scopes:expected.scopes.map(p=>({...p,proofHash:h('d'),observedAt:t('18'),verified:p.total,unresolved:0,ambiguous:0,missing:0,duplicate:0,entitlementMismatch:0,newVerificationRequired:0,methods:p.methods.map(method=>({method,count:p.total,verified:p.total,unsupported:0,proofHash:h('e')}))}))};
 const input={expected,observed};
 assert.deepEqual(reviewB1Aggregate(input,t('18')),{status:'REVIEW_B1_AGGREGATE_ONLY',reason:'B1_COUNTS_CONSISTENT_NO_AUTHORITY',releaseAuthorized:false});
 for(const [label,patch] of [['missing total',{total:undefined}],['dropped principal',{total:2,verified:2}],['unverified',{verified:2}],['ambiguous',{ambiguous:1}],['duplicate',{duplicate:1}],['unresolved',{unresolved:1}],['missing',{missing:1}],['expanded entitlement',{entitlementMismatch:1}],['new verification',{newVerificationRequired:1}],['wrong source',{sourceSha:'b'.repeat(40)}],['wrong deployment',{deploymentId:u(9)}],['wrong principal set',{principalSetDigest:h('9')}],['stale',{observedAt:t('09')}],['wrong method',{methods:[{...observed.scopes[2].methods[0],method:'OTP'}]}],['unsupported method',{methods:[{...observed.scopes[2].methods[0],unsupported:1}]}],['double-count',{methods:[{...observed.scopes[2].methods[0],count:4,verified:4}]}]]){const r=reviewB1Aggregate({...input,observed:{...observed,scopes:observed.scopes.map((o,i)=>i===2?{...o,...patch}:o)}},t('18'));assert.equal(r.status,'HOLD',label);assert.equal(r.releaseAuthorized,false,label);}
 assert.equal(reviewB1Aggregate({...input,observed:{...observed,scopes:observed.scopes.slice(0,2)}},t('18')).status,'HOLD');
 assert.equal(reviewB1Aggregate({...input,observed:{...observed,inventoryHash:h('9')}},t('18')).status,'HOLD');
});

test('full greenfield terminal binds fresh receipts, retained R2 and explicit new-account proof without legacy fallback',()=>{
 const mode='FULL_GREENFIELD',mediaBindingPolicy='RETAIN_PUBLIC_MEDIA',context={...c,mode,mediaBindingPolicy};
 const kinds=['authenticatedSmoke','negativeAcl','integrity','bindingPerimeter','founderBootstrap','staffRegistration','mediaDelivery','r2Retention'];
 const evidence=Object.fromEntries(kinds.map((k,i)=>[k,{mode,mediaBindingPolicy,status:'PASS',sourceSha:c.sourceSha,manifestHash:c.manifestHash,windowId:c.windowId,runId:c.runId,runAttempt:c.runAttempt,candidateDb:c.candidateDb,candidateVersion:c.candidateVersion,candidateDeployment:u(7),hash:h(String(i+1)),completedAt:t('18')}]));
 const digest=q1FrozenEvidenceDigest(evidence,{kind:'FULL_GREENFIELD_POST_REOPEN_EVIDENCE_V1'});
 const entries=seal(events.map((e,i)=>({...e,mode,mediaBindingPolicy,...(i===8?{smokeEvidenceHash:digest}:{})})));
 const readback={...obs(8),mode,mediaBindingPolicy,latestReceiptHash:entries[8].receiptHash,smokeEvidenceHash:digest,unresolvedRecoveryCount:0,retainAllR2:true,deletedBucketCount:0,deletedObjectCount:0};
 const terminal={...context,kind:'FULL_GREENFIELD_TERMINAL_REVIEW_V1',journalHead:entries[8].receiptHash,candidateDeployment:u(7),reopenAuthorizationHash:entries[5].reopenAuthorizationHash,reopenReadbackHash:entries[7].reopenReadbackHash,smokeEvidenceHash:digest,unresolvedRecoveryCount:0,servingDb:c.candidateDb,servingVersion:c.candidateVersion,traffic:100,observedAt:readback.observedAt,fenceActive:false,retainAllR2:true,evidence};
 const input={context,entries,readback,terminal};
 const r=reviewFullGreenfieldTerminal(input,t('18'));assert.equal(r.status,'REVIEW_FULL_GREENFIELD_TERMINAL_ONLY');for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','downstreamPass','clearRecoveryHold'])assert.equal(r[k],false);
 assert.equal(reviewQ1Terminal(input,t('18')).status,'HOLD');
 for(const patch of [{mode:'FRESH_D1'},{mediaBindingPolicy:'ALL_NEW'},{retainAllR2:false},{evidence:{...evidence,staffRegistration:null}},{evidence:{...evidence,mediaDelivery:{...evidence.mediaDelivery,mode:'FRESH_D1'}}},{evidence:{...evidence,r2Retention:{...evidence.r2Retention,hash:h('9')}}}]){
 assert.equal(reviewFullGreenfieldTerminal({...input,terminal:{...terminal,...patch}},t('18')).status,'HOLD');}
 assert.equal(reviewFullGreenfieldTerminal({...input,readback:{...readback,deletedObjectCount:1}},t('18')).status,'HOLD');
 assert.equal(reviewFullGreenfieldTerminal({...input,readback:{...readback,deletedBucketCount:undefined}},t('18')).status,'HOLD');
});
