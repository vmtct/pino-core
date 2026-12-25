// PAP-3024 Release manifest: normalize downloaded Staging artifacts before QA.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {hash} from './plan.mjs'

const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const workers={core:'pino-core-staging',founder:'pino-founder-ho-staging',team:'pino-team-os-staging',web:'pino-web-staging'}
export function intake(dirs) {
  assert(dirs.core,'Core required')
  const components={}
  for(const key of Object.keys(dirs)) assert(Object.hasOwn(workers,key))
  for(const [id,worker] of Object.entries(workers)){
    if(!dirs[id]) continue
    const read=name=>readFileSync(resolve(dirs[id],name))
    const bytes=read(id+'.bundle')
    const metadata=read(id==='core'?'identity.json':id+'-identity.json')
    const r=JSON.parse(metadata)
    const direct=id==='core'||id==='founder'
    const commit=direct?r.commit:r.sourceSha
    const version=direct?(id==='core'?r.active:r.version):r.activeVersionId
    const run=direct?r.run:r.runId
    assert.match(commit,/^[a-f0-9]{40}$/)
    assert.match(version,uuid)
    assert.match(run,/^[1-9][0-9]*$/)
    assert(bytes.length && hash(bytes)===r.digest,id+' digest mismatch')
    if(id!=='team') assert.equal(r.worker,worker)
    if(!direct) assert.equal(r.productionMutation,false)
    if(id==='team'){
      assert.equal(r.kind,'TEAM_GUARDED_STAGING_CD')
      assert.equal(r.result,'SERVING_BOUNDARY_PASS')
    }
    if(id==='founder'||id==='team')
      assert.equal(r.coreVersion,components.core.version,id+' Core pin mismatch')
    if(id==='web'){
      assert.equal(r.kind,'PINO_STAGING_RUNTIME_RECEIPT')
      assert.equal(r.runtime,'web')
      assert.equal(r.result,'PASS')
      assert.equal(r.smokeResult,'PASS')
      assert.equal(r.reusedExistingDeployment,false)
      assert.equal(r.deploymentRunId,run)
    }
    components[id]={worker,commit,version,run,digest:r.digest,receiptDigest:hash(metadata)}
  }
  return {mode:'INVENTORY_ONLY',components,missing:Object.keys(workers).filter(id=>!components[id]),
    releaseApproved:false}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const args=process.argv.slice(2)
  assert(args.length && args.length<=4,'Expected Core [Founder [Team [Web]]] directories')
  console.log(JSON.stringify(intake(Object.fromEntries(args.map((dir,i)=>[Object.keys(workers)[i],dir])))))
}
