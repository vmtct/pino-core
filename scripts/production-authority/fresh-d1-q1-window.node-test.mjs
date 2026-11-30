import {verifyCoreProductionReleaseRequest,CORE_PRODUCTION_RELEASE_TITLE} from './release-request.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkQ1Window,reviewQ1Recovery,reviewFreshQ1Request,reviewFullGreenfieldQ1Window,reviewFullGreenfieldQ1Recovery,reviewFullGreenfieldQ1Request} from './fresh-d1-q1-window.mjs';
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
function check(plan,observation,reason,at=now){const r=checkQ1Window(plan,observation,at);assert.equal(r.status,'HOLD');assert.ok(r.reasons.includes(reason),r.reasons.join(','));assert.equal(r.releaseAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.reopenAuthorized,false);}
test('prepromotion only produces nonauthorizing review',()=>assert.deepEqual(checkQ1Window(p,o,now),{status:'REVIEW_PROMOTION_ONLY',reasons:[],releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false}));
for(const [label,patch,reason] of [
 ['wrong source',{currentMain:s('b')},'SOURCE_DRIFT'],
 ['unproved inventory',{inventoryComplete:false},'INVENTORY_UNPROVEN'],
 ['missing digest',{identityManifestDigest:null},'MANIFEST_DRIFT'],
 ['different window',{windowId:u(9)},'WINDOW_ID_MISMATCH'],
 ['missing fence',{fenceStillActive:false},'FENCE_NOT_CONTINUOUS'],
 ['later write authorization',{laterWriteAuthorization:true},'FENCE_NOT_CONTINUOUS'],
 ['old writes',{oldAcceptedBusinessWrites:1},'WRITE_FREE_STATE_UNPROVEN'],
 ['unknown candidate writes',{candidateAcceptedBusinessWrites:undefined},'WRITE_FREE_STATE_UNPROVEN'],
 ['media write',{acceptedMediaWrites:1},'WRITE_FREE_STATE_UNPROVEN'],
 ['unknown writer',{unknownWriters:1},'WRITE_FREE_STATE_UNPROVEN'],
 ['operator unfenced',{directPrivilegeFenceActive:false},'WRITE_FREE_STATE_UNPROVEN'],
 ['split traffic',{activeTraffic:50},'TRAFFIC_OR_BINDING_DRIFT'],
 ['candidate traffic prepromotion',{candidateTraffic:100},'TRAFFIC_OR_BINDING_DRIFT'],
 ['old DB binding changed',{activeDb:p.bindings['candidate-db']},'TRAFFIC_OR_BINDING_DRIFT'],
 ['wrong media',{bindings:{...p.bindings,'candidate-member-media':'other-bucket'}},'RESOURCE_BINDING_DRIFT'],
 ['missing writer',{writers:o.writers.slice(1)},'WRITER_INVENTORY_DRIFT'],
 ['duplicate writer',{writers:[...o.writers,o.writers[0]]},'INVALID_WRITER_INVENTORY'],
 ['writer still active',{writers:o.writers.map((w,i)=>i===0?{...w,inFlight:1}:w)},'WRITER_UNPROVEN:rpc'],
 ['wrong target',{writers:o.writers.map((w,i)=>i===0?{...w,targets:['old-db']}:w)},'WRITER_UNPROVEN:rpc'],
 ['missing absence',{absentCategories:o.absentCategories.slice(1)},'WRITER_INVENTORY_DRIFT'],
 ['absence unverified',{absentCategories:o.absentCategories.map(a=>({...a,status:'UNKNOWN'}))},'ABSENCE_UNPROVEN:QUEUE'],
 ['no login proof',{evidence:{...o.evidence,loginContinuity:undefined}},'EVIDENCE_UNPROVEN:loginContinuity'],
 ['auth writes during freeze',{evidence:{...o.evidence,loginContinuity:{...o.evidence.loginContinuity,completedAt:t('12')}}},'EVIDENCE_NOT_PRE_FREEZE:loginContinuity'],
 ['future drain',{drainedAt:t('14')},'WINDOW_EXPIRED_OR_OBSERVATION_STALE']
])test(label,()=>check(p,{...o,...patch},reason));
test('old observation or expired window holds',()=>{check(p,o,'WINDOW_EXPIRED_OR_OBSERVATION_STALE',t('15'));check(p,o,'WINDOW_EXPIRED_OR_OBSERVATION_STALE',t('30'));});
test('DDL must cover both DBs even if observation agrees',()=>{const writers=p.writers.map(w=>w.category==='DDL'?{...w,targets:['old-db']}:w);const seen=o.writers.map(w=>w.category==='DDL'?{...w,targets:['old-db']}:w);check({...p,writers},{...o,writers:seen},'DB_OPERATOR_COVERAGE:DDL')});
test('unaccounted category holds',()=>{check({...p,absentCategories:p.absentCategories.slice(1)},{...o,absentCategories:o.absentCategories.slice(1)},'CATEGORY_NOT_ACCOUNTED:QUEUE')});
test('malformed inventory holds without throwing',()=>check({...p,writers:[null]},o,'INVALID_WRITER_INVENTORY'));
const postKeys=['servingReadback','readOnlySmoke','promotionReceipt'];
const post={...p,phase:'AFTER_PROMOTION_FROZEN',promotedAt:'2026-11-29T03:12:30.000Z',candidateDeployment:u(7),evidenceHashes:{...p.evidenceHashes,...Object.fromEntries(postKeys.map(k=>[k,h('f')]))}};
const postO={...o,phase:post.phase,promotedAt:post.promotedAt,activeVersion:p.candidateVersion,activeDeployment:post.candidateDeployment,activeDb:p.bindings['candidate-db'],candidateTraffic:100,evidence:{...o.evidence,...Object.fromEntries(postKeys.map(k=>[k,{...evidence(k),scope:'FROZEN_POST_PROMOTION',completedAt:t('13'),deploymentId:post.candidateDeployment}]))}};
test('postpromotion review never opens the fence',()=>assert.deepEqual(checkQ1Window(post,postO,now),{status:'REVIEW_REOPEN_ONLY',reasons:[],releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false}));
test('postpromotion without exact serving readback holds',()=>check(post,{...postO,evidence:{...postO.evidence,servingReadback:undefined}},'EVIDENCE_UNPROVEN:servingReadback'));
test('postpromotion receipt from other deployment holds',()=>check(post,{...postO,evidence:{...postO.evidence,promotionReceipt:{...postO.evidence.promotionReceipt,deploymentId:u(8)}}},'POST_PROMOTION_EVIDENCE_DRIFT:promotionReceipt'));
test('postpromotion fence must remain continuous',()=>check(post,{...postO,maintainedContinuously:false},'FENCE_NOT_CONTINUOUS'));
test('postpromotion accepted writes hold',()=>check(post,{...postO,candidateAcceptedBusinessWrites:1},'WRITE_FREE_STATE_UNPROVEN'));
test('scheduled writer cannot be declared absent for this known Core source floor',()=>{
 const writers=p.writers.filter(w=>w.category!=='SCHEDULED'),seen=o.writers.filter(w=>w.category!=='SCHEDULED');
 const a={category:'SCHEDULED',proofHash:h('7')},r={...a,status:'ABSENT_VERIFIED',windowId:p.windowId,coreSha:p.coreSha,observedAt:t('13')};
 check({...p,writers,absentCategories:[...p.absentCategories,a]},{...o,writers:seen,absentCategories:[...o.absentCategories,r]},'MANDATORY_WRITER_MISSING:SCHEDULED');
});
test('writer evidence from another window holds',()=>check(p,{...o,writers:o.writers.map((w,i)=>i===0?{...w,windowId:u(9)}:w)},'WRITER_UNPROVEN:rpc'));
test('writer drain after aggregate drain holds',()=>check(p,{...o,writers:o.writers.map((w,i)=>i===0?{...w,drainedAt:t('13')}:w)},'WRITER_UNPROVEN:rpc'));
test('writer observation before drain holds',()=>check(p,{...o,writers:o.writers.map((w,i)=>i===0?{...w,observedAt:t('11')}:w)},'WRITER_UNPROVEN:rpc'));
test('absence proof from another source holds',()=>check(p,{...o,absentCategories:o.absentCategories.map(w=>({...w,coreSha:s('b')}))},'ABSENCE_UNPROVEN:QUEUE'));
test('candidate version bound to wrong DB holds',()=>check(p,{...o,candidateVersionDb:p.bindings['old-db']},'VERSION_DB_BINDING_DRIFT'));
test('old version bound to wrong DB holds',()=>check(p,{...o,frozenOldVersionDb:p.bindings['candidate-db']},'VERSION_DB_BINDING_DRIFT'));
test('preflight evidence outside approved boundary holds',()=>check({...p,preflightNotBefore:t('10')},o,'EVIDENCE_UNPROVEN:loginContinuity'));
test('preflight proof for another version holds',()=>check(p,{...o,evidence:{...o.evidence,recovery:{...o.evidence.recovery,candidateVersion:u(8)}}},'EVIDENCE_UNPROVEN:recovery'));
test('future schema proof holds',()=>check(p,{...o,evidence:{...o.evidence,schema:{...o.evidence.schema,completedAt:t('14')}}},'EVIDENCE_UNPROVEN:schema'));
test('promotion timestamp missing holds',()=>check(post,{...postO,promotedAt:null},'PROMOTION_ORDER_UNPROVEN'));
test('promotion before drain holds',()=>check({...post,promotedAt:t('11')},{...postO,promotedAt:t('11')},'PROMOTION_ORDER_UNPROVEN'));
test('postpromotion smoke before actual promotion holds',()=>check(post,{...postO,evidence:{...postO.evidence,readOnlySmoke:{...postO.evidence.readOnlySmoke,completedAt:t('12')}}},'POST_PROMOTION_EVIDENCE_DRIFT:readOnlySmoke'));
test('runtime manifest drift blocks promotion',()=>check(p,{...o,runtimeManifestDigest:h('8')},'RUNTIME_MANIFEST_DRIFT'));
test('external effect inventory cannot be omitted',()=>check(p,{...o,externalEffects:undefined},'EXTERNAL_EFFECT_INVENTORY_DRIFT'));
test('external effect inventory cannot omit a known class',()=>check({...p,externalEffects:p.externalEffects.slice(1)},{...o,externalEffects:o.externalEffects.slice(1)},'EXTERNAL_EFFECT_MISSING:ACCESS_KV'));
test('duplicated scoped effect receipt rejected',()=>check(p,{...o,externalEffects:[...o.externalEffects,o.externalEffects[0]]},'EXTERNAL_EFFECT_INVENTORY_DRIFT'));
for(const [name,idx,patch] of [
 ['KV write',0,{acceptedEffects:1}],
 ['policy unknown',1,{acceptedEffects:undefined}],
 ['outbound email in flight',2,{inFlight:1}],
 ['external boundary source drift',3,{sourceSha:s('e')}],
 ['external boundary wrong manifest',3,{runtimeManifestDigest:h('8')}],
 ['effect stale observation',0,{observedAt:t('11')}],
 ['effect unverified fence',1,{status:'UNKNOWN'}],
 ['effect fence discontinuous',2,{continuous:false}]
])test(name,()=>check(p,{...o,externalEffects:o.externalEffects.map((e,i)=>i===idx?{...e,...patch}:e)},'EXTERNAL_EFFECT_UNPROVEN:'+p.externalEffects[idx].kind+':'+p.externalEffects[idx].scope));
test('login proof must bind same runtime manifest',()=>check(p,{...o,evidence:{...o.evidence,loginContinuity:{...o.evidence.loginContinuity,runtimeManifestDigest:h('8')}}},'EVIDENCE_UNPROVEN:loginContinuity'));
test('post promotion external effect must remain zero',()=>check(post,{...postO,externalEffects:postO.externalEffects.map((e,i)=>i===2?{...e,acceptedEffects:1}:e)},'EXTERNAL_EFFECT_UNPROVEN:OUTBOUND_EMAIL:team-recovery-mail'));
const rr={id:123,attempt:1,authorizationHash:h('a'),prePromotionEvidenceHash:h('b'),postPromotionFenceEvidenceHash:h('c')};
const arm={kind:'FRESH_D1_RECOVERY_ARMED',policy:'Q1',runId:rr.id,runAttempt:rr.attempt,authorizationHash:rr.authorizationHash,
 sourceSha:post.coreSha,windowId:post.windowId,runtimeManifestDigest:post.runtimeManifestDigest,inventoryHash:post.inventoryHash,
 oldDb:p.bindings['old-db'],candidateDb:p.bindings['candidate-db'],oldVersion:p.frozenOldVersion,oldDeploymentId:p.frozenOldDeployment,
 candidateVersion:p.candidateVersion,prePromotionEvidenceHash:rr.prePromotionEvidenceHash,armedAt:'2026-11-29T03:12:10.000Z',
 candidateMarker:'PINO_CORE_PRODUCTION_RELEASE:'+post.coreSha+':123:1:'+u(8)};
