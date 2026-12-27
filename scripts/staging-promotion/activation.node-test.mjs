import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'
import {inspect} from './activation.mjs'

function fixture(t,change){
  const root=mkdtempSync(join(tmpdir(),'activation-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const put=(key,data)=>{
    writeFileSync(join(root,key),data)
    return hash(data)
  }
  const m={schema:1,receipts:{}}, r={}
  for(const lane of ['release','rollback']){
    m[lane]={}
    for(const [role,target] of Object.entries(targets())){
      const key=lane+'-'+role
      const digest=put(key+'.tar',key)
      const version='12345678-1234-1234-1234-123456789012'
      m[lane][role]={target,digest,version}
      r[key]={role,lane,digest,version,coreDigest:m[lane].core.digest,ci:'PASS',commit:'b'.repeat(40),expiresAt:200}
    }
  }
  m.observed=structuredClone(m.rollback)
  const set=hash(JSON.stringify([m.release,m.rollback]))
  r.qa={set,web:true,founder:true,manager:true,staff:true,crossCenter:true,rollback:true}
  r.policy={set,founderApproved:true,rtoSeconds:30,p95Ms:500,observeSeconds:600,errorPpm:500,rpoSeconds:0}
  r.recovery={set,...targets().core,durable:true,independent:true,restored:true,validUntil:200,rtoSeconds:20,rpoSeconds:0,
    d1SnapshotHash:hash('d'),r2InventoryHash:hash('r'),restoreReceiptHash:hash('s'),migrationPlanHash:hash('m')}
  change(m,r,put)
  for(const [key,value] of Object.entries(r)) m.receipts[key]=put(key+'.json',JSON.stringify(value))
  const pin=put('manifest.json',JSON.stringify(m))
  return override=>inspect(root,override??pin,100)
}
test('synthetic evidence cannot approve release',t=>{
  const run=fixture(t,()=>{})
  assert.equal(run().releaseApproved,false)
  assert.throws(()=>run(hash('wrong')))
})
for(const [name,change] of Object.entries({
  ho:m=>delete m.observed.founder,
  rollback:m=>m.rollback.core.digest=hash('other'),
  tamper:(m,r,put)=>put('release-team.tar','changed'),
  expiry:(m,r)=>r['release-core'].expiresAt=100,
  dependency:(m,r)=>r['release-web'].coreDigest=hash('old'),
  qa:(m,r)=>r.qa.crossCenter=false,
  policy:(m,r)=>r.policy.founderApproved=false,
  volatile:(m,r)=>r.recovery.durable=false,
  missing:(m,r)=>delete r.recovery,
  slow:(m,r)=>r.recovery.rtoSeconds=31,
  loss:(m,r)=>r.recovery.rpoSeconds=1,
  stale:(m,r)=>r.recovery.validUntil=99
})) test('reject '+name,t=>assert.throws(fixture(t,change)))

function firstHO(m,r){
  const state={mode:'remain-unbound',target:targets().founder,deployedOn:null,
    serving:[],routes:[],domains:[],workersDev:false,previews:false,admission:'disabled'}
  m.observed.founder=state
  m.rollback.founder=structuredClone(state)
  const set=hash(JSON.stringify([m.release,m.rollback]))
  for(const key of ['qa','policy','recovery'])r[key].set=set
  r['rollback-founder']={set,role:'founder',lane:'rollback',mode:state.mode,
    observed:state,restored:true,expiresAt:200}
}
test('first HO rollback requires a closed unbound state',t=>{
  assert.equal(fixture(t,firstHO)().releaseApproved,false)
})
for(const [key,value] of Object.entries({deployedOn:'prior',serving:[1],domains:['ho'],
  routes:['*'],workersDev:true,previews:true,admission:'enabled'})){
  test('reject unbound HO with '+key,t=>{
    const run=fixture(t,(m,r)=>{
      firstHO(m,r)
      for(const lane of [m.observed,m.rollback])lane.founder[key]=value
    })
    assert.throws(run)
  })
}
for(const [key,value] of Object.entries({set:'wrong',expiresAt:100,restored:false})){
  test('reject rollback receipt '+key,t=>{
    assert.throws(fixture(t,(m,r)=>{firstHO(m,r);r['rollback-founder'][key]=value}))
  })
}
