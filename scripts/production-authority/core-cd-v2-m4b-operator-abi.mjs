// PAP-2702: operator-assisted disposable Worker ABI; inert review only.
import {m4BootstrapScope} from './core-cd-v2-m4-bootstrap.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {check,sha,digest,uuid,exactKeys,hashCanonical,hashBytes,same,noAuthority} from './core-cd-v2-canonical.mjs';
const phases=['predecessor','distractor','candidate'];
const flags={...noAuthority,sendable:false,effectAuthorized:false,nativeProofVerified:false,independentCleanupVerified:false,hostedWriterQualified:false};
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const time=x=>Date.parse(x);
const fresh=(at,now)=>iso(at)&&iso(now)&&time(at)<=time(now)&&time(now)-time(at)<=120000;
const keys=(x,k,e)=>exactKeys(x,k.split(' '),e);
const marker=p=>p==='distractor'?'cdv2-disposable-distractor':'cdv2-disposable-predecessor';
const tag=(m,p)=>'cdv2-abi-'+m.operationId+'-'+p;
const bytes=p=>Buffer.from('export default {fetch(){return new Response("cdv2-disposable-'+p+'",{status:404})}};\n','utf8');
const bindings=(m,p)=>[{name:'DB',type:'d1',database_id:m.target.d1Id},{name:'MEDIA',type:'r2_bucket',bucket_name:m.target.r2Name},{name:'PROBE_MARKER',type:'plain_text',text:marker(p)}];
function manifest(m,now){
 keys(m,'kind operationId sourceSha scopeSha256 target bootstrapReceiptSha256 decisionSha256 issuedAt expiresAt','OP_ABI_MANIFEST_SHAPE');
 const s=m4BootstrapScope(),t=m.target;
 check(m.kind==='PINO_CDV2_OPERATOR_ABI_V1'&&uuid(m.operationId)&&sha(m.sourceSha)&&m.scopeSha256===hashCanonical(s)&&digest(m.bootstrapReceiptSha256)&&digest(m.decisionSha256),'OP_ABI_MANIFEST');
 check(iso(m.issuedAt)&&iso(m.expiresAt)&&iso(now)&&time(m.issuedAt)<=time(now)&&time(now)<time(m.expiresAt)&&time(m.expiresAt)-time(m.issuedAt)<=3600000,'OP_ABI_WINDOW');
 keys(t,'accountId workerId workerName d1Id d1Name r2Name r2Jurisdiction','OP_ABI_TARGET_SHAPE');
 check(t.accountId===s.accountId&&/^[a-f0-9]{32}$/.test(t.workerId)&&t.workerName===s.name&&uuid(t.d1Id)&&t.d1Id!==BASELINE.d1.id&&t.d1Id!=='a1eb92f1-66b8-4f03-a01b-73dfec1480f4'&&t.d1Name===s.name&&t.r2Name===s.name&&t.r2Jurisdiction==='default','OP_ABI_TARGET');
}
function inventory(m,o,n,now){
 keys(o,'target observedAt complete perimeter versions serving readbackSha256','OP_ABI_INVENTORY_SHAPE');
 check(same(o.target,m.target)&&fresh(o.observedAt,now)&&o.complete===true&&digest(o.readbackSha256),'OP_ABI_INVENTORY');
 check(same(o.perimeter,{workersDev:false,previews:false,routeCount:0,domainCount:0,scheduleCount:0}),'OP_ABI_PRIVATE_PERIMETER');
 check(Array.isArray(o.versions)&&o.versions.length===n&&new Set(o.versions.map(v=>v.id)).size===n,'OP_ABI_VERSION_COUNT');
 const rows=phases.slice(0,n).map(p=>{
  const a=o.versions.filter(v=>v.tag===tag(m,p));check(a.length===1,'OP_ABI_VERSION_TAG');
  const v=a[0];keys(v,'id tag moduleSha256 bindings','OP_ABI_VERSION_SHAPE');
  check(uuid(v.id)&&v.moduleSha256===hashBytes(bytes(p))&&same(v.bindings,bindings(m,p)),'OP_ABI_VERSION_CONTENT');return v;
 });
 check(n===0?o.serving===null:same(o.serving,{versionId:rows[0].id,percentage:100}),'OP_ABI_SERVING_DRIFT');return rows;
}
function plan(m,phase,o,now){
 manifest(m,now);const index=phases.indexOf(phase);check(index>=0,'OP_ABI_PHASE');
 const rows=inventory(m,o,index,now),body={
  main_module:'index.js',modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:bytes(phase).toString('base64')}],
  bindings:phase==='candidate'?bindings(m,phase).map(v=>v.name==='PROBE_MARKER'?{name:v.name,type:'inherit',version_id:rows[0].id}:v):bindings(m,phase),
  compatibility_date:'2026-12-12',compatibility_flags:[],annotations:{'workers/tag':tag(m,phase)}
 };
 const request={method:'POST',path:'/accounts/'+m.target.accountId+'/workers/workers/'+m.target.workerId+'/versions',query:{deploy:phase==='predecessor'},bodySha256:hashCanonical(body)};
 const intent={kind:'PINO_CDV2_OPERATOR_ABI_STEP_V1',manifestSha256:hashCanonical(m),phase,beforeSha256:hashCanonical(o),predecessorVersionId:index===0?null:rows[0].id,request,attemptBudget:1};
 return {status:'OPERATOR_ABI_REVIEW_ONLY',intent,intentSha256:hashCanonical(intent),body,...flags};
}
export function prepareOperatorAbiStep({manifest:m,phase,observation,now}={}){
 try{return plan(m,phase,observation,now)}catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
export function reviewOperatorAbiReadback({manifest:m,phase,before,after,intentSha256,now}={}){
 try{
  // Re-derive the original authorized intent at its preflight time.
  // Independent readback must remain possible after the send window closes.
  const p=plan(m,phase,before,before.observedAt);
  check(p.intentSha256===intentSha256&&time(after.observedAt)>=time(before.observedAt),'OP_ABI_INTENT_DRIFT');
  const index=phases.indexOf(phase),old=inventory(m,before,index,before.observedAt),current=inventory(m,after,index+1,now);
  check(same(current.slice(0,index),old),'OP_ABI_PRIOR_VERSION_DRIFT');
  return {status:'OPERATOR_ABI_READBACK_REVIEW_ONLY',phase,versionId:current[index].id,predecessorVersionId:current[0].id,readbackSha256:hashCanonical(after),...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
