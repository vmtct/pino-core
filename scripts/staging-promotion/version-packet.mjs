import assert from 'node:assert/strict'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'

// Called only inside a protected runner. The runner independently checks asset
// inventory and the binding profile before issuing this short-lived capability.
export async function sendPacket(req,cap) {
  const {role,account,operation,profile,assetTicket,post}=cap
  assert(Object.hasOwn(targets(),role))
  assert.match(account,/^[a-f0-9]{32}$/)
  assert.equal(operation,req.operation)
  assert.deepEqual(req.target,targets()[role])
  assert.equal(req.method,'POST')
  assert.equal(req.redirect,'error')
  assert.equal(req.bindings_inherit,'strict')
  const path='/accounts/'+account+'/workers/scripts/'+req.target.worker+'/versions'
  assert.equal(req.path,path)
  const pin=hash(req.bundle)
  assert.equal(pin,cap.digest)
  assert.equal(pin,req.item.digest)
  assert.equal(hash(JSON.stringify(profile)),cap.profileHash)
  assert.equal(profile.worker,req.target.worker)
  assert.equal(profile.environment,'production')
  assert(Array.isArray(profile.bindings)&&profile.bindings.length)
  // Never rely on stale profile values inherited from the serving Worker.
  const pinned=role==='core'?[]:[
    {type:'assets',name:'ASSETS'},
    {type:'plain_text',name:'CORE_PROFILE',text:'pino-core-production'},
    {type:'plain_text',name:'RELEASE_PROFILE',text:role+'-production'}
  ]
  if(role==='founder'){
    const expected=Object.entries(req.target.services).map(([name,b])=>({type:'service',name,...b}))
    expected.push({type:'plain_text',name:'APP_ENV',text:'production'},
      {type:'plain_text',name:'HO_PRODUCTION_ADMISSION',text:'disabled'},...pinned)
    assert.deepEqual(profile.bindings,expected)
  }else {
    const inherited=profile.bindings.slice(0,profile.bindings.length-pinned.length)
    assert(inherited.length>0)
    assert.deepEqual(profile.bindings.slice(inherited.length),pinned)
    assert(inherited.every(b=>b.type==='inherit'&&Object.keys(b).sort().join(',')==='name,type'))
  }
  assert.equal(new Set(profile.bindings.map(b=>b.name)).size,profile.bindings.length)
  const metadata={main_module:'worker.candidate.js',compatibility_date:profile.date,
    compatibility_flags:profile.flags,bindings:profile.bindings,
    annotations:{'workers/message':'PAP-3082 '+operation+' '+pin}}
  if(role!=='core'){
    assert.equal(assetTicket.digest,pin)
    assert.equal(assetTicket.worker,profile.worker)
    assert.equal(assetTicket.operation,operation)
    assert(Date.parse(assetTicket.expires)>Date.now())
    assert(typeof assetTicket.jwt==='string'&&assetTicket.jwt.length>0)
    metadata.assets={jwt:assetTicket.jwt,config:profile.assetConfig}
  }else assert.equal(assetTicket,undefined)
  const module=Buffer.from(await cap.readModule(req.bundle,'worker/worker.candidate.js'))
  assert.equal(hash(module),req.item.module)
  assert.equal(hash(module),cap.module)
  const body=new FormData()
  body.set('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json')
  body.set(metadata.main_module,new Blob([module],{type:'application/javascript+module'}),metadata.main_module)
  const response=await post(path+'?bindings_inherit=strict',{method:'POST',redirect:'error',body})
  assert(response.ok)
  const data=await response.json()
  assert.equal(data.success,true)
  return {id:data.result.id}
}
