// PAP-2702: strict synthetic native metadata decoding; no transport or authority.
// Consume bounded raw UTF-8 JSON (not caller-normalized observations). Preserve
// exact decimal semantics without weakening the integer-only manifest encoder.
import {check,plain,uuid,digest,positive,exactKeys,hashCanonical,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {decodeExactVersionModuleReadback} from './core-cd-v2-artifact.mjs';
import {reviewNativeTargetMetadata} from './core-cd-v2-upload-intent.mjs';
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
export async function collectNativeUploadSnapshot({environment,target,configBytes,candidateVersionId=null,expectedScriptSettingsSha256=null,manifest=null,readCloudflareMetadata,readCloudflareUploadModules,clock}={}){
 let providerStop=false;
 try{
  const worker=environment==='staging'?'pino-core-staging':BASELINE.worker;
  check(['staging','production'].includes(environment)&&target?.accountId===BASELINE.accountId&&target.worker===worker&&uuid(target.predecessorVersionId)&&uuid(target.predecessorDeploymentId)&&target.predecessorVersionId!==target.predecessorDeploymentId&&typeof readCloudflareMetadata==='function'&&typeof clock==='function','NATIVE_COLLECTOR_ADMISSION');
  check(candidateVersionId===null?expectedScriptSettingsSha256===null:uuid(candidateVersionId)&&![target.predecessorVersionId,target.predecessorDeploymentId].includes(candidateVersionId)&&digest(expectedScriptSettingsSha256),'NATIVE_COLLECTOR_CANDIDATE');
  const base='/accounts/'+target.accountId+'/workers/',script=base+'scripts/'+worker,vers=base+'workers/'+worker+'/versions/';
  const effect=manifest!==null;
  check(!effect||(environment==='production'&&same(manifest.target,target)&&candidateVersionId!==null&&typeof readCloudflareUploadModules==='function'),'NATIVE_COLLECTOR_EFFECT_SCOPE');
  const requests=[['before',script+'/deployments',{per_page:2}],['predecessor',vers+target.predecessorVersionId,{}],...(candidateVersionId===null?[]:[['candidate',vers+candidateVersionId,{}]]),...(effect?[['modules',vers+candidateVersionId,{include:'modules'}]]:[]),['settings',script+'/settings',{}],['subdomain',script+'/subdomain',{}],['schedules',script+'/schedules',{}],['after',script+'/deployments',{per_page:2}]];
  const records={},expected={versionId:target.predecessorVersionId,deploymentId:target.predecessorDeploymentId,trafficPercent:100};
  const started=clock();check(iso(started),'NATIVE_COLLECTOR_CLOCK');
  let last=Date.parse(started),before=null,prev=null,current=null,currentRaw=null;
  for(const [role,path,query] of requests){
   const request={method:'GET',path,query};
   // Stop the sequence on first denied or malformed response. No retry.
   let bytes;
   try{bytes=await (role==='modules'?readCloudflareUploadModules:readCloudflareMetadata)(request);}
   catch{providerStop=true;throw Error('NATIVE_COLLECTOR_PROVIDER_STOP');}
   const observedAt=clock();
   check(iso(observedAt)&&Date.parse(observedAt)>=last&&Date.parse(observedAt)-Date.parse(started)<=120000,'NATIVE_COLLECTOR_WINDOW');
   last=Date.parse(observedAt);
   const envelope=parse(bytes,role==='modules'?64*1024*1024:MAX),dep=role==='before'||role==='after';
   if(envelope.success!==true||!Array.isArray(envelope.errors)||envelope.errors.length||!Array.isArray(envelope.messages)||envelope.messages.length){providerStop=true;throw Error('NATIVE_COLLECTOR_PROVIDER_STOP');}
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
  const proof=review({environment,target,configBytes,candidateVersionId,expectedScriptSettingsSha256,records,now},manifest);
  return {status:'NATIVE_RAW_SNAPSHOT_REVIEW_ONLY',proof,records,observedAt:now,...flags};
 }catch{return {status:'HOLD',reason:providerStop?'NATIVE_COLLECTOR_PROVIDER_STOP':'NATIVE_METADATA_COLLECTION_STOP',providerStop,...flags};}
}
export async function collectNativeUploadMetadata(input={}){
 const r=await collectNativeUploadSnapshot(input);
 return r.status==='NATIVE_RAW_SNAPSHOT_REVIEW_ONLY'?r.proof:r;
}
