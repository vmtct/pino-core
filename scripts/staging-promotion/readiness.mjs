// PAP-3042 Production readiness. No network, credentials or release authority.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {intake} from './intake.mjs'
import {hash} from './plan.mjs'

const ids = ['core','founder','team','web']
const roles = {core:'API',founder:'Founder HO',team:'Manager BO + Staff TOS',web:'Web'}
export function assess(inventory, bytes, expected, evidence, now=Date.now()) {
  assert.equal(hash(bytes),expected,'inventory pin mismatch')
  assert.deepEqual(inventory,JSON.parse(bytes),'artifact or receipt drift')
  assert.deepEqual(inventory.missing,[])
  assert.deepEqual(Object.keys(inventory.components).sort(),ids)
  assert.equal(inventory.releaseApproved,false)
  assert.equal(inventory.mode,'INVENTORY_ONLY')
  const blockers=[]
  for(const id of ids) {
    const component=inventory.components[id]
    const p=evidence.artifacts?.[id]
    if(!p || p.run!==component.run || p.commit!==component.commit ||
      p.digest!==component.digest || p.verified!==true ||
      typeof p.expiresAt!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(p.expiresAt) ||
      !(Date.parse(p.expiresAt)>now)) blockers.push(id+':provenance-or-expiry')
    const qa=evidence.qa?.[id]
    if(qa?.inventory!==expected || qa.result!=='G4_PASS' || qa.role!==roles[id] ||
       qa.version!==component.version || qa.authenticated!==true ||
       qa.crossCenterDenied!==true) blockers.push(id+':G4')
  }
  for(const gate of ['migrationHistory','restore','rollback','targetIsolation','monitoring','recoveryObjectives']) {
    const record=evidence[gate]
    if(record?.inventory!==expected || record.result!=='PASS' ||
       typeof record.receiptDigest!=='string' || !/^[a-f0-9]{64}$/.test(record.receiptDigest))
      blockers.push(gate)
  }
  return {mode:'OFFLINE_ONLY',blockers,decision:blockers.length?'NO_GO':'REVIEW_REQUIRED',releaseApproved:false}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [manifest,pin,report,reportPin,...paths]=process.argv.slice(2)
  assert.equal(paths.length,4)
  const data=readFileSync(report)
  assert.equal(hash(data),reportPin,'evidence pin mismatch')
  const dirs=Object.fromEntries(ids.map((id,i)=>[id,paths[i]]))
  const result=assess(intake(dirs),readFileSync(manifest),pin,JSON.parse(data))
  console.log(JSON.stringify(result))
  if(result.blockers.length) process.exitCode=2
}
