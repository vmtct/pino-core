// PAP-3053. Offline target comparison only. No provider calls or activation.
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const roles = ['core','team','founder','web']
export function targets() {
  const config = JSON.parse(readFileSync(new URL('../../ops/core-cd-v2/wrangler-candidate.json', import.meta.url))).env.production
  const database = 'b7c0f18c-afc2-4f2c-beed-949838d9bbfd'
  const buckets = {MEDIA:'pino-media', STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017', MEMBER_MEDIA:'pino-member-media-cutover-pap1017'}
  assert.equal(config.name,'pino-core')
  assert.equal(config.vars.APP_ENV,'production')
  assert.equal(config.d1_databases.length,1)
  const db = config.d1_databases[0]
  assert.equal(db.binding,'DB')
  assert.equal(db.database_name,'pino-core-cutover-20261127-pap1017')
  assert.equal(db.database_id,database)
  assert.equal(config.r2_buckets.length,3)
  assert.deepEqual(Object.fromEntries(config.r2_buckets.map(b=>[b.binding,b.bucket_name])),buckets)
  return {
    core:{worker:config.name,database,buckets},
    team:{worker:'pino-team-os',core:'pino-core',access:'pino-access-evaluator'},
    founder:{worker:'pino-founder-ho',origin:'https://ho.pinohouse.art',workers_dev:false,preview_urls:false,
      profiles:{APP_ENV:'production',CORE_PROFILE:'pino-core-production',RELEASE_PROFILE:'founder-production'},
      services:Object.fromEntries(['BO_CORE','CORE','HO_CHECKLIST_CORE','HO_EDITORIAL_CORE','HO_ITEM_CORE','HO_WORLD_CORE','STAFF_PASSWORD_CORE','WORKFORCE_CORE'].map((k,i)=>['PINO_'+k,{service:'pino-core',entrypoint:['BoAccess','Founder','HoChecklist','HoEditorial','HoPinoriaItem','HoWorld','StaffPassword','Workforce'][i]+'ControlPlane'}]).concat([['TEAM_API',{service:'pino-team-os'}]]))},
    web:{worker:'pino-web',core:'pino-core'}
  }
}
export function compare({release,rollback,observed}) {
  const expected=targets()
  for (const set of [observed,release,rollback]) {
    assert.deepEqual(Object.keys(set).sort(),[...roles].sort())
    for (const k of roles) {
      if(k==='founder'&&set!==release&&set[k].mode==='remain-unbound'){
        assert.deepEqual(set[k],{mode:'remain-unbound',target:expected.founder,
          deployedOn:null,serving:[],routes:[],domains:[],workersDev:false,
          previews:false,admission:'disabled'})
        continue
      }
      assert.deepEqual(Object.keys(set[k]).sort(),['digest','target','version'])
      assert.deepEqual(set[k].target,expected[k],k+' target mismatch')
      assert.match(set[k].version,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
      assert.match(set[k].digest,/^[a-f0-9]{64}$/)
    }
  }
  assert.deepEqual(rollback,observed,'rollback must match the verified pre-release inventory')
  return {result:'TARGETS_ONLY',releaseApproved:false}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    assert(process.argv.length<=3)
    const result=process.argv[2]
      ? compare(JSON.parse(readFileSync(process.argv[2],'utf8')))
      : {expected:targets(),releaseApproved:false}
    console.log(JSON.stringify(result,null,2))
  } catch {
    console.error('NO_GO: incomplete inventory or target mismatch')
    process.exitCode=2
  }
}
