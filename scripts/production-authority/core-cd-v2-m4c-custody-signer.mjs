// PAP-2702: independently hosted custody issuer and scope review.
// No live host, credential provisioning, network sender or provider authority.
// The deployment must keep the key, checkpoint DB and observers outside the
// execution runner's control. Fixture callbacks cannot establish that boundary.
import { KeyObject, sign, createPublicKey } from 'node:crypto';
import { writeFileSync, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalJson, check, digest, exactKeys, hashBytes, hashCanonical, plain, same, unique } from './core-cd-v2-canonical.mjs';
import { prepareOperatorAbiStep } from './core-cd-v2-m4b-operator-abi.mjs';
import { verifyM4cCustodyEvidence } from './core-cd-v2-m4c-native-admission.mjs';
import { readBoundedNativeBody, validateNativeReadToken } from './core-cd-v2-native-read.mjs';
import { decodeNativeMetadata } from './core-cd-v2-native-metadata.mjs';

const phases = ['preflight','predecessor','distractor','candidate'];
const tokenId = x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x);
const iso = x => typeof x === 'string' && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
const fresh = (at, now) => iso(at) && iso(now) && at <= now && Date.parse(now)-Date.parse(at) <= 120000;
const roles = Object.freeze({
 account: ['Workers Metadata Read-Only','D1 Metadata Read','Workers R2 Storage Metadata Read'],
 worker: ['Individual Workers Content Read-Only'],
 zone: ['Zone Read','Workers Routes Read'],
 writer: ['Individual Workers Editor']
});
const sorted = x => [...x].sort();
function identity(verified, policy, now, expiresAt) {
 check(tokenId(verified?.id) && verified.status === 'active' && policy?.id === verified.id &&
   policy.status === 'active', 'M4C_TOKEN_IDENTITY');
 check(iso(now) && Number.isFinite(Date.parse(policy.expires_on)) &&
   Date.parse(policy.expires_on) >= Date.parse(expiresAt) && Date.parse(now) < Date.parse(policy.expires_on) &&
   (policy.not_before == null || Date.parse(policy.not_before) <= Date.parse(now)) &&
   (verified.expires_on == null || Date.parse(verified.expires_on) === Date.parse(policy.expires_on)),
   'M4C_TOKEN_WINDOW');
 check(policy.condition == null || same(policy.condition,{}), 'M4C_TOKEN_CONDITION_UNQUALIFIED');
 check(Array.isArray(policy.policies) && policy.policies.length > 0, 'M4C_TOKEN_POLICIES');
 return verified.id;
}
// Provider resource encodings are accepted only after independent observation.
// This intentionally supports a narrow explicit-ID form; unknown shapes HOLD.
// A wildcard value is allowed only beneath an already exact resource selector.
function explicitSelector(resources, id, parentId) {
 check(plain(resources) && Object.keys(resources).length === 1,'M4C_POLICY_RESOURCE_SHAPE');
 // Deliberately narrow shape review, not a claim that Cloudflare serializes
 // individual Worker selectors this way. Native evidence must qualify it.
 const key=parentId?'com.cloudflare.api.account.'+parentId+'.worker.'+id:'com.cloudflare.api.account.zone.'+id;
 check(same(resources,{[key]:'*'}),'M4C_POLICY_RESOURCE_SCOPE');
}
function reviewGroups(policy, groups, catalog) {
 check(policy?.effect === 'allow' && Array.isArray(policy.permission_groups) &&
   policy.permission_groups.length === groups.length, 'M4C_POLICY_GROUPS');
 const names = policy.permission_groups.map(g => {
   check(tokenId(g?.id) && catalog.has(g.id), 'M4C_POLICY_GROUP_UNKNOWN');
   const name=catalog.get(g.id);
   check(g.name == null || g.name === name,'M4C_POLICY_GROUP_DRIFT');
   return name;
 });
 check(unique(names) && same(sorted(names),sorted(groups)), 'M4C_POLICY_GROUP_SCOPE');
}
// Raw policy detail + verification responses must be acquired by the trusted
// observer using a separately admitted policy reader. No inference from a
// dashboard label, token authentication marker, or caller-supplied PASS.
export function reviewM4cEffectivePermissions({ target, reader, writer, groupCatalog, zoneIds, now, expiresAt }) {
 check(tokenId(target?.accountId) && tokenId(target?.workerId) && iso(expiresAt) &&
   Array.isArray(zoneIds) && zoneIds.length > 0 && unique(zoneIds) && zoneIds.every(tokenId),
   'M4C_POLICY_TARGET');
 check(Array.isArray(groupCatalog) && groupCatalog.every(g=>tokenId(g?.id)&&typeof g.name==='string') &&
   unique(groupCatalog.map(g=>g.id)), 'M4C_POLICY_CATALOG');
 const catalog = new Map(groupCatalog.map(g=>[g.id,g.name]));
 const rid=identity(reader.verified,reader.policy,now,expiresAt);
 const wid=identity(writer.verified,writer.policy,now,expiresAt);
 check(rid!==wid,'M4C_TOKEN_COLLISION');
 // Every grant is independently read from the provider; additional grants,
 // unknown roles and broad account-level writer policies are disqualifying.
 check(writer.policy.policies.length===1,'M4C_WRITER_POLICY_COUNT');
 const wp=writer.policy.policies[0];
 reviewGroups(wp,roles.writer,catalog);
 explicitSelector(wp.resources,target.workerId,target.accountId);
 const rp=reader.policy.policies;
 check(rp.length===2+zoneIds.length,'M4C_READER_POLICY_COUNT');
 const scoped=(selector,groupNames)=>{
   const matches=rp.filter(p=>same(p.resources,selector));
   check(matches.length===1,'M4C_READER_RESOURCE_SCOPE');
   reviewGroups(matches[0],groupNames,catalog);
 };
 scoped({['com.cloudflare.api.account.'+target.accountId]:'*'},roles.account);
 scoped({['com.cloudflare.api.account.'+target.accountId+'.worker.'+target.workerId]:'*'},roles.worker);
 for(const zone of zoneIds) scoped({['com.cloudflare.api.account.zone.'+zone]:'*'},roles.zone);
 // Stable, canonical identity covers security-relevant policy data, not
 // mutable last-used timestamps or cosmetic token names.
 const pin=(id,policy)=>{
   const policies=policy.policies.map(p=>({id:p.id??null,effect:p.effect,resources:p.resources,
     groups:sorted(p.permission_groups.map(g=>g.id))})).sort((a,b)=>canonicalJson(a).localeCompare(canonicalJson(b),'en'));
   return hashCanonical({id,expiresAt:new Date(policy.expires_on).toISOString(),
     notBefore:policy.not_before==null?null:new Date(policy.not_before).toISOString(),condition:policy.condition??null,policies});
 };
 return {readerIdentitySha256:pin(rid,reader.policy),
   writerIdentitySha256:pin(wid,writer.policy),
   policyShapeQualified:true, hostedPermissionVerified:false, releaseAuthorized:false};
}

