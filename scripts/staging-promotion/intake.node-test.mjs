import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {hash} from './plan.mjs'
import {intake} from './intake.mjs'

test('Staging receipts identify bytes and dependencies, never grant G4',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pap3024-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const version='12345678-1234-1234-1234-123456789abc'
  const commit='a'.repeat(40)
  const put=(id,r)=>{
    writeFileSync(join(dir,id+'.bundle'),id)
    writeFileSync(join(dir,id==='core'?'identity.json':id+'-identity.json'),JSON.stringify({...r,digest:hash(id)}))
  }
  const dirs={core:dir,founder:dir,team:dir,web:dir}
  put('core',{worker:'pino-core-staging',active:version,commit,run:'11'})
  assert.deepEqual(intake({core:dir}).missing,['founder','team','web'])
  const founder={worker:'pino-founder-ho-staging',commit,version,run:'12'}
  put('founder',founder)
  assert.throws(()=>intake(dirs),/Core pin mismatch/)
  put('founder',{...founder,coreVersion:version})
  const base={sourceSha:commit,activeVersionId:version,runId:'13',productionMutation:false}
  put('team',{...base,kind:'TEAM_GUARDED_STAGING_CD',result:'SERVING_BOUNDARY_PASS',coreVersion:version})
  const web={...base,worker:'pino-web-staging',runtime:'web',kind:'PINO_STAGING_RUNTIME_RECEIPT',
    result:'PASS',smokeResult:'PASS',reusedExistingDeployment:false,deploymentRunId:'13'}
  put('web',web)
  assert.deepEqual(intake(dirs).missing,[])
  assert.equal(intake(dirs).releaseApproved,false)
  put('web',{...web,productionMutation:true})
  assert.throws(()=>intake(dirs))
  writeFileSync(join(dir,'team.bundle'),'changed')
  assert.throws(()=>intake(dirs),/team digest mismatch/)
})
