// PAP-2702: strict synthetic native metadata decoding; no transport or authority.
// Consume bounded raw UTF-8 JSON (not caller-normalized observations). Preserve
// exact decimal semantics without weakening the integer-only manifest encoder.
import {check,plain,uuid,digest,positive,exactKeys,hashCanonical,hashBytes,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {decodeExactVersionModuleReadback} from './core-cd-v2-artifact.mjs';
import {reviewNativeTargetMetadata,prepareExactVersionUpload,nativeUploadOperationTag} from './core-cd-v2-upload-intent.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {nativeUploadAuditRequest} from './core-cd-v2-native-read.mjs';
const flags={...noAuthority,sendable:false,transportAuthenticated:false,rawEvidenceCustodyVerified:false};
const NUM=Symbol('native-decimal'),MAX=2*1024*1024;
const keys=(v,s,e)=>exactKeys(v,s.split(' '),e);
const sorted=xs=>[...xs].sort();
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const providerTime=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
function numberToken(s){
 const m=/^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
 check(m&&s.length<=256,'NATIVE_DECIMAL_GRAMMAR');
 let ds=(m[2]+(m[3]??'')).replace(/^0+/,'');
 let exp=Number(m[4]??0)-(m[3]?.length??0);
 check(Number.isSafeInteger(exp)&&Math.abs(exp)<=1024,'NATIVE_DECIMAL_EXPONENT');
 if(!ds){check(!m[1],'NATIVE_NEGATIVE_ZERO');return '0e0';}
 while(ds.endsWith('0')){ds=ds.slice(0,-1);exp++;}
 check(Number.isFinite(Number(s))&&Number(s)!==0,'NATIVE_DECIMAL_RANGE');
 return m[1]+ds+'e'+exp;
}
const isNum=x=>x!==null&&typeof x==='object'&&Object.hasOwn(x,NUM);
function integer(x){
 check(isNum(x),'NATIVE_INTEGER_TYPE');
 const n=Number(x[NUM]);check(Number.isSafeInteger(n)&&numberToken(String(n))===x[NUM],'NATIVE_INTEGER_RANGE');return n;
}
function rate(x){
 check(isNum(x)&&!x[NUM].startsWith('-'),'NATIVE_RATE_TYPE');
 const [d,e]=x[NUM].split('e'),order=d.length+Number(e)-1;
 check(d==='0'||order<0||(order===0&&x[NUM]==='1e0'),'NATIVE_RATE_RANGE');
 return x;
}
function parse(bytes,limit=MAX){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=limit,'NATIVE_METADATA_BYTES');
 const s=bytes.toString('utf8');check(Buffer.from(s,'utf8').equals(bytes),'NATIVE_METADATA_UTF8');
 let i=0,nodes=0;
 const ws=()=>{while(i<s.length&&/[ \t\r\n]/.test(s[i]))i++;};
 const str=()=>{
  const re=/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;re.lastIndex=i;
  const m=re.exec(s);check(m,'NATIVE_JSON_STRING');i=re.lastIndex;
  const v=JSON.parse(m[0]);check(Buffer.from(v,'utf8').toString('utf8')===v,'NATIVE_JSON_SURROGATE');return v;
 };
 function value(depth){
  ws();check(depth<=48&&++nodes<=100000,'NATIVE_JSON_LIMIT');
  if(s[i]==='"')return str();
  if(s[i]==='{'){
   i++;ws();const o=Object.create(null);if(s[i]==='}'){i++;return o;}
   for(;;){
    ws();const k=str();check(!Object.hasOwn(o,k)&&!['__proto__','constructor','prototype'].includes(k),'NATIVE_JSON_DUPLICATE_OR_UNSAFE_KEY');ws();check(s[i++]===':','NATIVE_JSON_COLON');o[k]=value(depth+1);ws();
    const sep=s[i++];if(sep==='}')return o;check(sep===',','NATIVE_JSON_OBJECT_SEPARATOR');
   }
  }
  if(s[i]==='['){i++;ws();const a=[];if(s[i]===']'){i++;return a;}for(;;){a.push(value(depth+1));ws();const sep=s[i++];if(sep===']')return a;check(sep===',','NATIVE_JSON_ARRAY_SEPARATOR');}}
  for(const [lit,v] of [['true',true],['false',false],['null',null]])if(s.startsWith(lit,i)){i+=lit.length;return v;}
  const re=/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;re.lastIndex=i;
  const m=re.exec(s);check(m,'NATIVE_JSON_TOKEN');i=re.lastIndex;return Object.freeze({[NUM]:numberToken(m[0])});
 }
 const v=value(0);ws();check(i===s.length&&plain(v)&&!isNum(v),'NATIVE_JSON_ROOT');return v;
}
// Every node is tagged, so a caller JSON string/array cannot masquerade as a
// decimal. Equivalent decimal lexemes normalize exactly; nearby decimals do not
// collide merely because binary floating point would round them to one value.
function typed(x){
 if(isNum(x))return ['decimal',x[NUM]];
 if(x===null)return ['null'];
 if(typeof x==='boolean')return ['boolean',x];
 if(typeof x==='string')return ['string',x];
 if(Array.isArray(x))return ['array',x.map(typed)];
 check(plain(x),'NATIVE_TYPED_OBJECT');
 return ['object',Object.keys(x).sort().map(k=>[k,typed(x[k])])];
}
const eq=(a,b)=>same(typed(a),typed(b));
function strings(a,code){check(Array.isArray(a)&&a.every(x=>typeof x==='string')&&unique(a),code);return sorted(a);}
function annotations(a){
 check(plain(a)&&Object.keys(a).every(k=>['workers/message','workers/tag','workers/triggered_by'].includes(k))&&Object.values(a).every(v=>typeof v==='string'),'NATIVE_ANNOTATIONS');return a;
}
function normalizeBindings(a){
 check(Array.isArray(a)&&a.length>0&&a.length<=128,'NATIVE_BINDING_INVENTORY');
 const rows=a.map(x=>{
  check(plain(x)&&typeof x.name==='string'&&/^[A-Z][A-Z0-9_]{0,127}$/.test(x.name),'NATIVE_BINDING_NAME');
  const {name,type}=x;
  switch(type){
   case 'd1':{
    const fields=Object.keys(x);
    check(fields.every(k=>['name','type','id','database_id'].includes(k))&&Object.hasOwn(x,'database_id')&&uuid(x.database_id)&&(!Object.hasOwn(x,'id')||x.id===x.database_id),'NATIVE_D1_ALIAS');
    return {name,type,database_id:x.database_id};
   }
   case 'r2_bucket':keys(x,'name type bucket_name','NATIVE_R2_SHAPE');check(typeof x.bucket_name==='string'&&x.bucket_name.length>0,'NATIVE_R2_NAME');return {name,type,bucket_name:x.bucket_name};
   case 'version_metadata':
   case 'secret_text':keys(x,'name type','NATIVE_REDACTED_BINDING');return {name,type};
   case 'plain_text':keys(x,'name type text','NATIVE_PLAIN_BINDING');check(typeof x.text==='string'&&x.text.length<=16384,'NATIVE_PLAIN_VALUE');return {name,type,text:x.text};
   case 'ratelimit':{
    keys(x,'name type namespace_id simple','NATIVE_RATE_LIMIT_BINDING');keys(x.simple,'limit period','NATIVE_RATE_LIMIT_SIMPLE');
    const limit=integer(x.simple.limit),period=integer(x.simple.period);
    check(typeof x.namespace_id==='string'&&/^\d+$/.test(x.namespace_id)&&positive(limit)&&[10,60].includes(period),'NATIVE_RATE_LIMIT_VALUE');
    return {name,type,namespace_id:x.namespace_id,simple:{limit,period}};
   }
   default:throw Error('NATIVE_UNSUPPORTED_BINDING');
  }
 });
 check(unique(rows.map(x=>x.name)),'NATIVE_DUPLICATE_BINDING');return rows.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
}
function version(v,id){
 keys(v,'annotations author_id bindings compatibility_date compatibility_flags created_on env id main_module number source startup_time_ms urls usage_model','NATIVE_VERSION_SCHEMA_UNQUALIFIED');
 check(v.id===id&&uuid(v.id)&&providerTime(v.created_on)&&positive(integer(v.number))&&integer(v.startup_time_ms)>=0&&typeof v.author_id==='string'&&typeof v.source==='string'&&typeof v.main_module==='string'&&v.main_module.length>0&&Array.isArray(v.urls)&&v.urls.length===0,'NATIVE_VERSION_ID_OR_PERIMETER');
 const bindings=normalizeBindings(v.bindings);
 check(plain(v.env),'NATIVE_ENV_MAP');
 const env=Object.entries(v.env).map(([name,x])=>{check(plain(x)&&!Object.hasOwn(x,'name'),'NATIVE_ENV_ROW');return {...x,name};});
 check(same(bindings,normalizeBindings(env)),'NATIVE_ENV_BINDING_CONFLICT');
 check(typeof v.compatibility_date==='string'&&v.usage_model==='standard','NATIVE_VERSION_RUNTIME');
 return {id:v.id,bindings,compatibilityDate:v.compatibility_date,compatibilityFlags:strings(v.compatibility_flags,'NATIVE_COMPAT_FLAGS'),usageModel:v.usage_model,annotations:annotations(v.annotations)};
}
function deployment(d){
 keys(d,'annotations created_on id source strategy versions','NATIVE_DEPLOYMENT_SHAPE');
 annotations(d.annotations);
 check(uuid(d.id)&&providerTime(d.created_on)&&typeof d.source==='string'&&d.strategy==='percentage'&&Array.isArray(d.versions)&&d.versions.length===1,'NATIVE_DEPLOYMENT_PIN');
 const v=d.versions[0];keys(v,'percentage version_id','NATIVE_DEPLOYMENT_VERSION');
 check(uuid(v.version_id)&&integer(v.percentage)===100,'NATIVE_DEPLOYMENT_TRAFFIC');return {versionId:v.version_id,deploymentId:d.id,trafficPercent:100};
}
function settings(s){
 keys(s,'annotations bindings compatibility_date compatibility_flags logpush observability placement tags tail_consumers usage_model','NATIVE_SCRIPT_SETTINGS_SCHEMA_UNQUALIFIED');
 check(typeof s.compatibility_date==='string'&&s.usage_model==='standard'&&typeof s.logpush==='boolean'&&plain(s.placement)&&Object.keys(s.placement).length===0&&Array.isArray(s.tail_consumers)&&s.tail_consumers.length===0,'NATIVE_SCRIPT_POLICY_UNQUALIFIED');
 const o=s.observability;keys(o,'enabled head_sampling_rate redact_query_string logs traces','NATIVE_OBSERVABILITY_SHAPE');
 keys(o.logs,'enabled head_sampling_rate persist invocation_logs','NATIVE_LOGS_SHAPE');keys(o.traces,'enabled persist head_sampling_rate','NATIVE_TRACES_SHAPE');
 for(const x of [o.enabled,o.redact_query_string,o.logs.enabled,o.logs.persist,o.logs.invocation_logs,o.traces.enabled,o.traces.persist])check(typeof x==='boolean','NATIVE_OBSERVABILITY_BOOLEAN');
 for(const x of [o.head_sampling_rate,o.logs.head_sampling_rate,o.traces.head_sampling_rate])rate(x);
 return {bindings:normalizeBindings(s.bindings),compatibilityDate:s.compatibility_date,compatibilityFlags:strings(s.compatibility_flags,'NATIVE_SCRIPT_FLAGS'),usageModel:s.usage_model,annotations:annotations(s.annotations),policy:{logpush:s.logpush,placement:s.placement,tags:strings(s.tags,'NATIVE_TAGS'),tail_consumers:s.tail_consumers,observability:o}};
}
function schedules(s){
 keys(s,'schedules','NATIVE_SCHEDULE_SHAPE');check(Array.isArray(s.schedules)&&s.schedules.length<=16,'NATIVE_SCHEDULE_COUNT');
 const a=s.schedules.map(x=>{keys(x,'created_on cron modified_on','NATIVE_SCHEDULE_ROW');check(providerTime(x.created_on)&&providerTime(x.modified_on)&&typeof x.cron==='string'&&x.cron.length>0,'NATIVE_SCHEDULE_VALUE');return x;});
 check(unique(a.map(x=>x.cron)),'NATIVE_DUPLICATE_SCHEDULE');return a.sort((a,b)=>a.cron<b.cron?-1:a.cron>b.cron?1:0);
}
export {
 parse as decodeNativeMetadata,
 integer as decodeNativeInteger,
 version as decodeNativeWorkerVersion,
 deployment as decodeNativeWorkerDeployment,
};
function review(input,manifest=null){
 const effect=manifest!==null;
 const {environment,target,configBytes,candidateVersionId=null,expectedScriptSettingsSha256=null,records,now}=input;
 const stage=environment==='staging',worker=stage?'pino-core-staging':BASELINE.worker;
 check((stage||environment==='production')&&target.accountId===BASELINE.accountId&&target.worker===worker&&uuid(target.predecessorVersionId)&&uuid(target.predecessorDeploymentId)&&target.predecessorVersionId!==target.predecessorDeploymentId&&iso(now),'NATIVE_METADATA_TARGET');
 const candidate=candidateVersionId!==null;
 check(candidate?(uuid(candidateVersionId)&&![target.predecessorVersionId,target.predecessorDeploymentId].includes(candidateVersionId)&&digest(expectedScriptSettingsSha256)):expectedScriptSettingsSha256===null,'NATIVE_CANDIDATE_OR_POLICY_PIN');
 check(!effect||(candidate&&!stage&&same(manifest.target,target)),'NATIVE_EFFECT_TARGET');
 keys(records,effect?'before predecessor candidate modules settings subdomain schedules after':candidate?'before predecessor candidate settings subdomain schedules after':'before predecessor settings subdomain schedules after','NATIVE_RECORD_SET');
 const base='/accounts/'+target.accountId+'/workers/',script=base+'scripts/'+worker,vers=base+'workers/'+worker+'/versions/';
 const provenance=[];let last=0;
 function read(role,path,query={}){
  const rec=records[role];keys(rec,'request bytes observedAt','NATIVE_RECORD_SHAPE');keys(rec.request,'method path query','NATIVE_REQUEST_SHAPE');
  check(same(rec.request,{method:'GET',path,query})&&iso(rec.observedAt)&&Date.parse(rec.observedAt)>=last&&Date.parse(rec.observedAt)<=Date.parse(now)&&Date.parse(now)-Date.parse(rec.observedAt)<=120000,'NATIVE_REQUEST_OR_CLOCK');
  last=Date.parse(rec.observedAt);
  const env=parse(rec.bytes,role==='modules'?64*1024*1024:MAX),dep=role==='before'||role==='after';
  keys(env,dep?'success errors messages result result_info':'success errors messages result','NATIVE_ENVELOPE');
  check(env.success===true&&Array.isArray(env.errors)&&env.errors.length===0&&Array.isArray(env.messages)&&env.messages.length===0&&plain(env.result),'NATIVE_GET_FAILED');
  if(dep){const p=env.result_info;keys(p,'page per_page count total_count total_pages','NATIVE_DEPLOYMENT_PAGE');keys(env.result,'deployments','NATIVE_DEPLOYMENT_LIST');
   const rows=env.result.deployments;check(Array.isArray(rows)&&rows.length>0&&rows.length<=2&&integer(p.page)===1&&integer(p.per_page)===2&&integer(p.count)===rows.length&&integer(p.total_count)>=rows.length&&integer(p.total_pages)===Math.ceil(integer(p.total_count)/2),'NATIVE_DEPLOYMENT_PAGE_DRIFT');
  }
  provenance.push({role,request:rec.request,observedAt:rec.observedAt});return env.result;
 }
 const before=read('before',script+'/deployments',{per_page:2}),serving=deployment(before.deployments[0]);
 const expected={versionId:target.predecessorVersionId,deploymentId:target.predecessorDeploymentId,trafficPercent:100};
 check(same(serving,expected),'NATIVE_PREDECESSOR_DRIFT');
 const prev=version(read('predecessor',vers+target.predecessorVersionId),target.predecessorVersionId);
 const candidateRaw=candidate?read('candidate',vers+candidateVersionId):null;
 const current=candidate?version(candidateRaw,candidateVersionId):prev;
 let moduleResponse=null;
 if(effect){
  const raw=read('modules',vers+candidateVersionId,{include:'modules'});
  const {modules,...metadata}=raw;
  check(Array.isArray(modules)&&eq(metadata,candidateRaw),'NATIVE_MODULE_METADATA_CONFLICT');
  moduleResponse={success:true,errors:[],result:{id:raw.id,main_module:raw.main_module,modules}};
 }
 const st=settings(read('settings',script+'/settings'));
 const sub=read('subdomain',script+'/subdomain');keys(sub,'enabled previews_enabled','NATIVE_SUBDOMAIN_SHAPE');check(sub.enabled===false&&sub.previews_enabled===false,'NATIVE_PUBLIC_PERIMETER');
 const cron=schedules(read('schedules',script+'/schedules'));
 const after=read('after',script+'/deployments',{per_page:2});
 check(same(deployment(after.deployments[0]),serving)&&eq(before,after),'NATIVE_DEPLOYMENT_BRACKET_DRIFT');
 // Compare raw typed inventories before redaction. Runtime-managed ZALO_APP_ID
 // is compared within this decoder, never exposed or hashed on its own.
 check(same(prev.bindings,current.bindings)&&same(prev.bindings,st.bindings),'NATIVE_BINDING_READBACK_DRIFT');
 for(const v of [current,st])check(v.compatibilityDate===prev.compatibilityDate&&same(v.compatibilityFlags,prev.compatibilityFlags)&&v.usageModel===prev.usageModel,'NATIVE_RUNTIME_READBACK_DRIFT');
 check(eq(st.annotations,prev.annotations)||(candidate&&eq(st.annotations,current.annotations)),'NATIVE_SCRIPT_ANNOTATION_ALIAS');
 const redact=rows=>rows.map(r=>!stage&&r.name==='ZALO_APP_ID'&&r.type==='plain_text'?{name:r.name,type:r.type}:r);
 const scriptSettingsSha256=hashCanonical({kind:'PINO_NATIVE_SCRIPT_POLICY_DECIMAL_V1',policy:typed({compatibility_date:st.compatibilityDate,compatibility_flags:st.compatibilityFlags,usage_model:st.usageModel,...st.policy,subdomain:sub,schedules:cron})});
 check(!candidate||scriptSettingsSha256===expectedScriptSettingsSha256,'NATIVE_SCRIPT_POLICY_DRIFT');
 const observation={accountId:target.accountId,worker,serving,observedAt:records.after.observedAt,complete:true,versionBindings:redact(current.bindings),settingsBindings:redact(st.bindings),compatibilityDate:current.compatibilityDate,compatibilityFlags:current.compatibilityFlags,usageModel:current.usageModel,workersDev:sub.enabled,previewUrls:sub.previews_enabled,cronSchedules:cron.map(x=>x.cron),scriptSettingsSha256};
 const q=reviewNativeTargetMetadata({environment,target,configBytes,observation,now});
 check(q.status==='NATIVE_TARGET_METADATA_REVIEW_ONLY','NATIVE_EFFECTIVE_CONTRACT:'+String(q.reason??'HOLD'));
 let bundleSha256=null;
 if(effect){
  // Both deployments and the complete metadata in the module response
  // have already been checked from this one ordered raw bracket.
  const envelope={success:true,errors:[],result:{deployments:[{id:serving.deploymentId,versions:[{version_id:serving.versionId,percentage:serving.trafficPercent}]}]}};
  const p=decodeExactVersionModuleReadback({manifest,mode:'NON_SERVING_PRODUCTION',candidateVersionId,request:records.modules.request,versionResponse:moduleResponse,deploymentsBefore:envelope,deploymentsAfter:envelope});
  check(p.status==='CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY'&&same(p.observedPredecessor,serving),'NATIVE_EFFECT_MODULE_DRIFT');
  bundleSha256=p.bundleSha256;
 }
 const evidence={kind:effect?'PINO_NATIVE_UPLOAD_EFFECT_SHAPE_V1':'PINO_NATIVE_METADATA_SHAPE_V1',environment,versionId:current.id,provenance,serving,effectiveBindingSha256:q.effectiveBindingSha256,scriptSettingsSha256,observationSha256:hashCanonical(observation),...(effect?{bundleSha256}:{})};
 return {status:effect?'NATIVE_UPLOAD_EFFECT_SHAPE_REVIEW_ONLY':'NATIVE_METADATA_SHAPE_REVIEW_ONLY',metadataVersionId:current.id,observation,evidenceSha256:hashCanonical(evidence),...(effect?{bundleSha256}:{}),...flags};
}
export function reviewNativeUploadMetadata(input={}){
 try{return review(input);}catch(e){return {status:'HOLD',reason:e instanceof Error&&/^[A-Z0-9_:-]+$/.test(e.message)?e.message:'NATIVE_METADATA_INVALID',...flags};}
}


 // This comparison is used only after both snapshots pass the full decoder.
