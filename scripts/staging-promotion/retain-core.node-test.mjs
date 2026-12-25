import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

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
    return spawnSync(process.execPath,[fileURLToPath(new URL('./retain-core.mjs',import.meta.url)),src,receipt,dest],
      {env:{...process.env,CORE_SHA:sha,GITHUB_RUN_ID:'12'}}).status
  }
  assert.equal(run(),1)
  writeFileSync(join(src,'index.js'),'worker')
  writeFileSync(join(src,'index.js.map'),'private')
  for(const change of [{sourceSha:'b'.repeat(40)},{runId:'13'},{productionMutation:true},{trafficPercent:50},{kind:'FAIL'}])
    assert.equal(run(change),1)
  writeFileSync(join(src,'unexpected.json'),'private')
  assert.equal(run(),1)
  rmSync(join(src,'unexpected.json'))
  assert.equal(run(),0)
  assert.deepEqual(readdirSync(dest).sort(),['core.bundle','identity.json'])
  assert.equal(JSON.parse(readFileSync(join(dest,'identity.json'))).digest,createHash('sha256').update('worker').digest('hex'))
  assert.equal(run(),1)
})
