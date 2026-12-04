// PAP-1017: hosted, read-only perimeter evidence producer.
// This does not admit a journal binding or operator, authenticate a receipt
// consumer, authorize a release, or establish continuous writer closure.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {collectGreenfieldJournalBucketObservation} from './greenfield-journal-bucket-observer.mjs';
const repo='vmtct/pino-core',account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const workflow=repo+'/.github/workflows/core-greenfield-journal-perimeter.yml@refs/heads/main';
const confirm='REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY',sha=/^[a-f0-9]{40}$/,positive=/^[1-9][0-9]{0,15}$/;
const base='/accounts/'+account+'/r2/buckets/pino-q1-journal-pap1017';
const allowed=new Set(['','/domains/managed','/domains/custom','/lifecycle','/lock'].map(s=>base+s));
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerMutationAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false});
const hold=reason=>({kind:'PINO_GREENFIELD_HOSTED_JOURNAL_PERIMETER_V1',status:'HOLD',reason,...noAuthority});
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function requireHostedJournalPerimeterContext(env){
 need(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===workflow&&env.GITHUB_RUN_ATTEMPT==='1'&&typeof env.GITHUB_SHA==='string'&&sha.test(env.GITHUB_SHA)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&env.EXPECTED_SHA===env.GITHUB_SHA&&env.PERIMETER_CONFIRM===confirm&&typeof env.GITHUB_RUN_ID==='string'&&positive.test(env.GITHUB_RUN_ID)&&Number.isSafeInteger(Number(env.GITHUB_RUN_ID)),'PROTECTED_JOURNAL_PERIMETER_CONTEXT_REQUIRED');
 return Object.freeze({repository:repo,workflowRef:workflow,sourceSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,runAttempt:1,actorId:'56582243',accountId:account,confirm});
}
export function makeJournalPerimeterGetTransport(token,fetchImpl=fetch){
 need(typeof token==='string'&&token.length>0&&token.length<=8192&&!/[\x00-\x20\x7f]/.test(token)&&typeof fetchImpl==='function','JOURNAL_PERIMETER_SECRET_OR_TRANSPORT_INVALID');
 return async arg=>{
  need(arg&&Object.keys(arg).length===2&&arg.method==='GET'&&allowed.has(arg.path),'JOURNAL_PERIMETER_PATH_FORBIDDEN');
  const response=await fetchImpl('https://api.cloudflare.com/client/v4'+arg.path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});
  need(response.ok===true,'JOURNAL_PERIMETER_HTTP_FAILED');
  // Cap the response before parsing; do not emit raw provider payloads.
  need(response.body&&typeof response.body.getReader==='function','JOURNAL_PERIMETER_BODY_INVALID');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
   while(true){const {done,value}=await reader.read();if(done)break;need(value instanceof Uint8Array,'JOURNAL_PERIMETER_BODY_INVALID');size+=value.byteLength;need(size<=256*1024,'JOURNAL_PERIMETER_BODY_TOO_LARGE');chunks.push(Buffer.from(value));}
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 };
}
export async function collectHostedJournalPerimeter({env,fetchImpl=fetch,clock=Date.now}={}){
 try{
  // Validate the protected invocation before reading the environment secret.
  const context=requireHostedJournalPerimeterContext(env);
  const token=env.CF_PROD_TRAIN_TOKEN,request=makeJournalPerimeterGetTransport(token,fetchImpl);
  const observation=await collectGreenfieldJournalBucketObservation({request,accountId:context.accountId,expectedSourceSha:context.sourceSha,clock});
  const evidence={kind:'PINO_GREENFIELD_HOSTED_JOURNAL_PERIMETER_V1',status:observation.status===confirm?'REVIEW_HOSTED_JOURNAL_PERIMETER_ONLY':'HOLD',context,observation,...noAuthority};
  const receipt={...evidence,evidenceHash:digest(evidence)};
  need(!JSON.stringify(receipt).includes(token),'JOURNAL_PERIMETER_SECRET_PROJECTION');
  return receipt;
 }catch(e){return hold(typeof e?.message==='string'&&['PROTECTED_JOURNAL_PERIMETER_CONTEXT_REQUIRED','JOURNAL_PERIMETER_SECRET_OR_TRANSPORT_INVALID','JOURNAL_PERIMETER_SECRET_PROJECTION'].includes(e.message)?e.message:'HOSTED_JOURNAL_PERIMETER_FAILED');}
}
async function main(){
 requireHostedJournalPerimeterContext(process.env);
 need(process.argv.length===2,'CLI_ARGUMENTS_FORBIDDEN');
 const result=await collectHostedJournalPerimeter({env:process.env});
 process.stdout.write(JSON.stringify(result)+'\n');
 if(result.status==='HOLD')process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{process.stdout.write(JSON.stringify(hold('HOSTED_JOURNAL_PERIMETER_CLI_FAILED'))+'\n');process.exitCode=1;});
