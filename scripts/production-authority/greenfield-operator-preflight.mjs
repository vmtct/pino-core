// PAP-1017 read-only operator preflight: compose observations, never grant authority.
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';
import {reviewFullGreenfieldArtifacts} from './full-greenfield-artifacts-review.mjs';
const SHA=/^[a-f0-9]{40}$/,HASH=/^[a-f0-9]{64}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const REPO='vmtct/pino-core',ACCOUNT='952c3c8a236f8e4cbcf6ee10b86ad70c';
const baseline={DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-prod'};
const target={DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',databaseName:'pino-core-cutover-20261127-pap1017',MEDIA:'pino-media',MEMBER_MEDIA:'pino-member-media-cutover-pap1017',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017'};
const unusedMedia='pino-media-cutover-pap1017';
const safeReason=e=>typeof e?.message==='string'&&/^[A-Z][A-Z0-9_]*(?::(?:ci\.yml|candidate-staging-deploy\.yml))?$/.test(e.message)?e.message:'SOURCE_OR_ARTIFACT_READ_FAILED';
const result=(sourceSha,checks,reasons)=>({kind:'PINO_GREENFIELD_OPERATOR_PREFLIGHT_V1',sourceSha,status:reasons.length?'HOLD':'REVIEW_COMPOSITE_ONLY',checks,reasons,providerProvenanceVerified:false,hostedAdmissionVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false});
export function reviewGreenfieldOperatorPreflight({sourceSha,api,git,artifacts,provider,now=Date.now()}={}){
 const checks={source:'NOT_RUN',provider:'NOT_RUN',artifacts:'NOT_RUN'},reasons=[],hold=x=>reasons.push(x);
 if(typeof sourceSha!=='string'||!SHA.test(sourceSha)||typeof api!=='function'||typeof git!=='function')return result(sourceSha,checks,['SOURCE_INPUT_INVALID']);
 let source;
 try{source=collectGreenfieldSourceEvidence({sourceSha,api,git});checks.source=source.status;}catch(e){checks.source='HOLD';hold('SOURCE:'+safeReason(e));}
 let currentMain;
 try{currentMain=api('git/ref/heads/main')?.object?.sha;}catch{hold('MAIN_READ_FAILED');}
 if(currentMain!==sourceSha)hold('MAIN_DRIFT');
 const p=provider;
 const at=Date.parse(p?.observedAt),started=Date.parse(p?.startedAt);
 const fresh=Number.isFinite(now)&&Number.isFinite(at)&&Number.isFinite(started)&&started<=at&&at-started<=120000&&at<=now&&now-at<=120000;
 const providerOK=p?.kind==='PINO_GREENFIELD_PROVIDER_OBSERVATION_V1'&&p.status==='PROVIDER_SNAPSHOT_ONLY'&&Array.isArray(p.reasons)&&p.reasons.length===0&&p.accountId===ACCOUNT&&p.expectedSourceSha===sourceSha&&p.candidateDbId===target.DB&&p.baselineBindings?.DB===baseline.DB&&p.baselineBindings?.MEDIA===baseline.MEDIA&&p.baselineBindings?.STAFF_DOCUMENTS===baseline.STAFF_DOCUMENTS&&p.baselineServing?.traffic===100&&Array.isArray(p.workerSettingsTargetRefs)&&p.workerSettingsTargetRefs.length===0&&Number.isSafeInteger(p.workerSettingsCount)&&p.workerSettingsCount>0&&p.publicMediaDomainActive===true&&p.publicConsumers?.includes('pino-core')&&p.publicConsumers?.includes('pino-core-dev')&&p.releaseAuthorized===false&&p.deployable===false&&p.writerFenceVerified===false&&p.historicalObjectRetentionVerified===false&&p.activeVersionsOfAllWorkersVerified===false;
 const privateNames=[target.MEMBER_MEDIA,target.STAFF_DOCUMENTS,unusedMedia];
 const privateOK=Array.isArray(p?.privateBuckets)&&p.privateBuckets.length===3&&privateNames.every(n=>p.privateBuckets.filter(b=>b.name===n&&b.empty===true&&b.customDomainCount===0&&b.managedPublic===false).length===1);
 const bucketNames='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
 const retainedOK=Array.isArray(p?.bucketNames)&&bucketNames.every(n=>p.bucketNames.includes(n));
 if(!providerOK||!privateOK||!retainedOK||!fresh){checks.provider='HOLD';hold(!fresh?'PROVIDER_SNAPSHOT_STALE_OR_TIME_INVALID':'PROVIDER_SNAPSHOT_INVALID');}else checks.provider='PROVIDER_SNAPSHOT_ONLY';
 if(p?.stagingServing?.sourceMatches!==true||p?.stagingServing?.sourceSha!==sourceSha||p?.stagingServing?.traffic!==100)hold('STAGING_EXACT_SOURCE_NOT_SERVING');
 if(source&&String(source.cd.runId)!==p?.stagingServing?.runId)hold('STAGING_CD_RUN_DRIFT');
 try{
  const a=artifacts;
  if(!a||![a.baselineConfig,a.proposedConfig,a.bundle].every(Buffer.isBuffer)||!HASH.test(a.expectedBundleDigest??'')||!HASH.test(a.expectedConfigDigest??'')||!Array.isArray(a.migrations))throw Error('ARTIFACT_INPUT_INVALID');
  const gitNames=git(['ls-tree','-r','--name-only',sourceSha,'migrations']).toString('utf8').trim().split(/\r?\n/).filter(x=>x.endsWith('.sql')).sort();
  if(!gitNames.length||gitNames.some(n=>!/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(n))||new Set(gitNames).size!==gitNames.length)throw Error('SOURCE_MIGRATION_TREE_INVALID');
  if(a.migrations.length!==gitNames.length||!a.migrations.every((m,i)=>m.name===gitNames[i].slice(11)&&Buffer.isBuffer(m.bytes)&&m.bytes.equals(git(['show',sourceSha+':'+gitNames[i]]))))throw Error('ARCHIVE_MIGRATION_BYTE_DRIFT');
  if(!a.baselineConfig.equals(git(['show',sourceSha+':wrangler.jsonc'])))throw Error('ARCHIVE_CONFIG_BYTE_DRIFT');
  const schemaDigest=hash(JSON.stringify(a.migrations.map(m=>({name:m.name,sha256:hash(m.bytes)}))));
  if(source&&(source.schemaDigest!==schemaDigest||source.baselineConfigDigest!==hash(a.baselineConfig)||source.migrationCount!==gitNames.length))throw Error('SOURCE_EVIDENCE_BYTE_DRIFT');
  const expected={mode:'FULL_GREENFIELD',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',retainAllR2:true,noLegacyIdentityTransfer:true,sourceSha,baseline,target,unusedMedia,baselineConfigDigest:hash(a.baselineConfig),bindingConfigDigest:a.expectedConfigDigest,bundleDigest:a.expectedBundleDigest,schemaDigest,migrationCount:gitNames.length};
  if(checks.provider!=='PROVIDER_SNAPSHOT_ONLY')throw Error('PROVIDER_OBSERVATION_NOT_ADMITTED_FOR_REVIEW');
  const observed={sourceSha,currentMain,candidateDbId:p.candidateDbId,liveDbId:p.baselineBindings.DB,databaseBindings:p.workerSettingsTargetRefs.length,ledger:p.ledger,quickCheck:p.quickCheck,foreignKeyViolations:p.foreignKeyViolations,temporaryRebuildTables:p.temporaryRebuildTables,counts:p.counts};
  const r=reviewFullGreenfieldArtifacts({expected,observed,baselineConfig:a.baselineConfig,proposedConfig:a.proposedConfig,bundle:a.bundle,migrations:a.migrations});
  checks.artifacts=r.status;
  if(r.status!=='REVIEW_ARTIFACT_CONSISTENCY_ONLY')hold('ARTIFACT:'+r.reason);
 }catch(e){checks.artifacts='HOLD';hold('ARTIFACT:'+safeReason(e));}
 try{if(api('git/ref/heads/main')?.object?.sha!==sourceSha)hold('LATE_MAIN_DRIFT');}catch{hold('LATE_MAIN_READ_FAILED');}
 return result(sourceSha,checks,[...new Set(reasons)]);
}
function main(){
 const [sourceSha,repo,root,observationFile,expectedBundleDigest,expectedConfigDigest]=process.argv.slice(2);
 if(!SHA.test(sourceSha??'')||!repo||!root||!observationFile||!HASH.test(expectedBundleDigest??'')||!HASH.test(expectedConfigDigest??''))throw Error('CLI_INPUT_INVALID');
 const git=args=>execFileSync('git',['-C',resolve(repo),...args],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 const api=path=>JSON.parse(execFileSync('gh',['api','--method','GET','repos/'+REPO+'/'+path],{encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}));
 const src=join(root,'source');
 const artifacts={baselineConfig:readFileSync(join(src,'wrangler.jsonc')),proposedConfig:readFileSync(join(src,'wrangler.pap1017-dryrun.json')),bundle:readFileSync(join(root,'bundle/index.js')),migrations:readdirSync(join(src,'migrations')).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort().map(name=>({name,bytes:readFileSync(join(src,'migrations',name))})),expectedBundleDigest,expectedConfigDigest};
 const provider=JSON.parse(readFileSync(observationFile,'utf8').replace(/^\uFEFF/,''));
 const r=reviewGreenfieldOperatorPreflight({sourceSha,api,git,artifacts,provider});
 process.stdout.write(JSON.stringify(r)+'\n');if(r.status==='HOLD')process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{main();}catch(e){console.error('GREENFIELD_OPERATOR_PREFLIGHT: HOLD '+safeReason(e));process.exitCode=1;}}
