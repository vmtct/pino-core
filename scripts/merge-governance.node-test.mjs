import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMergeReadiness } from './lib/merge-governance.mjs';

const green={
  candidateSha:'abc',targetMainSha:'main',mergeBaseSha:'base',expectedHeadSha:'abc',
  ci:{runId:1058,headSha:'abc',conclusion:'success'},
  audit:{fingerprint:'audit-fp',contextTrusted:true,verdict:'PASS',p0:0,p1:0,candidateSha:'abc',mainSha:'main',mergeBaseSha:'base',staleReasons:[],attestation:{candidate_sha:'abc',discovery_round_id:'round-20260909-1',discovery_closed:true,P0_open:0,P1_open:0,verification_pass:true,report_sha256:'a'.repeat(64)}},
  pr:{number:499,headSha:'abc',baseSha:'main',mergeable:true},
  freshness:{clean:true,candidateSha:'abc',targetMainSha:'main',mergeBaseSha:'base'}
};

test('complete attributable evidence yields MERGE_READY',()=>{const r=evaluateMergeReadiness(green);assert.equal(r.state,'MERGE_READY');assert.equal(r.mergeAllowed,true);assert.deepEqual(r.reasons,[]);});
test('unbound boolean assertions fail closed',()=>{const r=evaluateMergeReadiness({candidateSha:'abc',targetMainSha:'main',expectedHeadSha:'abc',exactHeadCiGreen:true,auditVerdict:'PASS',p0:0,p1:0,freshnessClean:true,prMergeable:true});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('MERGE_BASE_SHA_MISSING'));assert.ok(r.reasons.includes('CI_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('AUDIT_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('PR_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('FRESHNESS_NOT_CLEAN'));});
test('P1 findings block merge readiness exactly like P0',()=>{const p1=evaluateMergeReadiness({...green,audit:{...green.audit,p1:1,attestation:{...green.audit.attestation,P1_open:1}}});assert.equal(p1.mergeAllowed,false);assert.equal(p1.state,'DEV_HANDOFF_READY');assert.ok(p1.reasons.includes('P1_BLOCKING'));assert.ok(p1.reasons.includes('ATTESTED_P1_BLOCKING'));const p0=evaluateMergeReadiness({...green,audit:{...green.audit,p0:1,attestation:{...green.audit.attestation,P0_open:1}}});assert.equal(p0.mergeAllowed,false);assert.ok(p0.reasons.includes('P0_BLOCKING'));assert.ok(p0.reasons.includes('ATTESTED_P0_BLOCKING'));});
test('missing or malformed audit counts fail closed',()=>{const a={...green.audit};delete a.p0;a.p1='0';const r=evaluateMergeReadiness({...green,audit:a});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('P0_EVIDENCE_MISSING_OR_INVALID'));assert.ok(r.reasons.includes('P1_EVIDENCE_MISSING_OR_INVALID'));});
test('candidate binding mismatch blocks CI audit PR and freshness evidence',()=>{const r=evaluateMergeReadiness({...green,ci:{...green.ci,headSha:'moved'},audit:{...green.audit,candidateSha:'moved'},pr:{...green.pr,headSha:'moved'},freshness:{...green.freshness,candidateSha:'moved'}});assert.equal(r.mergeAllowed,false);for(const reason of ['CI_CANDIDATE_BINDING_MISMATCH','AUDIT_CANDIDATE_BINDING_MISMATCH','PR_HEAD_BINDING_MISMATCH','FRESHNESS_CANDIDATE_BINDING_MISMATCH']) assert.ok(r.reasons.includes(reason));});
test('main and merge-base binding mismatch fails closed',()=>{const r=evaluateMergeReadiness({...green,audit:{...green.audit,mainSha:'old',mergeBaseSha:'oldbase'},pr:{...green.pr,baseSha:'old'},freshness:{...green.freshness,targetMainSha:'old',mergeBaseSha:'oldbase'}});assert.equal(r.mergeAllowed,false);for(const reason of ['AUDIT_MAIN_BINDING_MISMATCH','AUDIT_MERGE_BASE_BINDING_MISMATCH','PR_BASE_BINDING_MISMATCH','FRESHNESS_MAIN_BINDING_MISMATCH','FRESHNESS_MERGE_BASE_BINDING_MISMATCH']) assert.ok(r.reasons.includes(reason));});
test('untrusted or stale audit fails closed',()=>{const r=evaluateMergeReadiness({...green,audit:{...green.audit,contextTrusted:false,staleReasons:['MAIN_MOVED']}});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('AUDIT_CONTEXT_NOT_TRUSTED'));assert.ok(r.reasons.includes('AUDIT_STALE'));});
test('expected-head mismatch and nonmergeable PR block readiness',()=>{const r=evaluateMergeReadiness({...green,expectedHeadSha:'moved',pr:{...green.pr,mergeable:false}});assert.equal(r.mergeAllowed,false);assert.ok(r.reasons.includes('EXPECTED_HEAD_SHA_MISMATCH'));assert.ok(r.reasons.includes('PR_NOT_MERGEABLE'));});


test('legacy audit PASS without canonical discovery attestation is not merge authority',()=>{
  const audit={...green.audit}; delete audit.attestation;
  const r=evaluateMergeReadiness({...green,audit});
  assert.equal(r.mergeAllowed,false);
  assert.ok(r.reasons.includes('AUDIT_ATTESTATION_MISSING_OR_INVALID'));
});

test('all canonical discovery attestation fields fail closed when missing or false',()=>{
  const cases=[
    [{...green.audit.attestation,discovery_round_id:''},'DISCOVERY_ROUND_ID_MISSING'],
    [{...green.audit.attestation,discovery_closed:false},'DISCOVERY_NOT_CLOSED'],
    [{...green.audit.attestation,P0_open:1},'ATTESTED_P0_BLOCKING'],
    [{...green.audit.attestation,P1_open:1},'ATTESTED_P1_BLOCKING'],
    [{...green.audit.attestation,verification_pass:false},'AUDIT_VERIFICATION_NOT_PASS'],
    [{...green.audit.attestation,report_sha256:''},'AUDIT_REPORT_SHA256_MISSING_OR_INVALID'],
  ];
  for(const [attestation,reason] of cases){
    const r=evaluateMergeReadiness({...green,audit:{...green.audit,attestation}});
    assert.equal(r.mergeAllowed,false,reason);
    assert.ok(r.reasons.includes(reason),reason);
  }
});

test('attested open counts must be integers and agree with canonical audit counts',()=>{
  const malformed=evaluateMergeReadiness({...green,audit:{...green.audit,attestation:{...green.audit.attestation,P0_open:'0',P1_open:null}}});
  assert.equal(malformed.mergeAllowed,false);
  assert.ok(malformed.reasons.includes('ATTESTED_P0_EVIDENCE_MISSING_OR_INVALID'));
  assert.ok(malformed.reasons.includes('ATTESTED_P1_EVIDENCE_MISSING_OR_INVALID'));
  const mismatch=evaluateMergeReadiness({...green,audit:{...green.audit,p0:1,p1:1,attestation:{...green.audit.attestation,P0_open:0,P1_open:0}}});
  assert.equal(mismatch.mergeAllowed,false);
  assert.ok(mismatch.reasons.includes('AUDIT_ATTESTATION_P0_MISMATCH'));
  assert.ok(mismatch.reasons.includes('AUDIT_ATTESTATION_P1_MISMATCH'));
});



test('live PR head evidence must equal the attested candidate',()=>{
  const r=evaluateMergeReadiness({...green,pr:{...green.pr,headSha:'live-moved'}});
  assert.equal(r.mergeAllowed,false);
  assert.ok(r.reasons.includes('PR_HEAD_BINDING_MISMATCH'));
  assert.ok(r.reasons.includes('AUDIT_ATTESTATION_PR_HEAD_BINDING_MISMATCH'));
});

test('one-byte candidate/head change invalidates prior attestation even when all other evidence is refreshed',()=>{
  const moved='abd';
  const r=evaluateMergeReadiness({
    ...green,candidateSha:moved,expectedHeadSha:moved,
    ci:{...green.ci,headSha:moved},
    audit:{...green.audit,candidateSha:moved,attestation:{...green.audit.attestation,candidate_sha:'abc'}},
    pr:{...green.pr,headSha:moved},
    freshness:{...green.freshness,candidateSha:moved},
  });
  assert.equal(r.mergeAllowed,false);
  assert.ok(r.reasons.includes('AUDIT_ATTESTATION_CANDIDATE_BINDING_MISMATCH'));
});
