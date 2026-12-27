// PAP-3098. Only use reviewed, local Core trees, never a live D1 connection.
import assert from 'node:assert/strict'
import {DatabaseSync,backup} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {hash} from './plan.mjs'

function history(root){
  const dir=join(root,'migrations')
  return readdirSync(dir).filter(f=>f.endsWith('.sql')).sort().map(name=>{
    assert.match(name,/^\d{4}_[\w-]+\.sql$/)
    const sql=readFileSync(join(dir,name),'utf8')
    return {name,sql,digest:hash(sql)}
  })
}
function snapshot(db){
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  const schema=db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all()
  const markers=db.prepare('SELECT sequence,content FROM refresh_probe ORDER BY sequence').all()
  return hash(JSON.stringify([schema,markers]))
}

export function aclReview(projection){
  const gaps=[]
  assert.equal(projection.scope,'CENTER')
  assert.equal(projection.apply,false)
  for(const role of ['pa-staff','manager']){
    const matching=projection.acl.filter(entry=>entry.key===role)
    assert.equal(matching.length,1)
    const {missing}=matching[0]
    assert(Array.isArray(missing)&&missing.every(x=>typeof x==='string'))
    if(!projection.rolesPresent.includes(role))gaps.push(role+':role')
    for(const key of missing)gaps.push(role+':'+key)
  }
  return {gaps,requiresIndependentGrantComparison:true,apply:false}
}

export async function rehearse(before,after){
  const old=history(before),next=history(after)
  assert(old.length>0)
  assert.deepEqual(next.slice(0,old.length).map(x=>x.digest),old.map(x=>x.digest),'history drift')
  assert.deepEqual(next.slice(0,old.length).map(x=>x.name),old.map(x=>x.name),'history renamed')
  const delta=next.slice(old.length)
  const temp=mkdtempSync(join(tmpdir(),'m65-schema-'))
  const file=join(temp,'pre.sqlite')
  const db=new DatabaseSync(':memory:')
  let restored
  try{
    for(const m of old)db.exec(m.sql)
    db.exec("CREATE TABLE refresh_probe(sequence INTEGER PRIMARY KEY,content TEXT);"+
      "INSERT INTO refresh_probe VALUES (1,'before')")
    const start=snapshot(db)
    await backup(db,file)
    for(const m of delta)db.exec(m.sql)
    const expanded=snapshot(db)
    assert.equal(db.prepare('SELECT content FROM refresh_probe WHERE sequence=1').get().content,'before')
    const journal=join(temp,'event.json')
    const event={sequence:2,content:'after'}
    writeFileSync(journal,JSON.stringify(event),{flag:'wx',flush:true})
    db.prepare('INSERT INTO refresh_probe VALUES (?,?)').run(event.sequence,event.content)
    const final=snapshot(db)
    restored=new DatabaseSync(file)
    assert.equal(snapshot(restored),start)
    // Exercise deterministic forward replay with synthetic records only.
    for(const m of delta)restored.exec(m.sql)
    assert.equal(snapshot(restored),expanded)
    const replay=JSON.parse(readFileSync(journal,'utf8'))
    restored.prepare('INSERT INTO refresh_probe VALUES (?,?)').run(replay.sequence,replay.content)
    assert.equal(snapshot(restored),final)
    return {mode:'SYNTHETIC_SQLITE',from:old.at(-1).name,to:next.at(-1).name,
      pending:delta.map(({name,digest,sql})=>({name,digest,triggers:(sql.match(/CREATE\s+TRIGGER/gi)??[]).length})),
      schema:expanded,probeRows:2,productionRpoProven:false,releaseApproved:false}
  }finally{
    restored?.close()
    db.close()
    rmSync(temp,{recursive:true,force:true})
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [before,after,projection]=process.argv.slice(2)
  const schema=await rehearse(before,after)
  const acl=aclReview(JSON.parse(readFileSync(projection,'utf8').replace(/^\uFEFF/,'')))
  console.log(JSON.stringify({schema,acl}))
}
