// PAP-3042 Production readiness. Local synthetic SQLite only. Node 24.
import assert from 'node:assert/strict'
import { DatabaseSync, backup } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hash } from './plan.mjs'

const dir = new URL('../../migrations/', import.meta.url)
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
const cut = files.indexOf('0222_pinoria_student_house_gift.sql')
assert.equal(cut, 219)
assert.equal(files.at(-1), '0248_training_academy.sql')
assert.equal(files.length, 246)
const source = files.map(f => readFileSync(new URL(f, dir)))
const temp = mkdtempSync(join(tmpdir(), 'pap3042-'))
const snapshot = join(temp, 'before.db')
let db = new DatabaseSync(':memory:')
const rows = sql => db.prepare(sql).all()
function inspect() {
  assert.equal(rows('PRAGMA foreign_keys')[0].foreign_keys, 1)
  assert.deepEqual(rows('PRAGMA foreign_key_check'), [])
  assert.equal(rows('PRAGMA integrity_check')[0].integrity_check, 'ok')
  const schema = rows("SELECT name,type,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")
  return { digest: hash(JSON.stringify(schema)), triggers: schema.filter(x => x.type === 'trigger').map(x => x.name),
    sentinel: rows('SELECT * FROM rehearsal_marker ORDER BY id') }
}
function applyDelta() {
  for (const bytes of source.slice(cut)) {
    db.exec('BEGIN')
    db.exec(bytes.toString())
    db.exec('COMMIT')
    assert.deepEqual(rows('PRAGMA foreign_key_check'), [])
  }
  return inspect()
}
try {
  for (const bytes of source.slice(0,cut)) db.exec(bytes.toString())
  db.exec("CREATE TABLE rehearsal_marker(id TEXT PRIMARY KEY); INSERT INTO rehearsal_marker VALUES ('synthetic-a'),('synthetic-b')")
  const before = inspect()
  await backup(db,snapshot)
  const after = applyDelta()
  assert.deepEqual(after.sentinel,before.sentinel)
  assert.notEqual(before.digest,after.digest)
  assert.deepEqual(before.triggers.filter(t => !after.triggers.includes(t)),[])
  db.close()
  db = new DatabaseSync(snapshot)
  assert.deepEqual(inspect(), before)
  assert.deepEqual(applyDelta(), after)
  console.log(JSON.stringify({scope:'SYNTHETIC_SQLITE_ONLY',cut,delta:files.length-cut,
    input:hash(JSON.stringify(files.map((f,i)=>[f,hash(source[i])]))),
    triggers:[before.triggers.length,after.triggers.length],restore:true,replay:true,releaseApproved:false}))
} finally {
  db.close()
  rmSync(temp,{recursive:true,force:true})
}
