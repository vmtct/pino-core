// PAP-1017: fixed read-only journal bucket perimeter observation.
// A metadata match is not runtime admission, proof of writer exclusivity,
// immutable history or release authority. No credentials or mutations here.
import {createHash} from 'node:crypto';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const bucket='pino-q1-journal-pap1017';
const bucketId='6bc282b12f3145238ce619d9bc35656d';
const created='2026-12-04T09:21:42.305Z';
const prefix='pap1017-q1-journal/v1/';
const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false});
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const sha=/^[a-f0-9]{40}$/;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hold=reason=>({status:'HOLD',reason,...noAuthority});
export async function collectGreenfieldJournalBucketObservation({request,accountId,expectedSourceSha,clock=Date.now}={}){
 try{
  need(accountId===account&&typeof request==='function'&&typeof expectedSourceSha==='string'&&sha.test(expectedSourceSha)&&typeof clock==='function','JOURNAL_BUCKET_CONTEXT_INVALID');
  const start=clock(),base='/accounts/'+account+'/r2/buckets/'+bucket;
  need(Number.isFinite(start),'JOURNAL_BUCKET_CLOCK_INVALID');
  const get=async suffix=>{
   const r=await request({method:'GET',path:base+suffix});
   need(r?.success===true&&Array.isArray(r.errors)&&r.errors.length===0&&plain(r.result),'JOURNAL_BUCKET_READ_FAILED');
   return r.result;
  };
  async function snapshot(){
   const [b,m,c,l,k]=await Promise.all([get(''),get('/domains/managed'),get('/domains/custom'),get('/lifecycle'),get('/lock')]);
   need(b.name===bucket&&b.creation_date===created&&b.jurisdiction==='default'&&b.storage_class==='Standard','JOURNAL_BUCKET_IDENTITY_DRIFT');
   need(m.bucketId===bucketId&&typeof m.enabled==='boolean'&&Array.isArray(c.domains),'JOURNAL_BUCKET_PRIVACY_READBACK_INVALID');
   need(Array.isArray(l.rules)&&l.rules.length<=100&&Array.isArray(k.rules)&&k.rules.length<=100,'JOURNAL_BUCKET_POLICY_READBACK_INVALID');
   // Accept no object expiration or transition rules. Only an exact provider
   // default incomplete-multipart cleanup rule (or no lifecycle rule) is safe.
   const safeLifecycle=l.rules.length===0||(l.rules.length===1&&
    plain(l.rules[0])&&Object.keys(l.rules[0]).length===4&&l.rules[0].id==='Default Multipart Abort Rule'&&l.rules[0].enabled===true&&
    plain(l.rules[0].conditions)&&Object.keys(l.rules[0].conditions).length===0&&
    plain(l.rules[0].abortMultipartUploadsTransition)&&Object.keys(l.rules[0].abortMultipartUploadsTransition).length===1&&
    plain(l.rules[0].abortMultipartUploadsTransition.condition)&&Object.keys(l.rules[0].abortMultipartUploadsTransition.condition).length===2&&
    l.rules[0].abortMultipartUploadsTransition.condition.type==='Age'&&l.rules[0].abortMultipartUploadsTransition.condition.maxAge===604800);
   // This is an observation of the proposed prefix lock, not its approval.
   const lock=k.rules[0];
   const exactLock=k.rules.length===1&&plain(lock)&&Object.keys(lock).length===4&&typeof lock.id==='string'&&lock.id.length>0&&lock.id.length<=256&&lock.enabled===true&&lock.prefix===prefix&&plain(lock.condition)&&Object.keys(lock.condition).length===1&&lock.condition.type==='Indefinite';
   return {name:b.name,bucketId:m.bucketId,createdAt:b.creation_date,jurisdiction:b.jurisdiction,storageClass:b.storage_class,managedPublic:m.enabled,customDomainCount:c.domains.length,lifecycleSafe:safeLifecycle,lifecycleRuleCount:l.rules.length,lockRuleCount:k.rules.length,proposedPrefixLockObserved:exactLock===true,policyDigest:digest({lifecycle:l.rules,locks:k.rules})};
  }
  const first=await snapshot(),second=await snapshot(),end=clock();
  need(Number.isFinite(end)&&end>=start&&end-start<=120000,'JOURNAL_BUCKET_OBSERVATION_EXPIRED');
  need(digest(first)===digest(second),'JOURNAL_BUCKET_PERIMETER_DRIFT');
  const reasons=[];
  if(second.managedPublic||second.customDomainCount!==0)reasons.push('JOURNAL_BUCKET_PUBLIC_EXPOSURE');
  if(!second.lifecycleSafe)reasons.push('JOURNAL_BUCKET_LIFECYCLE_UNSAFE');
  if(!second.proposedPrefixLockObserved)reasons.push('JOURNAL_BUCKET_PREFIX_LOCK_UNPROVEN');
  const evidence={kind:'PINO_GREENFIELD_JOURNAL_BUCKET_OBSERVATION_V1',status:reasons.length?'HOLD':'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY',reasons,accountId:account,expectedSourceSha,observedAt:new Date(end).toISOString(),...second,lockPolicyApprovalVerified:false,bindingIdentityVerified:false,producerAuthenticated:false,...noAuthority};
  return {...evidence,evidenceHash:digest(evidence)};
 }catch(e){return hold(typeof e?.message==='string'&&/^JOURNAL_BUCKET_[A-Z_]+$/.test(e.message)?e.message:'JOURNAL_BUCKET_OBSERVATION_FAILED');}
}