// The immutable predecessor's raw semantic metadata (including runtime-managed
// plain text, never returned) must not change between arm, claim and readback.
export function sameNativePredecessorMetadata(first,second){
 try{
  const a=parse(first?.predecessor?.bytes),b=parse(second?.predecessor?.bytes);
  return a.success===true&&b.success===true&&eq(a.result,b.result);
 }catch{return false;}
}
export function reviewNativeUploadEffect({manifest,...input}={}){
 try{
  check(manifest&&input.candidateVersionId!==null&&input.candidateVersionId!==undefined,'NATIVE_EFFECT_INPUT');
  return review(input,manifest);
 }catch(e){return {status:'HOLD',reason:e instanceof Error&&/^[A-Z0-9_:-]+$/.test(e.message)?e.message:'NATIVE_EFFECT_INVALID',...flags};}
}

// Only the protected host may supply the actual authenticated read transport
 // and trusted clock; a synthetic callback does not prove credential custody.
// Raw snapshot handoff is for the internal custody boundary only. The public
// metadata review below deliberately strips raw bytes. This is not provider
// authentication, durable storage, or authority to send any effect.
export async function collectNativeUploadSnapshot({environment,target,configBytes,candidateVersionId=null,expectedScriptSettingsSha256=null,manifest=null,readCloudflareMetadata,readCloudflareUploadModules,readCloudflareUploadInventory,includeInventory=false,clock}={}){
 let providerStop=false;
 try{
  const worker=environment==='staging'?'pino-core-staging':BASELINE.worker;
  check(['staging','production'].includes(environment)&&target?.accountId===BASELINE.accountId&&target.worker===worker&&uuid(target.predecessorVersionId)&&uuid(target.predecessorDeploymentId)&&target.predecessorVersionId!==target.predecessorDeploymentId&&typeof readCloudflareMetadata==='function'&&typeof clock==='function','NATIVE_COLLECTOR_ADMISSION');
  check(candidateVersionId===null?expectedScriptSettingsSha256===null:uuid(candidateVersionId)&&![target.predecessorVersionId,target.predecessorDeploymentId].includes(candidateVersionId)&&digest(expectedScriptSettingsSha256),'NATIVE_COLLECTOR_CANDIDATE');
  const base='/accounts/'+target.accountId+'/workers/',script=base+'scripts/'+worker,vers=base+'workers/'+worker+'/versions/';
  const effect=manifest!==null;
  check(typeof includeInventory==='boolean'&&(!includeInventory||(environment==='production'&&typeof readCloudflareUploadInventory==='function'&&(candidateVersionId===null||effect))),'NATIVE_COLLECTOR_INVENTORY_SCOPE');
  check(!effect||(environment==='production'&&same(manifest.target,target)&&candidateVersionId!==null&&typeof readCloudflareUploadModules==='function'),'NATIVE_COLLECTOR_EFFECT_SCOPE');
  const requests=[['before',script+'/deployments',{per_page:2}],['predecessor',vers+target.predecessorVersionId,{}],...(candidateVersionId===null?[]:[['candidate',vers+candidateVersionId,{}]]),...(effect?[['modules',vers+candidateVersionId,{include:'modules'}]]:[]),['settings',script+'/settings',{}],['subdomain',script+'/subdomain',{}],['schedules',script+'/schedules',{}],...(includeInventory?[['inventory',vers.slice(0,-1),{page:1,per_page:100}]]:[]),['after',script+'/deployments',{per_page:2}]];
  const records={},expected={versionId:target.predecessorVersionId,deploymentId:target.predecessorDeploymentId,trafficPercent:100};
  const started=clock();check(iso(started),'NATIVE_COLLECTOR_CLOCK');
  let last=Date.parse(started),before=null,prev=null,current=null,currentRaw=null;
  for(const [role,path,query] of requests){
   const request={method:'GET',path,query};
   // Stop the sequence on first denied or malformed response. No retry.
   let bytes;
   try{bytes=await (role==='modules'?readCloudflareUploadModules:role==='inventory'?readCloudflareUploadInventory:readCloudflareMetadata)(request);}
   catch{providerStop=true;throw Error('NATIVE_COLLECTOR_PROVIDER_STOP');}
   const observedAt=clock();
   check(iso(observedAt)&&Date.parse(observedAt)>=last&&Date.parse(observedAt)-Date.parse(started)<=120000,'NATIVE_COLLECTOR_WINDOW');
   last=Date.parse(observedAt);
   const envelope=parse(bytes,role==='modules'?64*1024*1024:MAX),dep=role==='before'||role==='after';
   if(envelope.success!==true||!Array.isArray(envelope.errors)||envelope.errors.length||!Array.isArray(envelope.messages)||envelope.messages.length){providerStop=true;throw Error('NATIVE_COLLECTOR_PROVIDER_STOP');}
   if(role==='inventory'){
    const rec={request,bytes:Buffer.from(bytes),observedAt};
    const rows=creationInventory(rec,target,records.schedules.observedAt,observedAt);
    const prior=parse(records.predecessor.bytes).result;
    check(rows.some(v=>v.id===target.predecessorVersionId&&eq(v,prior)),'NATIVE_COLLECTOR_INVENTORY_PREDECESSOR');
    if(effect)check(rows[0].id===candidateVersionId&&eq(rows[0],currentRaw),'NATIVE_COLLECTOR_INVENTORY_CANDIDATE');
    else check(rows.length<100,'NATIVE_COLLECTOR_INVENTORY_NO_ROOM');
    records[role]=rec;continue;
   }
   keys(envelope,dep?'success errors messages result result_info':'success errors messages result','NATIVE_COLLECTOR_ENVELOPE');
   const r=envelope.result;check(plain(r),'NATIVE_COLLECTOR_RESULT');
   if(dep){
    keys(r,'deployments','NATIVE_COLLECTOR_DEPLOYMENT_LIST');
    const p=envelope.result_info;keys(p,'page per_page count total_count total_pages','NATIVE_COLLECTOR_DEPLOYMENT_PAGE');
    check(Array.isArray(r.deployments)&&r.deployments.length>0&&r.deployments.length<=2&&integer(p.page)===1&&integer(p.per_page)===2&&integer(p.count)===r.deployments.length&&integer(p.total_count)>=r.deployments.length&&integer(p.total_pages)===Math.ceil(integer(p.total_count)/2),'NATIVE_COLLECTOR_DEPLOYMENT_PAGE_DRIFT');
    check(same(deployment(r.deployments[0]),expected),'NATIVE_COLLECTOR_SERVING_DRIFT');
    if(role==='before')before=r;else check(eq(before,r),'NATIVE_COLLECTOR_BRACKET_DRIFT');
   }else if(role==='predecessor'){prev=version(r,target.predecessorVersionId);current=prev;}
   else if(role==='candidate'){
    current=version(r,candidateVersionId);currentRaw=r;
    check(same(prev.bindings,current.bindings)&&prev.compatibilityDate===current.compatibilityDate&&same(prev.compatibilityFlags,current.compatibilityFlags)&&prev.usageModel===current.usageModel,'NATIVE_COLLECTOR_CANDIDATE_DRIFT');
   }else if(role==='modules'){
    const {modules,...metadata}=r;
    check(Array.isArray(modules)&&eq(metadata,currentRaw),'NATIVE_COLLECTOR_MODULE_METADATA_DRIFT');
    const e={success:true,errors:[],result:{deployments:[{id:expected.deploymentId,versions:[{version_id:expected.versionId,percentage:100}]}]}};
    const q=decodeExactVersionModuleReadback({manifest,mode:'NON_SERVING_PRODUCTION',candidateVersionId,request,versionResponse:{success:true,errors:[],result:{id:r.id,main_module:r.main_module,modules}},deploymentsBefore:e,deploymentsAfter:e});
    check(q.status==='CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY','NATIVE_COLLECTOR_MODULE_DRIFT');
   }else if(role==='settings'){
    const s=settings(r);
    check(same(prev.bindings,s.bindings)&&prev.compatibilityDate===s.compatibilityDate&&same(prev.compatibilityFlags,s.compatibilityFlags)&&prev.usageModel===s.usageModel&&(eq(s.annotations,prev.annotations)||eq(s.annotations,current.annotations)),'NATIVE_COLLECTOR_SETTINGS_DRIFT');
   }else if(role==='subdomain'){
    keys(r,'enabled previews_enabled','NATIVE_COLLECTOR_SUBDOMAIN');check(r.enabled===false&&r.previews_enabled===false,'NATIVE_COLLECTOR_PUBLIC_PERIMETER');
   }else if(role==='schedules')schedules(r);
   records[role]={request,bytes:Buffer.from(bytes),observedAt};
  }
  const now=clock();check(iso(now)&&Date.parse(now)>=last&&Date.parse(now)-Date.parse(started)<=120000,'NATIVE_COLLECTOR_FINAL_CLOCK');
  const {inventory,...metadata}=records;
  const proof=review({environment,target,configBytes,candidateVersionId,expectedScriptSettingsSha256,records:metadata,now},manifest);
  return {status:'NATIVE_RAW_SNAPSHOT_REVIEW_ONLY',proof,records,observedAt:now,...flags};
 }catch{return {status:'HOLD',reason:providerStop?'NATIVE_COLLECTOR_PROVIDER_STOP':'NATIVE_METADATA_COLLECTION_STOP',providerStop,...flags};}
}
export async function collectNativeUploadMetadata(input={}){
 const r=await collectNativeUploadSnapshot(input);
 return r.status==='NATIVE_RAW_SNAPSHOT_REVIEW_ONLY'?r.proof:r;
}


