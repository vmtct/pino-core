import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {hash,check,run} from './plan.mjs'

test('synthetic staging release and negative controls', t=>{
  const root=mkdtempSync(join(tmpdir(),'pap3021-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const put=(name,data)=>{
    const bytes=typeof data==='string'?data:JSON.stringify(data)
    writeFileSync(join(root,name),bytes)
    return hash(bytes)
  }
  const migration='0002_add.sql'
  const m={version:1,environment:'staging',database:'pino-core-staging',
    applied:['0001_init.sql'],target:['0001_init.sql',migration],snapshot:'test-only',
    reviewed:{[migration]:put(migration,'CREATE TABLE sample (id INTEGER);')}}
  m.backup=put('backup.json',{database:m.database,history:m.applied,restoreTest:'PASS',snapshot:m.snapshot})
  for(const lane of ['candidate','rollback']){
    const set=m[lane]={}
    for(const [id,worker] of Object.entries({core:'pino-core-staging',team:'pino-team-os-staging',founder:'pino-founder-ho-staging',web:'pino-web-staging'})){
      const stem=lane+'-'+id
      const digest=put(stem+'.bundle',stem)
      const commit=hash(stem).slice(0,40)
      set[id]={worker,digest,commit}
      set[id].evidence=put(stem+'.json',{worker,digest,commit,core:set.core.digest,qa:'G4_PASS',schema:2})
    }
  }
  const pin=put('input.json',m)
  const input=join(root,'input.json')
  assert.equal(run('freeze',input,root).digest,pin)
  assert.throws(()=>run('freeze',input,root),/EEXIST/)
  const frozen=join(root,pin+'.json')
  put('input.json',{})
  assert.deepEqual(run('verify',frozen,root,pin).pending,[migration])
  assert.throws(()=>run('verify',input,root,pin),/manifest drift/)
  // Isolated SQLite rehearsal. Exercise rollback after a failed smoke check.
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE baseline (id INTEGER); INSERT INTO baseline VALUES (7)')
  const backup=db.prepare('SELECT id FROM baseline').get().id
  for(const name of check(m,root).pending) db.exec(readFileSync(join(root,name),'utf8'))
  const smoke=()=>db.prepare('SELECT id FROM baseline').get().id===backup
  let active=m.rollback
  function rehearse(probe){
    const previous=active
    active=m.candidate
    if(!probe()) active=previous
    return active
  }
  assert.equal(rehearse(()=>false),m.rollback)
  assert(smoke())
  assert.equal(rehearse(smoke),m.candidate)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sample').get().n,0)
  for(const mutate of [
    x=>x.environment='production',x=>x.database='pino-core-prod',
    x=>(x.applied[0]='0000_wrong.sql'),
    x=>delete x.rollback.web,x=>delete x.backup,
    x=>x.candidate.team.worker='pino-team-os',
    x=>x.candidate.core=x.rollback.core,x=>x.candidate.web.commit='a'.repeat(40)
  ]){
    const copy=structuredClone(m)
    mutate(copy)
    assert.throws(()=>check(copy,root))
  }
  put('candidate-web.bundle','changed')
  assert.throws(()=>check(m,root),/changed/)
  put('candidate-web.bundle','candidate-web')
  m.reviewed[migration]=put(migration,'DROP TABLE sample;')
  assert.throws(()=>check(m,root))
})
