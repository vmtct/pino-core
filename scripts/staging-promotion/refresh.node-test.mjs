import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {hash} from './plan.mjs'
import {review,select,restricted} from './refresh.mjs'
import {reserveRound} from './refresh-journal.mjs'
import {rehearse,aclReview} from './refresh-schema.mjs'

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'refresh-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
const previous={core:hash('old'),team:hash('prior'),founder:hash('ho'),web:hash('web')}
function fixture(t,change=()=>{}){
  const dir=temp(t)
  const save=(name,data)=>{
    const bytes=typeof data==='string'?data:JSON.stringify(data)
    writeFileSync(join(dir,name),bytes)
    return hash(bytes)
  }
  const sources={},core=randomUUID()
  for(const role of Object.keys(previous)){
    const version=role==='core'?core:randomUUID()
    const commit=hash(role).slice(0,40)
    const digest=save(role+'.tar',role)
    const module=save(role+'.bundle','module-'+role)
    const repo={team:'pino-team-os',core:'pino-core',founder:'pino-founder',web:'pino-web'}[role]
    const candidate={repository:'vmtct/'+repo,commit,run:'4',attempt:'1',schema:1,digest,module,releaseApproved:false}
    const worker=role==='founder'?'pino-founder-ho-staging':repo+'-staging'
    const stage={worker,commit,run:'5',version,active:version,sourceSha:commit,activeVersionId:version,
      runId:'5',coreVersion:core,digest:module,productionMutation:false}
    if(role==='team')Object.assign(stage,{kind:'TEAM_GUARDED_STAGING_CD',result:'SERVING_BOUNDARY_PASS'})
    if(role==='web')Object.assign(stage,{kind:'PINO_STAGING_RUNTIME_RECEIPT',runtime:'web',result:'PASS',
      smokeResult:'PASS',deploymentRunId:'5',reusedExistingDeployment:false})
    const expires='2027-01-01T00:00:00Z'
    const source={commit,run:'4',attempt:'1',module,digest,zip:'sha256:'+hash('zip'),
      ci:'success',traffic:100,expires,stagingExpires:expires,version,stagingRun:'5'}
    change(role,source,stage,candidate)
    save(role+'-candidate.json',candidate)
    source.receipt=save(role==='core'?'identity.json':role+'-identity.json',stage)
    sources[role]=source
  }
  return {dir,pin:save('cut.json',{sources,environment:'staging',releaseApproved:false})}
}
test('chooses a complete compatible cut and reuses exact Web bytes',t=>{
  const stale=fixture(t,(role,x,s)=>{if(['team','founder'].includes(role))s.coreVersion=randomUUID()})
  const good=fixture(t)
  const r=select([stale,good],previous,100)
  assert.equal(r.cut,good.pin)
  assert.deepEqual(r.reuse,['web'])
  assert.deepEqual(r.inspected[0].holds,['team:core-version','founder:core-version'])
  assert.equal(review(select([stale],previous,100)).decision,'NO_GO')
  assert.equal(review(r).decision,'NO_GO')
})
for(const [name,change] of Object.entries({
  expiry:x=>x.expires='1970-01-01T00:00:00Z',ci:x=>x.ci='pending',traffic:x=>x.traffic=30,
  stagingExpiry:x=>x.stagingExpires='invalid',serving:(x,s)=>s.activeVersionId=randomUUID(),
  run:x=>x.stagingRun='18',wrongRepo:(x,s,c)=>c.repository='unknown',
  approval:(x,s,c)=>c.releaseApproved=true,commit:x=>x.commit='0'.repeat(40)
}))test('reject '+name,t=>{
  const c=fixture(t,(k,...args)=>{if(k==='team')change(...args)})
  assert.throws(()=>select([c],previous,100))
})
for(const file of ['web.tar','core.bundle','founder-identity.json','cut.json'])test('tamper '+file,t=>{
  const c=fixture(t)
  writeFileSync(join(c.dir,file),'changed')
  assert.throws(()=>select([c],previous,100))
})
test('qualification binds one exact set and prohibits activation',t=>{
  const s=select([fixture(t)],previous,100)
  const cut=s.cut,set=s.selected
  const receipts={},raw={}
  const metrics={rpoSeconds:0,rtoSeconds:1800,observeSeconds:1800,p95Ms:1000,errorPpm:5000}
  for(const key of ['schema','acl','identities','backup','restore','rollback','founder','manager',
    'staff','web','twoCenters','crossCenterDenial','reset','observation']){
    raw[key]=JSON.stringify({gate:key,set,cut,result:'PASS',validUntil:101,environment:'isolated',
      productionMutation:false,metrics,gaps:[],restored:Object.keys(previous),rpoSeconds:0,rtoSeconds:1800})
    receipts[key]={sha256:hash(raw[key])}
  }
  const proof={set,cut,environment:'isolated',productionMutation:false,validUntil:101,restricted,
    receipts,metrics}
  const run=(p,read=k=>raw[k])=>review(s,JSON.stringify(p),hash(JSON.stringify(p)),100,read)
  assert.equal(run(proof).decision,'FOUNDER_REVIEW')
  assert.equal(run(proof).releaseApproved,false)
  for(const k of Object.keys(receipts)){
    const e=structuredClone(proof)
    delete e.receipts[k]
    assert.equal(run(e).decision,'NO_GO')
  }
  assert.throws(()=>run(proof,()=>JSON.stringify({})),/evidence drift/)
  const stale=structuredClone(proof)
  stale.receipts.staff=stale.receipts.manager
  assert.equal(run(stale).decision,'NO_GO')
  for(const patch of [{validUntil:100},{productionMutation:true},{environment:'staging'},{cut:hash('other')}]){
    assert.equal(run({...proof,...patch}).decision,'NO_GO')
  }
  for(const [k,v] of Object.entries({rpoSeconds:1,rtoSeconds:1801,p95Ms:1001,observeSeconds:1799,errorPpm:5001})){
    const bad=structuredClone(proof)
    bad.metrics[k]=v
    const records={...raw}
    for(const gate of ['restore','observation']){
      records[gate]=JSON.stringify({...JSON.parse(raw[gate]),metrics:bad.metrics,...bad.metrics})
      bad.receipts[gate].sha256=hash(records[gate])
    }
    assert.equal(run(bad,key=>records[key]).decision,'NO_GO')
  }
})
test('across rounds preserve receipts, block unresolved, duplicate set, operation and completion',t=>{
  const root=temp(t),op=randomUUID()
  for(const role of Object.keys(previous)){
    const start=(set,id=randomUUID())=>reserveRound(root,role,hash(set),id)
    const finish=start('first',op)
    assert.throws(()=>start('second'),/unresolved/)
    assert.equal(finish().releaseApproved,false)
    assert.throws(finish)
    assert.throws(()=>start('first'),/replay/)
    assert.throws(()=>start('different',op),/replay/)
    assert.equal(start('second')().status,'SIMULATED')
    assert.throws(()=>start('first'),/replay/)
    writeFileSync(join(root,'rehearsal-v2',role,'1.result.json'),'{}')
    assert.throws(()=>start('third'))
  }
})
test('separate missing roles from missing grants',()=>{
  const a={scope:'CENTER',apply:false,rolesPresent:['manager'],
    acl:[{key:'pa-staff',missing:['gift']},{key:'manager',missing:[]}]}
  assert.deepEqual(aclReview(a).gaps,['pa-staff:role','pa-staff:gift'])
  assert.throws(()=>aclReview({...a,scope:'GLOBAL'}))
})
test('restore baseline and replay a synthetic event across a trigger migration',async t=>{
  const old=temp(t),next=temp(t)
  for(const dir of [old,next]){
    mkdirSync(join(dir,'migrations'))
    writeFileSync(join(dir,'migrations/0001_base.sql'),'CREATE TABLE demo(id INTEGER);')
  }
  writeFileSync(join(next,'migrations/0002_new.sql'),
    "CREATE TRIGGER keep BEFORE DELETE ON demo BEGIN SELECT RAISE(ABORT,'immutable'); END;")
  const result=await rehearse(old,next)
  assert.equal(result.pending[0].triggers,1)
  assert.equal(result.productionRpoProven,false)
  writeFileSync(join(next,'migrations/0001_base.sql'),'SELECT 1')
  await assert.rejects(rehearse(old,next),/history drift/)
})