const rp={mode:'FRESH_D1',sourceSha:arm.sourceSha,oldDb:arm.oldDb,candidateDb:arm.candidateDb,oldVersion:arm.oldVersion,oldDeploymentId:arm.oldDeploymentId,candidateVersion:arm.candidateVersion,candidateMarker:arm.candidateMarker,writeFenceEvidenceHash:rr.postPromotionFenceEvidenceHash};
const ro={mode:'FRESH_D1',sourceSha:arm.sourceSha,oldVersionDb:arm.oldDb,candidateVersionDb:arm.candidateDb,currentDeploymentId:post.candidateDeployment,currentVersion:post.candidateVersion,candidateDeploymentId:post.candidateDeployment,previousDeploymentId:arm.oldDeploymentId,candidateMarker:arm.candidateMarker,currentMarker:arm.candidateMarker,activeTraffic:100,activeDb:arm.candidateDb,promotionAttempted:true,writeEvidence:{hash:rp.writeFenceEvidenceHash,sourceSha:arm.sourceSha,candidateDb:arm.candidateDb,oldDb:arm.oldDb,candidateDeploymentId:post.candidateDeployment,coversAllWriters:true,continuouslyQuiesced:true,fenceStillActive:true,candidateAcceptedWrites:0,oldAcceptedWrites:0,laterWriteAuthorization:false,windowId:post.windowId,runtimeManifestDigest:post.runtimeManifestDigest,observedAt:postO.observedAt}};
const context={plan:post,observation:postO,run:rr,armed:arm,recoveryPlan:rp,recoveryObservation:ro};
test('composed Q1 recovery is review only, never authority',()=>assert.deepEqual(reviewQ1Recovery(context,now),{status:'REVIEW_RESTORE_ONLY',reason:'FROZEN_Q1_AND_OWNED_RECOVERY_CONSISTENT',releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false}));
for(const [label,patch,reason] of [
 ['legacy marker',{armed:{...arm,kind:'RECOVERY_ARMED'}},'ARMED_MARKER_DRIFT'],
 ['another run',{run:{...rr,id:124}},'ARMED_MARKER_DRIFT'],
 ['another attempt',{armed:{...arm,runAttempt:2}},'ARMED_MARKER_DRIFT'],
 ['authority drift',{armed:{...arm,authorizationHash:h('d')}},'ARMED_MARKER_DRIFT'],
 ['late arming',{armed:{...arm,armedAt:t('13')}},'ARMED_MARKER_DRIFT'],
 ['manifest drift',{armed:{...arm,runtimeManifestDigest:h('8')}},'ARMED_MARKER_DRIFT'],
 ['wrong window',{armed:{...arm,windowId:u(9)}},'ARMED_MARKER_DRIFT'],
 ['wrong old DB',{armed:{...arm,oldDb:u(9)}},'ARMED_MARKER_DRIFT'],
 ['marker missing run',{armed:{...arm,candidateMarker:'legacy'}},'RUN_MARKER_INVALID'],
 ['wrong previous deployment',{recoveryObservation:{...ro,previousDeploymentId:u(9)}},'RECOVERY_COMPOSITION_DRIFT'],
 ['candidate deployment missing',{recoveryObservation:{...ro,candidateDeploymentId:null}},'RECOVERY_COMPOSITION_DRIFT'],
 ['write proof stale',{recoveryObservation:{...ro,writeEvidence:{...ro.writeEvidence,observedAt:t('12')}}},'RECOVERY_COMPOSITION_DRIFT'],
 ['write proof manifest drift',{recoveryObservation:{...ro,writeEvidence:{...ro.writeEvidence,runtimeManifestDigest:h('8')}}},'RECOVERY_COMPOSITION_DRIFT'],
 ['recovery writes unknown',{recoveryObservation:{...ro,writeEvidence:{...ro.writeEvidence,oldAcceptedWrites:undefined}}},'RECOVERY_CLASSIFIER_HOLD'],
 ['fence reopened',{observation:{...postO,laterWriteAuthorization:true}},'Q1_FROZEN_PROOF_UNPROVEN'],
 ['external side effect',{observation:{...postO,externalEffects:postO.externalEffects.map((e,i)=>i===0?{...e,acceptedEffects:1}:e)}},'Q1_FROZEN_PROOF_UNPROVEN']
])test('composed recovery: '+label,()=>{const r=reviewQ1Recovery({...context,...patch},now);assert.equal(r.status,'HOLD');assert.equal(r.reason,reason);assert.equal(r.rollbackAuthorized,false);assert.equal(r.releaseAuthorized,false);assert.equal(r.reopenAuthorized,false)});
test('composed recovery: expired proof holds',()=>assert.equal(reviewQ1Recovery(context,t('30')).status,'HOLD'));
const draftRequest={schemaVersion:2,mode:'FRESH_D1',policy:'Q1',confirm:'REVIEW_FRESH_D1_Q1_ONLY',coreSha:p.coreSha,runtimeManifestDigest:p.runtimeManifestDigest,schemaDigest:p.schemaDigest,identityManifestDigest:p.identityManifestDigest,inventoryHash:p.inventoryHash,readinessEvidenceHash:h('f'),oldDb:p.bindings['old-db'],candidateDb:p.bindings['candidate-db'],bootstrapIssue:123};
const requestExpected={...draftRequest,currentMain:p.coreSha};
test('fresh request shape never grants operational authority',()=>assert.deepEqual(reviewFreshQ1Request(draftRequest,requestExpected),{status:'REVIEW_REQUEST_ONLY',reason:'FRESH_REQUEST_SHAPE_CONSISTENT',releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false}));
for(const [label,patch,reason] of [
 ['legacy confirmation',{confirm:'RELEASE_PRODUCTION'},'FRESH_MODE_REQUIRED'],
 ['legacy schema',{schemaVersion:1},'FRESH_MODE_REQUIRED'],
 ['wrong mode',{mode:'LEGACY'},'FRESH_MODE_REQUIRED'],
 ['wrong policy',{policy:'Q2'},'FRESH_MODE_REQUIRED'],
 ['unexpected legacy bundle',{migrationAuthorityBundleB64:'synthetic'},'REQUEST_SHAPE_INVALID'],
 ['wrong source',{coreSha:s('b')},'SOURCE_DRIFT'],
 ['wrong readiness',{readinessEvidenceHash:h('8')},'MANIFEST_DRIFT'],
 ['missing inventory',{inventoryHash:null},'MANIFEST_DRIFT'],
 ['same DB',{candidateDb:draftRequest.oldDb},'DATABASE_DRIFT'],
 ['wrong candidate',{candidateDb:u(9)},'DATABASE_DRIFT'],
 ['wrong bootstrap',{bootstrapIssue:124},'BOOTSTRAP_REFERENCE_DRIFT']
])test('fresh request: '+label,()=>{const r=reviewFreshQ1Request({...draftRequest,...patch},requestExpected);assert.equal(r.status,'HOLD');assert.equal(r.reason,reason);assert.equal(r.releaseAuthorized,false)});
test('legacy request verifier rejects fresh review confirmation even with other legacy-shaped fields',()=>{
 const body=['CORE_SHA: '+p.coreSha,'CONFIRM: '+draftRequest.confirm,'PRODUCTION_SECRET_BOOTSTRAP_ISSUE: 123','RELEASE_READINESS_EVIDENCE_HASH: '+h('f'),'MIGRATION_AUTHORITY_BUNDLE_B64: e30='].join('\n');
 assert.throws(()=>verifyCoreProductionReleaseRequest({title:CORE_PRODUCTION_RELEASE_TITLE,body}),e=>e.code==='CORE_RELEASE_REQUEST_CONFIRM_INVALID');
});
const gfMode='FULL_GREENFIELD';
const gfKeys=['schema','bindingPerimeter','founderBootstrap','staffRegistration','negativeAcl','recovery','mediaDelivery','providerContracts'];
const gfBindings={...p.bindings,'candidate-staff-documents':'new-documents-bucket'};
const gfWriter=w=>w.category==='MEDIA'?{...w,targets:Object.keys(gfBindings).slice(2)}:w;
const gp={...p,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',noLegacyIdentityTransfer:true,retainAllR2:true,bindings:gfBindings,writers:p.writers.map(gfWriter),
  evidenceHashes:Object.fromEntries(gfKeys.map(k=>[k,h('e')]))};
