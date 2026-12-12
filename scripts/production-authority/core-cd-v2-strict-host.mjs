// PAP-2702/PAP-2703: strict synthetic R1 upload host. No transport, no live
// authority, no hosted durability. This fixture owns immutable pack bytes and
// reconstructs journal events rather than accepting a caller's event or PASS.
import {randomUUID} from 'node:crypto';
import {check,plain,digest,uuid,hashBytes,hashCanonical,canonicalJson,exactKeys,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {reviewNativeUploadMetadata,reviewNativeUploadEffect,sameNativePredecessorMetadata,reviewNativeUploadClaimInventory,reviewNativeUploadCreationAttribution,reviewSyntheticUploadResponseReceipt,reviewNativeUploadAuditAttribution} from './core-cd-v2-native-metadata.mjs';
import {parseRuntimePack,decodeExactVersionModuleReadback} from './core-cd-v2-artifact.mjs';
import {reviewProtectedAdmission,reviewEffectReadback} from './core-cd-v2-protected.mjs';
import {prepareExactUploadArm,prepareExactUploadClaim} from './core-cd-v2-submission.mjs';
import {reviewProductionUploadMetadata} from './core-cd-v2-upload-intent.mjs';
import {createDisposableWriterJournal,createSyntheticRestartableWriterJournal} from './core-cd-v2-local-journal.mjs';
const flags={...noAuthority,sendable:false,effectAuthorized:false,hostedAdmissionVerified:false,globalLockAcquired:false,hostedPersistence:false};
const t=x=>typeof x==='string'?Date.parse(x):NaN;
const fresh=(at,now)=>t(at)<=t(now)&&t(now)-t(at)<=120000;
const fail=reason=>({status:'HOLD',reason,...flags});
const keys=(o,s,c)=>exactKeys(o,s.split(' '),c);
const unknownReasons=['LOST_CLAIM_ACK','LOST_SEND_ACK','OPERATOR_LOSS','INCOMPLETE_NATIVE_READBACK','PROVIDER_STOP'];
export function createSyntheticExactUploadHost(input={}){return createHost(input,false);}
export function createSyntheticNativeExactUploadHost(input={}){return createHost(input,true);}
export function createSyntheticRestartableNativeUploadHost({fixtureKey,descriptor=null,...input}={}){
 return createHost(input,true,{fixtureKey,descriptor});
}
function createHost({packBytes,configBytes}={},nativeMode,restart=null){
 const audit=restart?.profile==='audit',creation=audit||restart?.profile==='creation';
 const broker=audit?structuredClone(restart.syntheticBroker):null;
 if(audit){
  keys(broker,'kind actorId tokenId','STRICT_SYNTHETIC_BROKER_SHAPE');
  check(broker.kind==='PINO_SYNTHETIC_BROKER_IDENTITY_V1'&&[broker.actorId,broker.tokenId].every(x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)),'STRICT_SYNTHETIC_BROKER_IDENTITY');
 }
 check(Buffer.isBuffer(packBytes)&&Buffer.isBuffer(configBytes),'STRICT_HOST_INPUT_BYTES');
 const pack=Buffer.from(packBytes),config=Buffer.from(configBytes),p=parseRuntimePack(pack),packSha256=hashBytes(pack),configSha256=hashBytes(config);
 // Fixture-only private, bounded, instance-lifetime raw evidence custody.
 // The journal records opaque references and sanitized evidence digests,
 // not raw response bodies or runtime-managed text. Replay revalidates
 // the exact captured bytes; real protected durable custody is still gated.
 const rawVault=new Map();let rawSize=0;
 const snapshotDigest=records=>hashCanonical(Object.keys(records).sort().map(role=>({role,request:records[role].request,observedAt:records[role].observedAt,sha256:hashBytes(records[role].bytes)})));
 function capture(records){
  if(restart)return store.captureRaw(records);
  check(nativeMode&&plain(records)&&Object.keys(records).length>=6&&Object.keys(records).length<=8&&rawVault.size<128,'STRICT_RAW_EVIDENCE_CAPACITY');
  let size=0;const copy={};
  for(const [role,r] of Object.entries(records)){
   check(['before','predecessor','candidate','modules','settings','subdomain','schedules','after'].includes(role),'STRICT_RAW_ROLE');
   keys(r,'request bytes observedAt','STRICT_RAW_RECORD');keys(r.request,'method path query','STRICT_RAW_REQUEST');
   check(Buffer.isBuffer(r.bytes)&&r.bytes.length>0&&r.bytes.length<=(role==='modules'?64*1024*1024:2*1024*1024),'STRICT_RAW_SIZE');
   size+=r.bytes.length;check(rawSize+size<=96*1024*1024,'STRICT_RAW_VAULT_LIMIT');
   copy[role]={request:structuredClone(r.request),bytes:Buffer.from(r.bytes),observedAt:r.observedAt};
  }
  const id=randomUUID();check(!rawVault.has(id),'STRICT_RAW_REFERENCE_COLLISION');
  rawVault.set(id,{records:copy,digest:snapshotDigest(copy)});rawSize+=size;return id;
 }
 function stored(id){
  if(restart)return store.readRaw(id);
  check(uuid(id),'STRICT_RAW_REFERENCE');
  const item=rawVault.get(id);check(item&&snapshotDigest(item.records)===item.digest,'STRICT_RAW_CUSTODY_MISSING_OR_DRIFT');
  return item.records;
 }
 function derive(id,m,now,{candidateVersionId=null,expectedPolicy=null,earlier=[],inventoryRequired=false,auditRequired=false}={}){
  const raw=stored(id),{inventory,audit:rawAudit,...records}=raw;
  check(Object.hasOwn(raw,'inventory')===inventoryRequired&&Object.hasOwn(raw,'audit')===auditRequired,'STRICT_RAW_INVENTORY_MODE');
  const input={environment:'production',target:m.target,configBytes:config,records,now,candidateVersionId,expectedScriptSettingsSha256:expectedPolicy};
  const effect=candidateVersionId!==null;
  const q=effect?reviewNativeUploadEffect({...input,manifest:m}):reviewNativeUploadMetadata(input);
  check(q.status===(effect?'NATIVE_UPLOAD_EFFECT_SHAPE_REVIEW_ONLY':'NATIVE_METADATA_SHAPE_REVIEW_ONLY')&&digest(q.evidenceSha256),'STRICT_NATIVE_PROOF:'+String(q.reason??'HOLD'));
  for(const previous of earlier){
   check(previous&&uuid(previous.details.rawEvidenceId)&&previous.details.rawEvidenceId!==id&&t(records.before.observedAt)>=t(previous.event.now)&&sameNativePredecessorMetadata(stored(previous.details.rawEvidenceId),records),'STRICT_RAW_PREDECESSOR_OR_READ_EPOCH_DRIFT');
  }
  if(effect)check(q.metadataVersionId===candidateVersionId&&q.bundleSha256===p.bundleSha256,'STRICT_NATIVE_EFFECT_IDENTITY');
  return q;
 }
 function creationProof(claim,rawEvidenceId,manifest,state,candidateVersionId,now){
  check(claim&&digest(claim.details.inventoryEvidenceSha256),'STRICT_CREATION_CLAIM_CUSTODY');
  const {inventory:claimInventory,...claimRecords}=stored(claim.details.rawEvidenceId);
  const {inventory:effectInventory,audit:rawAudit,...effectRecords}=stored(rawEvidenceId);
  const q=reviewNativeUploadCreationAttribution({manifest,state,packBytes:pack,configBytes:config,claimRecords,claimInventory,effectRecords,effectInventory,candidateVersionId,now});
  check(q.status==='NATIVE_UPLOAD_CREATION_SHAPE_REVIEW_ONLY'&&digest(q.evidenceSha256),'STRICT_CREATION:'+String(q.reason??'HOLD'));
  return q.evidenceSha256;
 }
 function receiptProof(claim,m,state,r,now){
  check(audit&&claim,'STRICT_RESPONSE_CLAIM_CUSTODY');
  const {inventory,...claimRecords}=stored(claim.details.rawEvidenceId);
  const q=reviewSyntheticUploadResponseReceipt({manifest:m,state,packBytes:pack,configBytes:config,claimRecords,syntheticReceipt:r,now});
  check(q.status==='SYNTHETIC_UPLOAD_RESPONSE_SHAPE_ONLY'&&digest(q.evidenceSha256),'STRICT_RESPONSE:'+String(q.reason??'HOLD'));
  return q;
 }
 function responseFrom(id,claim,m,state,now){
  const raw=stored(id);keys(raw,'responseReceipt','STRICT_RESPONSE_RAW_ROLE');
  const r=raw.responseReceipt,receipt=JSON.parse(r.bytes.toString('utf8'));
  check(canonicalJson(receipt)===r.bytes.toString('utf8')&&Number.isFinite(t(r.observedAt))&&new Date(r.observedAt).toISOString()===r.observedAt&&t(r.observedAt)<=t(now),'STRICT_RESPONSE_RAW_ENCODING');
  const q=receiptProof(claim,m,state,receipt,r.observedAt);
  check(same(r.request,q.request),'STRICT_RESPONSE_REQUEST_DRIFT');
  return {receipt,q};
 }
 function auditProof(prev,rawEvidenceId,m,state,candidateVersionId,now){
  check(audit&&prev.response&&digest(state.armed?.claim?.responseReceiptSha256),'STRICT_AUDIT_RESPONSE_CUSTODY');
  const {receipt,q}=responseFrom(prev.response.details.rawEvidenceId,prev.claim,m,state,now);
  check(q.evidenceSha256===state.armed.claim.responseReceiptSha256&&q.evidenceSha256===prev.response.details.responseReceiptSha256,'STRICT_AUDIT_RESPONSE_DRIFT');
  const {inventory:claimInventory,...claimRecords}=stored(prev.claim.details.rawEvidenceId);
  const {inventory:effectInventory,audit:auditRecord,...effectRecords}=stored(rawEvidenceId);
  const proof=reviewNativeUploadAuditAttribution({creationInput:{manifest:m,state,packBytes:pack,configBytes:config,claimRecords,claimInventory,effectRecords,effectInventory,candidateVersionId,now},syntheticReceipt:receipt,syntheticBroker:broker,auditRecord});
  check(proof.status==='NATIVE_UPLOAD_AUDIT_SHAPE_REVIEW_ONLY'&&digest(proof.evidenceSha256),'STRICT_AUDIT:'+String(proof.reason??'HOLD'));
  return proof.evidenceSha256;
 }
 function active(admission,now,o){
  const a=reviewProtectedAdmission({...admission,now});
  check(a.status==='PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY'&&admission.manifest.risk.tier==='R1','STRICT_R1_ADMISSION_REQUIRED');
  keys(o,'candidateSha256 authoritySha256 currentMainSha currentControlSha observedAt status providerStop nativeAuthorityReadbackSha256','STRICT_AUTHORITY_SHAPE');
  check(o.candidateSha256===a.owner.candidateSha256&&o.authoritySha256===a.owner.authoritySha256&&o.currentMainSha===admission.currentMainSha&&o.currentControlSha===admission.currentControlSha&&o.status==='ACTIVE'&&o.providerStop===false&&fresh(o.observedAt,now)&&digest(o.nativeAuthorityReadbackSha256),'STRICT_AUTHORITY_DRIFT');
  const m=admission.manifest;
  check(m.artifact.productionConfigSha256===configSha256&&m.artifact.bundleSha256===p.bundleSha256&&m.source.sha===p.sourceSha&&m.artifact.lockfileSha256===p.lockfileSha256&&same(m.artifact.toolchain,p.toolchain)&&same(m.artifact.modules,p.index.modules.map(({name,sha256})=>({name,sha256}))),'STRICT_IMMUTABLE_INPUT_DRIFT');
  return a;
 }
 function compactEvidence(m,versionId,moduleIndex,metadata){
  const request={method:'GET',path:'/accounts/'+m.target.accountId+'/workers/workers/'+m.target.worker+'/versions/'+versionId,query:{include:'modules'}};
  return hashCanonical({request,versionId,moduleIndex,predecessor:metadata.serving,metadata});
 }
 function prior(history,state){
  const h=history.filter(x=>(x.event.owner?.operationId??x.event.operationId)===state.owner.operationId);
  const acquisition=h.find(x=>x.event.kind==='ACQUIRE'),arm=h.find(x=>x.event.kind==='ARM_EXACT_UPLOAD'),claim=h.find(x=>x.event.kind==='CLAIM_EXACT_UPLOAD'),response=h.find(x=>x.event.kind==='RECORD_EXACT_UPLOAD_RESPONSE');
  check(acquisition&&acquisition.details.packSha256===packSha256&&acquisition.details.configSha256===configSha256,'STRICT_ACQUISITION_EVIDENCE');
  return {admission:acquisition.details.admission,arm,claim,response};
 }
 function compute(state,d,history,now){
  if(d.kind==='ACQUIRE'){
   keys(d,'kind admission authorityStatus idleProofSha256 packSha256 configSha256','STRICT_ACQUIRE_SHAPE');
   check(state.phase==='IDLE'&&digest(d.idleProofSha256)&&d.packSha256===packSha256&&d.configSha256===configSha256,'STRICT_IDLE_OR_ARTIFACT_DRIFT');
   const a=active(d.admission,now,d.authorityStatus);
   return {event:{kind:'ACQUIRE',expectedRevision:state.revision,now,owner:a.owner,independentIdleProofSha256:d.idleProofSha256}};
  }
  check(state.owner,'STRICT_OWNER_REQUIRED');
  const prev=prior(history,state),admissionInput={...prev.admission,now};
  if(d.kind==='PRE_ARM_STOP'){
   check(audit,'STRICT_PRE_ARM_STOP_PROFILE');keys(d,'kind reason','STRICT_PRE_ARM_STOP_SHAPE');
   check(state.phase==='OWNED'&&d.reason==='PROVIDER_STOP','STRICT_PRE_ARM_STOP_SCOPE');
   return {event:{kind:'STOP_BEFORE_ARM',expectedRevision:state.revision,now,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,reason:d.reason}};
  }
  if(d.kind==='ARM'){
   keys(d,nativeMode?'kind authorityStatus observation rawEvidenceId metadataEvidenceSha256 request nativeRequest':'kind authorityStatus observation metadataObservation request nativeRequest','STRICT_ARM_SHAPE');
   const md=nativeMode?derive(d.rawEvidenceId,admissionInput.manifest,now):null;
   if(nativeMode)check(md.evidenceSha256===d.metadataEvidenceSha256,'STRICT_ARM_RAW_EVIDENCE_DRIFT');
   const q=prepareExactUploadArm({admissionInput,state,observation:d.observation,metadataObservation:nativeMode?md.observation:d.metadataObservation,authorityStatus:d.authorityStatus,now,packBytes:pack,configBytes:config});
   check(q.status==='EXACT_UPLOAD_ARM_PREPARED_ONLY'&&same(q.request,d.request)&&same(q.nativeRequest,d.nativeRequest),'STRICT_ARM_REDERIVATION:'+String(q.reason??'DRIFT'));
   return {event:q.event};
  }
  check(prev.arm&&state.armed?.requestSha256===hashCanonical(prev.arm.details.request),'STRICT_PERSISTED_ARM_REQUIRED');
  const request=prev.arm.details.request;
  if(d.kind==='CLAIM'){
   keys(d,nativeMode?('kind claimId authorityStatus observation rawEvidenceId metadataEvidenceSha256'+(creation?' inventoryEvidenceSha256':'')):'kind claimId authorityStatus observation metadataObservation','STRICT_CLAIM_SHAPE');
   const md=nativeMode?derive(d.rawEvidenceId,admissionInput.manifest,now,{earlier:[prev.arm],inventoryRequired:creation}):null;
   if(nativeMode)check(md.evidenceSha256===d.metadataEvidenceSha256,'STRICT_CLAIM_RAW_EVIDENCE_DRIFT');
   if(creation){
    const {inventory,...records}=stored(d.rawEvidenceId);
    const q=reviewNativeUploadClaimInventory({manifest:admissionInput.manifest,state,records,inventory});
    check(q.status==='NATIVE_CREATION_CLAIM_INVENTORY_SHAPE_ONLY'&&q.evidenceSha256===d.inventoryEvidenceSha256,'STRICT_CLAIM_INVENTORY_DRIFT');
   }
   const q=prepareExactUploadClaim({admissionInput,state,request,expectedRevision:state.revision,claimId:d.claimId,authorityStatus:d.authorityStatus,observation:d.observation,metadataObservation:nativeMode?md.observation:d.metadataObservation,packBytes:pack,configBytes:config,now});
   check(q.status==='EXACT_UPLOAD_CLAIM_PREPARED_ONLY','STRICT_CLAIM_REDERIVATION:'+String(q.reason??'HOLD'));
   return {event:q.event};
  }
  if(d.kind==='RESPONSE'){
   check(audit&&!prev.response&&state.armed?.claim&&!Object.hasOwn(state.armed.claim,'responseReceiptSha256'),'STRICT_RESPONSE_CAS_OR_USED');
   keys(d,'kind rawEvidenceId responseReceiptSha256','STRICT_RESPONSE_EVENT_SHAPE');
   const {q}=responseFrom(d.rawEvidenceId,prev.claim,admissionInput.manifest,state,now);
   check(q.evidenceSha256===d.responseReceiptSha256,'STRICT_RESPONSE_EVIDENCE_DRIFT');
   return {event:{kind:'RECORD_EXACT_UPLOAD_RESPONSE',expectedRevision:state.revision,now,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,requestSha256:state.armed.requestSha256,nativeRequestSha256:state.armed.nativeRequestSha256,claimId:state.armed.claim.claimId,responseReceiptSha256:q.evidenceSha256}};
  }
  if(d.kind==='UNKNOWN'){
   keys(d,'kind reason','STRICT_UNKNOWN_SHAPE');check(unknownReasons.includes(d.reason),'STRICT_UNKNOWN_REASON');
   const q=reviewEffectReadback({manifest:admissionInput.manifest,state,request,observation:null,now});
   check(q.event?.result==='UNKNOWN','STRICT_UNKNOWN_UNAVAILABLE');
   return {event:q.event};
  }
  if(d.kind==='APPLIED'){
   const m=admissionInput.manifest;
   let metadata,observedAt;
   check(state.armed.claim!==null&&uuid(d.candidateVersionId),'STRICT_EFFECT_CLAIM_REQUIRED');
   if(nativeMode){
    keys(d,'kind observer candidateVersionId rawEvidenceId nativeEvidenceSha256'+(creation?' creationEvidenceSha256':'')+(audit?' auditEvidenceSha256':''),'STRICT_NATIVE_APPLIED_SHAPE');
    const proof=derive(d.rawEvidenceId,m,now,{candidateVersionId:d.candidateVersionId,expectedPolicy:state.armed.scriptSettingsSha256,earlier:[prev.arm,prev.claim],inventoryRequired:creation,auditRequired:audit});
    if(creation)check(creationProof(prev.claim,d.rawEvidenceId,m,state,d.candidateVersionId,now)===d.creationEvidenceSha256,'STRICT_EFFECT_CREATION_DRIFT');
    if(audit)check(auditProof(prev,d.rawEvidenceId,m,state,d.candidateVersionId,now)===d.auditEvidenceSha256,'STRICT_EFFECT_AUDIT_DRIFT');
    check(d.observer==='SYNTHETIC_RAW_READBACK'&&d.nativeEvidenceSha256===proof.evidenceSha256,'STRICT_NATIVE_EFFECT_EVIDENCE_DRIFT');
    metadata=proof.observation;observedAt=metadata.observedAt;
   }else{
    keys(d,'kind observer candidateVersionId moduleIndex metadata nativeEvidenceSha256 observedAt','STRICT_APPLIED_SHAPE');
    check(d.observer==='SYNTHETIC_INDEPENDENT_READBACK'&&same(d.moduleIndex,p.index)&&digest(d.nativeEvidenceSha256)&&fresh(d.observedAt,now),'STRICT_EFFECT_EVIDENCE_DRIFT');
    check(d.nativeEvidenceSha256===compactEvidence(m,d.candidateVersionId,d.moduleIndex,d.metadata),'STRICT_COMPACT_EVIDENCE_DRIFT');
    metadata=d.metadata;observedAt=d.observedAt;
   }
   const r=reviewProductionUploadMetadata({manifest:m,configBytes:config,observation:metadata,now});
   check(r.status==='PRODUCTION_UPLOAD_METADATA_REVIEW_ONLY'&&r.effectiveBindingSha256===state.armed.effectiveBindingSha256&&r.scriptSettingsSha256===state.armed.scriptSettingsSha256,'STRICT_EFFECT_METADATA_DRIFT');
   const o={action:'UPLOAD_NON_SERVING',requestSha256:state.armed.requestSha256,result:'APPLIED',observedAt,evidenceSha256:hashCanonical(d),accountId:m.target.accountId,worker:m.target.worker,versionId:d.candidateVersionId,trafficPercent:0,bundleSha256:p.bundleSha256,configSha256,perimeterSha256:r.scriptSettingsSha256,serving:metadata.serving};
   const q=reviewEffectReadback({manifest:m,state,request,observation:o,now});
   check(q.status==='EFFECT_SHAPE_RECONCILED_ONLY'&&q.event?.result==='APPLIED','STRICT_EFFECT_UNQUALIFIED');
   return {event:q.event};
  }
  throw Error('STRICT_ACTION_NOT_IMPLEMENTED');
 }
 const verifyEventEvidence=(s,e,d,h)=>same(compute(s,d,h,e.now).event,e);
 const store=restart?createSyntheticRestartableWriterJournal({...restart,packSha256,configSha256,verifyEventEvidence,...(audit?{brokerSha256:hashCanonical(broker),checkpointId:restart.checkpointId}:{})}):createDisposableWriterJournal({verifyEventEvidence});
 function open(){
  const j=store.open();
  function read(){return {...j.read(),...flags};}
  function apply(details,now,revision){
   try{
    const before=read();check(before.status==='LOCAL_DURABLE_STATE_VERIFIED'&&before.state.revision===revision,'STRICT_CAS_STALE');
    const q=compute(before.state,details,before.history,now),r=j.apply(q.event,details);
    check(r.status==='LOCAL_ATOMIC_CAS_COMMITTED','STRICT_JOURNAL:'+String(r.reason??'HOLD'));
    const after=read();check(after.status==='LOCAL_DURABLE_STATE_VERIFIED'&&after.state.revision===revision+1&&after.chainSha256===r.chainSha256&&same(after.history.at(-1),{event:q.event,details}),'STRICT_COMMIT_READBACK');
    return {status:q.event.result==='UNKNOWN'||q.event.kind==='STOP_BEFORE_ARM'?'STRICT_SYNTHETIC_UNKNOWN_HOLD':'STRICT_SYNTHETIC_COMMITTED',state:after.state,chainSha256:after.chainSha256,...flags};
   }catch(e){return fail(e.message);}
  }
  function acquire({admission,authorityStatus,idleProofSha256,now,expectedRevision}={}){
   return apply({kind:'ACQUIRE',admission,authorityStatus,idleProofSha256,packSha256,configSha256},now,expectedRevision);
  }
  function arm({authorityStatus,observation,metadataObservation,now,expectedRevision}={}){
   try{
    const r=read();check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&r.state.owner,'STRICT_CAS_STALE');
    const a=prior(r.history,r.state).admission;
    const q=prepareExactUploadArm({admissionInput:{...a,now},state:r.state,authorityStatus,observation,metadataObservation,packBytes:pack,configBytes:config,now});
    check(q.status==='EXACT_UPLOAD_ARM_PREPARED_ONLY','STRICT_ARM:'+String(q.reason??'HOLD'));
    return apply({kind:'ARM',authorityStatus,observation,metadataObservation,request:q.request,nativeRequest:q.nativeRequest},now,expectedRevision);
   }catch(e){return fail(e.message);}
  }
  function claim({claimId,authorityStatus,observation,metadataObservation,now,expectedRevision}={}){
   return apply({kind:'CLAIM',claimId,authorityStatus,observation,metadataObservation},now,expectedRevision);
  }
  function unknown({reason,now,expectedRevision}={}){return apply({kind:'UNKNOWN',reason},now,expectedRevision);}
  function reconcileApplied({candidateVersionId,metadataVersionId,request,versionResponse,deploymentsBefore,deploymentsAfter,metadata,observedAt,now,expectedRevision}={}){
   const r=read();
   if(r.status!=='LOCAL_DURABLE_STATE_VERIFIED'||r.state.revision!==expectedRevision||!r.state.owner||!r.state.armed)return fail('STRICT_CAS_STALE');
   try{
    check(r.state.armed.claim!==null&&metadataVersionId===candidateVersionId,'STRICT_UNCLAIMED_OR_METADATA_VERSION_DRIFT');
    const m=prior(r.history,r.state).admission.manifest;
    const q=decodeExactVersionModuleReadback({manifest:m,mode:'NON_SERVING_PRODUCTION',candidateVersionId,request,versionResponse,deploymentsBefore,deploymentsAfter});
    check(q.status==='CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY'&&q.bundleSha256===p.bundleSha256&&same(q.observedPredecessor,metadata.serving),'STRICT_RAW_VERSION_DRIFT');
    const md=reviewProductionUploadMetadata({manifest:m,configBytes:config,observation:metadata,now});
    check(md.status==='PRODUCTION_UPLOAD_METADATA_REVIEW_ONLY'&&md.effectiveBindingSha256===r.state.armed.effectiveBindingSha256&&md.scriptSettingsSha256===r.state.armed.scriptSettingsSha256&&fresh(observedAt,now),'STRICT_RAW_METADATA_DRIFT');
    // Journal only compact canonical typed proof. The raw bytes were checked
    // at this boundary; hosted immutable raw evidence custody is still needed.
    const nativeEvidenceSha256=compactEvidence(m,candidateVersionId,p.index,metadata);
    return apply({kind:'APPLIED',observer:'SYNTHETIC_INDEPENDENT_READBACK',candidateVersionId,moduleIndex:p.index,metadata,nativeEvidenceSha256,observedAt},now,expectedRevision);
   }catch{
    return unknown({reason:'INCOMPLETE_NATIVE_READBACK',now,expectedRevision});
   }
  }
  function armNative({authorityStatus,observation,records,now,expectedRevision}={}){
   try{
    const r=read();check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&r.state.owner&&r.state.phase==='OWNED','STRICT_CAS_STALE');
    const a=prior(r.history,r.state).admission,rawEvidenceId=capture(records),md=derive(rawEvidenceId,a.manifest,now);
    const q=prepareExactUploadArm({admissionInput:{...a,now},state:r.state,authorityStatus,observation,metadataObservation:md.observation,packBytes:pack,configBytes:config,now});
    check(q.status==='EXACT_UPLOAD_ARM_PREPARED_ONLY','STRICT_NATIVE_ARM:'+String(q.reason??'HOLD'));
    return apply({kind:'ARM',authorityStatus,observation,rawEvidenceId,metadataEvidenceSha256:md.evidenceSha256,request:q.request,nativeRequest:q.nativeRequest},now,expectedRevision);
   }catch(e){return fail(e.message);}
  }
  function claimNative({claimId,authorityStatus,observation,records,now,expectedRevision}={}){
   try{
    const r=read();check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&r.state.owner&&r.state.phase==='ARMED'&&r.state.armed.claim===null,'STRICT_CAS_STALE');
    const prev=prior(r.history,r.state),rawEvidenceId=capture(records),md=derive(rawEvidenceId,prev.admission.manifest,now,{earlier:[prev.arm],inventoryRequired:creation});
    let inventoryEvidenceSha256;
    if(creation){
     const {inventory,...metadata}=stored(rawEvidenceId);
     const q=reviewNativeUploadClaimInventory({manifest:prev.admission.manifest,state:r.state,records:metadata,inventory});
     check(q.status==='NATIVE_CREATION_CLAIM_INVENTORY_SHAPE_ONLY','STRICT_CLAIM_INVENTORY');
     inventoryEvidenceSha256=q.evidenceSha256;
    }
    return apply({kind:'CLAIM',claimId,authorityStatus,observation,rawEvidenceId,metadataEvidenceSha256:md.evidenceSha256,...(creation?{inventoryEvidenceSha256}:{})},now,expectedRevision);
   }catch(e){return fail(e.message);}
  }
  function recordResponse({syntheticReceipt,now,expectedRevision}={}){
   try{
    const r=read();check(audit&&r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&r.state.owner&&r.state.armed?.claim&&!Object.hasOwn(r.state.armed.claim,'responseReceiptSha256'),'STRICT_RESPONSE_CAS_OR_USED');
    const prev=prior(r.history,r.state),q=receiptProof(prev.claim,prev.admission.manifest,r.state,syntheticReceipt,now);
    const rawEvidenceId=capture({responseReceipt:{request:q.request,bytes:Buffer.from(canonicalJson(syntheticReceipt)),observedAt:now}});
    return apply({kind:'RESPONSE',rawEvidenceId,responseReceiptSha256:q.evidenceSha256},now,expectedRevision);
   }catch(e){return fail(e.message);}
  }
  function responseContext(expectedRevision,now){
   try{
    const r=read();check(audit&&r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&r.state.armed?.claim?.responseReceiptSha256,'STRICT_RESPONSE_CAS_OR_MISSING');
    const p=prior(r.history,r.state),{q}=responseFrom(p.response.details.rawEvidenceId,p.claim,p.admission.manifest,r.state,now);
    check(q.evidenceSha256===r.state.armed.claim.responseReceiptSha256,'STRICT_RESPONSE_DRIFT');
    return {status:'SYNTHETIC_RESPONSE_CONTEXT_ONLY',candidateVersionId:q.candidateVersionId,auditRequest:q.auditRequest,...flags};
   }catch(e){return fail(e.message);}
  }
  function stopBeforeArm({now,expectedRevision}={}){return apply({kind:'PRE_ARM_STOP',reason:'PROVIDER_STOP'},now,expectedRevision);}
  function reconcileNative({candidateVersionId,records,now,expectedRevision}={}){
   const r=read();
   if(r.status!=='LOCAL_DURABLE_STATE_VERIFIED'||r.state.revision!==expectedRevision||!r.state.owner||!r.state.armed)return fail('STRICT_CAS_STALE');
   try{
    check(r.state.armed.claim!==null&&uuid(candidateVersionId),'STRICT_NATIVE_EFFECT_CLAIM');
    const prev=prior(r.history,r.state),rawEvidenceId=capture(records);
    const proof=derive(rawEvidenceId,prev.admission.manifest,now,{candidateVersionId,expectedPolicy:r.state.armed.scriptSettingsSha256,earlier:[prev.arm,prev.claim],inventoryRequired:creation,auditRequired:audit});
    const creationEvidenceSha256=creation?creationProof(prev.claim,rawEvidenceId,prev.admission.manifest,r.state,candidateVersionId,now):null;
    const auditEvidenceSha256=audit?auditProof(prev,rawEvidenceId,prev.admission.manifest,r.state,candidateVersionId,now):null;
    return apply({kind:'APPLIED',observer:'SYNTHETIC_RAW_READBACK',candidateVersionId,rawEvidenceId,nativeEvidenceSha256:proof.evidenceSha256,...(creation?{creationEvidenceSha256}:{}),...(audit?{auditEvidenceSha256}:{})},now,expectedRevision);
   }catch{
    return unknown({reason:'INCOMPLETE_NATIVE_READBACK',now,expectedRevision});
   }
  }
  return Object.freeze({read,acquire,arm:nativeMode?armNative:arm,claim:nativeMode?claimNative:claim,unknown,reconcileApplied:nativeMode?reconcileNative:reconcileApplied,...(audit?{recordResponse,responseContext,stopBeforeArm}:{}),close:j.close});
 }
 function cleanup(){
  store.cleanup();
  for(const item of rawVault.values())for(const row of Object.values(item.records))row.bytes.fill(0);
  rawVault.clear();rawSize=0;
 }
 return Object.freeze(restart?{open,cleanup,detach:store.detach,descriptor:store.descriptor}:{open,cleanup});
}


