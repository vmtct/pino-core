export const GREENFIELD_CANDIDATE_BLANK_TABLES=Object.freeze('access_users access_roles access_role_assignments access_staff_password_credentials persons centers workforce_staff_members workforce_staff_registration_requests parent_users student_profiles subscriptions running_classes access_bootstrap_state access_person_view_sessions delivery_opening_evidence_events delivery_checklist_item_revisions delivery_running_class_checklist_revisions delivery_class_checklist_snapshots pinoria_guest_house_visits pinoria_guest_house_visit_receipts'.split(' '));
export const GREENFIELD_CANDIDATE_READ_SQL='SELECT name FROM d1_migrations ORDER BY id; PRAGMA quick_check; PRAGMA foreign_key_check; '+GREENFIELD_CANDIDATE_BLANK_TABLES.map(n=>'SELECT COUNT(*) AS n FROM '+n).join('; ')+"; SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='delivery_opening_evidence_events_pre_checklist'";

// The retained records are produced by the exact Founder/Center, Staff/BO,
// and HO/TOS protected rehearsals. Keep all other observed tables empty.
const postBootstrapCounts = Object.freeze({
  access_users: 4,
  access_roles: 4,
  access_role_assignments: 4,
  access_staff_password_credentials: 4,
  persons: 3,
  centers: 1,
  workforce_staff_members: 3,
  workforce_staff_registration_requests: 3,
  access_bootstrap_state: 1,
});
const postBootstrapChecks = Object.freeze({
  approved_center: 1,
  active_founder: 1,
  retired_fixtures: 3,
  active_grants: 1,
  active_staff: 0,
  open_sessions: 0,
  external_identities: 0,
});
export const GREENFIELD_POST_BOOTSTRAP_STATE = 'POST_BOOTSTRAP';
export const GREENFIELD_POST_BOOTSTRAP_READ_SQL = GREENFIELD_CANDIDATE_READ_SQL + `
; SELECT
  (SELECT COUNT(*) FROM centers
    WHERE id='01a24af6-57f8-7589-98fb-5197c33f3506' AND status='active') approved_center,
  (SELECT COUNT(*) FROM access_bootstrap_state b
    JOIN access_users u ON u.id=b.founder_user_id
    JOIN access_staff_password_credentials c ON c.user_id=u.id AND c.login_identifier=b.normalized_email
    JOIN access_roles r ON r.id=b.founder_role_id
    JOIN access_role_assignments a ON a.user_id=u.id AND a.role_id=r.id
    WHERE b.bootstrap_key='founder-v1' AND u.status='active' AND u.staff_member_id IS NULL
      AND r.role_key='founder' AND r.role_type='system' AND r.status='active'
      AND a.status='active' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.effective_until IS NULL) active_founder,
  (SELECT COUNT(*) FROM access_users u
    JOIN access_staff_password_credentials c ON c.user_id=u.id
    JOIN workforce_staff_members s ON s.id=u.staff_member_id
    JOIN access_role_assignments a ON a.user_id=u.id
    JOIN access_roles r ON r.id=a.role_id
    WHERE u.status='suspended' AND s.status='inactive' AND r.role_type='custom' AND r.status='archived'
      AND a.status='removed' AND a.scope_type='CENTER' AND a.scope_id='01a24af6-57f8-7589-98fb-5197c33f3506'
      AND r.role_key=CASE c.login_identifier
        WHEN 'pap1017-rehearsal-manager@pino.invalid' THEN 'pap1017-rehearsal-manager'
        WHEN 'pap1017-rehearsal-staff@pino.invalid' THEN 'pap1017-rehearsal-staff'
        WHEN 'pap1017-ho-tos-rehearsal@pino.invalid' THEN 'pap1017-ho-tos-rehearsal-staff'
      END) retired_fixtures,
  (SELECT COUNT(*) FROM access_role_assignments WHERE status='active') active_grants,
  (SELECT COUNT(*) FROM workforce_staff_members WHERE status='active') active_staff,
  (SELECT COUNT(*) FROM access_staff_sessions WHERE revoked_at IS NULL) open_sessions,
  (SELECT COUNT(*) FROM access_user_external_identities) external_identities`;
