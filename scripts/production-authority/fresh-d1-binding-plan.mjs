// PAP-1017 / PLT-RELEASE. Offline plan only: no deployable configuration, no provider calls.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const name=/^[a-z0-9][a-z0-9-]{1,62}$/;
const check=(condition,code)=>{if(!condition)throw new Error(code);};
const one=(rows,binding)=>{check(Array.isArray(rows),'BINDINGS_MISSING');const m=rows.filter(x=>x?.binding===binding);check(m.length===1,'BINDING_NOT_UNIQUE:'+binding);return m[0];};
const valid=(re,x)=>typeof x==='string'&&re.test(x);
export function prepareFreshD1BindingPlan(config, request) {
  const prod=config?.env?.production, staging=config?.env?.staging;
  check(request?.mode==='FRESH_D1_PREFLIGHT','MODE_NOT_PREFLIGHT');
  check(prod?.name==='pino-core' && prod.vars?.APP_ENV==='production' &&
    staging?.name==='pino-core-staging' && staging.vars?.APP_ENV==='staging','ENVIRONMENT_MISMATCH');
  check(prod.workers_dev===false && prod.preview_urls===false &&
    !prod.route && !prod.routes?.length,'PRODUCTION_PERIMETER');
  const old=one(prod.d1_databases,'DB'), stage=one(staging.d1_databases,'DB'), dev=one(config.d1_databases,'DB');
  check([old.database_id,stage.database_id,dev.database_id,request.candidateDb].every(x=>valid(uuid,x)) &&
    new Set([old.database_id,stage.database_id,dev.database_id,request.candidateDb]).size===4,'DATABASE_ISOLATION');
  check(request.expectedOldDb===old.database_id && request.expectedStagingDb===stage.database_id,'DATABASE_BASELINE_DRIFT');
  check(valid(name,request.candidateName) && ![old.database_name,stage.database_name,dev.database_name].includes(request.candidateName),'CANDIDATE_NAME_ALIAS');
  const legacy=one(prod.r2_buckets,'MEDIA'), docs=one(prod.r2_buckets,'STAFF_DOCUMENTS'), stageMember=one(staging.r2_buckets,'MEMBER_MEDIA');
  const occupied=[...prod.r2_buckets,...staging.r2_buckets,...(config.r2_buckets??[])].map(x=>x.bucket_name);
  check(valid(name,request.memberMedia) && !occupied.includes(request.memberMedia),'MEMBER_MEDIA_ALIAS');
  check(!prod.r2_buckets.some(x=>x.binding==='MEMBER_MEDIA') && prod.vars.MEMBER_MEDIA_BUCKET_IDENTITY===undefined,'MEMBER_MEDIA_ALREADY_BOUND');
  check(request.expectedLegacyMedia===legacy.bucket_name && request.expectedStaffDocuments===docs.bucket_name &&
    request.expectedStagingMemberMedia===stageMember.bucket_name,'MEDIA_BASELINE_DRIFT');
  const required=prod.secrets?.required;
  check(Array.isArray(required) && required.length>0 && required.every(x=>typeof x==='string'&&x.length>0) &&
    new Set(required).size===required.length,'SECRET_CONTRACT_MISSING');
  return {
    status:'PLAN_ONLY',releaseAuthorized:false,deployable:false,
    worker:prod.name,oldDb:old.database_id,candidateDb:request.candidateDb,stagingDb:stage.database_id,
    registryTarget:request.candidateDb,candidateName:request.candidateName,
    intendedBindings:{DB:request.candidateDb,MEMBER_MEDIA:request.memberMedia,MEDIA:legacy.bucket_name,STAFF_DOCUMENTS:docs.bucket_name},
    intendedMemberMediaIdentity:request.memberMedia,
    preserveRequiredSecretNames:[...required],
    recovery:{retainDb:old.database_id,retainLegacyMedia:legacy.bucket_name,retainStaffDocuments:docs.bucket_name},
    missingProofs:['trusted-candidate-schema','login-continuity','provider-otp','negative-acl','provider-binding-readback','rollback','separate-founder-release-authority']
  };
}
