// PAP-1017: hosted archive review, not a trusted release/admission producer.
// The caller supplies API observations and extracted members. A protected consumer
// must independently bind extraction to the verified archive and enforce authority.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';
import {prepareGreenfieldBundle} from './greenfield-bundle-preflight.mjs';
const repo='vmtct/pino-core',repoId=1332939115;
const workflow='.github/workflows/core-greenfield-source-preflight.yml';
const file='core-greenfield-source-preflight.yml';
const sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const positive=x=>Number.isSafeInteger(x)&&x>0;
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const keys=['greenfield-source-evidence.json','greenfield-build/binding-config.json','greenfield-build/bundle-evidence.json','greenfield-build/bundle/README.md','greenfield-build/bundle/index.js','greenfield-build/bundle/index.js.map'];
const noAuthority=r=>['releaseAuthorized','deployable','providerEvidenceVerified','rollbackAuthorized'].every(k=>r?.[k]===false);
const seal=r=>{const {evidenceHash,...payload}=r;return typeof evidenceHash==='string'&&digest.test(evidenceHash)&&hash(JSON.stringify(payload))===evidenceHash;};
const report=(sourceSha,status,reason,evidence)=>({kind:'PINO_GREENFIELD_HOSTED_ARTIFACT_REVIEW_V1',sourceSha,status,reason,...(evidence?{evidence}:{}),apiProvenanceAttested:false,archiveExtractionVerified:false,hostedAdmissionVerified:false,providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false});
export function reviewGreenfieldHostedArtifact({sourceSha,runId,artifactId,api,git,archive,members,now=Date.now(),currentMainSha=sourceSha}={}){
 try{
  check(typeof sourceSha==='string'&&sha.test(sourceSha)&&positive(runId)&&positive(artifactId)&&typeof api==='function'&&typeof git==='function'&&Number.isFinite(now),'INPUT_INVALID');
  check(Buffer.isBuffer(archive)&&archive.length>0&&archive.length<=32*1024*1024,'ARCHIVE_SIZE_INVALID');
  check(members instanceof Map&&members.size===keys.length&&keys.every(k=>Buffer.isBuffer(members.get(k))&&members.get(k).length>0&&members.get(k).length<=32*1024*1024),'ARCHIVE_MEMBER_SET_INVALID');
  const w=api('actions/workflows/'+file),r=api('actions/runs/'+runId);
  check(w?.path===workflow&&w.state==='active'&&positive(w.id),'WORKFLOW_IDENTITY_INVALID');
  check(r?.id===runId&&r.workflow_id===w.id&&r.path===workflow&&r.head_sha===sourceSha&&r.head_branch==='main'&&r.event==='workflow_dispatch'&&r.repository?.id===repoId&&r.repository?.full_name===repo&&r.head_repository?.id===repoId&&r.head_repository?.full_name===repo&&r.actor?.login==='vmtct'&&r.status==='completed'&&r.conclusion==='success'&&positive(r.run_attempt),'RUN_IDENTITY_INVALID');
  const runs=api('actions/workflows/'+file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100');
  check(Array.isArray(runs?.workflow_runs)&&runs.total_count===runs.workflow_runs.length&&runs.total_count>0&&runs.total_count<=100&&runs.workflow_runs.every(x=>positive(x.id)&&x.head_sha===sourceSha&&x.head_branch==='main'&&x.workflow_id===w.id)&&new Set(runs.workflow_runs.map(x=>x.id)).size===runs.total_count,'RUN_LIST_INVALID');
  const latest=[...runs.workflow_runs].sort((a,b)=>b.id-a.id)[0];
  check(latest.id===runId&&latest.run_attempt===r.run_attempt&&latest.status==='completed'&&latest.conclusion==='success','LATEST_RUN_DRIFT');
  const jobs=api('actions/runs/'+runId+'/attempts/'+r.run_attempt+'/jobs?per_page=100');
  check(jobs?.total_count===1&&jobs.jobs?.length===1,'JOB_SET_INVALID');
  const j=jobs.jobs[0];
  check(j.name==='source-evidence'&&j.run_id===runId&&j.run_attempt===r.run_attempt&&j.head_sha===sourceSha&&j.status==='completed'&&j.conclusion==='success','JOB_IDENTITY_INVALID');
  const list=api('actions/runs/'+runId+'/artifacts?per_page=100'),a=api('actions/artifacts/'+artifactId);
  check(list?.total_count===1&&list.artifacts?.length===1&&list.artifacts[0].id===artifactId,'ARTIFACT_SET_INVALID');
  const name='greenfield-source-evidence-'+runId+'-'+r.run_attempt;
  const created=Date.parse(a?.created_at),expires=Date.parse(a?.expires_at),start=Date.parse(r.created_at),end=Date.parse(r.updated_at);
  check([created,expires,start,end].every(Number.isFinite)&&start<=created&&created<=end&&end<=now&&now<expires,'ARTIFACT_TIME_INVALID');
  check(a.id===artifactId&&a.name===name&&a.expired===false&&a.size_in_bytes===archive.length&&a.digest==='sha256:'+hash(archive)&&a.workflow_run?.id===runId&&a.workflow_run?.repository_id===repoId&&a.workflow_run?.head_repository_id===repoId&&a.workflow_run?.head_sha===sourceSha&&a.workflow_run?.head_branch==='main','ARTIFACT_IDENTITY_OR_DIGEST_INVALID');
  check(['id','name','size_in_bytes','digest','expired','created_at','expires_at'].every(k=>list.artifacts[0][k]===a[k])&&equal(list.artifacts[0].workflow_run,a.workflow_run),'ARTIFACT_METADATA_DRIFT');
  const s=JSON.parse(members.get(keys[0]).toString('utf8')),b=JSON.parse(members.get(keys[2]).toString('utf8'));
  const producer={kind:'HOSTED_WORKFLOW_OBSERVATION',runId:String(runId),attempt:String(r.run_attempt),workflowRef:repo+'/'+workflow+'@refs/heads/main'};
  const current=collectGreenfieldSourceEvidence({sourceSha,api,git,producer,currentMainSha});
  check(seal(s)&&noAuthority(s)&&equal(current,s),'SOURCE_EVIDENCE_DRIFT');
  const names=git(['ls-tree','-r','--name-only',sourceSha,'migrations']).toString('utf8').trim().split(/\r?\n/).filter(x=>x.endsWith('.sql')).sort();
  const lock=git(['show',sourceSha+':package-lock.json']);
  const migrations=names.map(n=>({name:n.slice(11),bytes:git(['show',sourceSha+':'+n])}));
  const prepared=prepareGreenfieldBundle({sourceEvidence:s,baselineConfig:git(['show',sourceSha+':wrangler.jsonc']),migrations,lock,gitLock:lock});
  const {config,...expected}=prepared;
  check(seal(b)&&noAuthority(b)&&b.kind==='PINO_GREENFIELD_BUNDLE_PREFLIGHT_V1'&&b.status==='DRY_RUN_ONLY'&&Object.entries(expected).every(([k,v])=>equal(b[k],v))&&b.nodeVersion==='v24.19.0'&&b.wranglerVersion===prepared.expectedWrangler&&members.get(keys[1]).equals(config),'BUNDLE_EVIDENCE_DRIFT');
  const outputs=keys.slice(3).map(k=>{const bytes=members.get(k);return {name:k.split('/').at(-1),bytes:bytes.length,sha256:hash(bytes)};});
  check(equal(b.outputs,outputs),'BUNDLE_OUTPUT_DRIFT');
  check(api('git/ref/heads/main')?.object?.sha===currentMainSha,'LATE_MAIN_DRIFT');
  return report(sourceSha,'REVIEW_HOSTED_ARTIFACT_ONLY','SUPPLIED_HOSTED_OBSERVATIONS_AND_BYTES_MATCH',{runId,attempt:r.run_attempt,artifactId,archiveDigest:a.digest,sourceEvidenceHash:s.evidenceHash,bundleEvidenceHash:b.evidenceHash,schemaDigest:s.schemaDigest,migrationCount:s.migrationCount,configDigest:b.bindingConfigDigest,bundleDigest:outputs[1].sha256});
 }catch(e){return report(sourceSha,'HOLD',/^[A-Z][A-Z0-9_]*$/.test(e?.message??'')?e.message:'SOURCE_OR_ARTIFACT_REVIEW_FAILED');}
}

// Read the archive through a fixed OS-provided ZIP reader, without extracting
// paths to the filesystem. This removes the caller-supplied member trust gap.
// GitHub API transport and release admission remain separate authority checks.
function reviewGreenfieldHostedZipInternal({sourceSha,runId,artifactId,api,git,archive,now=Date.now(),currentMainSha=sourceSha}={},includeUploadBytes=false){
 let dir;
 try{
  check(Buffer.isBuffer(archive)&&archive.length>=22&&archive.length<=32*1024*1024&&archive.readUInt32LE(0)===0x04034b50,'ARCHIVE_FORMAT_INVALID');
  check(positive(artifactId)&&typeof api==='function','ARCHIVE_INPUT_INVALID');
  const metadata=api('actions/artifacts/'+artifactId);
  check(metadata?.id===artifactId&&metadata.expired===false&&metadata.size_in_bytes===archive.length&&metadata.digest==='sha256:'+hash(archive),'ARCHIVE_DIGEST_INVALID');
  check(['win32','linux'].includes(process.platform),'ZIP_READER_UNSUPPORTED');
  const win=process.platform==='win32',systemRoot=process.env.SystemRoot??process.env.SYSTEMROOT;
  check(!win||typeof systemRoot==='string'&&/^C:\\Windows$/i.test(systemRoot),'ZIP_READER_PATH_INVALID');
  check(win?existsSync('C:\\Windows\\System32\\tar.exe'):existsSync('/usr/bin/unzip'),'ZIP_READER_MISSING');
  dir=mkdtempSync(join(tmpdir(),'pino-greenfield-zip-'));
  const file=join(dir,'artifact.zip');writeFileSync(file,archive,{flag:'wx',mode:0o600});
  const env=win?{SystemRoot:systemRoot,WINDIR:systemRoot}:{LANG:'C',LC_ALL:'C'};
  const call=(args,maxBuffer)=>win
    ?execFileSync('C:\\Windows\\System32\\tar.exe',args,{env,cwd:dir,stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer,windowsHide:true})
    :execFileSync('/usr/bin/unzip',args,{env,cwd:dir,stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer});
  const list=call(win?['-tf',file]:['-Z1',file],8192).toString('utf8').split(/\r?\n/);
  if(list.at(-1)==='')list.pop();
  check(list.length===keys.length&&new Set(list).size===keys.length&&keys.every(k=>list.includes(k)),'ZIP_MEMBER_SET_INVALID');
  const members=new Map();let total=0;
  for(const k of keys){
   const bytes=call(win?['-xOf',file,'--',k]:['-p',file,k],32*1024*1024);
   total+=bytes.length;check(bytes.length>0&&total<=64*1024*1024,'ZIP_MEMBER_SIZE_INVALID');members.set(k,bytes);
  }
  check(readFileSync(file).equals(archive),'ARCHIVE_READBACK_DRIFT');
  const result=reviewGreenfieldHostedArtifact({sourceSha,runId,artifactId,api,git,archive,members,now,currentMainSha});
  if(result.status!=='REVIEW_HOSTED_ARTIFACT_ONLY')return result;
  const review={...result,archiveExtractionVerified:true};
  return includeUploadBytes?{review,configBytes:members.get(keys[1]),bundleBytes:members.get(keys[4]),sourceMapBytes:members.get(keys[5])}:review;
 }catch(e){return report(sourceSha,'HOLD',/^[A-Z][A-Z0-9_]*$/.test(e?.message??'')?e.message:'ZIP_EXTRACTION_FAILED');}
 finally{if(dir)rmSync(dir,{recursive:true,force:true});}
}

export function reviewGreenfieldHostedZip(input){return reviewGreenfieldHostedZipInternal(input);}

// Expose only the three independently verified upload members, never arbitrary
// paths or unreviewed extraction. Bind again to the exact consumer review.
export function readGreenfieldHostedUploadBytes({context,artifacts,api,git,archive,now=Date.now(),currentMainSha=context?.fields?.CORE_SHA}={}){
 const f=context?.fields,s=artifacts?.sourceEvidence;
 check(context?.status==='REQUEST_CONTEXT_REVIEW_ONLY'&&context.releaseAuthorized===false&&
   artifacts?.status==='REVIEW_CONSUMER_ARTIFACT_ONLY'&&artifacts.releaseAuthorized===false&&artifacts.deployable===false&&
   artifacts.sourceSha===f?.CORE_SHA&&s&&String(s.runId)===f.SOURCE_RUN_ID&&String(s.artifactId)===f.SOURCE_ARTIFACT_ID&&
   Buffer.isBuffer(archive)&&'sha256:'+hash(archive)===s.archiveDigest,'UPLOAD_ARCHIVE_PIN_INVALID');
 const result=reviewGreenfieldHostedZipInternal({sourceSha:f.CORE_SHA,runId:s.runId,artifactId:s.artifactId,api,git,archive,now,currentMainSha},true);
 check(result.review?.status==='REVIEW_HOSTED_ARTIFACT_ONLY'&&result.review.archiveExtractionVerified===true&&equal(result.review.evidence,s),'UPLOAD_ARCHIVE_REVIEW_DRIFT');
 return {configBytes:result.configBytes,bundleBytes:result.bundleBytes,sourceMapBytes:result.sourceMapBytes};
}

// Hosted consumer produces review evidence only. It cannot grant provider or
// promotion authority; the protected operator must re-read the actual receipt.
export function validateHostedArtifactReviewContext({sourceSha,runId,artifactId,env,checkoutSha,clean}={}){
 const ref=repo+'/.github/workflows/core-greenfield-artifact-review.yml@refs/heads/main';
 check(typeof sourceSha==='string'&&sha.test(sourceSha)&&positive(runId)&&positive(artifactId),'INPUT_INVALID');
 check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_SHA===sourceSha&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_WORKFLOW_REF===ref&&/^[1-9]\d*$/.test(env.GITHUB_RUN_ID??'')&&/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT??'')&&env.GITHUB_RUN_ID!==String(runId),'HOSTED_CONSUMER_CONTEXT_DRIFT');
 check(checkoutSha===sourceSha&&clean===true,'HOSTED_CHECKOUT_DRIFT');
 return {kind:'HOSTED_ARTIFACT_REVIEW_OBSERVATION',runId:env.GITHUB_RUN_ID,attempt:env.GITHUB_RUN_ATTEMPT,workflowRef:ref};
}
function main(){
 const [sourceSha,runText,artifactText]=process.argv.slice(2),runId=Number(runText),artifactId=Number(artifactText);
 check(process.argv.length===5&&typeof sourceSha==='string'&&sha.test(sourceSha)&&/^[1-9]\d*$/.test(runText??'')&&/^[1-9]\d*$/.test(artifactText??'')&&positive(runId)&&positive(artifactId),'CLI_INPUT_INVALID');
 const git=args=>execFileSync('git',args,{maxBuffer:32*1024*1024,timeout:30000,stdio:['ignore','pipe','pipe']});
 const producer=validateHostedArtifactReviewContext({sourceSha,runId,artifactId,env:process.env,checkoutSha:git(['rev-parse','HEAD']).toString('utf8').trim(),clean:git(['status','--porcelain']).length===0});
 const api=path=>JSON.parse(execFileSync('gh',['api','--method','GET','repos/'+repo+'/'+path],{encoding:'utf8',maxBuffer:32*1024*1024,timeout:30000,stdio:['ignore','pipe','pipe']}));
 const archive=execFileSync('gh',['api','--method','GET','repos/'+repo+'/actions/artifacts/'+artifactId+'/zip'],{maxBuffer:32*1024*1024,timeout:60000,stdio:['ignore','pipe','pipe']});
 const r=reviewGreenfieldHostedZip({sourceSha,runId,artifactId,api,git,archive});
 check(r.status==='REVIEW_HOSTED_ARTIFACT_ONLY'&&r.archiveExtractionVerified===true,'HOSTED_ARTIFACT_REVIEW_HOLD');
 check(git(['rev-parse','HEAD']).toString('utf8').trim()===sourceSha&&git(['status','--porcelain']).length===0&&api('git/ref/heads/main')?.object?.sha===sourceSha,'LATE_CONSUMER_DRIFT');
 const result={...r,producer};
 process.stdout.write(JSON.stringify({...result,evidenceHash:hash(JSON.stringify(result))})+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{main();}catch(e){console.error('GREENFIELD_HOSTED_ARTIFACT_REVIEW: HOLD '+(/^[A-Z][A-Z0-9_]*$/.test(e?.message??'')?e.message:'CONSUMER_READ_FAILED'));process.exitCode=1;}}