// Explicit second-generation readback. The original POST_BOOTSTRAP SQL and
// exact three-fixture state remain unchanged for historical admission.
export const GREENFIELD_POST_REHEARSAL_V2_STATE = 'POST_REHEARSAL_V2';
const postRehearsalV2Counts = Object.freeze({...postBootstrapCounts, access_users:7, access_roles:7, access_role_assignments:7, access_staff_password_credentials:7, persons:6, workforce_staff_members:6, workforce_staff_registration_requests:6});
const postRehearsalV2Checks = Object.freeze({...postBootstrapChecks, retired_fixtures:6});
export const GREENFIELD_POST_REHEARSAL_V2_READ_SQL = GREENFIELD_POST_BOOTSTRAP_READ_SQL
  .replace('SELECT COUNT(*) FROM access_users u\n    JOIN access_staff_password_credentials c', 'SELECT COUNT(DISTINCT c.login_identifier) FROM access_users u\n    JOIN access_staff_password_credentials c')
  .replace("JOIN access_roles r ON r.id=a.role_id\n    WHERE u.status='suspended'", "JOIN access_roles r ON r.id=a.role_id\n    JOIN workforce_staff_registration_requests q ON q.approved_access_user_id=u.id AND q.approved_staff_member_id=s.id AND q.email_normalized=c.login_identifier AND q.status='APPROVED'\n    WHERE u.status='suspended'")
  .replace('      END) retired_fixtures,', [
    "        WHEN 'pap1017-rehearsal-manager-v2@pino.invalid' THEN 'pap1017-rehearsal-manager-v2'",
    "        WHEN 'pap1017-rehearsal-staff-v2@pino.invalid' THEN 'pap1017-rehearsal-staff-v2'",
    "        WHEN 'pap1017-ho-tos-rehearsal-v2@pino.invalid' THEN 'pap1017-ho-tos-rehearsal-staff-v2'",
    '      END) retired_fixtures,',
  ].join('\n'));
