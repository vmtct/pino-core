import {test} from 'node:test'
import assert from 'node:assert/strict'
import {targets} from './targets.mjs'
import {hash} from './plan.mjs'
import {uploadOne,isolation} from './version-only.mjs'

const old='11111111-1111-4111-8111-111111111111'
const next='22222222-2222-4222-8222-222222222222'
const operation='33333333-3333-4333-8333-333333333333'
function setup(role='core'){
  const items={},archives={}
  for(const k of Object.keys(targets())){
    archives[k]=Buffer.from(k)
    items[k]={schema:1,repository:'vmtct/pino-'+(k==='team'?'team-os':k),
      commit:'a'.repeat(40),head:'a'.repeat(40),run:'42',attempt:'1',releaseApproved:false,
      module:hash(k),digest:hash(archives[k]),zip:'sha256:'+hash(k),expires:'2099-01-01'}
  }
  const bytes=Buffer.from(JSON.stringify({items,releaseApproved:false}))
  const state={exists:true,access:{enabled:false,previews_enabled:false},domains:[],
    serving:[{version_id:old,percentage:100}],version:old,latest:old,deployment:old,
    bindingHash:hash('bindings'),providerDigest:hash('prior')}
  if(role==='founder')Object.assign(state,{routes:[],admission:'disabled',serving:[],deployment:null,latest:null,version:null})
  const grant={mode:'VERSION_ONLY',traffic:false,role,account:'a'.repeat(32),operation,
    target:targets()[role],baseline:structuredClone(state),manifest:hash(bytes),expires:'2099-01-01'}
  let calls=0,reserved=false
  const op={acquireWorker:()=>()=>{},admit:()=>grant,observe:()=>state,reserve:()=>!reserved&&(reserved=true),
    postVersion:req=>{
      calls++
      assert.equal(req.path,'/accounts/'+grant.account+'/workers/scripts/'+grant.target.worker+'/versions')
      assert.equal(req.method,'POST')
      assert.equal(req.redirect,'error')
      assert.equal(req.bindings_inherit,'strict')
      assert.deepEqual(req.bundle,archives[role])
      state.latest=next
      return {id:next}
    },
    readVersion:()=>({worker:grant.target.worker,id:next,operation,module:hash(role),digest:hash(role),target:grant.target}),
    record:r=>r.releaseApproved===false}
  return {state,grant,op,archives,calls:()=>calls,run:()=>uploadOne(role,bytes,archives,op)}
}

for(const role of Object.keys(targets()))test(role+' leaves serving unchanged',async()=>{
  const x=setup(role),r=await x.run()
  assert.equal(r.rollback,role==='founder'?'remain-unbound':old)
  assert.deepEqual(x.state.serving,x.grant.baseline.serving)
  assert.equal(x.calls(),1)
})
for(const [name,change] of Object.entries({
  traffic:x=>x.grant.traffic=true,
  preview:x=>x.state.access.previews_enabled=x.grant.baseline.access.previews_enabled=true,
  replay:x=>x.op.reserve=()=>false,
  expiry:x=>x.grant.expires='2000-01-01',
  drift:x=>x.state.deployment=next,
  crossTarget:x=>x.grant.target.worker='pino-core-staging',
  missingTeam:x=>delete x.archives.team,
  changedWeb:x=>x.archives.web=Buffer.from('changed'),
  pin:x=>x.grant.manifest=hash('wrong'),
  race:x=>x.op.reserve=()=>{x.state.deployment=next;return true}
}))test('reject '+name,async()=>{
  const x=setup()
  change(x)
  await assert.rejects(x.run())
  assert.equal(x.calls(),0)
})
test('unknown response never replays',async()=>{
  const x=setup()
  let attempts=0
  x.op.postVersion=()=>{attempts++;throw Error('timeout')}
  await assert.rejects(x.run())
  await assert.rejects(x.run())
  assert.equal(attempts,1)
})
test('reject post-upload activation',async()=>{
  const x=setup(),send=x.op.postVersion
  x.op.postVersion=r=>{x.state.serving[0].version_id=next;return send(r)}
  await assert.rejects(x.run())
})
test('HO provisioning and Web preview changes are separate holds',()=>{
  assert.equal(isolation('founder',{exists:false,domains:[]}).hold,'EMPTY_HO_REQUIRED')
  const web=isolation('web',{exists:true,access:{enabled:true,previews_enabled:true}})
  assert.deepEqual(web.subdomain,{enabled:true,previews_enabled:false})
  const ho=setup('founder').state
  ho.routes.push('public')
  assert.throws(()=>isolation('founder',ho))
})

