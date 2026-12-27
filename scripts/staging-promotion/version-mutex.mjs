// PAP-3082. All local senders on the protected host share this parent.
import {mkdir,writeFile,readFile,unlink,rmdir} from 'node:fs/promises'
import {join,isAbsolute} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {targets} from './targets.mjs'

export function workerMutex(root){
  assert(isAbsolute(root))
  return async(account,worker)=>{
    assert.match(account,/^[a-f0-9]{32}$/)
    assert(Object.values(targets()).some(t=>t.worker===worker))
    const path=join(root,account+'-'+worker+'.lock')
    const owner=join(path,'owner'),id=randomUUID()
    await mkdir(path,{mode:0o700})
    await writeFile(owner,id,{flag:'wx',mode:0o600})
    return async()=>{
      assert.equal(await readFile(owner,'utf8'),id)
      await unlink(owner)
      await rmdir(path)
    }
  }
}