// PAP-1017 Option A: read-only provider observation, never release authority.
// request is an already-authorized Cloudflare transport. No credential handling.
export async function collectGreenfieldProviderObservation({request,accountId,expectedSourceSha,candidateState='BLANK'}){
 const fail=(reason)=>({status:'HOLD',reasons:[reason],releaseAuthorized:false,deployable:false,rollbackAuthorized:false,deleteAuthorized:false});
 if(accountId!=='952c3c8a236f8e4cbcf6ee10b86ad70c'||typeof request!=='function'||typeof expectedSourceSha!=='string'||!/^[a-f0-9]{40}$/.test(expectedSourceSha))return fail('INVALID_ACCOUNT_OR_SOURCE');
 const liveDb='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb='b7c0f18c-afc2-4f2c-beed-949838d9bbfd',stagingDb='a1eb92f1-66b8-4f03-a01b-73dfec1480f4';
 const baseline={DB:liveDb,MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-prod'};
 const privateNames=['pino-member-media-cutover-pap1017','pino-staff-documents-cutover-pap1017','pino-media-cutover-pap1017'];
 const retained='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
 const names=GREENFIELD_CANDIDATE_BLANK_TABLES;
 if(!['BLANK',GREENFIELD_POST_BOOTSTRAP_STATE,GREENFIELD_POST_REHEARSAL_V2_STATE].includes(candidateState))return fail('INVALID_CANDIDATE_OBSERVATION_STATE');
 const v2=candidateState===GREENFIELD_POST_REHEARSAL_V2_STATE;
 const postBootstrap=candidateState!=='BLANK';
 const sql=v2?GREENFIELD_POST_REHEARSAL_V2_READ_SQL:postBootstrap?GREENFIELD_POST_BOOTSTRAP_READ_SQL:GREENFIELD_CANDIDATE_READ_SQL;
 const expectedCounts=v2?postRehearsalV2Counts:postBootstrapCounts;
 const reasons=[],check=(ok,why)=>{if(!ok)reasons.push(why);},require=(ok,why)=>{if(!ok)throw new Error(why);};
 const startedAt=new Date().toISOString(),prefix='/accounts/'+accountId;
 const get=async(path,query)=>{const r=await request({method:'GET',path:prefix+path,...(query?{query}:{})});require(r?.success===true,'PROVIDER_READ_FAILED');return r;};
 const distinct=x=>new Set(x).size===x.length;
 const storage=b=>{require(Array.isArray(b),'BINDING_LIST_MISSING');return b.filter(x=>['d1','r2_bucket'].includes(x.type)).map(x=>({name:x.name,type:x.type,value:x.type==='d1'?(x.id??x.database_id):x.bucket_name}));};
 const exactStorage=(rows,expected)=>rows.length===Object.keys(expected).length&&distinct(rows.map(x=>x.name))&&rows.every(x=>Object.hasOwn(expected,x.name)&&x.value===expected[x.name]&&x.type===(x.name==='DB'?'d1':'r2_bucket'));
 const serving=async worker=>{const r=(await get('/workers/scripts/'+worker+'/deployments')).result;const d=r?.deployments?.[0];require(typeof d?.id==='string'&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].percentage===100&&/^[a-f0-9-]{36}$/.test(d.versions[0].version_id),'SERVING_VERSION_UNPROVEN');return {deploymentId:d.id,versionId:d.versions[0].version_id,traffic:100};};
 try{
  const before=await serving('pino-core');
  const [wr,dr,br,version,sub,publicDomain,bookmark]=await Promise.all([get('/workers/scripts'),get('/d1/database',{page:1,per_page:100}),get('/r2/buckets',{per_page:100}),get('/workers/scripts/pino-core/versions/'+before.versionId),get('/workers/scripts/pino-core/subdomain'),get('/r2/buckets/pino-media/domains/custom'),get('/d1/database/'+candidateDb+'/time_travel/bookmark')]);
  const workers=wr.result,dbs=dr.result,buckets=br.result?.buckets;
  require(Array.isArray(workers)&&workers.length>0&&workers.length<=100&&workers.every(x=>typeof x.id==='string'&&/^[a-z0-9_][a-z0-9_-]*$/.test(x.id))&&distinct(workers.map(x=>x.id))&&(!wr.result_info||wr.result_info.total_count===workers.length),'WORKER_INVENTORY_INCOMPLETE');
  require(Array.isArray(dbs)&&dr.result_info?.total_count===dbs.length&&dr.result_info.page===1&&distinct(dbs.map(x=>x.uuid)),'D1_INVENTORY_INCOMPLETE');
  require(Array.isArray(buckets)&&br.result_info?.total_count===buckets.length&&!br.result_info.cursor&&distinct(buckets.map(x=>x.name)),'R2_INVENTORY_INCOMPLETE');
  const dbNames=dbs.map(x=>({id:x.uuid,name:x.name})),bucketNames=buckets.map(x=>x.name).sort();
  check(dbs.some(x=>x.uuid===candidateDb&&x.name==='pino-core-cutover-20261127-pap1017')&&dbs.some(x=>x.uuid===liveDb&&x.name==='pino-core-prod')&&dbs.some(x=>x.uuid===stagingDb&&x.name==='pino-core-staging'),'D1_IDENTITY_DRIFT');
  check(retained.every(x=>bucketNames.includes(x)),'RETAINED_BUCKET_MISSING');
  check(version.result?.id===before.versionId&&exactStorage(storage(version.result?.resources?.bindings),baseline),'SERVING_BINDINGS_DRIFT');
  check(sub.result?.enabled===false&&sub.result?.previews_enabled===false,'CORE_PUBLIC_PERIMETER_DRIFT');
  const coreDomain=publicDomain.result?.domains?.filter(x=>x.domain==='assets.pinohouse.art'&&x.enabled===true&&x.status?.ssl==='active'&&x.status?.ownership==='active')??[];
  check(coreDomain.length===1,'PUBLIC_MEDIA_DOMAIN_DRIFT');
  const settings=[];
  for(let i=0;i<workers.length;i+=5){
   const chunk=await Promise.all(workers.slice(i,i+5).map(async w=>({worker:w.id,bindings:storage((await get('/workers/scripts/'+w.id+'/settings')).result?.bindings)})));
   settings.push(...chunk);
  }
  const current=settings.filter(x=>x.worker==='pino-core');
  check(current.length===1&&exactStorage(current[0].bindings,baseline),'CURRENT_CORE_SETTINGS_DRIFT');
  const targetRefs=settings.flatMap(x=>x.bindings.filter(b=>b.value===candidateDb||privateNames.includes(b.value)).map(b=>({worker:x.worker,binding:b.name,resource:b.value})));
  check(targetRefs.length===0,'CANDIDATE_BOUND_IN_SETTINGS');
  const publicConsumers=settings.filter(x=>x.bindings.some(b=>b.type==='r2_bucket'&&b.value==='pino-media')).map(x=>x.worker).sort();
  check(publicConsumers.includes('pino-core')&&publicConsumers.includes('pino-core-dev'),'PUBLIC_MEDIA_CONSUMER_DRIFT');
  const privateBuckets=await Promise.all(privateNames.map(async name=>{
   const [o,d,m]=await Promise.all([get('/r2/buckets/'+name+'/objects',{per_page:1}),get('/r2/buckets/'+name+'/domains/custom'),get('/r2/buckets/'+name+'/domains/managed')]);
   require(Array.isArray(o.result)&&Array.isArray(d.result?.domains)&&typeof m.result?.enabled==='boolean','PRIVATE_BUCKET_INVENTORY_INCOMPLETE');
   const empty=o.result.length===0&&!o.result_info?.cursor&&!o.result_info?.is_truncated;
   const row={name,empty,customDomainCount:d.result.domains.length,managedPublic:m.result.enabled};
   check(empty&&row.customDomainCount===0&&row.managedPublic===false,'PRIVATE_BUCKET_DRIFT:'+name);
   return row;
  }));
  const q=await request({method:'POST',path:prefix+'/d1/database/'+candidateDb+'/query',body:{sql}});
  require(q?.success===true&&Array.isArray(q.result)&&q.result.length===names.length+4+Number(postBootstrap)&&q.result.every(x=>x.success===true&&Array.isArray(x.results)&&x.meta?.changes===0&&x.meta?.changed_db===false),'CANDIDATE_READ_ONLY_QUERY_UNPROVEN');
  const ledger=q.result[0].results.map(x=>x.name);
  require(ledger.length>0&&distinct(ledger)&&ledger.every(x=>typeof x==='string'&&/^\d{4}_[A-Za-z0-9_]+\.sql$/.test(x)),'INVALID_LEDGER');
  const count=(i)=>{const rows=q.result[i].results;require(rows.length===1&&Number.isSafeInteger(rows[0].n)&&rows[0].n>=0,'INVALID_COUNT');return rows[0].n;};
  const counts=Object.fromEntries(names.map((n,i)=>[n,count(i+3)]));
  const temporaryRebuildTables=count(names.length+3),quickCheck=q.result[1].results.length===1&&q.result[1].results[0].quick_check==='ok',foreignKeyViolations=q.result[2].results.length;
  const integrity=quickCheck&&foreignKeyViolations===0&&temporaryRebuildTables===0;
  let postBootstrapReadback;
  if(postBootstrap){
   const rows=q.result[names.length+4].results;
   const [observed]=rows;
   const expected=Object.entries(v2?postRehearsalV2Checks:postBootstrapChecks);
   const stateMatches=rows.length===1&&observed&&Object.keys(observed).length===expected.length&&
     expected.every(([key,value])=>observed[key]===value);
   check(integrity&&names.every(name=>counts[name]===(expectedCounts[name]??0))&&stateMatches,
     'CANDIDATE_POST_BOOTSTRAP_STATE_DRIFT');
   postBootstrapReadback={candidateState,postBootstrapChecksVerified:Boolean(stateMatches)};
  }else check(integrity&&Object.values(counts).every(x=>x===0),'CANDIDATE_NOT_BLANK_OR_INTEGRAL');
  const stage=await serving('pino-core-staging'),stageVersion=(await get('/workers/scripts/pino-core-staging/versions/'+stage.versionId)).result;
  require(stageVersion?.id===stage.versionId,'STAGING_VERSION_DRIFT');
  const stageBinding=storage(stageVersion.resources?.bindings).filter(x=>x.name==='DB');
  check(stageBinding.length===1&&stageBinding[0].value===stagingDb,'STAGING_BINDING_DRIFT');
  const stageMessage=stageVersion.annotations?.['workers/message']??'';
  const m=typeof stageMessage==='string'?stageMessage.match(/^staging sha=([a-f0-9]{40}) run=([1-9]\d*)$/):null;
  const after=await serving('pino-core');
  check(before.deploymentId===after.deploymentId&&before.versionId===after.versionId,'LIVE_DEPLOYMENT_CHANGED_DURING_OBSERVATION');
  const evidence={kind:'PINO_GREENFIELD_PROVIDER_OBSERVATION_V1',accountId,startedAt,observedAt:new Date().toISOString(),expectedSourceSha,baselineServing:before,baselineBindings:baseline,candidateDbId:candidateDb,candidateBookmark:bookmark.result?.bookmark??null,workerSettingsCount:settings.length,workerSettingsTargetRefs:targetRefs,databaseInventory:dbNames,bucketNames,privateBuckets,publicConsumers,publicMediaDomainActive:coreDomain.length===1,ledger,counts,...postBootstrapReadback,quickCheck:quickCheck?'ok':'failed',foreignKeyViolations,temporaryRebuildTables,stagingServing:{...stage,sourceSha:m?.[1]??null,runId:m?.[2]??null,sourceMatches:m?.[1]===expectedSourceSha},ledgerSourceComparisonRequired:true,activeVersionsOfAllWorkersVerified:false,historicalObjectRetentionVerified:false,writerFenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,deleteAuthorized:false};
  return {status:reasons.length?'HOLD':'PROVIDER_SNAPSHOT_ONLY',reasons,...evidence};
 }catch(e){return fail(typeof e?.message==='string'&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'PROVIDER_OBSERVATION_FAILED');}
}

