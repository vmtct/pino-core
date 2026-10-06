import fs from 'node:fs';

const SHA=/^[0-9a-f]{40}$/;
const POSITIVE=/^[1-9][0-9]*$/;
function fail(code,detail=''){const e=new Error(detail||code);e.code=code;throw e}

export function normalizeReleaseReceiptBody(value){
  return String(value??'').replace(/\r\n/g,'\n').replace(/\\n/g,'\n');
}

function receiptLine(body,label){
  const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const re=new RegExp(`^- ${escaped}:[ \\t]*(.+?)[ \\t]*$`,'m');
  const m=normalizeReleaseReceiptBody(body).match(re);
  return m?.[1]?.trim()??'';
}

export function parseCoreProductionPassReceipt(body){
  const normalized=normalizeReleaseReceiptBody(body);
  if(!normalized.includes('CORE_PRODUCTION_RELEASE: **PASS**'))fail('CORE_RELEASE_RECEIPT_NOT_PASS');
  const coreSource=receiptLine(normalized,'Core source').toLowerCase();
  const workflowRun=receiptLine(normalized,'Workflow run');
  const workerVersion=receiptLine(normalized,'Worker version');
  const deploymentId=receiptLine(normalized,'Deployment ID');
  const traffic=receiptLine(normalized,'Traffic');
  if(!SHA.test(coreSource))fail('CORE_RELEASE_RECEIPT_SOURCE_INVALID');
  if(!POSITIVE.test(workflowRun))fail('CORE_RELEASE_RECEIPT_RUN_INVALID');
  if(traffic!=='100%')fail('CORE_RELEASE_RECEIPT_TRAFFIC_INVALID');
  return {schemaVersion:deploymentId&&workerVersion?2:1,coreSource,workflowRun:Number(workflowRun),workerVersion:workerVersion||null,deploymentId:deploymentId||null,traffic};
}

export function attestCoreProductionPredecessor({receiptBody,expectedSha,currentServing,releaseRun,expectedWorkflowId}={}){
  const receipt=parseCoreProductionPassReceipt(receiptBody);
  const expected=String(expectedSha??'').toLowerCase();
  if(!SHA.test(expected)||receipt.coreSource!==expected)fail('CORE_RELEASE_PREDECESSOR_SHA_MISMATCH');
  const runId=Number(releaseRun?.id??0),workflowId=Number(releaseRun?.workflow_id??0);
  if(runId!==receipt.workflowRun)fail('CORE_RELEASE_PREDECESSOR_RUN_MISMATCH');
  if(workflowId!==Number(expectedWorkflowId)||releaseRun?.repository?.full_name!=='vmtct/pino-core'||releaseRun?.event!=='issues'||String(releaseRun?.head_sha??'').toLowerCase()!==expected||releaseRun?.status!=='completed'||releaseRun?.conclusion!=='success'||releaseRun?.actor?.login!=='vmtct')fail('CORE_RELEASE_PREDECESSOR_RUN_AUTHORITY_INVALID');
  const deploymentId=String(currentServing?.deploymentId??'').trim();
  const versionId=String(currentServing?.versionId??'').trim();
  const message=String(currentServing?.message??'').trim();
  if(!deploymentId||!versionId)fail('CORE_RELEASE_PREDECESSOR_SERVING_IDENTITY_MISSING');
  if(message!==`Core production ${expected}`)fail('CORE_RELEASE_PREDECESSOR_SERVING_MARKER_MISMATCH');
  if(receipt.workerVersion&&receipt.workerVersion!==versionId)fail('CORE_RELEASE_PREDECESSOR_WORKER_VERSION_MISMATCH');
  const deploymentReanchored=Boolean(receipt.deploymentId&&receipt.deploymentId!==deploymentId);
  return {schemaVersion:2,kind:'PINO_CORE_RELEASE_PREDECESSOR_ATTESTATION',authorityKind:receipt.schemaVersion===2?(deploymentReanchored?'CORE_RELEASE_RECEIPT_V2_VERSION_REANCHORED':'CORE_RELEASE_RECEIPT_V2_DIRECT'):'CORE_RELEASE_RECEIPT_V1_CURRENT_SERVING_BACKFILL',sourceReceiptSchemaVersion:receipt.schemaVersion,sourceSha:expected,workflowRunId:receipt.workflowRun,receiptDeploymentId:receipt.deploymentId||null,deploymentId,workerVersion:versionId,deploymentReanchored,traffic:'100%',servingMarker:message};
}

function parseArgs(argv){const out={};for(let i=0;i<argv.length;i++){const x=argv[i];if(!x.startsWith('--'))continue;out[x.slice(2)]=argv[++i]}return out}
if(process.argv[1]&&process.argv[1].endsWith('release-receipt-attestation.mjs')){
  const a=parseArgs(process.argv.slice(2));
  if(a.cmd!=='attest-predecessor')fail('CORE_RELEASE_RECEIPT_USAGE');
  const receiptBody=fs.readFileSync(a['receipt-file'],'utf8');
  const releaseRun=JSON.parse(fs.readFileSync(a['run-file'],'utf8'));
  const result=attestCoreProductionPredecessor({receiptBody,expectedSha:a['expected-sha'],expectedWorkflowId:Number(a['workflow-id']),currentServing:{deploymentId:a['deployment-id'],versionId:a['version-id'],message:a['serving-message']},releaseRun});
  process.stdout.write(JSON.stringify(result));
}
