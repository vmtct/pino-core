import fs from 'node:fs';

const SHA=/^[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const POSITIVE=/^[1-9][0-9]*$/;

export const CORE_PRODUCTION_RELEASE_TITLE='[GPT] Core production release';

function fail(code,detail=''){const e=new Error(detail||code);e.code=code;throw e}

function normalizeBundle(bundle){
  const value=typeof bundle==='string'?JSON.parse(bundle):bundle;
  if(!value||typeof value!=='object'||Array.isArray(value))fail('CORE_RELEASE_REQUEST_BUNDLE_INVALID');
  return value;
}

export function buildCoreProductionReleaseRequest({candidateSha,bootstrapIssue,readinessEvidenceHash,migrationAuthorityBundle}={}){
  const candidate=String(candidateSha??'').toLowerCase();
  const bootstrap=String(bootstrapIssue??'');
  const readiness=String(readinessEvidenceHash??'').toLowerCase();
  if(!SHA.test(candidate))fail('CORE_RELEASE_REQUEST_SHA_INVALID');
  if(!POSITIVE.test(bootstrap))fail('CORE_RELEASE_REQUEST_BOOTSTRAP_ISSUE_INVALID');
  if(!HASH.test(readiness))fail('CORE_RELEASE_REQUEST_READINESS_HASH_INVALID');
  const bundle=normalizeBundle(migrationAuthorityBundle);
  if(String(bundle.candidateSha??'').toLowerCase()!==candidate)fail('CORE_RELEASE_REQUEST_BUNDLE_SHA_MISMATCH');
  if(String(bundle.readinessEvidenceHash??'').toLowerCase()!==readiness)fail('CORE_RELEASE_REQUEST_BUNDLE_READINESS_MISMATCH');
  if(!Array.isArray(bundle.authorities)||bundle.authorities.length===0)fail('CORE_RELEASE_REQUEST_BUNDLE_AUTHORITIES_MISSING');
  const bundleB64=Buffer.from(JSON.stringify(bundle),'utf8').toString('base64');
  const body=[
    `CORE_SHA: ${candidate}`,
    'CONFIRM: RELEASE_PRODUCTION',
    `PRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${bootstrap}`,
    `RELEASE_READINESS_EVIDENCE_HASH: ${readiness}`,
    `MIGRATION_AUTHORITY_BUNDLE_B64: ${bundleB64}`,
  ].join('\n');
  return {schemaVersion:1,kind:'PINO_CORE_PRODUCTION_RELEASE_REQUEST',title:CORE_PRODUCTION_RELEASE_TITLE,body,candidateSha:candidate,bootstrapIssue:Number(bootstrap),readinessEvidenceHash:readiness,migrationAuthorityBundleB64:bundleB64};
}

function parseArgs(argv){const out={};for(let i=0;i<argv.length;i++){const x=argv[i];if(!x.startsWith('--'))continue;out[x.slice(2)]=argv[++i]}return out}
if(process.argv[1]&&process.argv[1].endsWith('release-request.mjs')){
  const a=parseArgs(process.argv.slice(2));
  const bundleText=fs.readFileSync(a['migration-bundle-file'],'utf8');
  const result=buildCoreProductionReleaseRequest({candidateSha:a.candidate,bootstrapIssue:a['bootstrap-issue'],readinessEvidenceHash:a['readiness-evidence-hash'],migrationAuthorityBundle:bundleText});
  process.stdout.write(JSON.stringify(result));
}
