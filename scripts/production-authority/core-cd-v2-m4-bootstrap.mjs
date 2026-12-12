// PAP-2702 / PAP-2697: isolated M4 empty-resource bootstrap review only.
// Inert contract: no authenticated sender, credentials, policy changes or
// executable upload. An independently enforced native admission is required.
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {check,sha,digest,uuid,exactKeys,hashCanonical,noAuthority,positive} from './core-cd-v2-canonical.mjs';

const name='pino-core-cdv2-m4-20261212';
const environment='core-cdv2-m4-bootstrap';
const flags=Object.freeze({...noAuthority,sendable:false,effectAuthorized:false,hostedAdmissionVerified:false,cleanupAuthorized:false});
const hold=e=>({status:'HOLD',reason:e.message,...flags});
const time=x=>{
 check(typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x,'BOOTSTRAP_TIME');
 return Date.parse(x);
};
const fresh=(x,now)=>time(x)<=time(now)&&time(now)-time(x)<=120000;
const ids=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const effects=()=>[
 {resource:'worker',method:'POST',path:'/accounts/'+BASELINE.accountId+'/workers/workers',body:{name,subdomain:{enabled:false,previews_enabled:false},logpush:false,tail_consumers:[],observability:{enabled:false}},maxAttempts:1},
 {resource:'d1',method:'POST',path:'/accounts/'+BASELINE.accountId+'/d1/database',body:{name,read_replication:{mode:'disabled'}},maxAttempts:1},
 {resource:'r2',method:'POST',path:'/accounts/'+BASELINE.accountId+'/r2/buckets',body:{name,storageClass:'Standard'},maxAttempts:1}
];
export function m4BootstrapScope(){
 return {kind:'PINO_CORE_CD_V2_M4_EMPTY_BOOTSTRAP_V1',accountId:BASELINE.accountId,repository:'vmtct/pino-core',environment,name,jurisdiction:'default',effects:effects(),existingResourceMutation:false,runtimeUpload:false,credentialMutation:false,publicIngress:false,automaticRetry:false};
}
const evidenceKeys=['nativeInventory','bootstrapIdentity','cleanupIdentity','protectedEnvironment','window','writerClosure','servingPins'];
function review({decision:d,machine:m,inventory:i,custody:c,proofDigests:p,now}={}){
 const scope=m4BootstrapScope(),scopeSha256=hashCanonical(scope);
 exactKeys(d,['kind','operationId','sourceSha','controlSha','scopeSha256','issuedAt','expiresAt'],'BOOTSTRAP_DECISION_SHAPE');
 check(d.kind==='PINO_CORE_CD_V2_M4_BOOTSTRAP_DECISION_V1'&&uuid(d.operationId)&&sha(d.sourceSha)&&sha(d.controlSha)&&d.scopeSha256===scopeSha256,'BOOTSTRAP_DECISION_SCOPE');
 check(time(d.issuedAt)<=time(now)&&time(now)<time(d.expiresAt)&&time(d.expiresAt)-time(d.issuedAt)<=3600000,'BOOTSTRAP_DECISION_EXPIRY');
 exactKeys(p,evidenceKeys,'BOOTSTRAP_EVIDENCE_KEYS');
 check(Object.values(p).every(digest),'BOOTSTRAP_EVIDENCE_DIGEST');
 exactKeys(i,['accountId','name','observedAt','workers','d1','r2','servingPinsSha256'],'BOOTSTRAP_INVENTORY_SHAPE');
 check(i.accountId===scope.accountId&&i.name===scope.name&&fresh(i.observedAt,now)&&i.servingPinsSha256===p.servingPins,'BOOTSTRAP_INVENTORY_SCOPE');
 for(const k of ['workers','d1','r2']){
  const a=i[k];
  exactKeys(a,['complete','count','matched','jurisdiction'],'BOOTSTRAP_INVENTORY_ROW');
  check(a.complete===true&&Number.isSafeInteger(a.count)&&a.count>=0&&a.matched===0&&a.jurisdiction===(k==='r2'?'default':null),'BOOTSTRAP_ABSENCE_UNPROVEN:'+k);
 }
 check(hashCanonical(i)===p.nativeInventory,'BOOTSTRAP_INVENTORY_DIGEST');
 exactKeys(c,['bootstrapIdentitySha256','cleanupIdentitySha256','writerClosureSha256','protectedEnvironmentSha256','windowSha256','runtimeWriterProvisioned','providerStop','existingCredentialsChanged'],'BOOTSTRAP_CUSTODY_SHAPE');
 check(c.bootstrapIdentitySha256===p.bootstrapIdentity&&c.cleanupIdentitySha256===p.cleanupIdentity&&c.writerClosureSha256===p.writerClosure&&c.protectedEnvironmentSha256===p.protectedEnvironment&&c.windowSha256===p.window&&c.runtimeWriterProvisioned===false&&c.providerStop===false&&c.existingCredentialsChanged===false,'BOOTSTRAP_CUSTODY_HOLD');
 // Digests and flags here are test inputs, not actual credential-scope proof.
 // The bootstrap/cleanup principal can be the same protected principal;
 // independence must be enforced against the later runtime writer.
 exactKeys(m,['kind','repository','environment','runId','attempt','operationId','sourceSha','controlSha','decisionSha256','scopeSha256','proofSetSha256','custodySha256','issuedAt','expiresAt','humanReviewDisposition'],'BOOTSTRAP_MACHINE_SHAPE');
 check(m.kind==='PINO_CORE_CD_V2_M4_BOOTSTRAP_MACHINE_V1'&&m.repository===scope.repository&&m.environment===scope.environment&&positive(m.runId)&&m.attempt===1&&m.operationId===d.operationId&&m.sourceSha===d.sourceSha&&m.controlSha===d.controlSha,'BOOTSTRAP_MACHINE_IDENTITY');
 check(m.decisionSha256===hashCanonical(d)&&m.scopeSha256===scopeSha256&&m.proofSetSha256===hashCanonical(p)&&m.custodySha256===hashCanonical(c)&&m.humanReviewDisposition==='N/A_BY_SOLO_FOUNDER','BOOTSTRAP_MACHINE_SCOPE');
 check(time(d.issuedAt)<=time(m.issuedAt)&&time(m.issuedAt)<=time(now)&&time(now)<time(m.expiresAt)&&time(m.expiresAt)<=time(d.expiresAt),'BOOTSTRAP_MACHINE_EXPIRY');
 return {status:'M4_BOOTSTRAP_SHAPE_REVIEW_ONLY',scope,scopeSha256,machineSha256:hashCanonical(m),...flags};
}
export function reviewM4BootstrapPlan(input){try{return review(input)}catch(e){return hold(e)}}

