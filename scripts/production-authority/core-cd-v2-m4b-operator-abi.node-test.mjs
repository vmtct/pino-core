import assert from 'node:assert/strict';
import test from 'node:test';
import {m4BootstrapScope} from './core-cd-v2-m4-bootstrap.mjs';
import {hashCanonical,hashBytes} from './core-cd-v2-canonical.mjs';
import {prepareOperatorAbiStep,reviewOperatorAbiReadback} from './core-cd-v2-m4b-operator-abi.mjs';
const now='2026-12-12T09:00:30.000Z',scope=m4BootstrapScope();
const manifest={kind:'PINO_CDV2_OPERATOR_ABI_V1',operationId:'11111111-1111-4111-8111-111111111111',sourceSha:'a'.repeat(40),scopeSha256:hashCanonical(scope),target:{accountId:scope.accountId,workerId:'b'.repeat(32),workerName:scope.name,d1Id:'22222222-2222-4222-8222-222222222222',d1Name:scope.name,r2Name:scope.name,r2Jurisdiction:'default'},bootstrapReceiptSha256:'c'.repeat(64),decisionSha256:'d'.repeat(64),issuedAt:'2026-12-12T09:00:00.000Z',expiresAt:'2026-12-12T09:59:00.000Z'};
const mk=(versions=[],serving=null)=>({target:structuredClone(manifest.target),observedAt:now,complete:true,perimeter:{workersDev:false,previews:false,routeCount:0,domainCount:0,scheduleCount:0},versions,serving,readbackSha256:'e'.repeat(64)});
const id=n=>String(n).repeat(8)+'-3333-4333-8333-333333333333';
const p=(phase,observation,m=manifest,t=now)=>prepareOperatorAbiStep({manifest:m,phase,observation,now:t});
const row=(plan,n,prior=null)=>({id:id(n),tag:plan.body.annotations['workers/tag'],moduleSha256:hashBytes(Buffer.from(plan.body.modules[0].content_base64,'base64')),bindings:plan.body.bindings.map(b=>b.type==='inherit'?structuredClone(prior.bindings.find(x=>x.name===b.name)):structuredClone(b))});
const o0=mk(),pre=p('predecessor',o0),v1=row(pre,1),s={versionId:v1.id,percentage:100},o1=mk([v1],s),dis=p('distractor',o1),v2=row(dis,2),o2=mk([v1,v2],s),can=p('candidate',o2),v3=row(can,3,v1),o3=mk([v1,v2,v3],s);
const rb=(phase,before,after,plan)=>reviewOperatorAbiReadback({manifest,phase,before,after,intentSha256:plan.intentSha256,now});
test('only disposable predecessor may receive traffic; no effect authority',()=>{
 assert.equal(pre.intent.request.query.deploy,true);assert.equal(dis.intent.request.query.deploy,false);assert.equal(can.intent.request.query.deploy,false);
 for(const x of [pre,dis,can]){assert.equal(x.status,'OPERATOR_ABI_REVIEW_ONLY');assert.equal(x.effectAuthorized,false);assert.equal(x.sendable,false);assert.equal(x.intent.attemptBudget,1);}
});
test('candidate inherits exact predecessor UUID, not latest',()=>{
 assert.deepEqual(can.body.bindings[2],{name:'PROBE_MARKER',type:'inherit',version_id:v1.id});
 assert.notEqual(v1.bindings[2].text,v2.bindings[2].text);assert.equal(v3.bindings[2].text,v1.bindings[2].text);
});
test('all three readback shapes accept without granting proof or cleanup',()=>{
 for(const [phase,before,after,plan] of [['predecessor',o0,o1,pre],['distractor',o1,o2,dis],['candidate',o2,o3,can]]){
 const r=rb(phase,before,after,plan);assert.equal(r.status,'OPERATOR_ABI_READBACK_REVIEW_ONLY');assert.equal(r.nativeProofVerified,false);assert.equal(r.independentCleanupVerified,false);}
});
test('reject shared resource aliases',()=>{for(const [k,v] of [['workerName','pino-core'],['accountId','c'.repeat(32)],['d1Id','a1eb92f1-66b8-4f03-a01b-73dfec1480f4'],['r2Name','pino-media']]){const m=structuredClone(manifest);m.target[k]=v;assert.equal(p('predecessor',o0,m).status,'HOLD');}});
test('reject public perimeter or cron',()=>{for(const k of Object.keys(o0.perimeter)){const o=structuredClone(o0);o.perimeter[k]=typeof o.perimeter[k]==='boolean'?true:1;assert.equal(p('predecessor',o).status,'HOLD');}});
test('reject stale/incomplete inventory or expired authority',()=>{const o=structuredClone(o0);o.observedAt='2026-12-12T08:55:00.000Z';assert.equal(p('predecessor',o).status,'HOLD');o.observedAt=now;o.complete=false;assert.equal(p('predecessor',o).status,'HOLD');assert.equal(p('predecessor',o0,manifest,'2026-12-12T10:00:00.000Z').status,'HOLD');});
test('reject duplicate operation or wrong phase',()=>{assert.equal(p('predecessor',o1).status,'HOLD');assert.equal(p('candidate',o1).status,'HOLD');assert.equal(p('candidate',mk([v1,v1],s)).status,'HOLD');assert.equal(p('promote',o2).status,'HOLD');});
test('reject distractor serving or partial traffic',()=>{assert.equal(p('candidate',mk([v1,v2],{versionId:v2.id,percentage:100})).status,'HOLD');assert.equal(p('candidate',mk([v1,v2],{versionId:v1.id,percentage:50})).status,'HOLD');});
test('reject latest marker or candidate promotion',()=>{const o=structuredClone(o3);o.versions[2].bindings[2].text=v2.bindings[2].text;assert.equal(rb('candidate',o2,o,can).status,'HOLD');const promoted=structuredClone(o3);promoted.serving.versionId=v3.id;assert.equal(rb('candidate',o2,promoted,can).status,'HOLD');});
test('reject module drift, unexpected binding, predecessor change',()=>{for(const mutate of [o=>o.versions[2].moduleSha256='0'.repeat(64),o=>o.versions[2].bindings.push({name:'EXTRA',type:'plain_text',text:'x'}),o=>{o.versions[0].id=id(4);o.serving.versionId=id(4)}]){const o=structuredClone(o3);mutate(o);assert.equal(rb('candidate',o2,o,can).status,'HOLD');}});
test('reject intent substitution',()=>{assert.equal(reviewOperatorAbiReadback({manifest,phase:'candidate',before:o2,after:o3,intentSha256:'0'.repeat(64),now}).status,'HOLD');});
