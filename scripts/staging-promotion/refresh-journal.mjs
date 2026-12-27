// PAP-3098. Private, single-host offline rehearsal. No upload capability.
import assert from 'node:assert/strict'
import {closeSync,fsyncSync,mkdirSync,openSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {hash} from './plan.mjs'

const key=/^[a-f0-9]{64}$/
const operationId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function read(file){
  try{return JSON.parse(readFileSync(file,'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw e}
}
function create(file,value){
  const fd=openSync(file,'wx',0o600)
  try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd)}
  finally{closeSync(fd)}
  assert.deepEqual(read(file),value)
}

// The next ordinal is determined by a contiguous verified history, never by
// the caller. An interrupted attempt consumes its slot until reconciliation.
export function reserveRound(root,role,set,operation){
  assert(['core','team','founder','web'].includes(role))
  assert.match(set,key)
  assert.match(operation,operationId)
  const dir=join(root,'rehearsal-v2',role)
  mkdirSync(dir,{recursive:true,mode:0o700})
  const expected=new Set()
  let previous=null
  for(let n=1;;n++){
    const start=join(dir,n+'.attempt.json'),end=join(dir,n+'.result.json')
    const old=read(start)
    if(old===null){
      assert.deepEqual(new Set(readdirSync(dir)),expected,'incomplete history')
      const intent={role,set,operation,previous,n}
      create(start,intent)
      return function complete(){
        assert.deepEqual(read(start),intent)
        const result={attempt:hash(JSON.stringify(intent)),status:'SIMULATED',releaseApproved:false}
        create(end,result)
        return result
      }
    }
    assert.deepEqual(old,{role,set:old.set,operation:old.operation,previous,n})
    assert.match(old.set,key)
    assert.match(old.operation,operationId)
    const done=read(end)
    assert(done,'unresolved attempt')
    assert.deepEqual(done,{attempt:hash(JSON.stringify(old)),status:'SIMULATED',releaseApproved:false})
    assert(old.operation!==operation&&old.set!==set,'replay')
    previous=hash(JSON.stringify(done))
    expected.add(n+'.attempt.json')
    expected.add(n+'.result.json')
  }
}
