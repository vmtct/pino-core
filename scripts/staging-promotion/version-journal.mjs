// PAP-3082. One immutable attempt per account and Worker for this rehearsal.
// Inject a dedicated protected R2 binding. This is not a release authority.
import assert from 'node:assert/strict'
import {hash} from './plan.mjs'
import {targets} from './targets.mjs'

const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export function versionJournal(bucket,account,role){
  assert.match(account,/^[a-f0-9]{32}$/)
  assert(Object.hasOwn(targets(),role))
  const worker=targets()[role].worker
  const prefix='pap3082/v1/'+account+'/'+worker+'/'
  const path='/accounts/'+account+'/workers/scripts/'+worker+'/versions'
  const attempt=prefix+'attempt.json',result=prefix+'result.json'
  let pending
  async function read(key){
    const object=await bucket.get(key)
    if(object===null)return null
    assert.equal(object.key,key)
    const raw=await object.text()
    assert.equal(Buffer.byteLength(raw),object.size)
    assert(raw.length>0&&raw.length<2048)
    return raw
  }
  async function create(key,raw){
    const saved=await bucket.put(key,raw,{onlyIf:{etagDoesNotMatch:'*'}})
    assert(saved&&saved.key===key,'attempt consumed or storage unavailable')
    assert.equal(await read(key),raw)
    return true
  }
  return Object.freeze({
    async reserve(intent){
      assert.equal(intent.path,path)
      assert.equal(intent.role,role)
      assert.match(intent.operation,uuid)
      for(const pin of [intent.digest,intent.module,intent.manifest])assert.match(pin,/^[a-f0-9]{64}$/)
      const {operation,manifest,digest,module,rollback}=intent
      if(role!=='founder'||rollback!=='remain-unbound')assert.match(rollback,uuid)
      const raw=JSON.stringify({operation,manifest,digest,module,rollback,role,path,
        baselineHash:hash(JSON.stringify(intent.baseline)),status:'UNRESOLVED'})
      assert.equal(await read(result),null)
      await create(attempt,raw)
      pending={intent:structuredClone(intent),raw}
      return true
    },
    async record(receipt){
      assert(pending)
      const {intent,raw}=pending
      pending=undefined
      const {version,...rest}=receipt
      assert.match(version,uuid)
      assert.deepEqual(rest,{...intent,status:'NON_SERVING',releaseApproved:false})
      assert.equal(await read(attempt),raw)
      return create(result,JSON.stringify({attemptHash:hash(raw),version,
        status:'NON_SERVING',releaseApproved:false}))
    }
  })
}
