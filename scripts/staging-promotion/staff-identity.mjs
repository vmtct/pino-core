// PAP-3090. Input is a de-identified projection. No database or credential writes.
import assert from 'node:assert/strict'

export function classify(row){
  if(row.qa!==false)return 'exclude-qa'
  if(row.review!==false)return 'verify-identity'
  if(row.collision!==false||row.linked!==true||row.login!==true)return 'identity-conflict'
  if(row.role.includes('@GLOBAL'))return 'global-review'
  if(!row.center||row.center!==row.selected||row.center.includes(','))return 'center-review'
  if(!['manager','pa-staff'].some(r=>row.role===r+'@'+row.center))return 'role-review'
  return 'candidate'
}

export function reconcile(rows,centers,roles){
  assert.equal(new Set(rows.map(x=>x.ref)).size,rows.length)
  return rows.map(row=>{
    const status=classify(row)
    if(status!=='candidate')return {ref:row.ref,status}
    const [key,center]=row.role.split('@')
    const matches=centers.filter(c=>c.key===center)
    if(matches.length!==1||matches[0].active!==true)return {ref:row.ref,status:'center-hold'}
    const mapping=roles.filter(r=>r.key===key)
    const role=mapping[0]
    if(mapping.length!==1||role.active!==true||role.permissionsEqual!==true||role.scope!=='CENTER')
      return {ref:row.ref,status:'acl-hold'}
    return {ref:row.ref,status:'planned',key,center,sessionTransfer:false,credential:'verified-reset-required'}
  })
}