// PAP-2702/PAP-2703: native creation attribution is a separate, source-only
// proof contract. A complete bounded inventory is required. A first page of
// a larger inventory must HOLD, never serve as proof of absence.
function creationInventory(rec,target,earliest,latest){
 keys(rec,'request bytes observedAt','NATIVE_CREATION_INVENTORY_RECORD');
 const request={method:'GET',path:'/accounts/'+target.accountId+'/workers/workers/'+target.worker+'/versions',query:{page:1,per_page:100}};
 check(same(rec.request,request)&&iso(rec.observedAt)&&Date.parse(rec.observedAt)>=Date.parse(earliest)&&Date.parse(rec.observedAt)<=Date.parse(latest),'NATIVE_CREATION_INVENTORY_SCOPE');
 const env=parse(rec.bytes),p=env.result_info;
 keys(env,'success errors messages result result_info','NATIVE_CREATION_INVENTORY_ENVELOPE');
 keys(p,'page per_page count total_count','NATIVE_CREATION_INVENTORY_PAGE');
 check(env.success===true&&Array.isArray(env.errors)&&!env.errors.length&&Array.isArray(env.messages)&&!env.messages.length&&Array.isArray(env.result)&&env.result.length>0&&env.result.length<=100&&integer(p.page)===1&&integer(p.per_page)===100&&integer(p.count)===env.result.length&&integer(p.total_count)===env.result.length,'NATIVE_CREATION_INVENTORY_INCOMPLETE');
 const rows=env.result;
 for(const row of rows){
  // Native historical list rows may carry author_email; only this observed
  // optional field is admitted. Validate it without returning or logging it.
  // Full lossless row equality below still includes it; never strip it from
  // the inventory proof or accept it as a substitute for author_id.
  const {author_email,...metadata}=row;
  check(!Object.hasOwn(row,'author_email')||(typeof author_email==='string'&&author_email.length<=320&&/^[^\s@]+@[^\s@]+$/.test(author_email)),'NATIVE_CREATION_INVENTORY_AUTHOR_SHAPE');
  version(metadata,row.id);
 }
 check(unique(rows.map(r=>r.id))&&unique(rows.map(r=>integer(r.number)))&&rows.every((r,i)=>i===0||integer(rows[i-1].number)>integer(r.number)),'NATIVE_CREATION_INVENTORY_ORDER');
 return rows;
}
// A claim must have room for a complete post-effect inventory, and its
// deterministic request tag must not already exist. This proof is replayed
// from the same encrypted snapshot as the exact native claim metadata.
export function reviewNativeUploadClaimInventory({manifest,state,records,inventory}={}){
 try{
  const v=validateCandidate(manifest),target=manifest.target,owner=state?.owner;
  check(state.phase==='ARMED'&&state.armed?.claim===null&&owner?.candidateSha256===v.candidateSha256,'NATIVE_CREATION_PRECLAIM_STATE');
  const tag=nativeUploadOperationTag({target,candidateSha256:v.candidateSha256,operationId:owner.operationId,authoritySha256:owner.authoritySha256});
  const rows=creationInventory(inventory,target,records.schedules.observedAt,records.after.observedAt);
  const prior=parse(records.predecessor.bytes).result;
  check(rows.length<100&&rows.some(r=>r.id===target.predecessorVersionId&&eq(r,prior))&&!rows.some(r=>r.annotations['workers/tag']===tag),'NATIVE_CREATION_PRECLAIM_INVENTORY');
  return {status:'NATIVE_CREATION_CLAIM_INVENTORY_SHAPE_ONLY',evidenceSha256:hashCanonical({kind:'PINO_CREATION_CLAIM_INVENTORY_V1',request:inventory.request,observedAt:inventory.observedAt,rawSha256:hashBytes(inventory.bytes),tag,operationId:owner.operationId}),...flags};
 }catch{return {status:'HOLD',reason:'NATIVE_CREATION_CLAIM_INVENTORY_INVALID',...flags};}
}
export function reviewNativeUploadCreationAttribution({manifest,state,packBytes,configBytes,claimRecords,claimInventory,effectRecords,effectInventory,candidateVersionId,now}={}){
 try{
  const v=validateCandidate(manifest),target=manifest.target,owner=state?.owner,arm=state?.armed,claim=arm?.claim;
  check(['ARMED','RECONCILING'].includes(state?.phase)&&owner?.candidateSha256===v.candidateSha256&&uuid(owner.operationId)&&digest(owner.authoritySha256)&&arm?.action==='UPLOAD_NON_SERVING'&&digest(arm.nativeRequestSha256)&&digest(arm.effectiveBindingSha256)&&digest(arm.scriptSettingsSha256)&&uuid(claim?.claimId)&&digest(claim.authorityReadbackSha256)&&iso(claim.claimedAt)&&iso(owner.expiresAt)&&Date.parse(claim.claimedAt)<Date.parse(owner.expiresAt)&&iso(now)&&Date.parse(now)>=Date.parse(claim.claimedAt),'NATIVE_CREATION_EXACT_CLAIM');
  const at=claim.claimedAt;
  const c=reviewNativeUploadMetadata({environment:'production',target,configBytes,records:claimRecords,now:at});
  check(c.status==='NATIVE_METADATA_SHAPE_REVIEW_ONLY'&&c.observation.scriptSettingsSha256===arm.scriptSettingsSha256,'NATIVE_CREATION_CLAIM_METADATA');
  const attribution={operationId:owner.operationId,authoritySha256:owner.authoritySha256};
  const u=prepareExactVersionUpload({environment:'production',manifest,packBytes,configBytes,observation:c.observation,now:at,attribution});
  check(u.status==='EXACT_VERSION_UPLOAD_REVIEW_ONLY'&&u.requestSha256===arm.nativeRequestSha256&&u.effectiveBindingSha256===arm.effectiveBindingSha256&&u.scriptSettingsSha256===arm.scriptSettingsSha256,'NATIVE_CREATION_REQUEST_DRIFT');
  const tag=nativeUploadOperationTag({target,candidateSha256:v.candidateSha256,...attribution});
  check(Date.parse(effectRecords.before.observedAt)>=Date.parse(at)&&sameNativePredecessorMetadata(claimRecords,effectRecords),'NATIVE_CREATION_PREDECESSOR_DRIFT');
  const e=reviewNativeUploadEffect({environment:'production',target,configBytes,manifest,records:effectRecords,now,candidateVersionId,expectedScriptSettingsSha256:arm.scriptSettingsSha256});
  check(e.status==='NATIVE_UPLOAD_EFFECT_SHAPE_REVIEW_ONLY','NATIVE_CREATION_EFFECT_METADATA');
  const before=creationInventory(claimInventory,target,claimRecords.schedules.observedAt,claimRecords.after.observedAt);
  const after=creationInventory(effectInventory,target,effectRecords.schedules.observedAt,effectRecords.after.observedAt);
  const prior=before.find(r=>r.id===target.predecessorVersionId);
  const rawPrior=parse(claimRecords.predecessor.bytes).result,rawCandidate=parse(effectRecords.candidate.bytes).result;
  check(prior&&eq(prior,rawPrior)&&!before.some(r=>r.id===candidateVersionId||r.annotations['workers/tag']===tag),'NATIVE_CREATION_PREEXISTING_OR_PREDECESSOR');
  check(after.length===before.length+1&&after[0].id===candidateVersionId&&eq(after[0],rawCandidate)&&integer(after[0].number)===integer(before[0].number)+1&&before.every((r,i)=>eq(r,after[i+1])),'NATIVE_CREATION_NOT_UNIQUE_ADDITION');
  check(after[0].annotations['workers/tag']===tag&&after.filter(r=>r.annotations['workers/tag']===tag).length===1&&after[0].annotations['workers/triggered_by']==='version_upload','NATIVE_CREATION_TAG_OR_ORIGIN');
  const created=Date.parse(after[0].created_on);
  check(created>Date.parse(at)&&created<=Date.parse(effectInventory.observedAt)&&created<=Date.parse(effectRecords.candidate.observedAt),'NATIVE_CREATION_TIME_NOT_PROVEN');
  // A normalized inventory is not a provider audit or independent exclusive
  // writer proof. Do not use this shape review alone as a durable APPLIED.
  const evidence={kind:'PINO_NATIVE_UPLOAD_CREATION_SHAPE_V1',operationId:owner.operationId,claimId:claim.claimId,claimedAt:at,candidateSha256:v.candidateSha256,nativeRequestSha256:u.requestSha256,candidateVersionId,createdOn:after[0].created_on,tag,priorCount:before.length,afterCount:after.length,claimMetadataSha256:c.evidenceSha256,effectMetadataSha256:e.evidenceSha256,beforeInventorySha256:hashCanonical(typed(before)),afterInventorySha256:hashCanonical(typed(after)),claimInventoryAt:claimInventory.observedAt,effectInventoryAt:effectInventory.observedAt};
  return {status:'NATIVE_UPLOAD_CREATION_SHAPE_REVIEW_ONLY',evidenceSha256:hashCanonical(evidence),operationId:owner.operationId,claimId:claim.claimId,candidateVersionId,priorCount:before.length,afterCount:after.length,providerAuditVerified:false,exclusiveWriterVerified:false,creationAttributionVerified:false,...flags};
 }catch(e){return {status:'HOLD',reason:e instanceof Error&&/^[A-Z0-9_:-]+$/.test(e.message)?e.message:'NATIVE_CREATION_ATTRIBUTION_INVALID',providerAuditVerified:false,exclusiveWriterVerified:false,creationAttributionVerified:false,...flags};}
}