import {sendPacket} from './version-packet.mjs'
for(const role of Object.keys(targets()))test(role+' multipart transport only',async()=>{
  const x=setup(role),{target,account}=x.grant
  const pinned=role==='core'?[]:[{type:'assets',name:'ASSETS'},
    {type:'plain_text',name:'CORE_PROFILE',text:'pino-core-production'},
    {type:'plain_text',name:'RELEASE_PROFILE',text:role+'-production'}]
  const bindings=role==='founder'?[...Object.entries(target.services).map(([name,b])=>({type:'service',name,...b})),
    {type:'plain_text',name:'APP_ENV',text:'production'},{type:'plain_text',name:'HO_PRODUCTION_ADMISSION',text:'disabled'},...pinned]:
    [{type:'inherit',name:'DB'},...pinned]
  const profile={worker:target.worker,environment:'production',bindings,date:'2026-08-11',flags:['nodejs_compat']}
  const cap={role,operation,account,profile,profileHash:hash(JSON.stringify(profile)),digest:hash(role),
    module:hash(role),readModule:b=>b,assetTicket:role==='core'?undefined:{
      digest:hash(role),worker:target.worker,operation,expires:'2099-01-01',jwt:'synthetic'},
    post:async(path,options)=>{
      assert.equal(path,'/accounts/'+account+'/workers/scripts/'+target.worker+'/versions?bindings_inherit=strict')
      assert.equal(options.redirect,'error')
      assert.equal(options.method,'POST')
      const meta=JSON.parse(await options.body.get('metadata').text())
      assert.deepEqual(meta.bindings,bindings)
      assert.equal(Boolean(meta.assets),role!=='core')
      assert.equal(await options.body.get(meta.main_module).text(),role)
      x.state.latest=next
      return Response.json({success:true,result:{id:next}})
    }}
  x.op.postVersion=async req=>{
    await assert.rejects(sendPacket({...req,path:req.path+'/deployments'},cap))
    await assert.rejects(sendPacket(req,{...cap,module:hash('tamper')}))
    if(role!=='core')await assert.rejects(sendPacket(req,{...cap,assetTicket:undefined}))
    if(role!=='core'){
      for(const change of [bindings.slice(0,-1),bindings.filter(b=>b.name!=='ASSETS'),
        bindings.map(b=>b.name==='CORE_PROFILE'?{...b,text:'pino-core-staging'}:b)]){
        const wrong={...profile,bindings:change}
        let sent=false
        const post=()=>{sent=true;throw Error('unexpected post')}
        await assert.rejects(sendPacket(req,{...cap,post,profile:wrong,profileHash:hash(JSON.stringify(wrong))}))
        assert.equal(sent,false)
      }
    }
    return sendPacket(req,cap)
  }
  assert.equal((await x.run()).status,'NON_SERVING')
})

