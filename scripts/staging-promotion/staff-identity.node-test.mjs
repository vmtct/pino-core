import test from 'node:test'
import assert from 'node:assert/strict'
import {reconcile} from './staff-identity.mjs'
const recovery={emailMatches:true,uniqueRecipient:true,channelReady:true,activeStaff:true}
const row={ref:1,recovery,qa:false,review:false,collision:false,linked:true,login:true,center:'can-tho',selected:'can-tho',role:'pa-staff@can-tho'}
const center={key:row.center,active:true}
const role={key:'pa-staff',active:true,permissionsEqual:true,scope:'CENTER'}
const run=(patch={},c=[center],r=[role])=>reconcile([{...row,...patch}],c,r)[0]
test('no session, password or PII copied',()=>{
  assert.deepEqual(run({email:'private',password:'mock'}),{ref:1,status:'planned',key:'pa-staff',center:'can-tho',sessionTransfer:false,credential:'verified-reset-required'})
})
for(const patch of [{qa:true},{review:true},{collision:true},{linked:false},{login:false},{center:''},{selected:'other'},{role:'manager@GLOBAL'},{role:''},{role:'pa-staff@can-tho,manager@can-tho'}]){
  test('hold '+JSON.stringify(patch),()=>assert.notEqual(run(patch).status,'planned'))
}
test('no implicit role, center, or grant expansion',()=>{
  for(const r of [[],[role,role],[{...role,permissionsEqual:false}],[{...role,scope:'GLOBAL'}],[{...role,active:false}]])assert.equal(run({},[center],r).status,'acl-hold')
  for(const c of [[],[center,center],[{...center,active:false}]])assert.equal(run({},c).status,'center-hold')
  assert.throws(()=>reconcile([row,row],[center],[role]))
})
import {mapCenterRole,credentialPlan} from './staff-identity.mjs'
const perm={k:'view',kind:'read',app:'BO',scopes:'["CENTER"]',policy:null}
test('no scope widening and no implicit grant',()=>{
  const global={...perm,k:'admin',scopes:'["GLOBAL"]'}
  const single={key:'manager',total:1,center:1}
  const map=assigned=>mapCenterRole('manager',[perm,global],[perm],assigned,{...single,total:2})
  assert.deepEqual(map([perm]).outside,['admin'])
  assert(map([perm]).permissionsEqual)
  for(const grants of [null,[],[perm,global],[{...perm,policy:'self'}]])
    assert(!map(grants).permissionsEqual)
  assert.throws(()=>map([perm,perm]))
  assert.deepEqual(mapCenterRole('manager',[perm],[],[],single).missing,['view'])
  for(const patch of [{kind:'mutation'},{app:'TOS'},{scopes:'["GLOBAL"]'},{policy:'self'}])
    assert.deepEqual(mapCenterRole('manager',[perm],[{...perm,...patch}],[],single).changed,['view'])
})
test('matching parameters are not proof of password compatibility',()=>{
  const p={kdf:'PBKDF2_SHA256',iterations:100000,pv:1,reset:0}
  const proof={sameSecretVerified:true,loginNormalizationVerified:true,verifierCompatible:true}
  assert.equal(credentialPlan(p,p),'verified-reset-required')
  assert.equal(credentialPlan(p,p,proof),'retain-eligible')
  for(const field of Object.keys(proof))assert.equal(credentialPlan(p,p,{...proof,[field]:false}),'verified-reset-required')
  assert.equal(credentialPlan(p,{...p,pv:2},proof),'verified-reset-required')
})
test('explicit mock and QA excluded before scope review',()=>{
  assert.equal(run({mock:true}).status,'exclude-qa')
  assert.equal(run({selected:'qa'}).status,'exclude-qa')
})

test('reject truncated or wrong role projections even if target matches every supplied grant',()=>{
  const subset=Array.from({length:9},(_,i)=>({...perm,k:'view.'+i}))
  const compare=counts=>mapCenterRole('pa-staff',subset,subset,subset,counts)
  const counts={key:'pa-staff',total:9,center:9}
  assert(compare(counts).permissionsEqual)
  for(const invalid of [undefined,{...counts,total:64,center:64},{...counts,center:8},{...counts,key:'manager'}])
    assert.throws(()=>compare(invalid))
})

test('email recovery requires separate evidence for every recipient and channel',()=>{
  assert.equal(run({recovery:undefined}).status,'recovery-hold')
  for(const key of Object.keys(recovery)){
    for(const value of [false,undefined,'true'])
      assert.equal(run({recovery:{...recovery,[key]:value}}).status,'recovery-hold')
  }
})
