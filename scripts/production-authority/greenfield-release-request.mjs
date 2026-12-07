// PAP-1017: target-bound request contract for the future protected Option A operator.
// This validates request identity and scope only. It cannot authorize a write,
// attest provider evidence, or substitute for protected runtime gate checks.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
export const GREENFIELD_RELEASE_TITLE = '[GPT] Core greenfield production release';
export const GREENFIELD_BOOTSTRAP_TITLE = '[GPT] Core greenfield isolated bootstrap';
export const GREENFIELD_BOOTSTRAP_CONFIRM = 'BOOTSTRAP_GREENFIELD_CANDIDATE_ONLY';
export const GREENFIELD_RELEASE_WORKFLOW = '.github/workflows/core-greenfield-production-release.yml';
const REPO = 'vmtct/pino-core', REPO_ID = 1332939115;
export const LEGACY_GREENFIELD_CONFIRM='RELEASE_FULL_GREENFIELD_OPTION_A';
export const CLEAN_CUTOVER_CONFIRM='RELEASE_GREENFIELD_CLEAN_CUTOVER_OPTION_A';
const FIXED = Object.freeze({
  CONFIRM:LEGACY_GREENFIELD_CONFIRM,
  CANDIDATE_DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',
  OLD_DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',
  MEDIA:'pino-media',
  MEMBER_MEDIA:'pino-member-media-cutover-pap1017',
  STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',
  RETAIN_ALL_R2:'YES',
  LEGACY_IDENTITY_TRANSFER:'NO',
});
const sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const positive=/^[1-9][0-9]{0,15}$/;
const dynamic={
  CORE_SHA:sha,TEAM_SHA:sha,EVALUATOR_SHA:sha,
  PREDECESSOR_VERSION:uuid,PREDECESSOR_DEPLOYMENT:uuid,
  SOURCE_RUN_ID:positive,SOURCE_ARTIFACT_ID:positive,
  REVIEW_RUN_ID:positive,REVIEW_ARTIFACT_ID:positive,
  TEAM_CI_RUN_ID:positive,TEAM_BUILD_RUN_ID:positive,TEAM_STAGING_CD_RUN_ID:positive,EVALUATOR_AUTHORITY_RUN_ID:positive,EVALUATOR_AUTHORITY_ISSUE_NUMBER:positive,EVALUATOR_CI_RUN_ID:positive,
  TEAM_PREDECESSOR_VERSION:uuid,TEAM_PREDECESSOR_DEPLOYMENT:uuid,TEAM_STAGING_VERSION:uuid,TEAM_STAGING_DEPLOYMENT:uuid,EVALUATOR_VERSION:uuid,EVALUATOR_DEPLOYMENT:uuid,
  RELEASE_MANIFEST_SHA256:digest,
};
const cleanProofPatterns=Object.freeze({
  CANDIDATE_REHEARSAL_ISSUE_NUMBER:positive,CANDIDATE_REHEARSAL_RUN_ID:positive,CANDIDATE_REHEARSAL_ARTIFACT_ID:positive,
  CANDIDATE_REHEARSAL_ARCHIVE_SHA256:digest,CANDIDATE_REHEARSAL_PLAN_SHA256:digest,
  TARGET_SNAPSHOT_RUN_ID:positive,TARGET_SNAPSHOT_ARTIFACT_ID:positive,TARGET_SNAPSHOT_ARCHIVE_SHA256:digest,
});
const bootstrapFixed=Object.freeze({...FIXED,CONFIRM:GREENFIELD_BOOTSTRAP_CONFIRM,OPERATIONAL_EXCLUSIVITY_ASSURANCE:'FOUNDER'});
const bootstrapDynamic=Object.freeze({
  CORE_SHA:sha,PREDECESSOR_VERSION:uuid,PREDECESSOR_DEPLOYMENT:uuid,WINDOW_ID:uuid,
  SOURCE_RUN_ID:positive,SOURCE_ARTIFACT_ID:positive,REVIEW_RUN_ID:positive,REVIEW_ARTIFACT_ID:positive,
  BOOTSTRAP_PLAN_SHA256:digest,RECOVERY_EVIDENCE_SHA256:digest,
  RECOVERY_POINT_TIMESTAMP:/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
});
const valid=(re,v)=>typeof v==='string'&&re.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const normalize=b=>{
  check(typeof b==='string'&&b.length>0&&b.length<=8192,'BODY_INVALID');
  const value=b.replace(/\r\n/g,'\n');
  check(!value.includes('\r')&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),'BODY_INVALID');
  return value.endsWith('\n')?value.slice(0,-1):value;
};
function validateRequestFields(fields,{fixed,patterns,confirmations}){
  const expected=[...Object.keys(fixed),...Object.keys(patterns)];
  check(fields&&Object.keys(fields).length===expected.length&&expected.every(k=>Object.hasOwn(fields,k)),'REQUEST_FIELD_MISSING');
  for(const [key,value] of Object.entries(fixed))check(key==='CONFIRM'?confirmations.includes(fields[key]):fields[key]===value,'TARGET_SCOPE_MISMATCH:'+key);
  for(const [key,pattern] of Object.entries(patterns))check(valid(pattern,fields[key]),'REQUEST_VALUE_INVALID:'+key);
  for(const key of Object.keys(patterns).filter(k=>patterns[k]===positive))
    check(Number.isSafeInteger(Number(fields[key])),'REQUEST_ID_RANGE_INVALID:'+key);
  check(fields.SOURCE_RUN_ID!==fields.REVIEW_RUN_ID&&fields.SOURCE_ARTIFACT_ID!==fields.REVIEW_ARTIFACT_ID,'PRODUCER_CONSUMER_ALIAS');
  check(fields.PREDECESSOR_VERSION!==fields.PREDECESSOR_DEPLOYMENT,'PREDECESSOR_ID_ALIAS');
}
function parseRequest(title,body,{expectedTitle,fixed,patterns,confirmations,kind}){
  check(title===expectedTitle,'TITLE_INVALID');
  const normalized=normalize(body),rows=normalized.split('\n'),fields=Object.create(null);
  const expected=[...Object.keys(fixed),...Object.keys(patterns)];
  check(rows.length===expected.length,'REQUEST_FIELD_SET_INVALID');
  for(const row of rows){
    const m=/^([A-Z][A-Z0-9_]*): ([\x21-\x7e]+)$/.exec(row);
    check(m&&expected.includes(m[1])&&!Object.hasOwn(fields,m[1]),'REQUEST_FIELD_INVALID');
    fields[m[1]]=m[2];
  }
  validateRequestFields(fields,{fixed,patterns,confirmations});
  return {kind,status:'REQUEST_SHAPE_ONLY',fields:{...fields},bodySha256:hash(normalized),...noAuthority};
}

