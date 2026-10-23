import fs from 'node:fs';

const SHA=/^[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const POSITIVE=/^[1-9][0-9]*$/;

export const CORE_PRODUCTION_RELEASE_TITLE='[GPT] Core production release';
export const CORE_PRODUCTION_MIGRATION_WORKFLOWS=['core-production-migrations-0081-0085.yml','core-production-migrations-0086-0087.yml','core-production-migration-0088.yml','core-production-migration-0089.yml','core-production-migration-0090.yml','core-production-migration-0091.yml','core-production-migration-0092.yml','core-production-migration-0094.yml','core-production-migrations-0095-0098.yml','core-production-migration-0099.yml','core-production-migration-0100.yml','core-production-migration-0101.yml','core-production-migration-0102.yml','core-production-migration-0103.yml','core-production-migration-0104.yml','core-production-migration-0105.yml','core-production-migrations-0106-0113.yml','core-production-migrations-0114-0123.yml','core-production-migrations-0124-0133.yml','core-production-migrations-0135-0136.yml','core-production-migrations-0137-0139.yml'];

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

export function verifyCoreProductionReleaseRequest({title,body}={}){
  if(title!==CORE_PRODUCTION_RELEASE_TITLE)fail('CORE_RELEASE_REQUEST_TITLE_INVALID');
  const lines=String(body??'').split(/\r?\n/);
  const one=(prefix,re)=>{const xs=lines.filter(x=>x.startsWith(prefix));if(xs.length!==1||!re.test(xs[0]))fail('CORE_RELEASE_REQUEST_BODY_INVALID',prefix);return xs[0].match(re)[1]};
  const candidate=one('CORE_SHA:',/^CORE_SHA:\s*([0-9a-fA-F]{40})\s*$/).toLowerCase();
  if(lines.filter(x=>/^CONFIRM:\s*RELEASE_PRODUCTION\s*$/.test(x)).length!==1)fail('CORE_RELEASE_REQUEST_CONFIRM_INVALID');
  const bootstrapIssue=Number(one('PRODUCTION_SECRET_BOOTSTRAP_ISSUE:',/^PRODUCTION_SECRET_BOOTSTRAP_ISSUE:\s*([1-9][0-9]*)\s*$/));
  const readinessEvidenceHash=one('RELEASE_READINESS_EVIDENCE_HASH:',/^RELEASE_READINESS_EVIDENCE_HASH:\s*([0-9a-f]{64})\s*$/);
  const b64=one('MIGRATION_AUTHORITY_BUNDLE_B64:',/^MIGRATION_AUTHORITY_BUNDLE_B64:\s*([A-Za-z0-9+/=]+)\s*$/);
  let bundle;try{bundle=JSON.parse(Buffer.from(b64,'base64').toString('utf8'))}catch{fail('CORE_RELEASE_REQUEST_BUNDLE_INVALID')}
  if(bundle?.schemaVersion!==1||bundle?.candidateSha!==candidate||bundle?.readinessEvidenceHash!==readinessEvidenceHash)fail('CORE_RELEASE_REQUEST_BUNDLE_BINDING_INVALID');
  const workflows=(bundle?.authorities??[]).map(x=>x?.workflow);
  if(workflows.length!==CORE_PRODUCTION_MIGRATION_WORKFLOWS.length||new Set(workflows).size!==workflows.length||[...workflows].sort().join('\n')!==[...CORE_PRODUCTION_MIGRATION_WORKFLOWS].sort().join('\n'))fail('CORE_RELEASE_REQUEST_WORKFLOW_SET_INVALID');
  return {schemaVersion:1,status:'PASS',candidateSha:candidate,bootstrapIssue,readinessEvidenceHash,migrationAuthorityBundleB64:b64};
}

function parseArgs(argv){const out={};for(let i=0;i<argv.length;i++){const x=argv[i];if(!x.startsWith('--'))continue;out[x.slice(2)]=argv[++i]}return out}
if(process.argv[1]&&process.argv[1].endsWith('release-request.mjs')){
  try {
    const a=parseArgs(process.argv.slice(2));
    let result;
    if(a.cmd==='verify'){
      const body=fs.readFileSync(a['body-file'],'utf8');
      result=verifyCoreProductionReleaseRequest({title:a.title,body});
    }else{
      const bundleText=fs.readFileSync(a['migration-bundle-file'],'utf8');
      result=buildCoreProductionReleaseRequest({candidateSha:a.candidate,bootstrapIssue:a['bootstrap-issue'],readinessEvidenceHash:a['readiness-evidence-hash'],migrationAuthorityBundle:bundleText});
    }
    process.stdout.write(JSON.stringify(result));
  } catch(error){ console.error('CORE_PRODUCTION_RELEASE_REQUEST: HOLD '+(error instanceof Error?error.message:String(error))); process.exit(1); }
}
