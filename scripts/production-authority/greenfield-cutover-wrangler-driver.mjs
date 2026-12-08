// PAP-1017 Production Preflight: fixed protected Wrangler driver.
// Not a CLI and not a release authority. Only the future registered protected
// upload job may construct the driver; local tests use a disposable fake CLI.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,openSync,writeSync,fsyncSync,closeSync,realpathSync} from 'node:fs';
import {join,isAbsolute,resolve} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
import {prepareCutoverUpload} from './greenfield-cutover-upload.mjs';
import {reopenAdmissionIdentity,prepareReopenUpload} from './greenfield-reopen-admission.mjs';

const repo='vmtct/pino-core',account='952c3c8a236f8e4cbcf6ee10b86ad70c',expectedWrangler='4.124.0';
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
export function requireProtectedUploadContext(env,admission){
 const context=admission?.request,review=admission?.manifest;
 check(admission?.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&
   admission.releaseAuthorized===false&&admission.deployable===false&&
   env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&
   env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_REF==='refs/heads/main'&&
   env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&
   env.GITHUB_JOB==='protected-cutover'&&env.GITHUB_RUN_ATTEMPT==='1'&&sha.test(env.GITHUB_SHA??'')&&
   env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA&&env.GITHUB_SHA===context?.fields?.CORE_SHA&&
   env.GITHUB_RUN_ID===context?.runId&&/^[1-9]\d*$/.test(env.GITHUB_RUN_ID??'')&&
   review?.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY'&&review.manifest.mode==='GREENFIELD_CLEAN_CUTOVER'&&
   digest.test(review.manifestSha256??'')&&review.manifestSha256===context.fields.RELEASE_MANIFEST_SHA256&&
   isAbsolute(env.RUNNER_TEMP??'')&&isAbsolute(env.GITHUB_WORKSPACE??''),'UPLOAD_PROTECTED_CONTEXT_REQUIRED');
 return {coreSha:env.GITHUB_SHA,runId:Number(env.GITHUB_RUN_ID),manifestSha256:review.manifestSha256,
   issueNumber:context.issueNumber,authorizationBodySha256:context.authorizationBodySha256};
}
export function requireProtectedReopenUploadContext(env,admission){
 const identity=reopenAdmissionIdentity(admission);
 check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&
  env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='issues'&&
  env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_JOB==='protected-reopen'&&env.GITHUB_RUN_ATTEMPT==='1'&&
  env.GITHUB_SHA===(admission.context.fields.CONTROL_SHA??identity.coreSha)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&env.GITHUB_RUN_ID===String(identity.runId)&&
  isAbsolute(env.RUNNER_TEMP??'')&&isAbsolute(env.GITHUB_WORKSPACE??''),'REOPEN_PROTECTED_CONTEXT_REQUIRED');
 return identity;
}
function plainFile(path,max){
 const stat=lstatSync(path);
 check(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=max,'UPLOAD_FILE_INVALID');
 return readFileSync(path);
}
function isolatedEnvironment(env,home,token){
 const result={HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,CI:'1',NO_COLOR:'1',WRANGLER_SEND_METRICS:'false',WRANGLER_LOG:'error',CLOUDFLARE_ACCOUNT_ID:account};
 for(const key of ['PATH','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP','TMPDIR'])if(typeof env[key]==='string')result[key]=env[key];
 if(token)result.CLOUDFLARE_API_TOKEN=token;
 return result;
}
// Actual command adapter. The protected job must first recompute admission
// from trusted GitHub, check candidate QA/shared-effects and late provider
// perimeter, then use executeNonServingCandidateUpload. Never use as a
// standalone credential-bearing tool.
function makeProtectedWranglerDriver({env=process.env,admission,heldConfigBytes,mode}={}){
 const reopen=mode==='reopen';
 const identity=reopen?requireProtectedReopenUploadContext(env,admission):requireProtectedUploadContext(env,admission);
 check(realpathSync(process.cwd())===realpathSync(env.GITHUB_WORKSPACE),'UPLOAD_CHECKOUT_DRIFT');
 const token=env.CLOUDFLARE_API_TOKEN;
 check(typeof token==='string'&&token.length>0&&token.length<=8192&&!/[\x00-\x20\x7f]/.test(token),'UPLOAD_CREDENTIAL_INVALID');
 const pkg=JSON.parse(plainFile(join(env.GITHUB_WORKSPACE,'node_modules','wrangler','package.json'),128*1024).toString('utf8'));
 check(pkg.name==='wrangler'&&pkg.version===expectedWrangler,'UPLOAD_WRANGLER_VERSION_DRIFT');
 const cli=join(env.GITHUB_WORKSPACE,'node_modules','wrangler','bin','wrangler.js');
 check(lstatSync(cli).isFile()&&!lstatSync(cli).isSymbolicLink(),'UPLOAD_WRANGLER_CLI_INVALID');
 // Unique fixed path by exact protected run. Existing record refuses restart.
 const attemptFile=join(env.RUNNER_TEMP,'greenfield-'+(reopen?'reopen':'cutover')+'-upload-attempt-'+identity.runId+'.json');
 check(!existsSync(attemptFile),'UPLOAD_ALREADY_ARMED');
 let dir,home,outputFile,preparedRef,mapSha256,armedBytes,armed=false,submitted=false;
 const call=(args,credentials,output)=> {
   const isolated=isolatedEnvironment(env,home,credentials);
   if(output)isolated.WRANGLER_OUTPUT_FILE_PATH=output;
   try{
     execFileSync(process.execPath,[cli,...args],{cwd:dir,env:isolated,stdio:['ignore','ignore','ignore'],timeout:180000,windowsHide:true});
   }catch{throw Error(credentials?'CUTOVER_WRANGLER_SUBMISSION_UNCERTAIN':'CUTOVER_WRANGLER_DRY_RUN_FAILED');}
 };
 const verifyMaterialized=prepared=>{
   check(hash(plainFile(join(dir,'binding-config.json'),128*1024))===prepared.configSha256&&
     hash(plainFile(join(dir,'bundle','index.js'),32*1024*1024))===prepared.bundleSha256&&
     hash(plainFile(join(dir,'bundle','index.js.map'),32*1024*1024))===mapSha256,'UPLOAD_MATERIALIZED_BYTES_DRIFT');
 };
 return {
   async prepare({prepared,configBytes,bundleBytes,sourceMapBytes}){
     check(!dir&&!armed&&!submitted&&prepared?.coreSha===identity.coreSha&&prepared?.manifestSha256===identity.manifestSha256&&prepared?.runId===identity.runId,'UPLOAD_PREPARATION_DRIFT');
     const canonical=reopen?prepareReopenUpload({admission,heldConfigBytes,configBytes,bundleBytes}):prepareCutoverUpload({manifest:admission.manifest.manifest,manifestSha256:identity.manifestSha256,runId:identity.runId,review:admission.artifacts,configBytes,bundleBytes});
     check(equal(canonical,prepared)&&Buffer.isBuffer(sourceMapBytes)&&sourceMapBytes.length>0&&sourceMapBytes.length<=32*1024*1024,'UPLOAD_PREPARATION_DRIFT');
     mapSha256=hash(sourceMapBytes);
     // Reconstruct fixed commands, not caller-selected arguments.
     const args=['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict','--tag',prepared.marker.tag,'--message',prepared.marker.message];
     check(equal(args,prepared.args)&&equal([...args,'--dry-run','--outdir','dryrun'],prepared.dryRunArgs),'UPLOAD_COMMAND_DRIFT');
     dir=mkdtempSync(join(env.RUNNER_TEMP,'greenfield-cutover-upload-'));
     home=join(dir,'isolated-home');mkdirSync(home,{mode:0o700});mkdirSync(join(dir,'bundle'),{mode:0o700});
     for(const [name,bytes] of [['binding-config.json',configBytes],['bundle/index.js',bundleBytes],['bundle/index.js.map',sourceMapBytes]])writeFileSync(join(dir,name),bytes,{flag:'wx',mode:0o600});
     verifyMaterialized(prepared);
     // No Cloudflare credential or previously cached Wrangler profile.
     call(prepared.dryRunArgs,null,null);
     const dryHash=hash(plainFile(join(dir,'dryrun','index.js'),32*1024*1024));
     check(dryHash===prepared.bundleSha256,'UPLOAD_DRY_RUN_BYTES_DRIFT');
     verifyMaterialized(prepared);preparedRef=structuredClone(prepared);
     outputFile=join(dir,'wrangler-upload.jsonl');
     return {bundleSha256:dryHash,configSha256:prepared.configSha256,sourceMapSha256:mapSha256};
   },
   async arm(attempt){
     check(preparedRef&&!armed&&!submitted&&Object.entries(identity).every(([key,value])=>attempt[key]===value)&&
       equal(attempt.marker,preparedRef.marker)&&attempt.bundleSha256===preparedRef.bundleSha256&&attempt.configSha256===preparedRef.configSha256&&attempt.sourceMapSha256===mapSha256,'UPLOAD_ATTEMPT_IDENTITY_DRIFT');
     verifyMaterialized(preparedRef);check(!existsSync(outputFile),'UPLOAD_OUTPUT_ALREADY_EXISTS');
     let fd;
     armedBytes=Buffer.from(JSON.stringify(attempt)+'\n');
     try{fd=openSync(attemptFile,'wx',0o600);writeSync(fd,armedBytes);fsyncSync(fd);}
     catch(e){throw Error(e?.code==='EEXIST'?'CUTOVER_UPLOAD_ALREADY_ARMED':'CUTOVER_UPLOAD_ATTEMPT_RECORD_FAILED');}
     finally{if(fd!==undefined)closeSync(fd);}
     check(plainFile(attemptFile,16*1024).equals(armedBytes),'UPLOAD_ARMED_RECORD_DRIFT');armed=true;
   },
   async submit(prepared){
     check(armed&&!submitted&&equal(prepared,preparedRef)&&existsSync(attemptFile)&&!existsSync(outputFile),'UPLOAD_SUBMIT_REFUSED');
     verifyMaterialized(preparedRef);check(plainFile(attemptFile,16*1024).equals(armedBytes),'UPLOAD_ARMED_RECORD_DRIFT');
     submitted=true;call(preparedRef.args,token,outputFile);
     return plainFile(outputFile,64*1024);
   },
 };
}

export function makeProtectedWranglerUploadDriver({env=process.env,admission}={}){return makeProtectedWranglerDriver({env,admission,mode:'cutover'});}
export function makeProtectedWranglerReopenDriver({env=process.env,admission,heldConfigBytes}={}){
 check(!admission?.context?.fields?.OPEN_CONTROL_SHA,'OPEN_RECOVERY_CANNOT_UPLOAD');
 return makeProtectedWranglerDriver({env,admission,heldConfigBytes,mode:'reopen'});
}
