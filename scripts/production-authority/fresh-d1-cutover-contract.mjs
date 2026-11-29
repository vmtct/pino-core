// PAP-1017 / PLT-RELEASE: pure preflight consistency check. No provider calls, no authority.
const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const bucket = /^[a-z0-9][a-z0-9-]{1,62}$/;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (a,b) => typeof a === 'string' && a === b;
const valid = (re,v) => typeof v === 'string' && re.test(v);
const distinct = arr => new Set(arr).size === arr.length;

// Both inputs must originate from independently verified, trusted evidence producers.
// This function only compares identifiers, never verifies provenance or authorizes release.
export function checkFreshD1Cutover(plan, observed) {
  const reasons = [];
  const require = (ok,reason) => { if (!ok) reasons.push(reason); };
  if (!object(plan) || !object(observed)) return {status:'FAIL', reasons:['INVALID_INPUT'], releaseAuthorized:false};
  const p=plan, o=observed;
  require(p.mode==='FRESH_D1_PREFLIGHT' && o.mode===p.mode,'MODE_MISMATCH');
  require(valid(sha,p.coreSha) && exact(o.coreSha,p.coreSha) && exact(o.currentMain,p.coreSha),'SOURCE_DRIFT');
  require(valid(digest,p.schemaDigest) && exact(o.schemaDigest,p.schemaDigest),'SCHEMA_DRIFT');
  require([p.oldDb,p.candidateDb,p.stagingDb].every(x=>valid(uuid,x)) &&
    distinct([p.oldDb,p.candidateDb,p.stagingDb]),'DATABASE_ISOLATION');
  require(exact(o.liveDb,p.oldDb) && exact(o.candidateDb,p.candidateDb) &&
    exact(o.stagingDb,p.stagingDb),'DATABASE_READBACK_MISMATCH');
  require(exact(o.registryTarget,p.candidateDb),'REGISTRY_TARGET_MISMATCH');
  require(valid(uuid,p.oldVersion) && valid(uuid,p.oldDeployment) &&
    exact(o.activeVersion,p.oldVersion) && exact(o.activeDeployment,p.oldDeployment) &&
    o.activeTraffic===100,'BASELINE_DRIFT');
  require(valid(bucket,p.memberMedia) && valid(bucket,p.stagingMemberMedia) &&
    valid(bucket,p.legacyMedia) && valid(bucket,p.staffDocuments) &&
    distinct([p.memberMedia,p.stagingMemberMedia,p.legacyMedia,p.staffDocuments]),'BUCKET_ISOLATION');
  require(exact(o.memberMedia,p.memberMedia) && o.memberMediaPublic===false &&
    o.memberMediaCustomDomains===0,'MEMBER_MEDIA_READBACK_MISMATCH');
  require(exact(o.uploadBindings?.DB,p.candidateDb) &&
    exact(o.uploadBindings?.MEMBER_MEDIA,p.memberMedia) &&
    exact(o.uploadBindings?.MEDIA,p.legacyMedia) &&
    exact(o.uploadBindings?.STAFF_DOCUMENTS,p.staffDocuments),'UPLOAD_BINDING_MISMATCH');
  require(valid(uuid,o.uploadVersion) && o.uploadVersion!==p.oldVersion &&
    o.uploadTraffic===0,'UPLOAD_NOT_ISOLATED');
  require(o.workersDev===false && o.previewUrls===false && o.coreCustomDomains===0,'PERIMETER_DRIFT');
  require(Number.isSafeInteger(p.migrationCount) && p.migrationCount>0 &&
    o.migrationCount===p.migrationCount && o.foreignKeyViolations===0,'SCHEMA_INTEGRITY');
  for (const name of ['schema','loginContinuity','negativeAcl','otp','recovery','bindingPerimeter']) {
    const e=o.evidence?.[name], h=p.evidenceHashes?.[name];
    require(object(e) && valid(digest,h) && exact(e.hash,h) &&
      exact(e.coreSha,p.coreSha) && exact(e.candidateDb,p.candidateDb) &&
      e.status==='PASS', 'EVIDENCE_MISSING_OR_STALE:'+name);
  }
  return {status:reasons.length?'FAIL':'PASS_PREFLIGHT_CONSISTENCY_ONLY',reasons,releaseAuthorized:false};
}
