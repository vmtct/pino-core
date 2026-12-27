// Offline evidence consistency only. No credentials or activation authority.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {compare} from './targets.mjs'
import {hash} from './plan.mjs'

export function inspect(root, pin, now=Date.now()) {
  function verified(name,digest) {
    const data=readFileSync(join(root,name))
    assert(data.length && hash(data)===digest)
    return data
  }
  const m=JSON.parse(verified('manifest.json',pin))
  assert.equal(m.schema,1)
  compare(m)
  const receipt=k=>JSON.parse(verified(k+'.json',m.receipts[k]))
  const set=hash(JSON.stringify([m.release,m.rollback]))
  for(const lane of ['release','rollback']) {
    for(const [role,item] of Object.entries(m[lane])) {
      const key=lane+'-'+role
      if(lane==='rollback'&&role==='founder'&&item.mode==='remain-unbound'){
        const r=receipt(key)
        assert.deepEqual(r,{set,role,lane,mode:item.mode,observed:m.observed.founder,
          restored:true,expiresAt:r.expiresAt})
        assert(Number.isSafeInteger(r.expiresAt)&&r.expiresAt>now)
        continue
      }
      verified(key+'.tar',item.digest)
      const r=receipt(key)
      assert.equal(r.role,role)
      assert.equal(r.lane,lane)
      assert.equal(r.digest,item.digest)
      assert.equal(r.version,item.version)
      assert.match(r.commit,/^[a-f0-9]{40}$/)
      assert.equal(r.coreDigest,m[lane].core.digest)
      assert.equal(r.ci,'PASS')
      assert(Number.isSafeInteger(r.expiresAt) && r.expiresAt>now)
    }
  }
  const qa=receipt('qa')
  assert.deepEqual(qa,{set,web:true,founder:true,manager:true,staff:true,crossCenter:true,rollback:true})
  const policy=receipt('policy')
  assert.equal(policy.set,set)
  assert.equal(policy.founderApproved,true)
  for(const key of ['rtoSeconds','p95Ms','observeSeconds','errorPpm','rpoSeconds']){
    assert(Number.isSafeInteger(policy[key]) && policy[key]>=0)
  }
  assert(policy.rtoSeconds && policy.p95Ms && policy.observeSeconds && policy.errorPpm<1000000)
  const recovery=receipt('recovery')
  assert.equal(recovery.set,set)
  assert.equal(recovery.database,m.observed.core.target.database)
  assert.deepEqual(recovery.buckets,m.observed.core.target.buckets)
  for(const field of ['d1SnapshotHash','r2InventoryHash','restoreReceiptHash','migrationPlanHash']){
    assert.match(recovery[field],/^[a-f0-9]{64}$/)
  }
  assert(recovery.durable===true && recovery.independent===true && recovery.restored===true)
  assert(Number.isSafeInteger(recovery.validUntil) && recovery.validUntil>now)
  for(const field of ['rtoSeconds','rpoSeconds']){
    assert(Number.isSafeInteger(recovery[field]) && recovery[field]>=0 && recovery[field]<=policy[field])
  }
  return {result:'CONSISTENCY_ONLY',releaseApproved:false}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try {
    assert.equal(process.argv.length,4)
    console.log(JSON.stringify(inspect(...process.argv.slice(2))))
  } catch {
    console.error('NO_GO: missing, expired or inconsistent activation evidence')
    process.exitCode=2
  }
}