// Audit v2 can correlate a response UUID and Ray ID with a broker receipt,
// but the observed historical upload record contains no request body. This
// standalone fixture reviewer never authenticates the receipt or grants send.
const hex32=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const ray=v=>typeof v==='string'&&/^[a-f0-9]{16}$/.test(v);
const auditFlags={...flags,providerAuditVerified:false,exclusiveWriterVerified:false,creationAttributionVerified:false,sendReceiptAuthenticated:false};
// Independently rederive a response receipt before effect/audit collection.
export function reviewSyntheticUploadResponseReceipt({manifest,state,packBytes,configBytes,claimRecords,syntheticReceipt:r,now}={}){
 try{
  const v=validateCandidate(manifest),target=manifest.target,owner=state?.owner,arm=state?.armed,claim=arm?.claim;
  check(['ARMED','RECONCILING'].includes(state?.phase)&&owner?.candidateSha256===v.candidateSha256&&arm?.action==='UPLOAD_NON_SERVING'&&uuid(owner.operationId)&&digest(owner.authoritySha256)&&uuid(claim?.claimId)&&iso(claim.claimedAt)&&iso(owner.expiresAt)&&iso(now),'NATIVE_RECEIPT_EXACT_CLAIM');
  keys(r,'kind operationId claimId authoritySha256 candidateSha256 nativeRequestSha256 bodySha256 sentAt receivedAt cfRayId responseVersionId statusCode','NATIVE_AUDIT_RECEIPT_SHAPE');
  const md=reviewNativeUploadMetadata({environment:'production',target,configBytes,records:claimRecords,now:claim.claimedAt});
  check(md.status==='NATIVE_METADATA_SHAPE_REVIEW_ONLY','NATIVE_AUDIT_CLAIM_METADATA');
  const u=prepareExactVersionUpload({environment:'production',manifest,packBytes,configBytes,observation:md.observation,now:claim.claimedAt,attribution:{operationId:owner.operationId,authoritySha256:owner.authoritySha256}});
  check(u.status==='EXACT_VERSION_UPLOAD_REVIEW_ONLY'&&r.kind==='PINO_SYNTHETIC_UPLOAD_RESPONSE_RECEIPT_V1'&&r.operationId===owner.operationId&&r.claimId===claim.claimId&&r.authoritySha256===owner.authoritySha256&&r.candidateSha256===owner.candidateSha256&&r.nativeRequestSha256===arm.nativeRequestSha256&&r.nativeRequestSha256===u.requestSha256&&r.bodySha256===u.request.bodySha256&&u.effectiveBindingSha256===arm.effectiveBindingSha256&&u.scriptSettingsSha256===arm.scriptSettingsSha256&&uuid(r.responseVersionId)&&r.responseVersionId!==target.predecessorVersionId&&r.statusCode===200&&ray(r.cfRayId),'NATIVE_AUDIT_RECEIPT_IDENTITY');
  check(iso(r.sentAt)&&iso(r.receivedAt)&&Date.parse(r.sentAt)>Date.parse(claim.claimedAt)&&Date.parse(r.sentAt)<Date.parse(owner.expiresAt)&&Date.parse(r.receivedAt)>=Date.parse(r.sentAt)&&Date.parse(r.receivedAt)<=Date.parse(now),'NATIVE_AUDIT_RECEIPT_CLOCK');
  const auditRequest=nativeUploadAuditRequest({claimedAt:claim.claimedAt,receivedAt:r.receivedAt});
  return {status:'SYNTHETIC_UPLOAD_RESPONSE_SHAPE_ONLY',evidenceSha256:hashCanonical(r),request:{method:u.request.method,path:u.request.path,query:u.request.query},auditRequest,candidateVersionId:r.responseVersionId,...auditFlags};
 }catch(e){return {status:'HOLD',reason:e instanceof Error&&/^[A-Z0-9_:-]+$/.test(e.message)?e.message:'NATIVE_RECEIPT_INVALID',...auditFlags};}
}
export function reviewNativeUploadAuditAttribution({creationInput,syntheticReceipt,syntheticBroker,auditRecord}={}){
 try{
  const c=reviewNativeUploadCreationAttribution(creationInput);
  check(c.status==='NATIVE_UPLOAD_CREATION_SHAPE_REVIEW_ONLY','NATIVE_AUDIT_CREATION_PROOF');
  const {manifest,state,packBytes,configBytes,claimRecords,effectRecords,candidateVersionId,now}=creationInput;
  const target=manifest.target,owner=state.owner,claim=state.armed.claim,r=syntheticReceipt,b=syntheticBroker;
  keys(b,'kind actorId tokenId','NATIVE_AUDIT_SYNTHETIC_BROKER_SHAPE');
  check(b.kind==='PINO_SYNTHETIC_BROKER_IDENTITY_V1'&&hex32(b.actorId)&&hex32(b.tokenId),'NATIVE_AUDIT_BROKER_IDENTITY');
  const u=reviewSyntheticUploadResponseReceipt({manifest,state,packBytes,configBytes,claimRecords,syntheticReceipt:r,now});
  check(u.status==='SYNTHETIC_UPLOAD_RESPONSE_SHAPE_ONLY'&&u.candidateVersionId===candidateVersionId,'NATIVE_AUDIT_RECEIPT_REDERIVATION');
  const candidate=parse(effectRecords.candidate.bytes).result;
  const start=Date.parse(r.sentAt),finish=Date.parse(r.receivedAt),created=Date.parse(candidate.created_on),claimed=Date.parse(claim.claimedAt);
  check(iso(r.sentAt)&&iso(r.receivedAt)&&start>claimed&&start<Date.parse(owner.expiresAt)&&created>=start&&created<=finish&&finish>=start&&finish<=Date.parse(effectRecords.candidate.observedAt),'NATIVE_AUDIT_RECEIPT_CLOCK');
  const request=nativeUploadAuditRequest({claimedAt:claim.claimedAt,receivedAt:r.receivedAt});
  keys(auditRecord,'request bytes observedAt','NATIVE_AUDIT_RECORD_SHAPE');
  check(same(auditRecord.request,request)&&iso(auditRecord.observedAt)&&Date.parse(auditRecord.observedAt)>=Date.parse(request.query.before)&&Date.parse(auditRecord.observedAt)<=Date.parse(now),'NATIVE_AUDIT_REQUEST_OR_CLOCK');
  const env=parse(auditRecord.bytes);
  keys(env,'success errors result result_info','NATIVE_AUDIT_ENVELOPE');
  keys(env.result_info,'count','NATIVE_AUDIT_PAGE');
  check(env.success===true&&Array.isArray(env.errors)&&env.errors.length===0&&Array.isArray(env.result)&&env.result.length>0&&env.result.length<100&&integer(env.result_info.count)===env.result.length,'NATIVE_AUDIT_INCOMPLETE');
  const rows=env.result,legacy='/accounts/'+target.accountId+'/workers/scripts/'+target.worker+'/versions',path=u.request.path;
  check(unique(rows.map(x=>x.id)),'NATIVE_AUDIT_DUPLICATE_ID');
  let last=claimed;
  for(const x of rows){
   check(plain(x)&&uuid(x.id)&&plain(x.account)&&x.account.id===target.accountId&&plain(x.action)&&providerTime(x.action.time)&&plain(x.raw)&&x.raw.method==='POST'&&typeof x.raw.uri==='string'&&x.raw.uri.startsWith('/accounts/'+target.accountId+'/')&&plain(x.resource)&&typeof x.resource.id==='string'&&typeof x.resource.product==='string','NATIVE_AUDIT_ROW_SCOPE');
   const t=Date.parse(x.action.time);
   check(t>=last&&t<Date.parse(request.query.before),'NATIVE_AUDIT_ROW_CLOCK');last=t;
  }
  // Use the complete time-bounded POST window rather than trusting raw_uri
  // filter behavior. Another Core version mutation or duplicate Ray is HOLD.
  const workerPaths=[path.slice(0,-'/versions'.length),legacy.slice(0,-'/versions'.length)];
  const matches=rows.filter(x=>{const uri=x.raw.uri.split('?')[0];return x.resource.id===target.worker||workerPaths.some(p=>uri===p||uri.startsWith(p+'/'))||x.resource.response?.id===candidateVersionId||x.raw.cf_ray_id===r.cfRayId;});
  check(matches.length===1,'NATIVE_AUDIT_NOT_UNIQUE');
  const a=matches[0];
  keys(a,'id account action actor raw resource','NATIVE_AUDIT_MATCH_SHAPE');
  keys(a.account,'id name','NATIVE_AUDIT_ACCOUNT_SHAPE');
  keys(a.action,'description result time type','NATIVE_AUDIT_ACTION_SHAPE');
  keys(a.actor,'context id ip_address token type','NATIVE_AUDIT_ACTOR_SHAPE');
  keys(a.actor.token,'id name','NATIVE_AUDIT_TOKEN_SHAPE');
  keys(a.raw,'cf_ray_id method status_code uri user_agent','NATIVE_AUDIT_RAW_SHAPE');
  keys(a.resource,'id product response scope type','NATIVE_AUDIT_RESOURCE_SHAPE');
  check(a.action.type==='create'&&a.action.result==='success'&&typeof a.action.description==='string'&&Date.parse(a.action.time)>=start&&Date.parse(a.action.time)<=created&&a.actor.context==='api_token'&&a.actor.type==='account'&&a.actor.id===b.actorId&&a.actor.token.id===b.tokenId&&typeof a.actor.token.name==='string'&&typeof a.actor.ip_address==='string','NATIVE_AUDIT_ACTOR_OR_ACTION');
  const uriQueryRecorded=a.raw.uri===path+'?deploy=false';
  check((uriQueryRecorded||a.raw.uri===path)&&a.raw.cf_ray_id===r.cfRayId&&integer(a.raw.status_code)===r.statusCode&&typeof a.raw.user_agent==='string'&&a.resource.id===target.worker&&a.resource.product==='workers'&&a.resource.type==='scripts.versions'&&a.resource.scope==='accounts','NATIVE_AUDIT_REQUEST_OR_TARGET');
  const v=a.resource.response;
  keys(v,'id metadata number resources','NATIVE_AUDIT_RESPONSE_SHAPE');
  check(v.id===candidateVersionId&&integer(v.number)===integer(candidate.number),'NATIVE_AUDIT_RESPONSE_VERSION');
  const m=v.metadata;
  keys(m,'author_email author_id created_on modified_on source','NATIVE_AUDIT_RESPONSE_METADATA_SHAPE');
  check(typeof m.author_email==='string'&&m.author_email.length<=320&&m.author_id===candidate.author_id&&m.created_on===candidate.created_on&&providerTime(m.modified_on)&&Date.parse(m.modified_on)>=created&&m.source===candidate.source,'NATIVE_AUDIT_RESPONSE_METADATA_DRIFT');
  keys(v.resources,'bindings script script_runtime','NATIVE_AUDIT_RESPONSE_RESOURCES');
  keys(v.resources.script,'etag last_deployed_from','NATIVE_AUDIT_RESPONSE_SCRIPT');
  keys(v.resources.script_runtime,'compatibility_date usage_model','NATIVE_AUDIT_RESPONSE_RUNTIME');
  check(Array.isArray(v.resources.bindings)&&v.resources.bindings.length<=128&&typeof v.resources.script.etag==='string'&&typeof v.resources.script.last_deployed_from==='string'&&v.resources.script_runtime.compatibility_date===candidate.compatibility_date&&v.resources.script_runtime.usage_model===candidate.usage_model,'NATIVE_AUDIT_RESPONSE_RUNTIME_DRIFT');
  const evidence={kind:'PINO_NATIVE_UPLOAD_AUDIT_SHAPE_V1',creationEvidenceSha256:c.evidenceSha256,syntheticReceiptSha256:hashCanonical(r),syntheticBrokerSha256:hashCanonical(b),auditRequest:request,auditRawSha256:hashBytes(auditRecord.bytes),auditObservedAt:auditRecord.observedAt,auditId:a.id,candidateVersionId,uriQueryRecorded};
  return {status:'NATIVE_UPLOAD_AUDIT_SHAPE_REVIEW_ONLY',evidenceSha256:hashCanonical(evidence),candidateVersionId,operationId:owner.operationId,claimId:claim.claimId,uriQueryRecorded,requestBodyRecorded:false,...auditFlags};
 }catch(e){return {status:'HOLD',reason:e instanceof Error&&/^[A-Z0-9_:-]+$/.test(e.message)?e.message:'NATIVE_AUDIT_ATTRIBUTION_INVALID',...auditFlags};}
}
