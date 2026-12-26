import test from 'node:test'
import assert from 'node:assert/strict'
import {assess} from './readiness.mjs'
import {hash} from './plan.mjs'

test('readiness is bound to the frozen set, never a release decision',()=>{
  const roles={core:'API',founder:'Founder HO',team:'Manager BO + Staff TOS',web:'Web'}
  const components=Object.fromEntries(Object.keys(roles).map(id=>[id,{
    run:'13',commit:'a'.repeat(40),version:id,digest:hash(id)
  }]))
  const inv={mode:'INVENTORY_ONLY',components,missing:[],releaseApproved:false}
  const b=Buffer.from(JSON.stringify(inv)),pin=hash(b)
  const report={artifacts:{},qa:{}}
  for(const [id,c] of Object.entries(components)){
    report.artifacts[id]={...c,verified:true,expiresAt:'2027-01-01T00:00:00Z'}
    report.qa[id]={inventory:pin,result:'G4_PASS',version:id,role:roles[id],authenticated:true,crossCenterDenied:true}
  }
  for(const key of ['migrationHistory','restore','rollback','targetIsolation','monitoring','recoveryObjectives'])
    report[key]={inventory:pin,result:'PASS',receiptDigest:hash(key)}
  const check=r=>assess(inv,b,pin,r,Date.UTC(2026,11,1))
  assert.deepEqual(check(report),{mode:'OFFLINE_ONLY',blockers:[],decision:'REVIEW_REQUIRED',releaseApproved:false})
  assert.equal(check({}).decision,'NO_GO')
  assert.throws(()=>assess(inv,b,hash('changed'),report))
  assert.throws(()=>assess({...inv,missing:['team']},b,pin,report))
  for(const change of [
    r=>delete r.restore,r=>r.qa.team.authenticated=false,r=>r.qa.founder.inventory='different',
    r=>r.artifacts.web.expiresAt='2026-01-01T00:00:00Z',r=>r.artifacts.core.run='12',
    r=>r.qa.team.crossCenterDenied=false,r=>r.rollback.receiptDigest=''
  ]){
    const r=structuredClone(report)
    change(r)
    assert.equal(check(r).decision,'NO_GO')
  }
})
