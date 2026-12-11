// PAP-2697 WP06: capture one already-built module tree, not a second build.
// A future protected Staging producer must own/pin this scratch directory,
// bundler output inventory and source/lockfile provenance.
import {lstatSync,readdirSync,realpathSync,openSync,fstatSync,readFileSync,closeSync,constants} from 'node:fs';
import {resolve,relative,sep,join,isAbsolute} from 'node:path';
import {check,sha,uuid,positive,exactKeys,hashBytes,hashCanonical,canonicalJson,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {buildRuntimePack,parseRuntimePack} from './core-cd-v2-artifact.mjs';
const maxFiles=2048,maxBytes=32*1024*1024;
const nameOk=n=>typeof n==='string'&&n.length<=240&&/^[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*$/.test(n)&&!n.split('/').some(s=>s==='.'||s==='..'||s.endsWith('.')||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
function within(root,path){const r=relative(root,path);return r!==''&&!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);}
function fileSet(root){
 const rows=[];
 function scan(dir){
  check(!lstatSync(dir).isSymbolicLink(),'BUILD_DIRECTORY_ALIAS');
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   const path=join(dir,entry.name),stat=lstatSync(path);
   check(within(root,realpathSync(path))&&!stat.isSymbolicLink(),'BUILD_PATH_ESCAPE_OR_ALIAS');
   if(stat.isDirectory())scan(path);
   else{check(stat.isFile()&&stat.nlink===1,'BUILD_NONREGULAR_FILE');const name=relative(root,path).split(sep).join('/');check(nameOk(name),'BUILD_MODULE_NAME');rows.push({name,path});check(rows.length<=maxFiles,'BUILD_FILE_COUNT');}
  }
 }
 scan(root);return rows.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
}
function identity(s){return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs,s.nlink];}
function readExact(root,row){
 const before=lstatSync(row.path);
 check(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.size<=maxBytes&&within(root,realpathSync(row.path)),'BUILD_FILE_CHANGED');
 const fd=openSync(row.path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const s=fstatSync(fd);
  check(s.isFile()&&same(identity(before).map(String),identity(s).map(String)),'BUILD_OPEN_IDENTITY_DRIFT');
  const bytes=readFileSync(fd);const after=fstatSync(fd);
  check(bytes.length===s.size&&same(identity(s).map(String),identity(after).map(String))&&same(identity(s).map(String),identity(lstatSync(row.path)).map(String)),'BUILD_READ_DRIFT');
  return bytes;
 }finally{closeSync(fd);}
}
export function captureBuildOncePack({buildRoot,declaredModules,sourceSha,lockfileBytes,toolchain,mainModule}={}){
 try{
  check(typeof buildRoot==='string'&&isAbsolute(buildRoot)&&sha(sourceSha)&&Buffer.isBuffer(lockfileBytes)&&lockfileBytes.length>0&&lockfileBytes.length<=maxBytes,'BUILD_SOURCE_INPUT');
  check(Array.isArray(declaredModules)&&declaredModules.length>0&&declaredModules.length<=maxFiles,'BUILD_DECLARED_MODULES');
  const declared=declaredModules.map(x=>{exactKeys(x,['name','contentType'],'BUILD_DECLARED_SHAPE');check(nameOk(x.name)&&typeof x.contentType==='string','BUILD_DECLARED_NAME');return x;}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  check(unique(declared.map(x=>x.name.toLowerCase())),'BUILD_DECLARED_ALIAS');
  const root=resolve(buildRoot);
  check(lstatSync(root).isDirectory()&&!lstatSync(root).isSymbolicLink()&&resolve(realpathSync(root))===root,'BUILD_ROOT_ALIAS');
  const before=fileSet(root);
  check(same(before.map(x=>x.name),declared.map(x=>x.name)),'BUILD_MODULE_SET_NOT_EXACT');
  let size=0;const modules=before.map((row,i)=>{const bytes=readExact(root,row);size+=bytes.length;check(size<=maxBytes,'BUILD_TOTAL_SIZE');return {...declared[i],bytes};});
  const after=fileSet(root);
  check(same(before,after),'BUILD_INVENTORY_DRIFT');
  // Second read proves the pinned scratch did not change during capture. No
  // source recompilation; only the immutable captured module set is consumed.
  for(let i=0;i<after.length;i++)check(readExact(root,after[i]).equals(modules[i].bytes),'BUILD_BYTES_DRIFT');
  const pack=buildRuntimePack({sourceSha,lockfileSha256:hashBytes(lockfileBytes),toolchain,mainModule,modules});
  return {status:'BUILD_ONCE_PACK_CAPTURED_REVIEW_ONLY',...pack,...noAuthority,buildProvenanceAuthenticated:false};
 }catch(e){return {status:'HOLD',reason:e.message,...noAuthority,buildProvenanceAuthenticated:false};}
}
// Receipt is produced after native artifact ID assignment and independent
// exact-version Staging readback. Inputs still need authenticated custody.
export function prepareStagingRuntimeReceipt({packBytes,artifactId,workflowId,runId,attempt,stagingConfigBytes,readback}={}){
 try{
  const p=parseRuntimePack(packBytes);
  check([artifactId,workflowId,runId].every(positive)&&attempt===1&&Buffer.isBuffer(stagingConfigBytes)&&stagingConfigBytes.length>0,'STAGING_PRODUCER_IDENTITY');
  exactKeys(readback,['worker','versionId','deploymentId','trafficPercent','mainModule','modules','before','after','complete'],'STAGING_PRODUCER_READBACK');
  const r=readback,serving={versionId:r.versionId,deploymentId:r.deploymentId,trafficPercent:100};
  check(r.worker==='pino-core-staging'&&uuid(r.versionId)&&uuid(r.deploymentId)&&r.versionId!==r.deploymentId&&r.trafficPercent===100&&r.complete===true&&same(r.before,serving)&&same(r.after,serving),'STAGING_PRODUCER_SERVING_DRIFT');
  const observed=buildRuntimePack({sourceSha:p.sourceSha,lockfileSha256:p.lockfileSha256,toolchain:p.toolchain,mainModule:r.mainModule,modules:r.modules});
  check(observed.bundleSha256===p.bundleSha256&&observed.bytes.equals(p.bytes),'STAGING_PRODUCER_BYTES_DRIFT');
  const receipt={kind:'PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1',sourceSha:p.sourceSha,workflowId,runId,attempt,artifactId,archiveSha256:p.archiveSha256,bundleSha256:p.bundleSha256,versionId:r.versionId,deploymentId:r.deploymentId,stagingConfigSha256:hashBytes(stagingConfigBytes)};
  return {status:'STAGING_RUNTIME_RECEIPT_PREPARED_ONLY',receipt,bytes:Buffer.from(canonicalJson(receipt)),receiptSha256:hashCanonical(receipt),...noAuthority,producerAuthenticated:false};
 }catch(e){return {status:'HOLD',reason:e.message,...noAuthority,producerAuthenticated:false};}
}
