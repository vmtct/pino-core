// PAP-3082. Invoked by a protected operator. No ambient credential or CLI.
import assert from 'node:assert/strict'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'

const repos={core:'pino-core',team:'pino-team-os',founder:'pino-founder',web:'pino-web'}
const roles=Object.keys(repos)
const digest=/^[a-f0-9]{64}$/
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export function verifySet(bytes,pin,archives,now=Date.now()){
  assert.match(pin,digest)
  assert.equal(hash(bytes),pin,'manifest changed')
  const {items,releaseApproved}=JSON.parse(bytes)
  assert.equal(releaseApproved,false)
  assert.deepEqual(Object.keys(items).sort(),[...roles].sort())
  for(const role of roles){
    const x=items[role]
    assert.equal(x.repository,'vmtct/'+repos[role])
    assert.equal(x.schema,1)
    assert.equal(x.releaseApproved,false)
    assert.match(x.run,/^[1-9]\d*$/)
    assert.match(x.attempt,/^[1-9]\d*$/)
    assert.match(x.commit,/^[a-f0-9]{40}$/)
    assert.equal(x.head,x.commit)
    assert.match(x.module,digest)
    assert.match(x.zip,/^sha256:[a-f0-9]{64}$/)
    assert(Date.parse(x.expires)>now,'expired '+role)
    assert(archives[role].length>0)
    assert.equal(hash(archives[role]),x.digest,role+' archive drift')
  }
  return items
}

// Configuration operations require separate readback before any upload.
export function isolation(role,s){
  assert(Object.hasOwn(repos,role))
  const worker=targets()[role].worker
  if(s.exists===false){
    assert.equal(role,'founder')
    assert.deepEqual(s.domains,[])
    return {hold:'EMPTY_HO_REQUIRED',worker,subdomain:{enabled:false,previews_enabled:false}}
  }
  assert.equal(s.exists,true)
  if(s.access?.previews_enabled===true){
    return {hold:'CLOSE_VERSION_URLS',worker,subdomain:{enabled:s.access.enabled,previews_enabled:false}}
  }
  assert.equal(s.access.previews_enabled,false)
  assert.equal(typeof s.access.enabled,'boolean')
  if(role==='founder'){
    assert.deepEqual(s.domains,[])
    assert.equal(s.access.enabled,false)
    assert.deepEqual(s.routes,[])
    assert.equal(s.admission,'disabled')
    if(s.serving.length===0){
      assert.equal(s.deployment,null)
      assert.equal(s.version,null)
      if(s.latest!==null)assert.match(s.latest,uuid)
      return {worker,rollback:'remain-unbound'}
    }
  }
  assert.match(s.deployment,uuid)
  assert.match(s.version,uuid)
  assert.match(s.latest,uuid)
  assert.deepEqual(s.serving,[{version_id:s.version,percentage:100}])
  assert.match(s.providerDigest,digest)
  assert.match(s.bindingHash,digest)
  return {worker,rollback:s.version}
}

// Only the candidate pointer may move independently of serving state.
export function servingBaseline(snapshot){
  const copy=structuredClone(snapshot)
  if(copy.latest!==null||copy.serving?.length!==0)assert.match(copy.latest,uuid)
  delete copy.latest
  return copy
}

// The trusted caller supplies authenticated observations, a single-use durable
// journal and a version-scoped sender. No retry following an uncertain effect.
export async function uploadOne(role,bytes,archives,operator){
  assert(Object.hasOwn(repos,role))
  const grant=structuredClone(await operator.admit(role))
  assert.equal(grant.mode,'VERSION_ONLY')
  assert.equal(grant.role,role)
  assert.equal(grant.traffic,false)
  assert.match(grant.account,/^[a-f0-9]{32}$/)
  assert.match(grant.operation,uuid)
  assert.deepEqual(grant.target,targets()[role])
  const items=verifySet(bytes,grant.manifest,archives)
  const item=items[role]
  const release=await operator.acquireWorker(grant.account,grant.target.worker)
  assert.equal(typeof release,'function')
  try{
    return await sendLocked(role,archives,operator,grant,item)
  }finally{
    await release()
  }
}

async function sendLocked(role,archives,operator,grant,item){
  const before=structuredClone(await operator.observe(role))
  const stable=servingBaseline(before)
  assert.deepEqual(stable,servingBaseline(grant.baseline))
  const plan=isolation(role,before)
  assert(!plan.hold,plan.hold)
  const path='/accounts/'+grant.account+'/workers/scripts/'+plan.worker+'/versions'
  const bundle=Buffer.from(archives[role])
  assert.equal(hash(bundle),item.digest)
  const intent={operation:grant.operation,manifest:grant.manifest,role,path,
    digest:item.digest,module:item.module,rollback:plan.rollback,baseline:stable}
  assert.equal(await operator.reserve(structuredClone(intent)),true)
  const pre=structuredClone(await operator.observe(role))
  assert.deepEqual(servingBaseline(pre),stable)
  assert(Date.parse(grant.expires)>Date.now()&&Date.parse(item.expires)>Date.now())
  const result=await operator.postVersion({path,method:'POST',redirect:'error',
    bindings_inherit:'strict',operation:grant.operation,bundle,item,target:grant.target})
  assert.match(result.id,uuid)
  assert(![grant.baseline.latest,pre.latest,before.latest,before.version].includes(result.id))
  const proof=await operator.readVersion(role,result.id)
  assert.deepEqual(proof,{id:result.id,worker:plan.worker,operation:grant.operation,
    digest:intent.digest,module:intent.module,target:targets()[role]})
  assert.deepEqual(servingBaseline(await operator.observe(role)),stable)
  const receipt={...intent,version:result.id,status:'NON_SERVING',releaseApproved:false}
  assert.equal(await operator.record(structuredClone(receipt)),true)
  return receipt
}
