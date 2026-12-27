// PAP-3098 M6.5. Offline review of explicitly admitted cuts. Never publishes.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {hash} from './plan.mjs'
import {verifySet} from './version-only.mjs'
import {intake} from './intake.mjs'

const roles=['core','team','founder','web']
const digest=/^[0-9a-f]{64}$/
const number=/^[1-9][0-9]*$/
const version=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const fingerprint=value=>hash(JSON.stringify(value))
export const restricted=[
  'ho-pathway-publication','ho-hrm','bo-direct-post-publication','historical-bill-import'
]

// Each supplied directory is an indivisible cut. The caller pins the reviewed
// index independently of the artifacts. Never combine different cuts by date.
export function inventory(dir,pin,now=Date.now()){
  const load=file=>readFileSync(join(dir,file))
  const raw=load('cut.json')
  assert.equal(hash(raw),pin,'cut changed')
  const cut=JSON.parse(raw)
  assert.equal(cut.environment,'staging')
  assert.equal(cut.releaseApproved,false)
  assert.deepEqual(Object.keys(cut.sources).sort(),[...roles].sort())
  const items={}, archives={}, staging={}, holds=[]
  for(const role of roles){
    const source=cut.sources[role]
    const candidate=JSON.parse(load(role+'-candidate.json'))
    assert.equal(candidate.commit,source.commit)
    assert.equal(candidate.run,source.run)
    assert.equal(candidate.attempt,source.attempt)
    assert.equal(candidate.digest,source.digest)
    assert.equal(candidate.module,source.module)
    assert.equal(source.ci,'success')
    assert.match(source.run,number)
    assert.match(source.stagingRun,number)
    assert.match(source.version,version)
    assert.equal(source.traffic,100)
    assert(Date.parse(source.stagingExpires)>now,'expired Staging evidence')
    items[role]={...candidate,head:source.commit,expires:source.expires,zip:source.zip}
    archives[role]=load(role+'.tar')
    const receipt=load(role==='core'?'identity.json':role+'-identity.json')
    assert.equal(hash(receipt),source.receipt,'receipt changed')
    const s=JSON.parse(receipt)
    const direct=role==='core'||role==='founder'
    assert.equal(direct?s.commit:s.sourceSha,candidate.commit,'source drift')
    assert.equal(direct?s.run:s.runId,source.stagingRun,'deployment run drift')
    assert.equal(direct?(role==='core'?s.active:s.version):s.activeVersionId,source.version,'serving drift')
    const bundle=load(role+'.bundle')
    assert(bundle.length>0)
    assert.equal(hash(bundle),s.digest,'Staging bundle drift')
    staging[role]={version:source.version,digest:s.digest,run:source.stagingRun}
    if(role==='team'||role==='founder'){
      assert.match(s.coreVersion,version)
      staging[role].coreVersion=s.coreVersion
      if(s.coreVersion!==cut.sources.core.version)holds.push(role+':core-version')
    }
  }
  const manifest=JSON.stringify({items,releaseApproved:false})
  verifySet(manifest,hash(manifest),archives,now)
  if(!holds.length){
    const checked=intake(Object.fromEntries(roles.map(k=>[k,dir])))
    assert.deepEqual(checked.missing,[])
    for(const k of roles)assert.equal(checked.components[k].receiptDigest,cut.sources[k].receipt)
  }
  const set=fingerprint(roles.map(k=>[k,items[k].commit,items[k].digest]))
  return {pin,set,staging,items,holds,releaseApproved:false}
}

export function select(cuts,previous,now=Date.now()){
  assert(cuts.length>0)
  for(const k of roles)assert.match(previous[k],digest)
  // Ordered by operator preference. Corruption aborts the entire operation.
  const checked=cuts.map(({dir,pin})=>inventory(dir,pin,now))
  const chosen=checked.find(c=>c.holds.length===0)
  return {mode:'OFFLINE_ONLY',releaseApproved:false,
    selected:chosen?.set??null,cut:chosen?.pin??null,
    reuse:chosen?roles.filter(k=>previous[k]===chosen.items[k].digest):[],
    inspected:checked.map(({pin,set,holds,staging})=>({pin,set,holds,staging}))}
}

// Independently reviewed evidence is indexed by a second, external digest.
// A green result qualifies for review only. It cannot authorize a deployment.
export function review(selection,bytes,proofPin,now=Date.now(),loadReceipt){
  const holds=[]
  if(!selection.selected)holds.push('no-compatible-cut')
  if(!bytes)holds.push('missing-qualification')
  else {
    assert.equal(hash(bytes),proofPin,'evidence changed')
    const e=JSON.parse(bytes)
    assert.match(e.set,digest)
    assert.match(e.cut,digest)
    if(e.set!==selection.selected||e.cut!==selection.cut)holds.push('different-cut')
    if(!(Number.isSafeInteger(e.validUntil)&&e.validUntil>now))holds.push('expired')
    if(e.environment!=='isolated'||e.productionMutation!==false)holds.push('isolation')
    assert.deepEqual(e.restricted,restricted)
    const seen=new Set()
    for(const gate of ['schema','acl','identities','backup','restore','rollback',
      'founder','manager','staff','web','twoCenters','crossCenterDenial','reset','observation']){
      const r=e.receipts?.[gate]
      if(!r||typeof r.sha256!=='string'||!digest.test(r.sha256)||seen.has(r.sha256)||!loadReceipt){
        holds.push(gate)
        continue
      }
      seen.add(r.sha256)
      const raw=loadReceipt(gate)
      assert.equal(hash(raw),r.sha256,gate+' evidence drift')
      const record=JSON.parse(raw)
      if(record.gate!==gate||record.result!=='PASS'||record.set!==e.set||record.cut!==e.cut||
        record.environment!=='isolated'||record.productionMutation!==false||
        !Number.isSafeInteger(record.validUntil)||record.validUntil<e.validUntil)holds.push(gate)
      if(gate==='observation')assert.deepEqual(record.metrics,e.metrics)
      if(gate==='restore'){
        assert.equal(record.rpoSeconds,e.metrics.rpoSeconds)
        assert.equal(record.rtoSeconds,e.metrics.rtoSeconds)
      }
      if(gate==='acl')assert.deepEqual(record.gaps,[])
      if(gate==='rollback')assert.deepEqual(record.restored,roles)
    }
    for(const [name,min,max] of [['rpoSeconds',0,0],['rtoSeconds',1,1800],
      ['observeSeconds',1800,Number.MAX_SAFE_INTEGER],['p95Ms',1,1000],['errorPpm',0,5000]]){
      const n=e.metrics?.[name]
      if(!Number.isSafeInteger(n)||n<min||n>max)holds.push(name)
    }
  }
  return {...selection,holds,restricted,decision:holds.length?'NO_GO':'FOUNDER_REVIEW',releaseApproved:false}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [path,pin,...extra]=process.argv.slice(2)
  const bytes=readFileSync(path)
  assert.equal(hash(bytes),pin,'input changed')
  const {cuts,previous}=JSON.parse(bytes)
  assert(extra.length===0||extra.length===2)
  const r=review(select(cuts,previous),extra.length?readFileSync(join(extra[0],'proof.json')):null,
    extra[1],Date.now(),gate=>readFileSync(join(extra[0],gate+'.json')))
  console.log(JSON.stringify(r,null,2))
  if(r.decision==='NO_GO')process.exitCode=2
}