const go={...o,mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',noLegacyIdentityTransfer:true,retainAllR2:true,deletedBucketCount:0,deletedObjectCount:0,bindings:gfBindings,writers:o.writers.map(gfWriter),
 oldVersionR2:{MEDIA:gfBindings['legacy-media'],STAFF_DOCUMENTS:gfBindings['staff-documents']},
 candidateVersionR2:{MEDIA:gfBindings['legacy-media'],MEMBER_MEDIA:gfBindings['candidate-member-media'],STAFF_DOCUMENTS:gfBindings['candidate-staff-documents']},
 evidence:Object.fromEntries(gfKeys.map(k=>[k,{...evidence(k),hash:h('e'),mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'}]))};
function gfHold(plan,obs,reason){const r=reviewFullGreenfieldQ1Window(plan,obs,now);assert.equal(r.status,'HOLD');assert.ok(r.reasons.includes(reason),r.reasons.join(','));assert.equal(r.releaseAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.reopenAuthorized,false);}
test('full greenfield has a distinct nonauthorizing review; legacy consumer rejects it',()=>{
 const r=reviewFullGreenfieldQ1Window(gp,go,now);assert.deepEqual(r,{status:'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY',reasons:[],releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});
 assert.equal(checkQ1Window(gp,go,now).status,'HOLD');
 gfHold(p,o,'REVIEW_MODE_MISMATCH');
});
test('full greenfield requires every old and new bucket to be fenced',()=>{
 const cut=w=>w.category==='MEDIA'?{...w,targets:w.targets.filter(k=>k!=='candidate-staff-documents')}:w;
 gfHold({...gp,writers:gp.writers.map(cut)},{...go,writers:go.writers.map(cut)},'MEDIA_COVERAGE');
});
test('full greenfield cannot alias fresh private member bucket with retained public media',()=>{
 const b={...gp.bindings,'candidate-member-media':gp.bindings['legacy-media']};
 gfHold({...gp,bindings:b},{...go,bindings:b},'RESOURCE_BINDING_DRIFT');
});
for(const [name,patch,reason] of [
 ['wrong review mode',{mode:'FRESH_D1'},'REVIEW_MODE_MISMATCH'],
 ['legacy identity transfer',{noLegacyIdentityTransfer:false},'GREENFIELD_IDENTITY_SCOPE_UNPROVEN'],
 ['missing old R2',{oldVersionR2:undefined},'VERSION_R2_BINDING_DRIFT'],
 ['old version documents drift',{oldVersionR2:{...go.oldVersionR2,STAFF_DOCUMENTS:'other'}},'VERSION_R2_BINDING_DRIFT'],
 ['candidate changes retained public MEDIA',{candidateVersionR2:{...go.candidateVersionR2,MEDIA:'new-general-bucket'}},'VERSION_R2_BINDING_DRIFT'],
 ['private documents reuse old R2',{candidateVersionR2:{...go.candidateVersionR2,STAFF_DOCUMENTS:go.oldVersionR2.STAFF_DOCUMENTS}},'VERSION_R2_BINDING_DRIFT'],
 ['old all-new media profile',{mediaBindingPolicy:'ALL_NEW'},'MEDIA_BINDING_POLICY_DRIFT'],
 ['candidate missing documents',{candidateVersionR2:{MEDIA:go.candidateVersionR2.MEDIA,MEMBER_MEDIA:go.candidateVersionR2.MEMBER_MEDIA}},'VERSION_R2_BINDING_DRIFT'],
 ['accepted write',{candidateAcceptedBusinessWrites:1},'WRITE_FREE_STATE_UNPROVEN'],
 ['fence removed',{fenceStillActive:false},'FENCE_NOT_CONTINUOUS'],
 ['missing founder proof',{evidence:{...go.evidence,founderBootstrap:undefined}},'EVIDENCE_UNPROVEN:founderBootstrap'],
 ['missing staff proof',{evidence:{...go.evidence,staffRegistration:undefined}},'EVIDENCE_UNPROVEN:staffRegistration'],
 ['legacy proof mode',{evidence:{...go.evidence,staffRegistration:{...go.evidence.staffRegistration,mode:'FRESH_D1'}}},'EVIDENCE_MODE_DRIFT:staffRegistration'],
 ['staff proof during freeze',{evidence:{...go.evidence,staffRegistration:{...go.evidence.staffRegistration,completedAt:t('12')}}},'EVIDENCE_NOT_PRE_FREEZE:staffRegistration'],
 ['media delivery missing',{evidence:{...go.evidence,mediaDelivery:undefined}},'EVIDENCE_UNPROVEN:mediaDelivery'],
 ['retention not proven',{retainAllR2:false},'R2_RETENTION_UNPROVEN'],
 ['bucket deletion',{deletedBucketCount:1},'R2_RETENTION_UNPROVEN'],
 ['unknown object deletion',{deletedObjectCount:undefined},'R2_RETENTION_UNPROVEN'],
 ['provider proof missing',{evidence:{...go.evidence,providerContracts:undefined}},'EVIDENCE_UNPROVEN:providerContracts']
])test('greenfield '+name,()=>gfHold(gp,{...go,...patch},reason));
const gfPost={...gp,phase:post.phase,promotedAt:post.promotedAt,candidateDeployment:post.candidateDeployment,
 evidenceHashes:{...gp.evidenceHashes,...Object.fromEntries(postKeys.map(k=>[k,h('f')]))}};
const gfPostO={...go,phase:postO.phase,promotedAt:postO.promotedAt,activeVersion:postO.activeVersion,activeDeployment:postO.activeDeployment,activeDb:postO.activeDb,candidateTraffic:100,
 evidence:{...go.evidence,...Object.fromEntries(postKeys.map(k=>[k,{...postO.evidence[k],mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'}]))}};
test('greenfield frozen post-promotion is review only; legacy recovery remains closed',()=>{
 assert.deepEqual(reviewFullGreenfieldQ1Window(gfPost,gfPostO,now),{status:'REVIEW_FULL_GREENFIELD_REOPEN_ONLY',reasons:[],releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});
 assert.equal(reviewQ1Recovery({...context,plan:gfPost,observation:gfPostO},now).status,'HOLD');
});
test('greenfield post-promotion requires exact same-deployment read-only smoke',()=>{
 gfHold(gfPost,{...gfPostO,evidence:{...gfPostO.evidence,readOnlySmoke:{...gfPostO.evidence.readOnlySmoke,deploymentId:u(9)}}},'POST_PROMOTION_EVIDENCE_DRIFT:readOnlySmoke');
});

const gPolicy={mode:gfMode,mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA'};
const gStorage={retainAllR2:true,oldVersionR2:gfPostO.oldVersionR2,candidateVersionR2:gfPostO.candidateVersionR2};
const gMarker=arm.candidateMarker.replace('PINO_CORE_PRODUCTION_RELEASE:','PINO_CORE_FULL_GREENFIELD_RELEASE:');
const gRecovery={plan:gfPost,observation:gfPostO,run:{...rr,...gPolicy},armed:{...arm,...gPolicy,...gStorage,kind:'FULL_GREENFIELD_RECOVERY_ARMED',candidateMarker:gMarker},recoveryPlan:{...rp,...gPolicy,...gStorage,candidateMarker:gMarker},recoveryObservation:{...ro,...gPolicy,...gStorage,candidateMarker:gMarker,currentMarker:gMarker,activeVersionR2:gStorage.candidateVersionR2,deletedBucketCount:0,deletedObjectCount:0,writeEvidence:{...ro.writeEvidence,...gPolicy,acceptedMediaWrites:0,unknownWriters:0,acceptedExternalEffects:0,deletedBucketCount:0,deletedObjectCount:0}}};
test('approved A recovery composition reviews exact frozen attempt and grants no authority',()=>{
 const r=reviewFullGreenfieldQ1Recovery(gRecovery,now);assert.equal(r.status,'REVIEW_FULL_GREENFIELD_RESTORE_ONLY',r.reason);for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized'])assert.equal(r[k],false);
 assert.equal(reviewQ1Recovery(gRecovery,now).status,'HOLD');assert.equal(reviewFullGreenfieldQ1Recovery(context,now).status,'HOLD');
});
for(const [name,patch] of [
 ['legacy armed kind',{armed:{...gRecovery.armed,kind:arm.kind}}],
 ['legacy marker',{armed:{...gRecovery.armed,candidateMarker:arm.candidateMarker}}],
 ['old media design',{armed:{...gRecovery.armed,candidateVersionR2:{...gStorage.candidateVersionR2,MEDIA:'new-general-bucket'}}}],
 ['different run profile',{run:{...gRecovery.run,mediaBindingPolicy:'ALL_NEW'}}],
 ['active R2 mismatch',{recoveryObservation:{...gRecovery.recoveryObservation,activeVersionR2:gStorage.oldVersionR2}}],
 ['media writes',{recoveryObservation:{...gRecovery.recoveryObservation,writeEvidence:{...gRecovery.recoveryObservation.writeEvidence,acceptedMediaWrites:1}}}],
 ['unknown external effects',{recoveryObservation:{...gRecovery.recoveryObservation,writeEvidence:{...gRecovery.recoveryObservation.writeEvidence,acceptedExternalEffects:undefined}}}],
 ['deleted object',{recoveryObservation:{...gRecovery.recoveryObservation,deletedObjectCount:1}}],
 ['stale profile proof',{observation:{...gfPostO,evidence:{...gfPostO.evidence,staffRegistration:{...gfPostO.evidence.staffRegistration,mediaBindingPolicy:'ALL_NEW'}}}}],
 ['reopened fence',{observation:{...gfPostO,fenceStillActive:false}}]
])test('A recovery holds: '+name,()=>{const r=reviewFullGreenfieldQ1Recovery({...gRecovery,...patch},now);assert.equal(r.status,'HOLD');assert.equal(r.rollbackAuthorized,false);});
const {oldDb,candidateDb,...baseRequest}=draftRequest;
const gRequest={...baseRequest,schemaVersion:3,mode:gfMode,confirm:'REVIEW_FULL_GREENFIELD_Q1_ONLY',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',retainAllR2:true,noLegacyIdentityTransfer:true,bindings:gfBindings,unusedMedia:'unused-new-media',bindingConfigDigest:h('a'),bundleDigest:h('b'),storageEvidenceHash:h('c')};
const gExpected={...gRequest,currentMain:p.coreSha};
test('approved A request review is not a legacy release request or authority',()=>{
 const r=reviewFullGreenfieldQ1Request(gRequest,gExpected);assert.equal(r.status,'REVIEW_FULL_GREENFIELD_REQUEST_ONLY',r.reason);assert.equal(r.releaseAuthorized,false);assert.equal(reviewFreshQ1Request(gRequest,gExpected).status,'HOLD');
});
for(const patch of [{mediaBindingPolicy:'ALL_NEW'},{retainAllR2:false},{confirm:'RELEASE_PRODUCTION'},{bindingConfigDigest:h('d')},{bundleDigest:h('d')},{unusedMedia:gfBindings['legacy-media']},{bindings:{...gfBindings,'candidate-staff-documents':gfBindings['staff-documents']}},{bootstrapIssue:124},{extra:true}])test('A request holds on '+JSON.stringify(patch),()=>assert.equal(reviewFullGreenfieldQ1Request({...gRequest,...patch},gExpected).status,'HOLD'));
