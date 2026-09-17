function nonEmpty(value){ return typeof value === 'string' && value.trim().length > 0; }
function same(a,b){ return nonEmpty(a) && a === b; }

const GATE_REASON_CODES=Object.freeze({
  identity:Object.freeze([
    'CANDIDATE_SHA_MISSING','TARGET_MAIN_SHA_MISSING','MERGE_BASE_SHA_MISSING','EXPECTED_HEAD_SHA_MISMATCH'
  ]),
  ci:Object.freeze([
    'CI_EVIDENCE_MISSING_OR_INVALID','EXACT_HEAD_CI_NOT_GREEN','CI_CANDIDATE_BINDING_MISMATCH'
  ]),
  audit:Object.freeze([
    'AUDIT_EVIDENCE_MISSING_OR_INVALID','AUDIT_CONTEXT_NOT_TRUSTED','PRE_MAIN_AUDIT_NOT_PASS',
    'P0_EVIDENCE_MISSING_OR_INVALID','P0_BLOCKING','P1_EVIDENCE_MISSING_OR_INVALID','P1_BLOCKING',
    'AUDIT_CANDIDATE_BINDING_MISMATCH','AUDIT_MAIN_BINDING_MISMATCH',
    'AUDIT_MERGE_BASE_BINDING_MISMATCH','AUDIT_STALENESS_EVIDENCE_MISSING','AUDIT_STALE'
  ]),
  pr:Object.freeze([
    'PR_EVIDENCE_MISSING_OR_INVALID','PR_NOT_MERGEABLE','PR_HEAD_BINDING_MISMATCH','PR_BASE_BINDING_MISMATCH'
  ]),
  freshness:Object.freeze([
    'FRESHNESS_NOT_CLEAN','FRESHNESS_CANDIDATE_BINDING_MISMATCH',
    'FRESHNESS_MAIN_BINDING_MISMATCH','FRESHNESS_MERGE_BASE_BINDING_MISMATCH'
  ])
});
function gateForReason(code){
  for(const [gate,codes] of Object.entries(GATE_REASON_CODES)) if(codes.includes(code)) return gate;
  return 'unknown';
}

function gateProjection(gate,reasons){
  const blockers=reasons.filter((code)=>GATE_REASON_CODES[gate].includes(code));
  return {status:blockers.length===0?'PASS':'BLOCKED',blockers};
}

function canonicalSha(value){ return nonEmpty(value)?value:null; }

export function evaluateMergeReadiness(input){
  const reasons=[];
  const candidateSha=input?.candidateSha;
  const targetMainSha=input?.targetMainSha;
  const mergeBaseSha=input?.mergeBaseSha;
  const expectedHeadSha=input?.expectedHeadSha;
  const ci=input?.ci;
  const audit=input?.audit;
  const pr=input?.pr;
  const freshness=input?.freshness;

  if(!nonEmpty(candidateSha)) reasons.push('CANDIDATE_SHA_MISSING');
  if(!nonEmpty(targetMainSha)) reasons.push('TARGET_MAIN_SHA_MISSING');
  if(!nonEmpty(mergeBaseSha)) reasons.push('MERGE_BASE_SHA_MISSING');
  if(!same(expectedHeadSha,candidateSha)) reasons.push('EXPECTED_HEAD_SHA_MISMATCH');
  if(!ci || !Number.isInteger(ci.runId)) reasons.push('CI_EVIDENCE_MISSING_OR_INVALID');
  else {
    if(ci.conclusion!=='success') reasons.push('EXACT_HEAD_CI_NOT_GREEN');
    if(!same(ci.headSha,candidateSha)) reasons.push('CI_CANDIDATE_BINDING_MISMATCH');
  }

  if(!audit || !nonEmpty(audit.fingerprint)) reasons.push('AUDIT_EVIDENCE_MISSING_OR_INVALID');
  else {
    if(audit.contextTrusted!==true) reasons.push('AUDIT_CONTEXT_NOT_TRUSTED');
    if(audit.verdict!=='PASS') reasons.push('PRE_MAIN_AUDIT_NOT_PASS');
    if(!Number.isInteger(audit.p0)) reasons.push('P0_EVIDENCE_MISSING_OR_INVALID');
    else if(audit.p0!==0) reasons.push('P0_BLOCKING');
    if(!Number.isInteger(audit.p1)) reasons.push('P1_EVIDENCE_MISSING_OR_INVALID');
    else if(audit.p1!==0) reasons.push('P1_BLOCKING');
    if(!same(audit.candidateSha,candidateSha)) reasons.push('AUDIT_CANDIDATE_BINDING_MISMATCH');
    if(!same(audit.mainSha,targetMainSha)) reasons.push('AUDIT_MAIN_BINDING_MISMATCH');
    if(!same(audit.mergeBaseSha,mergeBaseSha)) reasons.push('AUDIT_MERGE_BASE_BINDING_MISMATCH');
    if(!Array.isArray(audit.staleReasons)) reasons.push('AUDIT_STALENESS_EVIDENCE_MISSING');
    else if(audit.staleReasons.length>0) reasons.push('AUDIT_STALE');
  }

  if(!pr || !Number.isInteger(pr.number)) reasons.push('PR_EVIDENCE_MISSING_OR_INVALID');
  else {
    if(pr.mergeable!==true) reasons.push('PR_NOT_MERGEABLE');
    if(!same(pr.headSha,candidateSha)) reasons.push('PR_HEAD_BINDING_MISMATCH');
    if(!same(pr.baseSha,targetMainSha)) reasons.push('PR_BASE_BINDING_MISMATCH');
  }
  if(!freshness || freshness.clean!==true) reasons.push('FRESHNESS_NOT_CLEAN');
  else {
    if(!same(freshness.candidateSha,candidateSha)) reasons.push('FRESHNESS_CANDIDATE_BINDING_MISMATCH');
    if(!same(freshness.targetMainSha,targetMainSha)) reasons.push('FRESHNESS_MAIN_BINDING_MISMATCH');
    if(!same(freshness.mergeBaseSha,mergeBaseSha)) reasons.push('FRESHNESS_MERGE_BASE_BINDING_MISMATCH');
  }

  const mergeAllowed=reasons.length===0;
  const gates=Object.fromEntries(Object.keys(GATE_REASON_CODES).map((gate)=>[gate,gateProjection(gate,reasons)]));
  const blockers=reasons.map((code)=>({code,gate:gateForReason(code)}));

  return {
    schemaVersion:'PLT_MERGE_READINESS_V1',
    decisionAuthority:'PRODUCTION',
    evaluator:'PLT-MERGE',
    state:mergeAllowed?'MERGE_READY':'DEV_HANDOFF_READY',
    mergeAllowed,
    candidate:{
      candidateSha:canonicalSha(candidateSha),targetMainSha:canonicalSha(targetMainSha),
      mergeBaseSha:canonicalSha(mergeBaseSha),expectedHeadSha:canonicalSha(expectedHeadSha)
    },
    gates,
    blockers,
    reasons
  };
}
