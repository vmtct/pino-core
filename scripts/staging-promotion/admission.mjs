// PAP-3139. Only the protected host supplies verified pins and identity.
// A separate, conditional configuration receipt follows a resolved dark upload.
import assert from 'node:assert/strict'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'

const id=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const sha=/^[a-f0-9]{64}$/
const text=(name,value)=>({type:'plain_text',name,text:value})
export function admissionBindings(role,bindings,founders){
  assert(['team','founder','web'].includes(role))
  const names=new Set(bindings.map(x=>x.name))
  assert.equal(names.size,bindings.length)
  for(const name of ['RELEASE_ADMISSION','HO_PRODUCTION_FOUNDER_USER_IDS','HO_PILOT_FOUNDER_USER_IDS','BO_UI_ONLY'])
    assert(!names.has(name))
  const get=name=>bindings.find(x=>x.name===name)
  assert.deepEqual(get('CORE_PROFILE'),text('CORE_PROFILE','pino-core-production'))
  assert.deepEqual(get('RELEASE_PROFILE'),text('RELEASE_PROFILE',role+'-production'))
  const env=role==='web'?'ENVIRONMENT':'APP_ENV'
  assert.deepEqual(get(env),text(env,'production'))
  if(role!=='web')assert.deepEqual(get('HO_PRODUCTION_ADMISSION'),text('HO_PRODUCTION_ADMISSION','disabled'))
  else assert(!names.has('HO_PRODUCTION_ADMISSION'))
  const result=structuredClone(bindings)
  if(role==='founder'){
    assert.equal(founders.length,1)
    assert.match(founders[0],id)
    assert.equal(founders[0][14],'7')
    result.find(x=>x.name==='HO_PRODUCTION_ADMISSION').text='enabled'
    result.push(text('HO_PRODUCTION_FOUNDER_USER_IDS',founders[0]))
  }else assert.deepEqual(founders,[])
  result.push(text('RELEASE_ADMISSION','enabled'))
  return result
}

export async function reserveAdmission(bucket,grant){
  const {account,role,operation,source,manifest,profile,attempt,result,root}=structuredClone(grant)
  assert.match(account,/^[a-f0-9]{32}$/)
  assert(['team','founder','web'].includes(role))
  for(const value of [operation,source])assert.match(value,id)
  for(const value of [manifest,profile,attempt,result])assert.match(value,sha)
  const base='pap3082/v1/'+account+'/'+targets()[role].worker+'/'
  assert(root===base||(root.startsWith(base)&&/^after\/[a-f0-9]{64}\/$/.test(root.slice(base.length))))
  async function read(key,pin){
    const row=await bucket.get(key)
    assert.equal(row?.key,key)
    const raw=await row.text()
    assert.equal(hash(raw),pin)
    return JSON.parse(raw)
  }
  const prior=await read(root+'attempt.json',attempt)
  assert.equal(prior.role,role)
  assert.equal(prior.manifest,manifest)
  assert.notEqual(prior.operation,operation)
  assert.deepEqual(await read(root+'result.json',result),
    {attemptHash:attempt,version:source,status:'NON_SERVING',releaseApproved:false})
  const key=base+'admission/'+source+'/'
  async function create(name,data){
    const raw=JSON.stringify(data),path=key+name+'.json'
    const obj=await bucket.put(path,raw,{onlyIf:{etagDoesNotMatch:'*'}})
    assert.equal(obj?.key,path)
    assert.deepEqual(await read(path,hash(raw)),data)
    return hash(raw)
  }
  assert.equal(await bucket.get(key+'result.json'),null)
  const pin=await create('attempt',{operation,source,manifest,profile,result,status:'UNRESOLVED'})
  let used=false
  return async version=>{
    assert(!used);used=true
    assert.match(version,id)
    assert.notEqual(version,source)
    return create('result',{attemptHash:pin,version,status:'NON_SERVING',releaseApproved:false})
  }
}
