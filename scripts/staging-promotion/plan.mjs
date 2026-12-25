// PAP-3021 Production Revival & Promotion Pipeline. Offline planning only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const hosts = {core:'pino-core-staging',team:'pino-team-os-staging',founder:'pino-founder-ho-staging',web:'pino-web-staging'}
const keys = obj => Object.keys(obj).sort()
function file(root, name, digest) {
  assert.match(digest,/^[0-9a-f]{64}$/)
  const bytes = readFileSync(resolve(root,name))
  assert(bytes.length && hash(bytes) === digest, 'missing or changed '+name)
  return bytes
}

export function check(m, root) {
  assert.equal(m.version,1)
  assert.equal(m.environment,'staging')
  assert.equal(m.database,'pino-core-staging')
  for (const lane of ['candidate','rollback']) {
    const set = m[lane]
    assert.deepEqual(keys(set),keys(hosts))
    for (const [id,worker] of Object.entries(hosts)) {
      const entry = set[id]
      assert.equal(entry.worker,worker)
      assert.match(entry.commit,/^[0-9a-f]{40}$/)
      const stem = lane+'-'+id
      file(root,stem+'.bundle',entry.digest)
      const evidence = JSON.parse(file(root,stem+'.json',entry.evidence))
      assert.deepEqual(evidence,{worker,commit:entry.commit,digest:entry.digest,
        core:set.core.digest,qa:'G4_PASS',schema:m.target.length})
    }
  }
  const {applied,target} = m
  assert(Array.isArray(applied) && applied.length && Array.isArray(target))
  assert.deepEqual(target.slice(0,applied.length),applied,'history drift')
  assert.equal(new Set(target).size,target.length)
  for (const name of target) assert.match(name,/^\d{4}_[\w-]+\.sql$/)
  const pending = target.slice(applied.length)
  if (pending.length) {
    const backup = JSON.parse(file(root,'backup.json',m.backup))
    assert.deepEqual(backup,{database:m.database,history:applied,restoreTest:'PASS',snapshot:m.snapshot})
    assert.match(m.snapshot,/^[\w-]{8,128}$/)
    for (const name of pending) {
      const sql = file(root,name,m.reviewed[name]).toString()
      // Conservative subset. Complex migrations need separate review.
      assert.match(sql,/^\s*CREATE TABLE [a-z_]\w* *\(\s*\w+ (?:TEXT|INTEGER|REAL|BLOB)(?:\s*,\s*\w+ (?:TEXT|INTEGER|REAL|BLOB))*\s*\);\s*$/i)
    }
  }
  return {mode:'PLAN_ONLY',pending,rollback:'restore previous bundles on compatible schema'}
}

export function run(mode,path,root,pin) {
  const bytes = readFileSync(path)
  assert(['freeze','verify'].includes(mode))
  if (mode==='verify') assert.equal(hash(bytes),pin,'manifest drift')
  const result = check(JSON.parse(bytes),root)
  const digest = hash(bytes)
  if (mode==='freeze') writeFileSync(resolve(root,digest+'.json'),bytes,{flag:'wx'})
  return {...result,digest}
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(run(...process.argv.slice(2))))