// Exact candidate-only readback reused after promotion, when the predecessor
// is no longer serving. Same fixed SQL and retained-v2 counts as the snapshot.
export function reviewGreenfieldV2CandidateRows(q,migrationNames){
 const names=GREENFIELD_CANDIDATE_BLANK_TABLES;
 const require=(ok,reason)=>{if(!ok)throw Error(reason);};
 require(Array.isArray(migrationNames)&&migrationNames.length>0&&new Set(migrationNames).size===migrationNames.length&&migrationNames.every(n=>/^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n)),'CANDIDATE_MIGRATION_PIN_INVALID');
 require(q?.success===true&&Array.isArray(q.result)&&q.result.length===names.length+5&&q.result.every(x=>x.success===true&&Array.isArray(x.results)&&x.meta?.changes===0&&x.meta?.changed_db===false),'CANDIDATE_READ_ONLY_QUERY_UNPROVEN');
 const ledger=q.result[0].results.map(x=>x.name);
 require(ledger.length===migrationNames.length&&ledger.every((name,i)=>name===migrationNames[i]),'CANDIDATE_LEDGER_DRIFT');
 require(q.result[1].results.length===1&&q.result[1].results[0].quick_check==='ok'&&q.result[2].results.length===0,'CANDIDATE_INTEGRITY_HOLD');
 const count=i=>{const rows=q.result[i].results;require(rows.length===1&&Number.isSafeInteger(rows[0].n)&&rows[0].n>=0,'INVALID_COUNT');return rows[0].n;};
 const counts=Object.fromEntries(names.map((n,i)=>[n,count(i+3)]));
 require(names.every(n=>counts[n]===(postRehearsalV2Counts[n]??0))&&count(names.length+3)===0,'CANDIDATE_V2_COUNTS_DRIFT');
 const rows=q.result[names.length+4].results,checks=rows[0],expected=Object.entries(postRehearsalV2Checks);
 require(rows.length===1&&checks&&Object.keys(checks).length===expected.length&&expected.every(([k,v])=>checks[k]===v),'CANDIDATE_V2_CHECKS_DRIFT');
 return {candidateState:GREENFIELD_POST_REHEARSAL_V2_STATE,ledger,counts,checks,quickCheck:'ok',foreignKeyViolations:0,temporaryRebuildTables:0};
}
