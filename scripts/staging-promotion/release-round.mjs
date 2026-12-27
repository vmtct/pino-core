// PAP-3129. The protected host pins the entire lineage outside candidate CI.
import assert from 'node:assert/strict'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'
import {versionJournal} from './version-journal.mjs'
const digest=/^[a-f0-9]{64}$/
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

async function read(bucket,key){
  const o=await bucket.get(key)
  assert(o && o.key===key && o.size>0 && o.size<2048,'missing predecessor')
  const raw=await o.text()
  assert.equal(Buffer.byteLength(raw),o.size)
  return raw
}

// Each immutable result has exactly one successor slot. A different operation,
// manifest or process cannot create a sibling or overwrite a pending attempt.
export async function nextJournal(bucket,account,role,lineage,admission){
  assert.match(account,/^[a-f0-9]{32}$/)
  assert(Object.hasOwn(targets(),role))
  const worker=targets()[role].worker
  const base='pap3082/v1/'+account+'/'+worker+'/'
  const path='/accounts/'+account+'/workers/scripts/'+worker+'/versions'
  const prior=structuredClone(lineage),grant=structuredClone(admission)
  assert(Array.isArray(prior)&&prior.length>0)
  let prefix=base
  const operations=new Set(),manifests=new Set(),artifacts=new Set()
  for(const entry of prior){
    const raw=await read(bucket,prefix+'attempt.json')
    const result=await read(bucket,prefix+'result.json')
    const a=JSON.parse(raw),r=JSON.parse(result)
    assert.match(a.operation,uuid)
    assert.match(a.manifest,digest)
    assert.match(a.digest,digest)
    assert.match(a.module,digest)
    assert.match(a.baselineHash,digest)
    assert.equal(a.path,path)
    assert.equal(a.role,role)
    assert.equal(a.status,'UNRESOLVED')
    assert.match(r.version,uuid)
    assert.deepEqual(r,{attemptHash:hash(raw),version:r.version,status:'NON_SERVING',releaseApproved:false})
    assert.deepEqual(entry,{manifest:a.manifest,resultHash:hash(result)})
    assert(!operations.has(a.operation)&&!manifests.has(a.manifest)&&!artifacts.has(a.digest))
    operations.add(a.operation);manifests.add(a.manifest);artifacts.add(a.digest)
    prefix=base+'after/'+entry.resultHash+'/'
  }
  for(const key of ['manifest','module','digest'])assert.match(grant[key],digest)
  assert(!manifests.has(grant.manifest)&&!artifacts.has(grant.digest),'replay or reuse existing verified version')
  for(const file of ['attempt.json','result.json'])assert.equal(await bucket.get(prefix+file),null,'occupied successor')
  function map(key){
    assert([base+'attempt.json',base+'result.json'].includes(key))
    return prefix+key.slice(base.length)
  }
  const journal=versionJournal({
    async get(key){
      const o=await bucket.get(map(key))
      if(o===null)return null
      assert.equal(o.key,map(key))
      return {key,size:o.size,text:()=>o.text()}
    },
    async put(key,value,options){
      const o=await bucket.put(map(key),value,options)
      assert.equal(o?.key,map(key))
      return {key}
    }
  },account,role)
  return Object.freeze({prefix,record:journal.record,async reserve(intent){
    for(const key of ['manifest','module','digest'])assert.equal(intent[key],grant[key])
    assert(!operations.has(intent.operation),'operation replay')
    return journal.reserve(intent)
  }})
}
