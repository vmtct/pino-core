// PAP-3090. Input is a de-identified projection. No database or credential writes.
import assert from 'node:assert/strict'

export function classify(row){
  if(row.qa!==false||row.mock===true||row.selected==='qa'||row.center==='qa')return 'exclude-qa'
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
    const credential=credentialPlan(row.source,row.target,row.compatibility)
    if(credential==='verified-reset-required' &&
      (row.recovery?.emailMatches!==true || row.recovery?.uniqueRecipient!==true ||
       row.recovery?.channelReady!==true || row.recovery?.activeStaff!==true))
      return {ref:row.ref,status:'recovery-hold'}
    return {ref:row.ref,status:'planned',key,center,sessionTransfer:false,credential}
  })
}
// Compare the effective Center subset, not grants for unrelated scopes.
export function mapCenterRole(key,source,catalog,assigned,counts){
  // Counts must come from an independent aggregate over the active source role.
  assert(counts?.key===key && counts.total===source.length,'Incomplete source role')
  assert(['manager','pa-staff'].includes(key))
  function index(list){
    const result=new Map()
    for(const p of list){
      assert(typeof p.k==='string'&&p.k.length&&!result.has(p.k))
      const scopes=JSON.parse(p.scopes)
      assert(Array.isArray(scopes)&&scopes.length&&scopes.every(s=>typeof s==='string'))
      assert(['read','mutation'].includes(p.kind)&&typeof p.app==='string')
      assert(p.policy===null||typeof p.policy==='string')
      result.set(p.k,{center:scopes.includes('CENTER'),signature:JSON.stringify([p.kind,p.app,[...scopes].sort(),p.policy])})
    }
    return result
  }
  const src=index(source),dst=index(catalog),grants=index(assigned??[])
  const planned=[],missing=[],changed=[],outside=[],extra=[]
  for(const [k,v] of src){
    if(!v.center){outside.push(k);continue}
    if(!dst.has(k))missing.push(k)
    else if(dst.get(k).signature!==v.signature)changed.push(k)
    else planned.push(k)
  }
  assert(counts.center===src.size-outside.length,'Incomplete Center permissions')
  for(const k of grants.keys())if(!planned.includes(k))extra.push(k)
  const ready=planned.length>0&&!missing.length&&!changed.length&&!extra.length&&
    planned.every(k=>grants.get(k)?.signature===src.get(k).signature)
  return {key,planned,missing,changed,outside,extra,permissionsEqual:ready,scope:'CENTER'}
}

export function credentialPlan(source,target,proof){
  const verified=source?.kdf==='PBKDF2_SHA256'&&source.iterations===100000&&source.pv===1&&
    source.kdf===target?.kdf&&source.iterations===target.iterations&&source.pv===target.pv&&
    source.reset===0&&proof?.sameSecretVerified===true&&proof?.loginNormalizationVerified===true&&
    proof?.verifierCompatible===true
  return verified?'retain-eligible':'verified-reset-required'
}