// Prepare a digest before the Founder issue exists. The approved digest is
// intentionally excluded from the fields hashed into the plan.
export function validateGreenfieldBootstrapPlanFields(fields){
  const {BOOTSTRAP_PLAN_SHA256: _planDigest,...patterns}=bootstrapDynamic;
  validateRequestFields(fields,{fixed:bootstrapFixed,patterns,confirmations:[GREENFIELD_BOOTSTRAP_CONFIRM]});
  check(new Set([fields.PREDECESSOR_VERSION,fields.PREDECESSOR_DEPLOYMENT,fields.WINDOW_ID]).size===3,'BOOTSTRAP_WINDOW_ID_ALIAS');
}
export function pinGreenfieldCandidateAcceptance(fields){
  check(fields?.CONFIRM===CLEAN_CUTOVER_CONFIRM,'CANDIDATE_ACCEPTANCE_MODE_INVALID');
  for(const [key,pattern] of Object.entries(cleanProofPatterns)){
    check(valid(pattern,fields[key])&&(pattern!==positive||Number.isSafeInteger(Number(fields[key]))),'CANDIDATE_ACCEPTANCE_PIN_INVALID:'+key);
  }
  const runs=['SOURCE_RUN_ID','REVIEW_RUN_ID','TEAM_CI_RUN_ID','TEAM_BUILD_RUN_ID','TEAM_STAGING_CD_RUN_ID','EVALUATOR_AUTHORITY_RUN_ID','EVALUATOR_CI_RUN_ID','CANDIDATE_REHEARSAL_RUN_ID','TARGET_SNAPSHOT_RUN_ID'].map(k=>fields[k]);
  const artifacts=['SOURCE_ARTIFACT_ID','REVIEW_ARTIFACT_ID','CANDIDATE_REHEARSAL_ARTIFACT_ID','TARGET_SNAPSHOT_ARTIFACT_ID'].map(k=>fields[k]);
  check(runs.every(v=>valid(positive,v)&&Number.isSafeInteger(Number(v)))&&new Set(runs).size===runs.length&&
    artifacts.every(v=>valid(positive,v)&&Number.isSafeInteger(Number(v)))&&new Set(artifacts).size===artifacts.length,'CANDIDATE_ACCEPTANCE_ID_ALIAS');
  return {rehearsal:{issueNumber:Number(fields.CANDIDATE_REHEARSAL_ISSUE_NUMBER),runId:Number(fields.CANDIDATE_REHEARSAL_RUN_ID),
    artifactId:Number(fields.CANDIDATE_REHEARSAL_ARTIFACT_ID),archiveSha256:fields.CANDIDATE_REHEARSAL_ARCHIVE_SHA256,planSha256:fields.CANDIDATE_REHEARSAL_PLAN_SHA256,fixtureGeneration:'retained-v2'},
    targetSnapshot:{runId:Number(fields.TARGET_SNAPSHOT_RUN_ID),artifactId:Number(fields.TARGET_SNAPSHOT_ARTIFACT_ID),
      archiveSha256:fields.TARGET_SNAPSHOT_ARCHIVE_SHA256,mode:'REVIEW_POST_REHEARSAL_V2_TARGET_ONLY'}};
}
export function parseGreenfieldReleaseRequest(title,body){
  const clean=normalize(body).split('\n').includes('CONFIRM: '+CLEAN_CUTOVER_CONFIRM);
  const result=parseRequest(title,body,{expectedTitle:GREENFIELD_RELEASE_TITLE,fixed:FIXED,patterns:clean?{...dynamic,...cleanProofPatterns}:dynamic,
    confirmations:[clean?CLEAN_CUTOVER_CONFIRM:LEGACY_GREENFIELD_CONFIRM],kind:'PINO_GREENFIELD_REQUEST_V1'});
  if(clean)pinGreenfieldCandidateAcceptance(result.fields);
  return result;
}