import {versionJournal} from './version-journal.mjs'
function storage(){
  const rows=new Map()
  return {rows,async get(key){
    if(!rows.has(key))return null
    const raw=rows.get(key)
    return {key,size:Buffer.byteLength(raw),text:()=>raw}
  },async put(key,raw,options){
    assert.deepEqual(options,{onlyIf:{etagDoesNotMatch:'*'}})
    if(rows.has(key))return null
    rows.set(key,raw)
    return {key}
  }}
}
function attach(bucket,role='core'){
  const x=setup(role)
  Object.assign(x.op,versionJournal(bucket,x.grant.account,role))
  return x
}
test('only one concurrent sender per worker, even with distinct grants',async()=>{
  const b=storage(),a=attach(b),c=attach(b)
  c.grant.operation=old
  const results=await Promise.allSettled([a.run(),c.run()])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(a.calls()+c.calls(),1)
  assert.equal(b.rows.size,2)
  assert.equal(JSON.parse([...b.rows.values()][1]).releaseApproved,false)
  await assert.rejects(attach(b).run())
})
test('unknown effect survives operator restart and a fresh operation id',async()=>{
  const b=storage(),a=attach(b)
  a.op.postVersion=()=>{throw Error('timeout')}
  await assert.rejects(a.run(),/timeout/)
  const c=attach(b)
  c.grant.operation=old
  await assert.rejects(c.run())
  assert.equal(c.calls(),0)
  assert.equal(b.rows.size,1)
})
test('missing write readback blocks sending',async()=>{
  const b=storage(),a=attach(b)
  b.get=async()=>null
  await assert.rejects(a.run())
  assert.equal(a.calls(),0)
})
test('one reservation per component and no raw observations in storage',async()=>{
  const b=storage()
  for(const role of Object.keys(targets())){
    const a=attach(b,role)
    a.state.privateNote=a.grant.baseline.privateNote='private-observation'
    await a.run()
  }
  assert.equal(b.rows.size,8)
  assert(![...b.rows.values()].join('').includes('private-observation'))
})
test('receipt cannot certify another operation',async()=>{
  const b=storage(),a=attach(b)
  const record=a.op.record
  a.op.record=r=>record({...r,operation:old})
  await assert.rejects(a.run())
  assert.equal(b.rows.size,1)
})

for(const role of Object.keys(targets()))test('candidate churn '+role,async()=>{
  const x=setup(role),send=x.op.postVersion
  const other='44444444-4444-4444-8444-444444444444'
  x.state.latest=other
  let held=false
  x.op.acquireWorker=(account,name)=>{
    assert.equal(name,targets()[role].worker)
    assert.equal(account,x.grant.account)
    held=true
    return ()=>{held=false}
  }
  x.op.reserve=()=>{assert(held);x.state.latest=operation;return true}
  x.op.postVersion=async req=>{const r=await send(req);x.state.latest=other;return r}
  x.op.record=()=>{assert(held);return true}
  assert.equal((await x.run()).version,next)
  assert(!held)
})
test('busy Worker cannot reserve',async()=>{
  const x=setup()
  x.op.acquireWorker=()=>{throw Error('busy')}
  x.op.reserve=()=>assert.fail()
  await assert.rejects(x.run(),/busy/)
  assert.equal(x.calls(),0)
})
for(const key of ['bindingHash','providerDigest','routes','access','deployment','serving'])test('unlock on drift '+key,async()=>{
  const x=setup(),read=x.op.readVersion
  let released=0
  x.op.acquireWorker=()=>()=>{released++}
  x.op.readVersion=()=>{x.state[key]='changed';return read()}
  await assert.rejects(x.run())
  assert.equal(released,1)
})
import {workerMutex} from './version-mutex.mjs'
import {mkdtemp,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('separate workers run concurrently, same worker excludes and stale release fails',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pap3082-'))
  const take=workerMutex(root),account='a'.repeat(32)
  const core=await take(account,'pino-core'),team=await take(account,'pino-team-os')
  await assert.rejects(workerMutex(root)(account,'pino-core'),{code:'EEXIST'})
  await core()
  const again=await take(account,'pino-core')
  await assert.rejects(core())
  await again()
  await team()
  await rmdir(root)
})
