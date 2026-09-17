import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMergeReadiness } from './lib/merge-governance.mjs';

const green={
  candidateSha:'abc',targetMainSha:'main',mergeBaseSha:'base',expectedHeadSha:'abc',
  ci:{runId:1058,headSha:'abc',conclusion:'success'},
  audit:{fingerprint:'audit-fp',contextTrusted:true,verdict:'PASS',p0:0,p1:0,candidateSha:'abc',mainSha:'main',mergeBaseSha:'base',staleReasons:[]},
  pr:{number:499,headSha:'abc',baseSha:'main',mergeable:true},
  freshness:{clean:true,candidateSha:'abc',targetMainSha:'main',mergeBaseSha:'base'}
};

test('complete attributable evidence yields MERGE_READY',()=>{const r=evaluateMergeReadiness(green);assert.equal(r.state,'MERGE_READY');assert.equal(r.mergeAllowed,true);assert.deepEqual(r.reasons,[]);});
test('unbound boolean assertions fail closed',()=>{const r=evaluateMergeReadiness({candidateSha:'abc',targetMainSha:'main',expectedHeadSha:'abc',exactHeadCiGreen:true,auditVerdict:'PASS',p0:0,p1:0,freshnessClean:true,prMergeable:true});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('MERGE_BASE_SHA_MISSING'));assert.ok(r.reasons.includes('CI_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('AUDIT_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('PR_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('FRESHNESS_NOT_CLEAN'));});
test('P1 findings block merge readiness exactly like P0',()=>{const p1=evaluateMergeReadiness({...green,audit:{...green.audit,p1:1}});assert.equal(p1.mergeAllowed,false);assert.equal(p1.state,'DEV_HANDOFF_READY');assert.deepEqual(p1.reasons,['P1_BLOCKING']);const p0=evaluateMergeReadiness({...green,audit:{...green.audit,p0:1}});assert.equal(p0.mergeAllowed,false);assert.ok(p0.reasons.includes('P0_BLOCKING'));});
test('missing or malformed audit counts fail closed',()=>{const a={...green.audit};delete a.p0;a.p1='0';const r=evaluateMergeReadiness({...green,audit:a});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('P0_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('P1_EVIDENCE_MISSING_OR_INVALID'));});
test('candidate binding mismatch blocks CI audit PR and freshness evidence',()=>{const r=evaluateMergeReadiness({...green,ci:{...green.ci,headSha:'moved'},audit:{...green.audit,candidateSha:'moved'},pr:{...green.pr,headSha:'moved'},freshness:{...green.freshness,candidateSha:'moved'}});assert.equal(r.mergeAllowed,false);for(const reason of ['CI_CANDIDATE_BINDING_MISMATCH','AUDIT_CANDIDATE_BINDING_MISMATCH','PR_HEAD_BINDING_MISMATCH','FRESHNESS_CANDIDATE_BINDING_MISMATCH']) assert.ok(r.reasons.includes(reason));});
test('main and merge-base binding mismatch fails closed',()=>{const r=evaluateMergeReadiness({...green,audit:{...green.audit,mainSha:'old',mergeBaseSha:'oldbase'},pr:{...green.pr,baseSha:'old'},freshness:{...green.freshness,targetMainSha:'old',mergeBaseSha:'oldbase'}});assert.equal(r.mergeAllowed,false);for(const reason of ['AUDIT_MAIN_BINDING_MISMATCH','AUDIT_MERGE_BASE_BINDING_MISMATCH','PR_BASE_BINDING_MISMATCH','FRESHNESS_MAIN_BINDING_MISMATCH','FRESHNESS_MERGE_BASE_BINDING_MISMATCH']) assert.ok(r.reasons.includes(reason));});
test('untrusted or stale audit fails closed',()=>{const r=evaluateMergeReadiness({...green,audit:{...green.audit,contextTrusted:false,staleReasons:['MAIN_MOVED']}});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('AUDIT_CONTEXT_NOT_TRUSTED'));assert.ok(r.reasons.includes('AUDIT_STALE'));});
test('expected-head mismatch and nonmergeable PR block readiness',()=>{const r=evaluateMergeReadiness({...green,expectedHeadSha:'moved',pr:{...green.pr,mergeable:false}});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('EXPECTED_HEAD_SHA_MISMATCH'));assert.ok(r.reasons.includes('PR_NOT_MERGEABLE'));});


test('projection exposes one Production-owned gate summary',()=>{
  const r=evaluateMergeReadiness(green);
  assert.equal(r.schemaVersion,'PLT_MERGE_READINESS_V1');
  assert.equal(r.decisionAuthority,'PRODUCTION');
  assert.equal(r.evaluator,'PLT-MERGE');
  assert.deepEqual(r.candidate,{candidateSha:'abc',targetMainSha:'main',mergeBaseSha:'base',expectedHeadSha:'abc'});
  assert.deepEqual(Object.fromEntries(Object.entries(r.gates).map(([gate,value])=>[gate,value.status])),{
    identity:'PASS',ci:'PASS',audit:'PASS',pr:'PASS',freshness:'PASS'
  });
  assert.deepEqual(r.blockers,[]);
});

test('projection maps blockers to their owning gate without re-judging evidence',()=>{
  const r=evaluateMergeReadiness({...green,expectedHeadSha:'moved',audit:{...green.audit,p1:2}});
  assert.equal(r.state,'DEV_HANDOFF_READY');
  assert.deepEqual(r.gates.identity,{status:'BLOCKED',blockers:['EXPECTED_HEAD_SHA_MISMATCH']});
  assert.deepEqual(r.gates.audit,{status:'BLOCKED',blockers:['P1_BLOCKING']});
  assert.deepEqual(r.blockers,[
    {code:'EXPECTED_HEAD_SHA_MISMATCH',gate:'identity'},
    {code:'P1_BLOCKING',gate:'audit'}
  ]);
});
