// PAP-2702: exact native M4A transport choreography, offline qualification only.
// No credential reader, HTTP sender, workflow registration or hosted authority.
// An independently enforced protected broker must supply the adapters.
import { createHash } from 'node:crypto';
import { m4BootstrapScope, reviewM4BootstrapPlan } from './core-cd-v2-m4-bootstrap.mjs';
import { hashCanonical, uuid, digest, noAuthority } from './core-cd-v2-canonical.mjs';

const flags = Object.freeze({ ...noAuthority, sendable:false, effectAuthorized:false, hostedAdmissionVerified:false, cleanupAuthorized:false });
const check = (p, reason) => { if (!p) throw new Error(reason); };
const hex32 = s => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
const shaBytes = b => createHash('sha256').update(b).digest('hex');
const body = raw => {
  check(raw && Number.isInteger(raw.status) && raw.status >= 200 && raw.status < 300,
    raw && [401,403,422].includes(raw.status) ? 'PROVIDER_STOP' : 'NATIVE_RESPONSE_UNKNOWN');
  check(Buffer.isBuffer(raw.bytes) && raw.bytes.length > 0 && raw.bytes.length <= 2*1024*1024, 'NATIVE_BODY_BOUND');
  let json;
  try { json = JSON.parse(raw.bytes.toString('utf8')); } catch { throw Error('NATIVE_JSON'); }
  check(json?.success === true && Array.isArray(json.errors) && json.errors.length === 0,'NATIVE_ENVELOPE');
  return {json, sha256:shaBytes(raw.bytes)};
};
function listPage(raw, perPage) {
  const {json,sha256} = body(raw), a=json.result, p=json.result_info;
  check(Array.isArray(a) && p?.page===1 && p.per_page===perPage &&
    Number.isSafeInteger(p.total_count) && p.total_count===a.length && p.count===a.length &&
    a.length<perPage && (p.total_pages===undefined||p.total_pages===0||p.total_pages===1), 'NATIVE_INCOMPLETE_PAGE');
  return {a,sha256};
}
function listBuckets(raw) {
  const {json,sha256}=body(raw), a=json.result?.buckets, p=json.result_info;
  check(Array.isArray(a) && Number.isSafeInteger(p?.total_count) && p.total_count===a.length &&
    a.length<1000 && (p.cursor===undefined||p.cursor===null||p.cursor==='') &&
    (p.per_page===undefined||p.per_page===1000), 'NATIVE_INCOMPLETE_BUCKETS');
  check(a.every(x=>x?.jurisdiction===undefined||x.jurisdiction===null||x.jurisdiction==='default'), 'NATIVE_R2_JURISDICTION');
  return {a,sha256};
}
const readRequests = () => {
  const {accountId,name}=m4BootstrapScope(),root='/accounts/'+accountId;
  return [
    {resource:'worker',method:'GET',path:root+'/workers/workers',query:{page:1,per_page:100}},
    {resource:'d1',method:'GET',path:root+'/d1/database',query:{name,page:1,per_page:1000}},
    {resource:'r2',method:'GET',path:root+'/r2/buckets',query:{per_page:1000}},
  ];
};
function identities(a,k,name) {
  check(a.every(x=>typeof x?.name==='string'), 'NATIVE_NAME_SHAPE');
  const m=a.filter(x=>x.name===name);
  check(m.length<=1, 'NATIVE_DUPLICATE_TARGET');
  if (!m.length) return null;
  const x=m[0];
  if(k==='worker'){
    check(hex32(x.id)&&x.deployed_on===null&&x.subdomain?.enabled===false&&x.subdomain?.previews_enabled===false,'NATIVE_WORKER_NOT_PRIVATE_EMPTY');
    return {id:x.id,name};
  }
  if(k==='d1'){
    check(uuid(x.uuid),'NATIVE_D1_ID');
    return {id:x.uuid,name};
  }
  check(typeof x.creation_date==='string'&&Number.isFinite(Date.parse(x.creation_date)), 'NATIVE_R2_CREATION_ID');
  return {name,jurisdiction:'default',createdAt:x.creation_date};
}
// Fixed GET aperture. No arbitrary URL/path/query, no credential output.
// R2 defaults to the default jurisdiction (no override header).
export async function collectM4BootstrapNativeInventory(read, servingPinsSha256, observedAt) {
  check(typeof read==='function'&&digest(servingPinsSha256)&&
    typeof observedAt==='string'&&Number.isFinite(Date.parse(observedAt)), 'NATIVE_INVENTORY_INPUT');
  const scope=m4BootstrapScope(), matched={}, hashes={}, counts={};
  for(const q of readRequests()){
    const raw=await read(q);
    const {a,sha256}=q.resource==='r2'?listBuckets(raw):listPage(raw,q.query.per_page);
    matched[q.resource]=identities(a,q.resource,scope.name);
    hashes[q.resource]=sha256;
    counts[q.resource]=a.length;
  }
  const row=(k,jurisdiction)=>({complete:true,count:counts[k],matched:matched[k]===null?0:1,jurisdiction});
  return {inventory:{accountId:scope.accountId,name:scope.name,observedAt,
    workers:row('worker',null),d1:row('d1',null),r2:row('r2','default'),servingPinsSha256},
    identities:matched, nativeResponseSha256:hashes};
}
function receipt(raw,effect) {
  const {json,sha256}=body(raw), x=json.result, scope=m4BootstrapScope();
  check(x?.name===scope.name,'NATIVE_CREATE_NAME');
  check(typeof raw.rayId==='string'&&/^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/.test(raw.rayId),'NATIVE_CREATE_RAY');
  const identity=identities([x],effect.resource,scope.name);
  return {resource:effect.resource,requestSha256:hashCanonical(effect),responseSha256:sha256,
    rayId:raw.rayId,identity};
}
const same=(a,b)=>hashCanonical(a)===hashCanonical(b);
// Injected broker qualification. The broker must be bound to independently
// enforced protected custody in a separately admitted runtime. No live broker
// or sendable authority is supplied by this module. No retry, fallback, delete,
// version upload, activation or inferred full resource emptiness.
export async function qualifyM4BootstrapBroker({planInput,read,readServingPins,broker,clock}={}){
  const receipts=[];
  let armed=null;
  try{
    const reviewed=reviewM4BootstrapPlan(planInput);
    check(reviewed.status==='M4_BOOTSTRAP_SHAPE_REVIEW_ONLY','BOOTSTRAP_PLAN_HOLD');
    check(typeof read==='function'&&typeof readServingPins==='function'&&typeof clock==='function'&&broker&&
      ['claim','readClaim','send','persistReceipt','readReceipt'].every(k=>typeof broker[k]==='function'), 'BROKER_INTERFACE');
    const scope=m4BootstrapScope(), expected={worker:null,d1:null,r2:null};
    let lastTime=Date.parse(planInput.now);
    const now=()=>{const t=clock();check(typeof t==='string'&&Number.isFinite(Date.parse(t))&&
      Date.parse(t)>=lastTime&&Date.parse(t)<Date.parse(planInput.machine.expiresAt),'BOOTSTRAP_RUNTIME_EXPIRY');
      lastTime=Date.parse(t);return t;};
    const collect=async()=>{
      const start=now(), pins=await readServingPins();
      check(pins===planInput.proofDigests.servingPins,'BOOTSTRAP_SERVING_DRIFT');
      const inventory=await collectM4BootstrapNativeInventory(read,pins,start);
      check(await readServingPins()===pins,'BOOTSTRAP_SERVING_DRIFT');
      return inventory;
    };
    for(const effect of scope.effects){
      const before=await collect();
      check(same(before.identities,expected),'BOOTSTRAP_TARGET_DRIFT');
      const observed=now();
      check(Date.parse(observed)-Date.parse(before.inventory.observedAt)<=120000,'BOOTSTRAP_LATE_INVENTORY');
      const claim={kind:'M4_BOOTSTRAP_BROKER_CLAIM_V1',operationId:planInput.machine.operationId,
        machineSha256:reviewed.machineSha256,scopeSha256:reviewed.scopeSha256,
        resource:effect.resource,requestSha256:hashCanonical(effect),beforeSha256:hashCanonical(before),
        priorReceiptSha256:hashCanonical(receipts),attempt:1,observedAt:observed};
      // Stable per-operation/effect key: timestamps cannot open a second attempt.
      const claimKey=hashCanonical({operationId:claim.operationId,resource:effect.resource});
      const claimSha256=hashCanonical(claim);
      armed=effect.resource;
      await broker.claim(claimKey,claim);
      check(same(await broker.readClaim(claimKey),claim),'BOOTSTRAP_CLAIM_READBACK');
      check(Date.parse(now())-Date.parse(before.inventory.observedAt)<=120000,'BOOTSTRAP_LATE_INVENTORY');
      // Exactly one injected POST after durable independent claim readback.
      const raw=await broker.send(effect,claimKey,claimSha256);
      const r={...receipt(raw,effect),claimSha256};
      await broker.persistReceipt(claimKey,r);
      check(same(await broker.readReceipt(claimKey),r),'BOOTSTRAP_RECEIPT_READBACK');
      expected[effect.resource]=r.identity;
      const after=await collect();
      check(same(after.identities,expected),'BOOTSTRAP_NATIVE_IDENTITY_DRIFT');
      receipts.push(r);
      armed=null;
    }
    return {status:'BOOTSTRAP_BROKER_OFFLINE_SEQUENCE_ONLY',receiptCount:receipts.length,
      receiptSetSha256:hashCanonical(receipts),identities:expected,...flags};
  }catch(e){
    // No provider message or raw secret is returned. A claimed effect may be
    // unknown even if the provider reported failure. No next send/retry.
    const msg=typeof e?.message==='string'&&/^[A-Z][A-Z0-9_:]+$/.test(e.message)?e.message:'BROKER_UNKNOWN';
    return {status:'HOLD',reason:msg,armedResource:armed,priorReceiptCount:receipts.length,...flags};
  }
}
