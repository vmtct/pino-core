import test from 'node:test'
import assert from 'node:assert/strict'
import {targets,compare} from './targets.mjs'
function fixture(){
  const observed=Object.fromEntries(Object.entries(targets()).map(([k,target])=>[k,{target,version:'106d5fb8-c2e1-4488-8aec-c9ea603eb8bd',digest:'a'.repeat(64)}]))
  return {observed,release:structuredClone(observed),rollback:structuredClone(observed)}
}
test('comparison never authorizes rollout',()=>assert.equal(compare(fixture()).releaseApproved,false))
const mutations = {
  missing:x=>delete x.founder,
  prototype:x=>x.founder.target.worker='pino-ho-prototype',
  staging:x=>x.founder.target.services.TEAM_API.service='pino-team-os-staging',
  alias:x=>x.founder.target.origin='https://founder.pinohouse.art',
  admission:x=>x.founder.target.profiles.RELEASE_ADMISSION='enabled',
  preview:x=>x.founder.target.preview_urls=true,
  oldDB:x=>x.core.target.database='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',
  bucket:x=>x.core.target.buckets.MEDIA='pino-media-staging',
  mismatch:x=>x.web.target.core='pino-core-staging',
  version:x=>x.team.version='latest'
}
for(const set of ['release','rollback','observed']) for(const [label,mutate] of Object.entries(mutations)){
  test(set+' rejects '+label,()=>{const input=fixture();mutate(input[set]);assert.throws(()=>compare(input))})
}
test('reject rollback digest drift',()=>{const input=fixture();input.rollback.core.digest='b'.repeat(64);assert.throws(()=>compare(input))})
