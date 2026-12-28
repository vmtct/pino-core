import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {admissionBindings,reserveAdmission} from './admission.mjs'
import {hash} from './plan.mjs'

const founder='00000000-0000-7000-8000-000000000001'
for(const role of ['team','founder','web'])test(role+' production admission',()=>{
  const allowed=role==='founder'?[founder]:[]
  const vars={CORE_PROFILE:'pino-core-production',RELEASE_PROFILE:role+'-production',
    ...role==='web'?{ENVIRONMENT:'production'}:{APP_ENV:'production',HO_PRODUCTION_ADMISSION:'disabled'}}
  const b=Object.entries(vars).map(([name,text])=>({name,text,type:'plain_text'}))
  const x=admissionBindings(role,b,allowed)
  assert.equal(x.at(-1).text,'enabled')
  assert.equal(x.find(v=>v.name==='HO_PRODUCTION_FOUNDER_USER_IDS')?.text,allowed[0])
  assert.equal(x.find(v=>v.name==='HO_PRODUCTION_ADMISSION')?.text,
    role==='founder'?'enabled':vars.HO_PRODUCTION_ADMISSION)
  assert.throws(()=>admissionBindings(role,b,[...allowed,founder]))
  assert.throws(()=>admissionBindings(role,x,allowed))
  assert.throws(()=>admissionBindings(role,b.slice(1),allowed))
  if(role==='founder')assert.throws(()=>admissionBindings(role,b,[]))
})

test('configuration is single use across changed operation and profile',async()=>{
  const account='a'.repeat(32),source=randomUUID(),role='team',manifest=hash('manifest')
  const root='pap3082/v1/'+account+'/pino-team-os/'
  const first=JSON.stringify({role,manifest,operation:randomUUID()})
  const last=JSON.stringify({attemptHash:hash(first),version:source,status:'NON_SERVING',releaseApproved:false})
  const rows=new Map([[root+'attempt.json',first],[root+'result.json',last]])
  const bucket={get:async key=>rows.has(key)?{key,text:()=>rows.get(key)}:null,
    async put(key,raw,options){
      assert.deepEqual(options,{onlyIf:{etagDoesNotMatch:'*'}})
      if(rows.has(key))return null
      rows.set(key,raw)
      return {key}
    }}
  const g={account,role,source,manifest,operation:randomUUID(),root,profile:hash('profile'),attempt:hash(first),result:hash(last)}
  for(const change of [{source:randomUUID()},{manifest:hash('x')},{result:hash('x')},{root:root+'../'}])
    await assert.rejects(reserveAdmission(bucket,{...g,...change}))
  const runs=await Promise.allSettled([g,{...g,profile:hash('other'),operation:randomUUID()}].map(x=>reserveAdmission(bucket,x)))
  const ok=runs.filter(x=>x.status==='fulfilled')
  assert.equal(ok.length,1)
  await assert.rejects(reserveAdmission(bucket,g))
  await ok[0].value(randomUUID())
  await assert.rejects(ok[0].value(randomUUID()))
  await assert.rejects(reserveAdmission(bucket,g))
  assert.equal(rows.size,4)
})