// Synthetic independent readback contract. Never generates a delete request.
// An unknown create outcome is not absence and cannot authorize a retry.
function assess({planInput,readback:r,now}={}){
 const scope=m4BootstrapScope(),scopeSha256=hashCanonical(scope);
 const reviewed=review(planInput); check(reviewed.scopeSha256===scopeSha256&&time(planInput.now)<=time(now)&&time(now)<time(planInput.machine.expiresAt),'BOOTSTRAP_PLAN_NOT_CURRENT');
 exactKeys(r,['kind','accountId','name','observedAt','machineSha256','worker','d1','r2','servingBeforeSha256','servingAfterSha256','createdByOperation','providerStop'],'BOOTSTRAP_READBACK_SHAPE');
 check(r.kind==='PINO_CORE_CD_V2_M4_BOOTSTRAP_SYNTHETIC_READBACK_V1'&&r.accountId===scope.accountId&&r.name===scope.name&&r.machineSha256===reviewed.machineSha256&&fresh(r.observedAt,now)&&r.createdByOperation===true&&r.providerStop===false,'BOOTSTRAP_READBACK_IDENTITY');
 check(r.servingBeforeSha256===planInput.proofDigests.servingPins&&r.servingBeforeSha256===r.servingAfterSha256,'BOOTSTRAP_SERVING_DRIFT');
 exactKeys(r.worker,['id','name','deployed','versionCount','workersDev','previews','routeCount','domainCount','scheduleCount','bindingCount'],'BOOTSTRAP_WORKER_SHAPE');
 check(ids(r.worker.id)&&r.worker.name===scope.name&&r.worker.deployed===false&&r.worker.versionCount===0&&r.worker.workersDev===false&&r.worker.previews===false&&['routeCount','domainCount','scheduleCount','bindingCount'].every(k=>r.worker[k]===0),'BOOTSTRAP_WORKER_NOT_PRIVATE_EMPTY');
 exactKeys(r.d1,['id','name','userTableCount','existingAlias'],'BOOTSTRAP_D1_SHAPE');
 check(uuid(r.d1.id)&&r.d1.id!==BASELINE.d1.id&&r.d1.name===scope.name&&r.d1.userTableCount===0&&r.d1.existingAlias===false,'BOOTSTRAP_D1_NOT_EMPTY');
 exactKeys(r.r2,['name','jurisdiction','objectCount','managedDomainEnabled','customDomainCount','existingAlias'],'BOOTSTRAP_R2_SHAPE');
 check(r.r2.name===scope.name&&r.r2.jurisdiction==='default'&&r.r2.objectCount===0&&r.r2.managedDomainEnabled===false&&r.r2.customDomainCount===0&&r.r2.existingAlias===false,'BOOTSTRAP_R2_NOT_PRIVATE_EMPTY');
 return {status:'M4_BOOTSTRAP_READBACK_SHAPE_REVIEW_ONLY',resourceIdentitySha256:hashCanonical({worker:r.worker.id,d1:r.d1.id,r2:{name:r.r2.name,jurisdiction:r.r2.jurisdiction}}),readbackSha256:hashCanonical(r),...flags};
}
export function reviewM4BootstrapReadback(input){try{return assess(input)}catch(e){return hold(e)}}
