import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [source, receipt, dest] = process.argv.slice(2)
const r = JSON.parse(readFileSync(receipt))
assert.equal(r.kind, 'CORE_STAGING_CD_PASS')
assert.equal(r.productionMutation, false)
assert.equal(r.trafficPercent, 100)
assert.match(r.sourceSha, /^[a-f0-9]{40}$/)
assert.equal(r.sourceSha, process.env.CORE_SHA)
assert.equal(r.runId, process.env.GITHUB_RUN_ID)
for (const version of [r.activeVersionId, r.previousVersionId])
  assert.match(version, /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
const files = readdirSync(source, {withFileTypes:true})
for (const f of files) assert(f.isFile(), 'unexpected directory or link')
const modules = files.map(f => f.name).filter(n => !/^(README[.]md|index[.]m?js[.]map)$/.test(n))
assert.equal(modules.length, 1, 'multi-module deployment requires separate review')
assert.match(modules[0], /^index[.]m?js$/)
const bytes = readFileSync(join(source, modules[0]))
assert(bytes.length)
const identity = {worker:'pino-core-staging', commit:r.sourceSha, run:r.runId,
  active:r.activeVersionId, previous:r.previousVersionId,
  digest:createHash('sha256').update(bytes).digest('hex')}
mkdirSync(dest)
writeFileSync(join(dest,'core.bundle'),bytes,{flag:'wx'})
writeFileSync(join(dest,'identity.json'),JSON.stringify(identity),{flag:'wx'})
