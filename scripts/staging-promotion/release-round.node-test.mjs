import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {versionJournal} from './version-journal.mjs'
import {nextJournal} from './release-round.mjs'
import {hash} from './plan.mjs'

const account='1'.repeat(32),role='core',base='pap3082/v1/'+account+'/pino-core/'
const item=i=>({manifest:hash('manifest'+i),digest:hash('tar'+i),module:hash('module'+i)})
const intent=i=>({...item(i),operation:randomUUID(),role,rollback:randomUUID(),baseline:{},
  path:'/accounts/'+account+'/workers/scripts/pino-core/versions'})
async function finish(j,i){
  await j.reserve(i)
  await j.record({...i,version:randomUUID(),status:'NON_SERVING',releaseApproved:false})
}
async function fixture(){
  const rows=new Map()
  const b={async get(key){
    if(!rows.has(key))return null
    const v=rows.get(key)
    return {key,size:Buffer.byteLength(v),text:()=>v}
  },async put(key,v,o){
    assert.deepEqual(o,{onlyIf:{etagDoesNotMatch:'*'}})
    if(rows.has(key))return null
    rows.set(key,v)
    return {key}
  }}
  const first=intent(1)
  await finish(versionJournal(b,account,role),first)
  const history=[{manifest:first.manifest,resultHash:hash(rows.get(base+'result.json'))}]
  const open=(n=2)=>nextJournal(b,account,role,history,item(n))
  return {rows,history,first,open}
}
test('preserve legacy receipts across three rounds and reject stale branches',async()=>{
  const {rows,history,open}=await fixture(),original=[...rows]
  const j=await open()
  await finish(j,intent(2))
  await assert.rejects(open(3))
  history.push({manifest:item(2).manifest,resultHash:hash(rows.get(j.prefix+'result.json'))})
  await assert.rejects(open(1))
  await assert.rejects(open(2))
  await finish(await open(3),intent(3))
  assert.deepEqual([...rows].slice(0,2),original)
  assert.equal(rows.size,6)
})
test('single conditional writer and no recovery by changing manifest',async()=>{
  const {open,rows}=await fixture()
  const candidates=await Promise.all([open(),open()])
  const saved=await Promise.allSettled(candidates.map(j=>j.reserve(intent(2))))
  assert.equal(saved.filter(x=>x.status==='fulfilled').length,1)
  await assert.rejects(open(3))
  assert.equal(rows.size,3)
})
test('deny incomplete history, drift, changed artifact and reused operation',async()=>{
  const {open,rows,first}=await fixture(),j=await open()
  await assert.rejects(j.reserve({...intent(2),operation:first.operation}))
  await assert.rejects(j.reserve(intent(3)))
  await assert.rejects(j.reserve({...intent(2),module:first.module}))
  const key=base+'attempt.json'
  rows.set(key,rows.get(key)+' ')
  await assert.rejects(open())
  rows.delete(base+'result.json')
  await assert.rejects(open())
  assert.equal(rows.size,1)
})
