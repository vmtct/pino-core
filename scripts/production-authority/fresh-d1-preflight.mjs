// PAP-1017 / PAP-184 GOV. Pure evidence consistency validation; never authorizes deployment.
// Source must come from an independently trusted producer. This helper does not attest it.
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const filename = /^[A-Za-z0-9][A-Za-z0-9._-]*\.sql$/;
const valid = (re,v) => typeof v === 'string' && re.test(v);
const eq = (a,b) => JSON.stringify(a) === JSON.stringify(b);

export function verifyFreshSchema(source, expected, observed) {
  const reasons=[];
  if(!record(source) || !record(expected) || !record(observed)){
    return {status:'FAIL',reasons:['INVALID_INPUT'],releaseAuthorized:false};
  }
  const names=source.names;
  const validNames=Array.isArray(names) && names.length>0 &&
    names.every(n=>valid(filename,n)) && new Set(names).size===names.length &&
    eq([...names].sort(),names);
  if(!valid(sha,source.sha) || !valid(digest,source.digest) || !validNames) reasons.push('INVALID_SOURCE_MANIFEST');
  if(!valid(uuid,expected.candidateDbId) || !valid(uuid,expected.liveDbId) || expected.candidateDbId===expected.liveDbId) reasons.push('INVALID_ISOLATION');
  if(observed.candidateDbId!==expected.candidateDbId || observed.liveDbId!==expected.liveDbId) reasons.push('BINDING_DRIFT');
  if(source.sha!==expected.sha || source.digest!==expected.digest) reasons.push('SOURCE_DRIFT');
  if(!validNames || !Array.isArray(observed.ledger) || !observed.ledger.every(n=>valid(filename,n)) || !eq([...observed.ledger].sort(),names)) reasons.push('LEDGER_MISMATCH');
  if(observed.foreignKeyViolations!==0) reasons.push('FK_VIOLATIONS_OR_MISSING');
  for(const table of ['access_users','access_staff_password_credentials','parent_users','persons','workforce_staff_members','centers','access_roles','access_role_assignments','student_profiles','subscriptions','running_classes']) {
    if(observed.counts?.[table]!==0) reasons.push('NOT_BLANK:'+table);
  }
  return {status:reasons.length?'FAIL':'PASS_SCHEMA_ONLY',reasons,sha:source.sha,digest:source.digest,migrations:validNames?names.length:0,releaseAuthorized:false};
}
