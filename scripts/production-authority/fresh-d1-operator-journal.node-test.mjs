import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewQ1Journal,q1JournalReceiptDigest} from './fresh-d1-operator-journal.mjs';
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
