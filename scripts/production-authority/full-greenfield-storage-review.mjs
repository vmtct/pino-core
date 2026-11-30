// PAP-1017 / PLT-RELEASE. Offline inventory consistency review only.
// No provider calls, deployment configuration, credentials, release or deletion authority.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/;
const bucket=/^[a-z0-9][a-z0-9-]{1,62}$/;
const keys=["MEDIA","MEMBER_MEDIA","STAFF_DOCUMENTS"];
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const valid=(pattern,x)=>typeof x==="string"&&pattern.test(x);
const unique=a=>new Set(a).size===a.length;
export function reviewFullGreenfieldStorage(plan, observed) {
  const reasons=[];
  const check=(ok,reason)=>{if(!ok)reasons.push(reason);};
  const result=()=>({status:reasons.length?"HOLD":"PLAN_ONLY",reasons,
    releaseAuthorized:false,deployable:false,rollbackAuthorized:false,deleteAuthorized:false,
    missingProofs:["trusted-exact-source-and-provider-provenance","protected-release-contract","founder-bootstrap","one-step-staff-registration-and-negative-acl","static-asset-separation","ho-ingress-and-evaluator","writer-fence-and-recovery","separate-founder-cutover-authority"]});
  if(!obj(plan)||!obj(observed)){reasons.push("INVALID_INPUT");return result();}
  const p=plan,o=observed;
  if(!obj(p.baseline)||!obj(p.target)||!obj(p.protected)||!obj(o.baseline)||!obj(o.target)){
    reasons.push("INVENTORY_MISSING");return result();
  }
  check(p.mode==="FULL_GREENFIELD_STORAGE_REVIEW"&&o.mode===p.mode,"MODE_MISMATCH");
  check(valid(sha,p.sourceSha)&&o.sourceSha===p.sourceSha&&o.currentMain===p.sourceSha,"SOURCE_DRIFT");
  const old=p.baseline, next=p.target, guard=p.protected;
  check(valid(uuid,old.DB)&&valid(uuid,next.DB)&&old.DB!==next.DB,"DATABASE_ISOLATION");
  check(Array.isArray(guard.databases)&&guard.databases.length>=2&&guard.databases.every(x=>valid(uuid,x))&&
    unique(guard.databases)&&!guard.databases.includes(next.DB),"PROTECTED_DATABASE_ALIAS");
  const legacy=[old.MEDIA,old.STAFF_DOCUMENTS], fresh=keys.map(k=>next[k]);
  check(legacy.every(x=>valid(bucket,x))&&unique(legacy),"LEGACY_BUCKET_INVENTORY");
  check(fresh.every(x=>valid(bucket,x))&&unique(fresh)&&fresh.every(x=>!legacy.includes(x)),"BUCKET_ISOLATION");
  check(Array.isArray(guard.buckets)&&guard.buckets.length>0&&guard.buckets.every(x=>valid(bucket,x))&&
    fresh.every(x=>!guard.buckets.includes(x)),"PROTECTED_BUCKET_ALIAS");
  for(const k of ["DB","MEDIA","STAFF_DOCUMENTS"])check(o.baseline[k]===old[k],"BASELINE_DRIFT:"+k);
  check(o.baselineTraffic===100,"BASELINE_TRAFFIC_DRIFT");
  check(o.target.DB===next.DB&&o.target.databaseBindings===0,"CANDIDATE_DB_READBACK");
  check(Number.isSafeInteger(p.migrationCount)&&p.migrationCount>0&&o.target.migrationCount===p.migrationCount&&
    o.target.foreignKeyViolations===0&&o.target.quickCheck==="ok"&&o.target.identityBusinessCountsZero===true,"CANDIDATE_SCHEMA_READBACK");
  check(Array.isArray(o.target.buckets)&&o.target.buckets.length===3,"BUCKET_READBACK_COUNT");
  for(const k of keys){
    const rows=Array.isArray(o.target.buckets)?o.target.buckets.filter(x=>x?.binding===k):[];
    const row=rows[0];
    check(rows.length===1&&row.name===next[k]&&row.objectCount===0&&row.workerBindings===0&&
      row.customDomains===0&&row.managedPublic===false,"BUCKET_READBACK:"+k);
  }
  return result();
}