export function parseGreenfieldBootstrapRequest(title,body){
  return {...parseRequest(title,body,{expectedTitle:GREENFIELD_BOOTSTRAP_TITLE,fixed:bootstrapFixed,
    patterns:bootstrapDynamic,confirmations:[GREENFIELD_BOOTSTRAP_CONFIRM],kind:'PINO_GREENFIELD_BOOTSTRAP_REQUEST_V1'}),
    bootstrapAuthorized:false};
}

function reviewRequestContext({event,issue,repository,env,checkoutSha,currentMain,clean}={},parse,kind){
  try{
    check(repository?.id===REPO_ID&&repository?.full_name===REPO&&event?.repository?.id===REPO_ID&&event?.repository?.full_name===REPO,'REPOSITORY_DRIFT');
    check(event?.action==='opened'&&event?.sender?.login==='vmtct'&&event.sender.id===56582243&&event?.issue?.user?.login==='vmtct'&&event.issue.user.id===56582243&&issue?.user?.login==='vmtct'&&issue.user.id===56582243,'FOUNDER_EVENT_REQUIRED');
    check(Number.isSafeInteger(issue?.id)&&issue.id>0&&Number.isSafeInteger(issue?.number)&&issue.number>0&&event.issue.id===issue.id&&event.issue.number===issue.number&&event.issue.state==='open'&&issue.state==='open'&&!issue.pull_request&&!event.issue.pull_request,'ISSUE_IDENTITY_DRIFT');
    const initial=parse(event.issue.title,event.issue.body);
    const live=parse(issue.title,issue.body);
    check(event.issue.body===issue.body&&initial.bodySha256===live.bodySha256&&equal(initial.fields,live.fields),'AUTHORIZATION_BODY_DRIFT');
    const core=live.fields.CORE_SHA;
    check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===REPO&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===REPO+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_WORKFLOW_SHA===core&&env.GITHUB_SHA===core&&valid(positive,env.GITHUB_RUN_ID)&&env.GITHUB_RUN_ATTEMPT==='1','PROTECTED_CONTEXT_DRIFT');
    check(clean===true&&checkoutSha===core&&currentMain===core,'EXACT_MAIN_DRIFT');
    return {kind,status:'REQUEST_CONTEXT_REVIEW_ONLY',issueNumber:issue.number,issueId:issue.id,runId:env.GITHUB_RUN_ID,bodySha256:live.bodySha256,authorizationBodySha256:hash(issue.body),fields:live.fields,...noAuthority};
  }catch(e){return {kind,status:'HOLD',reason:typeof e?.message==='string'&&/^[A-Z0-9_:]+$/.test(e.message)?e.message:'CONTEXT_INVALID',...noAuthority};}
}

export function reviewGreenfieldReleaseRequestContext(input){
  return reviewRequestContext(input,parseGreenfieldReleaseRequest,'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1');
}

// Review the Founder event only. A protected bootstrap host must independently
// verify the plan, artifacts, recovery evidence and live target before a write.
export function reviewGreenfieldBootstrapRequestContext(input){
  return {...reviewRequestContext(input,parseGreenfieldBootstrapRequest,'PINO_GREENFIELD_BOOTSTRAP_CONTEXT_REVIEW_V1'),
    bootstrapAuthorized:false};
}
