import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { retain } from './retain-core.mjs'
import { randomUUID, createHash } from 'node:crypto'

test('retain only matching single-module Staging deployments', t=>{
  const root=mkdtempSync(join(tmpdir(),'retain-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const receipt=join(root,'receipt.json')
  const src=mkdtempSync(join(root,'build-'))
  const dest=join(root,'archive')
  const sha='a'.repeat(40)
  const r={kind:'CORE_STAGING_CD_PASS',productionMutation:false,trafficPercent:100,
    sourceSha:sha,runId:'12',activeVersionId:randomUUID(),previousVersionId:randomUUID()}
  function run(change){
    writeFileSync(receipt,JSON.stringify({...r,...change}))
    retain(src,receipt,dest,{CORE_SHA:sha,GITHUB_RUN_ID:'12'})
  }
  assert.throws(()=>run())
  writeFileSync(join(src,'index.js'),'worker')
  writeFileSync(join(src,'index.js.map'),'private')
  for(const change of [{sourceSha:'b'.repeat(40)},{runId:'13'},{productionMutation:true},{trafficPercent:50},{kind:'FAIL'}])
    assert.throws(()=>run(change))
  writeFileSync(join(src,'unexpected.json'),'private')
  assert.throws(()=>run())
  rmSync(join(src,'unexpected.json'))
  run()
  assert.deepEqual(readdirSync(dest).sort(),['core.bundle','identity.json'])
  assert.equal(JSON.parse(readFileSync(join(dest,'identity.json'))).digest,createHash('sha256').update('worker').digest('hex'))
  assert.throws(()=>run())
})