function inventoryPin(observation) {
 const {target,perimeter,versions,serving}=observation;
 return hashCanonical({target,perimeter,versions:[...versions].sort((a,b)=>a.id.localeCompare(b.id)),serving});
}
function keyFor(target) {return target.accountId+'/'+target.workerId;}
export function initializeM4cCustodyCheckpoints(file) {
 check(typeof file==='string' && isAbsolute(file),'M4C_SIGNER_JOURNAL_PATH');
 writeFileSync(file,'',{flag:'wx',mode:0o600});
 const db=new DatabaseSync(file);
 try {db.exec(`
 PRAGMA synchronous=FULL;
 CREATE TABLE custody_checkpoint(
  target TEXT NOT NULL, phase INTEGER NOT NULL CHECK(phase BETWEEN 0 AND 3),
  manifest TEXT NOT NULL, intent TEXT, evidence TEXT NOT NULL,
  PRIMARY KEY(target,phase)
 ) STRICT;
 `)} finally {db.close()}
}
export function openM4cCustodyCheckpoints(file,executionClaimStore) {
 check(typeof file==='string' && isAbsolute(file) && lstatSync(file).isFile() &&
   realpathSync(file)!==executionClaimStore,'M4C_SIGNER_JOURNAL_NOT_SEPARATE');
 const fileIdentity=()=>{const stat=lstatSync(file,{bigint:true});
   check(stat.isFile()&&stat.ino>0n,'M4C_SIGNER_JOURNAL_IDENTITY');
   return hashCanonical({path:realpathSync(file),dev:stat.dev.toString(),ino:stat.ino.toString(),born:stat.birthtimeNs.toString()});};
 const pinnedIdentity=fileIdentity();
 const db=new DatabaseSync(file);
 try {
  db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  check(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='custody_checkpoint'").get(),'M4C_SIGNER_JOURNAL_NOT_INITIALIZED');
 }catch(e){db.close();throw e}
 const insert=db.prepare(`
 INSERT INTO custody_checkpoint(target,phase,manifest,intent,evidence)
 SELECT ?,?,?,?,? WHERE ?=0 OR EXISTS(
  SELECT 1 FROM custody_checkpoint WHERE target=? AND phase=? AND manifest=?
 ) ON CONFLICT(target,phase) DO NOTHING`);
 return {reserve({target,phase,manifestSha256,intentSha256,evidenceSha256}){
   check(fileIdentity()===pinnedIdentity,'M4C_SIGNER_JOURNAL_IDENTITY_DRIFT');
   const index=phases.indexOf(phase), key=keyFor(target);
   check(index>=0 && digest(manifestSha256) && digest(evidenceSha256) &&
     (index===0?intentSha256===null:digest(intentSha256)),'M4C_SIGNER_CHECKPOINT_SHAPE');
   check(insert.run(key,index,manifestSha256,intentSha256,evidenceSha256,index,key,index-1,manifestSha256).changes===1,
     'M4C_SIGNER_CHECKPOINT_ALREADY_CLAIMED_OR_OUT_OF_ORDER');
 },close:()=>db.close()};
}

// The observer is fixed at construction. It must fetch independent current
// inventory, raw token policies, the Founder-held cleanup grant and writer
// lease from their authoritative stores. The caller supplies no custody facts.
export function createM4cCustodySigner({admission,trustedAdmissionSha256,privateKey,checkpoints,readIndependentState,clock=()=>new Date().toISOString()}) {
 const pin=structuredClone(admission);
 exactKeys(pin,['manifest','bootstrapReceipt','authority','claimStoreIdentitySha256'],'M4C_SIGNER_ADMISSION_SHAPE');
 check(digest(trustedAdmissionSha256)&&hashCanonical(pin)===trustedAdmissionSha256,'M4C_SIGNER_ADMISSION_DIGEST');
 const {manifest,authority,claimStoreIdentitySha256}=pin;
 check(hashCanonical(manifest)===authority.manifestSha256 && hashCanonical(pin.bootstrapReceipt)===manifest.bootstrapReceiptSha256 &&
   digest(claimStoreIdentitySha256) && privateKey instanceof KeyObject && privateKey.type==='private' &&
   privateKey.asymmetricKeyType==='ed25519' && typeof checkpoints?.reserve==='function' &&
   typeof readIndependentState==='function','M4C_SIGNER_CONFIGURATION');
 const publicKey=createPublicKey(privateKey);
 async function issue(request) {
  const q=structuredClone(request);
  exactKeys(q,['operationId','manifestSha256','intentSha256','target','claimStore','claimStoreIdentitySha256','phase','intent','observation'],'M4C_SIGNER_REQUEST_SHAPE');
  const at=clock(), phase=q.phase===null?'preflight':q.phase;
  check(iso(at)&&iso(authority.issuedAt)&&iso(authority.expiresAt)&&authority.issuedAt<=at&&at<authority.expiresAt&&
   Date.parse(authority.expiresAt)-Date.parse(authority.issuedAt)<=3600000,'M4C_SIGNER_WINDOW');
  check(q.operationId===authority.operationId && q.manifestSha256===authority.manifestSha256 &&
    same(q.target,manifest.target) && q.claimStore===authority.claimStore &&
    q.claimStoreIdentitySha256===claimStoreIdentitySha256 && phases.includes(phase),'M4C_SIGNER_REQUEST_DRIFT');
  const state=structuredClone(await readIndependentState({target:structuredClone(manifest.target),operationId:authority.operationId}));
  const end=clock();
  exactKeys(state,['observedAt','claimStoreIdentitySha256','providerStop','permissionEvidence','cleanupGrant','writerLease','inventory'],'M4C_SIGNER_STATE_SHAPE');
  check(fresh(state.observedAt,end)&&at<=state.observedAt&&end<authority.expiresAt&&
    state.providerStop===false&&state.claimStoreIdentitySha256===claimStoreIdentitySha256,'M4C_SIGNER_STATE_DRIFT_OR_STOP');
  const grant=reviewM4cEffectivePermissions({...state.permissionEvidence,target:manifest.target,now:end,expiresAt:authority.expiresAt});
  check(grant.readerIdentitySha256===authority.readerIdentitySha256&&grant.writerIdentitySha256===authority.writerIdentitySha256,'M4C_SIGNER_POLICY_DRIFT');
  const c=state.cleanupGrant,l=state.writerLease;
  exactKeys(c,['kind','custodian','credentialIdentitySha256','target','operationId','expiresAt','revocationIndependent','proofSha256'],'M4C_SIGNER_CLEANUP_SHAPE');
  check(c.kind==='M4C_FOUNDER_CLEANUP_GRANT_V1'&&c.custodian==='FOUNDER'&&digest(c.credentialIdentitySha256)&&
    ![grant.readerIdentitySha256,grant.writerIdentitySha256].includes(c.credentialIdentitySha256)&&
    same(c.target,manifest.target)&&c.operationId===authority.operationId&&iso(c.expiresAt)&&c.expiresAt>=authority.expiresAt&&
    c.revocationIndependent===true&&digest(c.proofSha256)&&hashCanonical(c)===authority.cleanupSha256,'M4C_SIGNER_CLEANUP_UNQUALIFIED');
  exactKeys(l,['kind','target','operationId','leaseId','active','exclusive','expiresAt','proofSha256'],'M4C_SIGNER_LEASE_SHAPE');
  check(l.kind==='M4C_EXCLUSIVE_WRITER_LEASE_V1'&&same(l.target,manifest.target)&&l.operationId===authority.operationId&&
    typeof l.leaseId==='string'&&l.leaseId.length>0&&l.active===true&&l.exclusive===true&&iso(l.expiresAt)&&
    l.expiresAt>=authority.expiresAt&&digest(l.proofSha256)&&hashCanonical(l)===authority.writerLeaseSha256,'M4C_SIGNER_LEASE_UNQUALIFIED');
  // Reconstruct the caller's exact immutable intent and independently confirm
  // the same private Worker inventory, not the caller's timestamp/hash alone.
  const independentPhase=phase==='preflight'?'predecessor':phase;
  const independent=prepareOperatorAbiStep({manifest,phase:independentPhase,observation:state.inventory,now:end});
  check(independent.status==='OPERATOR_ABI_REVIEW_ONLY','M4C_SIGNER_INDEPENDENT_INVENTORY');
  if(phase==='preflight') check(q.intentSha256===null&&q.intent===null&&q.observation===null,'M4C_SIGNER_PREFLIGHT_SHAPE');
  else {
   const claimed=prepareOperatorAbiStep({manifest,phase,observation:q.observation,now:end});
   check(claimed.status==='OPERATOR_ABI_REVIEW_ONLY'&&same(q.intent,claimed.intent)&&q.intentSha256===claimed.intentSha256&&
     inventoryPin(q.observation)===inventoryPin(state.inventory),'M4C_SIGNER_INTENT_OR_INVENTORY_DRIFT');
  }
  const evidence={operationId:authority.operationId,manifestSha256:authority.manifestSha256,intentSha256:q.intentSha256,
    claimStore:authority.claimStore,readerIdentitySha256:grant.readerIdentitySha256,writerIdentitySha256:grant.writerIdentitySha256,
    cleanupSha256:hashCanonical(c),writerLeaseSha256:hashCanonical(l),observedAt:state.observedAt,providerStop:false};
  verifyM4cCustodyEvidence(evidence,{authority,intentSha256:q.intentSha256,claimStore:authority.claimStore,start:at,end});
  const payload={kind:'PINO_CDV2_M4C_SIGNED_CUSTODY_V1',claimStoreIdentitySha256,evidence};
  // Durable independent one-use reserve BEFORE signature release.
  checkpoints.reserve({target:manifest.target,phase,manifestSha256:authority.manifestSha256,
    intentSha256:q.intentSha256,evidenceSha256:hashCanonical(payload)});
  return {...payload,signature:sign(null,Buffer.from(canonicalJson(payload)),privateKey).toString('base64url')};
 }
 return {issue,publicKey,publicKeySha256:hashBytes(publicKey.export({type:'spki',format:'der'}))};
}

// Native user-owned policy observation. The policy-read credential is separate
// from the two runtime credentials and is supplied only by the admitted
// Founder custodian. This is a fixed GET-only transport, not a token issuer.
export function createM4cUserPolicyMetadataReader({policyReadToken,readerId,writerId,fetchImpl=globalThis.fetch}){
 const credential=validateNativeReadToken(policyReadToken);
 check(tokenId(readerId)&&tokenId(writerId)&&readerId!==writerId&&typeof fetchImpl==='function','M4C_POLICY_READ_CONFIGURATION');
 const root='https://api.cloudflare.com/client/v4/user/tokens/';
 let stopped=false;
 async function get(suffix){
  check(!stopped,'M4C_POLICY_READ_STOPPED');
  try {
   const r=await fetchImpl(root+suffix,{method:'GET',redirect:'error',cache:'no-store',
     headers:{Authorization:'Bearer '+credential,Accept:'application/json'},signal:AbortSignal.timeout(20000)});
   if(r.status===401||r.status===403) throw Error('M4C_POLICY_PROVIDER_STOP');
   check(r.status===200&&/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??''),'M4C_POLICY_NATIVE_HTTP');
   const response=decodeNativeMetadata(await readBoundedNativeBody(r,2*1024*1024));
   check(response.success===true&&Array.isArray(response.errors)&&response.errors.length===0,'M4C_POLICY_NATIVE_ENVELOPE');
   return response;
  }catch(e){
   stopped=true;
   // Avoid leaking a response body, token ID, value or arbitrary transport error.
   throw Error(e?.message==='M4C_POLICY_PROVIDER_STOP'?'M4C_POLICY_PROVIDER_STOP':'M4C_POLICY_NATIVE_READ_FAILED');
  }
 }
 return async function readMetadata(){
  check(!stopped,'M4C_POLICY_READ_STOPPED');
  try {
   const reader=(await get(readerId)).result;
   check(reader?.id===readerId,'M4C_POLICY_READER_ID_DRIFT');
   const writer=(await get(writerId)).result;
   check(writer?.id===writerId,'M4C_POLICY_WRITER_ID_DRIFT');
   const catalog=await get('permission_groups'),groups=catalog.result;
   check(Array.isArray(groups)&&groups.length>0&&unique(groups.map(g=>g.id))&&groups.every(g=>tokenId(g.id)&&typeof g.name==='string'),'M4C_POLICY_GROUP_CATALOG');
   if(catalog.result_info!==undefined){
    const info=catalog.result_info;
    check(info.page===1&&info.count===groups.length&&info.total_count===groups.length&&
      (info.total_pages==null||info.total_pages===1)&&!info.cursor,'M4C_POLICY_GROUP_CATALOG_INCOMPLETE');
   }
   // Raw native metadata stays inside the trusted custody observer. No log or
   // artifact output. The signer binds it to separate verification receipts.
   return {reader,writer,groupCatalog:groups};
  }catch(e){
   stopped=true;
   if(e?.message==='M4C_POLICY_PROVIDER_STOP')throw e;
   throw Error('M4C_POLICY_NATIVE_METADATA_HOLD');
  }
 };
}
