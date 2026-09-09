import { createHash } from 'node:crypto';
import { passKindsForRisk } from './independent-pre-main-audit.mjs';

function nonEmpty(value){ return typeof value === 'string' && value.trim().length > 0; }
function same(a,b){ return nonEmpty(a) && a === b; }

export function materializeCanonicalAuditEvidence(reportBytes){
  const raw = typeof reportBytes === 'string' ? Buffer.from(reportBytes, 'utf8') : reportBytes instanceof Uint8Array ? Buffer.from(reportBytes) : null;
  if(!raw || raw.length===0) throw new Error('Canonical audit report bytes are missing or invalid');
  let report;
  try { report=JSON.parse(raw.toString('utf8')); } catch { throw new Error('Canonical audit report is not valid JSON'); }
  if(!report || Array.isArray(report) || typeof report!=='object') throw new Error('Canonical audit report must be an object');
  const passes=Array.isArray(report.passResults)?report.passResults:null;
  if(!passes) throw new Error('Canonical audit report passResults are missing');
  let required;
  try { required=passKindsForRisk(report.risk); } catch { throw new Error('Canonical audit report risk is invalid'); }
  const observed=passes.map((result)=>String(result?.passKind??''));
  const discoveryClosed=required.length>0 && observed.length===required.length && new Set(observed).size===observed.length && required.every((kind)=>observed.includes(kind));
  const everyRequiredPassPassed=discoveryClosed && passes.every((result)=>result?.verdict==='PASS');
  const p0=passes.reduce((sum,result)=>sum+Number(result?.p0??0),0);
  const p1=passes.reduce((sum,result)=>sum+Number(result?.p1??0),0);
  const expectedVerification=report.auditState==='COMPLETED' && report.auditContextTrusted===true && report.verdict==='PASS' && everyRequiredPassPassed && p0===0 && p1===0;
  if(report.candidate_sha!==report.candidateSha) throw new Error('Canonical audit candidate_sha does not match candidateSha');
  if(!nonEmpty(report.discovery_round_id)) throw new Error('Canonical audit discovery_round_id is missing');
  if(report.discovery_closed!==discoveryClosed) throw new Error('Canonical audit discovery_closed does not match required terminal pass set');
  if(report.P0_open!==p0 || report.P1_open!==p1) throw new Error('Canonical audit open counts do not match pass results');
  if(report.verification_pass!==expectedVerification) throw new Error('Canonical audit verification_pass does not match derived verification result');
  const trust=report.orchestratorTrust;
  const tamper=report.tamperProof;
  const ci=report.exactHeadCi;
  if(trust?.pinnedToAuthority!==true || trust?.runnerCleanAfter!==true) throw new Error('Canonical audit authority trust proof is incomplete');
  if(!tamper || ['authorityUntampered','evidenceUntampered','reviewerInstructionsUntampered','reviewerWorkspaceCleanAfter','targetCleanAfter'].some((key)=>tamper[key]!==true)) throw new Error('Canonical audit tamper proof is incomplete');
  if(ci?.start?.ok!==true || ci?.after?.ok!==true) throw new Error('Canonical audit exact-head CI proof is incomplete');
  const digest=createHash('sha256').update(raw).digest('hex');
  return {
    fingerprint:digest,
    contextTrusted:report.auditContextTrusted===true,
    verdict:report.verdict,
    p0,p1,
    candidateSha:report.candidateSha,
    mainSha:report.mainSha,
    mergeBaseSha:report.mergeBaseSha,
    staleReasons:report.drift?.staleReasons,
    attestation:{
      candidate_sha:report.candidate_sha,
      discovery_round_id:report.discovery_round_id,
      discovery_closed:report.discovery_closed,
      P0_open:report.P0_open,
      P1_open:report.P1_open,
      verification_pass:report.verification_pass,
      report_sha256:digest,
    },
  };
}

export function evaluateMergeReadiness(input){
  const reasons=[];
  const candidateSha=input?.candidateSha;
  const targetMainSha=input?.targetMainSha;
  const mergeBaseSha=input?.mergeBaseSha;
  const expectedHeadSha=input?.expectedHeadSha;
  const ci=input?.ci;
  let audit=null;
  if(input?.auditReportBytes!=null){
    try { audit=materializeCanonicalAuditEvidence(input.auditReportBytes); }
    catch { reasons.push('AUDIT_REPORT_MATERIALIZATION_FAILED'); }
  }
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

    const attestation=audit.attestation;
    if(!attestation || typeof attestation!=='object' || Array.isArray(attestation)) reasons.push('AUDIT_ATTESTATION_MISSING_OR_INVALID');
    else {
      if(!same(attestation.candidate_sha,candidateSha)) reasons.push('AUDIT_ATTESTATION_CANDIDATE_BINDING_MISMATCH');
      if(!nonEmpty(attestation.discovery_round_id)) reasons.push('DISCOVERY_ROUND_ID_MISSING');
      if(attestation.discovery_closed!==true) reasons.push('DISCOVERY_NOT_CLOSED');
      if(!Number.isInteger(attestation.P0_open)) reasons.push('ATTESTED_P0_EVIDENCE_MISSING_OR_INVALID');
      else { if(attestation.P0_open!==0) reasons.push('ATTESTED_P0_BLOCKING'); if(Number.isInteger(audit.p0) && attestation.P0_open!==audit.p0) reasons.push('AUDIT_ATTESTATION_P0_MISMATCH'); }
      if(!Number.isInteger(attestation.P1_open)) reasons.push('ATTESTED_P1_EVIDENCE_MISSING_OR_INVALID');
      else { if(attestation.P1_open!==0) reasons.push('ATTESTED_P1_BLOCKING'); if(Number.isInteger(audit.p1) && attestation.P1_open!==audit.p1) reasons.push('AUDIT_ATTESTATION_P1_MISMATCH'); }
      if(attestation.verification_pass!==true) reasons.push('AUDIT_VERIFICATION_NOT_PASS');
      if(!/^[0-9a-f]{64}$/.test(attestation.report_sha256??'')) reasons.push('AUDIT_REPORT_SHA256_MISSING_OR_INVALID');
    }
  }

  if(!pr || !Number.isInteger(pr.number)) reasons.push('PR_EVIDENCE_MISSING_OR_INVALID');
  else {
    if(pr.mergeable!==true) reasons.push('PR_NOT_MERGEABLE');
    if(!same(pr.headSha,candidateSha)) reasons.push('PR_HEAD_BINDING_MISMATCH');
    if(!same(pr.baseSha,targetMainSha)) reasons.push('PR_BASE_BINDING_MISMATCH');
    if(audit?.attestation && !same(audit.attestation.candidate_sha,pr.headSha)) reasons.push('AUDIT_ATTESTATION_PR_HEAD_BINDING_MISMATCH');
  }

  if(!freshness || freshness.clean!==true) reasons.push('FRESHNESS_NOT_CLEAN');
  else {
    if(!same(freshness.candidateSha,candidateSha)) reasons.push('FRESHNESS_CANDIDATE_BINDING_MISMATCH');
    if(!same(freshness.targetMainSha,targetMainSha)) reasons.push('FRESHNESS_MAIN_BINDING_MISMATCH');
    if(!same(freshness.mergeBaseSha,mergeBaseSha)) reasons.push('FRESHNESS_MERGE_BASE_BINDING_MISMATCH');
  }

  return {state:reasons.length?'DEV_HANDOFF_READY':'MERGE_READY',mergeAllowed:reasons.length===0,reasons};
}