import {collectNativeUploadSnapshot} from './core-cd-v2-native-metadata.mjs';
// Closed synthetic orchestration surface. Raw response bytes enter custody
// only through the internal collector; public operations have no raw-proof,
// request-path, per-call clock or generic transport arguments.
export function createSyntheticCollectedNativeUploadHost(input={}){return createCollectedHost(input,false);}
export function createSyntheticAuditedNativeUploadHost(input={}){return createCollectedHost(input,true);}
function createCollectedHost({packBytes,configBytes,fixtureKey,descriptor=null,readTransport,clock,syntheticBroker=null,auditReadTransport=null,readSyntheticReceipt=null,checkpoint=null}={},audit){
 check(typeof clock==='function'&&typeof readTransport?.readCloudflareMetadata==='function'&&typeof readTransport?.readCloudflareUploadModules==='function'&&typeof readTransport?.readCloudflareUploadInventory==='function','COLLECTED_HOST_TRANSPORT');
 const config=Buffer.from(configBytes);
 const readCloudflareMetadata=readTransport.readCloudflareMetadata.bind(readTransport);
 const readCloudflareUploadModules=readTransport.readCloudflareUploadModules.bind(readTransport);
 const readCloudflareUploadInventory=readTransport.readCloudflareUploadInventory.bind(readTransport);
 check(audit?(typeof auditReadTransport?.readCloudflareUploadAudit==='function'&&typeof readSyntheticReceipt==='function'&&plain(syntheticBroker)):syntheticBroker===null&&auditReadTransport===null&&readSyntheticReceipt===null&&checkpoint===null,'COLLECTED_AUDIT_PROFILE');
 const readAudit=audit?auditReadTransport.readCloudflareUploadAudit.bind(auditReadTransport):null;
 const cp=audit?checkpoint:null;
 if(audit)check(cp?.descriptor?.kind==='PINO_SYNTHETIC_MONOTONIC_CHECKPOINT_V1'&&uuid(cp.descriptor.anchorId)&&['read','initialize','advance','latchStop'].every(k=>typeof cp[k]==='function'),'COLLECTED_CHECKPOINT_ADMISSION');
 const h=createHost({packBytes,configBytes:config},true,{fixtureKey,descriptor,profile:audit?'audit':'creation',...(audit?{syntheticBroker,checkpointId:cp.descriptor.anchorId}:{})});
 const journalIdentitySha256=audit?hashCanonical(h.descriptor):null;
 function checkpointHead(r){
  check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&digest(r.stateSha256)&&digest(r.chainSha256),'COLLECTED_CHECKPOINT_LOCAL_HEAD');
  return {journalIdentitySha256,revision:r.state.revision,stateSha256:r.stateSha256,chainSha256:r.chainSha256};
 }
 function matchCheckpoint(r){
  const q=cp.read();check(q.status==='SYNTHETIC_CHECKPOINT_VERIFIED'&&same(q.head,checkpointHead(r)),'COLLECTED_CHECKPOINT_MISMATCH_HOLD');
  return q;
 }
 if(audit&&descriptor===null){
  const j=h.open();
  try{
   const r=j.read(),q=cp.initialize(checkpointHead(r));
   check(q.status==='SYNTHETIC_CHECKPOINT_VERIFIED'&&same(q.head,checkpointHead(r))&&!q.providerStop,'COLLECTED_CHECKPOINT_GENESIS');
   matchCheckpoint(r);
  }finally{j.close();}
 }

 let transportStopped=false;
 function time(){
  const now=clock();check(typeof now==='string'&&Number.isFinite(t(now))&&new Date(now).toISOString()===now,'COLLECTED_HOST_CLOCK');
  return now;
 }
 function open(){
  const j=h.open();
  const read=()=>{
   const r=j.read();if(!audit||r.status!=='LOCAL_DURABLE_STATE_VERIFIED')return r;
   try{const q=matchCheckpoint(r);return {...r,syntheticCheckpointVerified:true,syntheticProviderStop:q.providerStop,externalCheckpointVerified:false};}
   catch(e){return fail(e.message);}
  };
  function seal(result,previous){
   if(!audit||!['STRICT_SYNTHETIC_COMMITTED','STRICT_SYNTHETIC_UNKNOWN_HOLD'].includes(result.status))return result;
   try{
    const r=j.read(),before=checkpointHead(previous),next=checkpointHead(r);
    check(next.revision===before.revision+1&&same(r.state,result.state)&&r.chainSha256===result.chainSha256,'COLLECTED_CHECKPOINT_RESULT_DRIFT');
    const q=cp.advance({previous:before,next});
    check(q.status==='SYNTHETIC_CHECKPOINT_VERIFIED'&&same(q.head,next),'COLLECTED_CHECKPOINT_PENDING_HOLD');
    const observed=matchCheckpoint(r);
    if(observed.providerStop&&result.status!=='STRICT_SYNTHETIC_UNKNOWN_HOLD')return fail('COLLECTED_CHECKPOINT_PROVIDER_STOP');
    return {...result,syntheticCheckpointVerified:true,externalCheckpointVerified:false};
   }catch(e){return fail(e.message);}
  }
  function stop(r,armed){
   transportStopped=true;
   // Latch independently of the local journal CAS. Even if the local event
   // loses a race, the synthetic external checkpoint remains stopped.
   const latched=audit?cp.latchStop({journalIdentitySha256}):null;
   const q=armed?j.unknown({reason:'PROVIDER_STOP',expectedRevision:r.state.revision,now:time()}):j.stopBeforeArm({expectedRevision:r.state.revision,now:time()});
   const result=seal(q,r);
   if(audit&&!(latched?.status==='SYNTHETIC_CHECKPOINT_VERIFIED'&&latched.providerStop))return fail('COLLECTED_CHECKPOINT_STOP_UNCERTAIN');
   return result;
  }
  function pin(expectedRevision,phases){
   const r=read();
   check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision&&phases.includes(r.state.phase),'COLLECTED_HOST_CAS_OR_PHASE');
   check(!transportStopped&&!r.syntheticProviderStop&&!r.history.some(x=>['UNKNOWN','PRE_ARM_STOP'].includes(x.details.kind)&&x.details.reason==='PROVIDER_STOP'),'COLLECTED_HOST_PROVIDER_STOP');
   return r;
  }
  function guard(r,input,now){
   const entry=r.history.find(x=>x.event.kind==='ACQUIRE'&&x.event.owner.operationId===r.state.owner?.operationId);
   check(entry,'COLLECTED_HOST_ACQUISITION');
   const admission=entry.details.admission;
   if(input){
    const a=reviewProtectedAdmission({...admission,now}),o=input.authorityStatus;
    check(a.status==='PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY'&&same(a.owner,r.state.owner)&&o?.status==='ACTIVE'&&o.providerStop===false&&o.candidateSha256===a.owner.candidateSha256&&o.authoritySha256===a.owner.authoritySha256&&o.currentMainSha===admission.currentMainSha&&o.currentControlSha===admission.currentControlSha&&fresh(o.observedAt,now)&&digest(o.nativeAuthorityReadbackSha256),'COLLECTED_HOST_AUTHORITY_DRIFT');
   }
   return admission.manifest;
  }
  async function snapshot(manifest,extra={}){
   const q=await collectNativeUploadSnapshot({environment:'production',target:manifest.target,configBytes:config,readCloudflareMetadata,readCloudflareUploadModules,readCloudflareUploadInventory,clock:time,...extra});
   if(q.providerStop)transportStopped=true;
   return q;
  }
  function acquire(input={}){
   try{keys(input,'admission authorityStatus idleProofSha256 expectedRevision','COLLECTED_HOST_ACQUIRE_SHAPE');const r=pin(input.expectedRevision,['IDLE']);return seal(j.acquire({...input,now:time()}),r);}catch(e){return fail(e.message);}
  }
  async function arm(input={}){
   try{
    keys(input,'authorityStatus observation expectedRevision','COLLECTED_HOST_ARM_SHAPE');
    const r=pin(input.expectedRevision,['OWNED']),m=guard(r,input,time()),q=await snapshot(m);
    if(audit&&transportStopped)return stop(r,false);
    check(q.status==='NATIVE_RAW_SNAPSHOT_REVIEW_ONLY',q.reason);
    check(!transportStopped,'COLLECTED_HOST_PROVIDER_STOP');
    if(audit)pin(input.expectedRevision,['OWNED']);
    return seal(j.arm({...input,records:q.records,now:q.observedAt}),r);
   }catch(e){return fail(e.message);}
  }
  async function claim(input={}){
   try{
    keys(input,'claimId authorityStatus observation expectedRevision','COLLECTED_HOST_CLAIM_SHAPE');
    const r=pin(input.expectedRevision,['ARMED']);
    check(r.state.armed?.claim===null,'COLLECTED_HOST_ALREADY_CLAIMED');
    const m=guard(r,input,time()),q=await snapshot(m,{includeInventory:true});
    if(transportStopped)return audit?stop(r,true):j.unknown({reason:'PROVIDER_STOP',expectedRevision:input.expectedRevision,now:time()});
    check(q.status==='NATIVE_RAW_SNAPSHOT_REVIEW_ONLY',q.reason);
    if(audit)pin(input.expectedRevision,['ARMED']);
    return seal(j.claim({...input,records:q.records,now:q.observedAt}),r);
   }catch(e){return fail(e.message);}
  }
  async function recordResponse(input={}){
   try{
    keys(input,'expectedRevision','COLLECTED_RESPONSE_SHAPE');check(audit,'COLLECTED_RESPONSE_PROFILE');
    const r=pin(input.expectedRevision,['ARMED','RECONCILING']),c=r.state.armed?.claim;
    check(c&&!Object.hasOwn(c,'responseReceiptSha256'),'COLLECTED_RESPONSE_CAS_OR_USED');
    guard(r,null,time());
    let receipt;
    try{receipt=await readSyntheticReceipt(Object.freeze({operationId:r.state.owner.operationId,claimId:c.claimId,nativeRequestSha256:r.state.armed.nativeRequestSha256}));}
    catch{return seal(j.unknown({reason:'LOST_SEND_ACK',expectedRevision:input.expectedRevision,now:time()}),r);}
    if(audit)pin(input.expectedRevision,['ARMED','RECONCILING']);
    return seal(j.recordResponse({syntheticReceipt:receipt,expectedRevision:input.expectedRevision,now:time()}),r);
   }catch(e){return fail(e.message);}
  }
  async function reconcileApplied(input={}){
   try{
    keys(input,'candidateVersionId expectedRevision','COLLECTED_HOST_EFFECT_SHAPE');
    const r=pin(input.expectedRevision,['ARMED','RECONCILING']);
    if(!r.state.armed?.claim)return seal(j.unknown({reason:'INCOMPLETE_NATIVE_READBACK',expectedRevision:input.expectedRevision,now:time()}),r);
    const m=guard(r,null,time());
    let context;
    if(audit){
     context=j.responseContext(input.expectedRevision,time());
     if(context.status!=='SYNTHETIC_RESPONSE_CONTEXT_ONLY'||context.candidateVersionId!==input.candidateVersionId)return seal(j.unknown({reason:'INCOMPLETE_NATIVE_READBACK',expectedRevision:input.expectedRevision,now:time()}),r);
    }
    const q=await snapshot(m,{manifest:m,candidateVersionId:input.candidateVersionId,expectedScriptSettingsSha256:r.state.armed.scriptSettingsSha256,includeInventory:true});
    if(q.status!=='NATIVE_RAW_SNAPSHOT_REVIEW_ONLY'||transportStopped)return audit&&transportStopped?stop(r,true):seal(j.unknown({reason:transportStopped?'PROVIDER_STOP':'INCOMPLETE_NATIVE_READBACK',expectedRevision:input.expectedRevision,now:time()}),r);
    if(audit){
     pin(input.expectedRevision,['ARMED','RECONCILING']);
     let bytes;
     try{bytes=await readAudit(context.auditRequest);}
     catch{return stop(r,true);}
     const observedAt=time();
     if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>2*1024*1024||t(observedAt)<t(q.observedAt))return seal(j.unknown({reason:'INCOMPLETE_NATIVE_READBACK',expectedRevision:input.expectedRevision,now:observedAt}),r);
     pin(input.expectedRevision,['ARMED','RECONCILING']);
     return seal(j.reconcileApplied({...input,records:{...q.records,audit:{request:context.auditRequest,bytes:Buffer.from(bytes),observedAt}},now:observedAt}),r);
    }
    return j.reconcileApplied({...input,records:q.records,now:q.observedAt});
   }catch(e){return fail(e.message);}
  }
  function unknown(input={}){
   try{keys(input,'reason expectedRevision','COLLECTED_HOST_UNKNOWN_SHAPE');if(!audit)return j.unknown({...input,now:time()});const r=pin(input.expectedRevision,['ARMED','RECONCILING']);if(input.reason==='PROVIDER_STOP')return stop(r,true);return seal(j.unknown({...input,now:time()}),r);}catch(e){return fail(e.message);}
  }
  return Object.freeze({read,acquire,arm,claim,unknown,reconcileApplied,...(audit?{recordResponse}:{}),close:j.close});
 }
 return Object.freeze({open,cleanup:h.cleanup,detach:h.detach,descriptor:h.descriptor});
}
