// PAP-1017 / PLT-RELEASE. Offline inventory consistency review only.
// Founder option A: retain public MEDIA; fresh D1 and two private business buckets.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/;
const bucket=/^[a-z0-9][a-z0-9-]{1,62}$/;
const keys=["MEMBER_MEDIA","STAFF_DOCUMENTS"];
const publicOrigin="https://assets.pinohouse.art";
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const valid=(pattern,x)=>typeof x==="string"&&pattern.test(x);
const unique=a=>new Set(a).size===a.length;
const exactKeys=(o,keys)=>obj(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const emptyPrivate=row=>obj(row)&&row.objectCount===0&&row.workerBindings===0&&row.customDomains===0&&row.managedPublic===false;
export function reviewFullGreenfieldStorage(plan, observed) {
  const reasons=[];
  const check=(ok,reason)=>{if(!ok)reasons.push(reason);};
  const result=()=>({status:reasons.length?"HOLD":"PLAN_ONLY",reasons,
    releaseAuthorized:false,deployable:false,rollbackAuthorized:false,deleteAuthorized:false,
    missingProofs:["trusted-exact-source-and-provider-provenance","protected-release-contract","founder-bootstrap","one-step-staff-registration-and-negative-acl","media-delivery","ho-ingress-and-evaluator","writer-fence-and-recovery","separate-founder-cutover-authority"]});
  if(!obj(plan)||!obj(observed)){reasons.push("INVALID_INPUT");return result();}
  const p=plan,o=observed;
  if(!obj(p.baseline)||!obj(p.target)||!obj(p.protected)||!obj(o.baseline)||!obj(o.target)){
    reasons.push("INVENTORY_MISSING");return result();
  }
  check(p.mode==="FULL_GREENFIELD_STORAGE_REVIEW"&&o.mode===p.mode&&p.mediaBindingPolicy==="RETAIN_PUBLIC_MEDIA"&&o.mediaBindingPolicy===p.mediaBindingPolicy,"MODE_MISMATCH");
  check(p.retainAllR2===true&&o.retainAllR2===true&&o.deletedBucketCount===0&&o.deletedObjectCount===0,"R2_RETENTION_UNPROVEN");
  check(valid(sha,p.sourceSha)&&o.sourceSha===p.sourceSha&&o.currentMain===p.sourceSha,"SOURCE_DRIFT");
  const old=p.baseline, next=p.target, guard=p.protected;
  check(exactKeys(old,["DB","MEDIA","STAFF_DOCUMENTS"])&&exactKeys(next,["DB","MEDIA","MEMBER_MEDIA","STAFF_DOCUMENTS"]),"BINDING_SHAPE");
  check(valid(uuid,old.DB)&&valid(uuid,next.DB)&&old.DB!==next.DB,"DATABASE_ISOLATION");
  check(Array.isArray(guard.databases)&&guard.databases.length>=2&&guard.databases.every(x=>valid(uuid,x))&&
    unique(guard.databases)&&guard.databases.includes(old.DB)&&!guard.databases.includes(next.DB),"PROTECTED_DATABASE_ALIAS");
  const legacy=[old.MEDIA,old.STAFF_DOCUMENTS], fresh=keys.map(k=>next[k]);
  check(legacy.every(x=>valid(bucket,x))&&unique(legacy),"LEGACY_BUCKET_INVENTORY");
  check(next.MEDIA===old.MEDIA&&p.publicOrigin===publicOrigin,"RETAIN_PUBLIC_MEDIA");
  check(fresh.every(x=>valid(bucket,x))&&unique(fresh)&&fresh.every(x=>!legacy.includes(x)),"BUCKET_ISOLATION");
  check(Array.isArray(guard.buckets)&&guard.buckets.every(x=>valid(bucket,x))&&unique(guard.buckets)&&legacy.every(x=>guard.buckets.includes(x))&&
    fresh.every(x=>!guard.buckets.includes(x)),"PROTECTED_BUCKET_ALIAS");
  check(valid(bucket,p.unusedMedia)&&Array.isArray(guard.buckets)&&guard.buckets.includes(p.unusedMedia)&&!legacy.includes(p.unusedMedia)&&!fresh.includes(p.unusedMedia)&&
    o.target.unusedMedia?.name===p.unusedMedia&&emptyPrivate(o.target.unusedMedia),"UNUSED_MEDIA_UNPROVEN");
  for(const k of ["DB","MEDIA","STAFF_DOCUMENTS"])check(o.baseline[k]===old[k],"BASELINE_DRIFT:"+k);
  check(o.baselineTraffic===100,"BASELINE_TRAFFIC_DRIFT");
  check(o.target.DB===next.DB&&o.target.databaseBindings===0,"CANDIDATE_DB_READBACK");
  check(Number.isSafeInteger(p.migrationCount)&&p.migrationCount>0&&o.target.migrationCount===p.migrationCount&&
    o.target.foreignKeyViolations===0&&o.target.quickCheck==="ok"&&o.target.identityBusinessCountsZero===true,"CANDIDATE_SCHEMA_READBACK");
  const retained=o.target.publicMedia;
  check(obj(retained)&&retained.name===old.MEDIA&&retained.origin===publicOrigin&&retained.customDomainActive===true&&retained.existingConsumersPreserved===true,"PUBLIC_MEDIA_READBACK");
  check(Array.isArray(o.target.buckets)&&o.target.buckets.length===2,"BUCKET_READBACK_COUNT");
  for(const k of keys){
    const rows=Array.isArray(o.target.buckets)?o.target.buckets.filter(x=>x?.binding===k):[];
    const row=rows[0];
    check(rows.length===1&&row.name===next[k]&&emptyPrivate(row),"BUCKET_READBACK:"+k);
  }
  return result();
}
/** Compare a proposed config projection, not a deployable config or release request. */
export function reviewProposedGreenfieldBindings(plan,projection){
  const hold=reason=>({status:"HOLD",reason,releaseAuthorized:false,deployable:false});
  if(!obj(plan)||!obj(plan.target)||!obj(projection)||plan.mediaBindingPolicy!=="RETAIN_PUBLIC_MEDIA"||plan.retainAllR2!==true)return hold("PLAN_INVALID");
  if(!exactKeys(projection,["DB","MEDIA","MEMBER_MEDIA","STAFF_DOCUMENTS","MEMBER_MEDIA_BUCKET_IDENTITY","publicOrigin","workersDev","previewUrls"])||
    !["DB","MEDIA","MEMBER_MEDIA","STAFF_DOCUMENTS"].every(k=>projection[k]===plan.target[k])||
    projection.MEMBER_MEDIA_BUCKET_IDENTITY!==plan.target.MEMBER_MEDIA||projection.publicOrigin!==publicOrigin||
    projection.workersDev!==false||projection.previewUrls!==false)return hold("BINDING_OR_PERIMETER_DRIFT");
  return {status:"REVIEW_BINDINGS_ONLY",reason:"APPROVED_PROJECTION_MATCH",releaseAuthorized:false,deployable:false};
}
