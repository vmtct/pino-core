import test from 'node:test'
import assert from 'node:assert/strict'
import {reconcile} from './staff-identity.mjs'
const row={ref:1,qa:false,review:false,collision:false,linked:true,login:true,center:'can-tho',selected:'can-tho',role:'pa-staff@can-tho'}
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
