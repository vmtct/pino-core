import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateScenario } from './pap2468-scenario-preflight.mjs';
const catalog = JSON.parse(readFileSync(new URL('./pap2468-scenario-catalog.json', import.meta.url),'utf8'));
const ids = Object.fromEntries(catalog.nodes.map((n,i)=>[n.key,'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
const target={environment:'staging',cell:'cantho-staging',centerId:ids.center,coreSha:'a'.repeat(40),teamSha:'b'.repeat(40),asOf:'2026-11-30T07:00:00Z'};
function verified(n) {
  const {asOf,...bound}=target;
  return {key:n.key,status:'VERIFIED',...bound,observedAt:'2026-11-30T06:58:00Z',
    validUntil:'2026-11-30T07:05:00Z',writer:n.writer,evidenceRef:'receipt:mock-'+n.key,
    objectId:ids[n.key],state:n.state,links:Object.fromEntries(Object.entries(n.links).map(([k,d])=>[k,ids[d]]))};
}
const all=()=>catalog.nodes.map(verified);
const req=(observations=all(),scenario='private-feed')=>({scenario,target:{...target},observations});
const evaluate=(observations,scenario)=>evaluateScenario(catalog,req(observations,scenario));
const get=(r,key)=>r.nodes.find(x=>x.key===key);
const change=(key,patch)=>all().map(o=>o.key===key?{...o,...patch}:o);
test('complete supplied summaries are only candidate readiness, never live E2E or authority',()=>{
  const r=evaluate(all());
  assert.equal(r.disposition,'PREFLIGHT_CANDIDATE_READY'); assert.equal(r.e2e,'NOT_RUN');
  assert.equal(r.mutationAuthorized,false);assert.equal(r.fixtureDisposition,'RETAIN');
  assert.equal(r.evidenceClass,'CALLER_SUPPLIED_SUMMARIES_NOT_INDEPENDENT_LIVE_PROOF');
  assert.deepEqual(r.frontier,[]);
});
test('blank inventory blocks center only and downstream NOT_RUN',()=>{
  const r=evaluate([]); assert.equal(r.disposition,'PREFLIGHT_BLOCKED');
  assert.deepEqual(r.frontier,[{key:'center',owner:'PAP-435',disposition:'MISSING'}]);
  assert.equal(get(r,'mytime-post').disposition,'NOT_RUN_DEPENDENCY');
});
test('House can proceed independently of MyTime missing session',()=>{
  const obs=all().filter(o=>o.key!=='mytime-member');
  const r=evaluate(obs);
  assert.equal(get(r,'house-post').disposition,'READY_CANDIDATE');
  assert.equal(get(r,'mytime-member').disposition,'MISSING');
  assert.equal(get(r,'mytime-post').disposition,'NOT_RUN_DEPENDENCY');
  assert.equal(evaluate(obs,'house-feed').disposition,'PREFLIGHT_CANDIDATE_READY');
});
test('historical producer PASS cannot establish current readiness',()=>{
  const r=evaluate(change('house-post',{status:'HISTORICAL'}));
  assert.equal(get(r,'house-post').disposition,'STALE_REVALIDATE');
  assert.equal(get(r,'mytime-post').disposition,'READY_CANDIDATE');
});
for(const status of ['HELD','UNCERTAIN','CONSUMED']) test(status+' retained and blocks consumer without retry',()=>{
  const r=evaluate(change('mytime-guest',{status}));
  assert.equal(get(r,'mytime-guest').disposition,status);
  assert.equal(get(r,'mytime-post').disposition,'NOT_RUN_DEPENDENCY');
  assert.equal(get(r,'mytime-guest').objectId,undefined);
});
for(const patch of [{cell:'other-cell'},{centerId:ids['house-student']},{coreSha:'c'.repeat(40)},{teamSha:'c'.repeat(40)}])
  test('target mismatch '+Object.keys(patch)[0],()=>assert.equal(get(evaluate(change('house-post',patch)),'house-post').disposition,'TARGET_MISMATCH'));
for(const patch of [{observedAt:'2026-11-30T06:44:00Z'},{observedAt:'2026-11-30T07:01:00Z'},{validUntil:'2026-11-30T07:00:00Z'}])
  test('stale or future readback '+JSON.stringify(patch),()=>assert.equal(get(evaluate(change('house-post',patch)),'house-post').disposition,'STALE_REVALIDATE'));
test('wrong writer or unpublished is not ready',()=>{
  for(const patch of [{writer:'raw-db-seed'},{state:'DRAFT'}])
    assert.equal(get(evaluate(change('house-post',patch)),'house-post').disposition,'WRITER_OR_STATE_MISMATCH');
});
test('same-person MyTime link mandatory',()=>{
  const r=evaluate(change('mytime-guest',{links:{'person-id':ids['house-student'],'center-id':ids.center}}));
  assert.equal(get(r,'mytime-guest').disposition,'RELATION_MISMATCH');
  assert.equal(get(r,'mytime-post').disposition,'NOT_RUN_DEPENDENCY');
});
test('actual House authorized subject, not phone/name matching',()=>{
  const r=evaluate(change('house-member-access',{links:{'authorized-student-person-id':ids['mytime-member']}}));
  assert.equal(get(r,'house-member-access').disposition,'RELATION_MISMATCH');
});
test('missing relation is not a ready fixture',()=>assert.equal(get(evaluate(change('house-post',{links:{}})),'house-post').disposition,'RELATION_MISMATCH'));
test('duplicate observation fails closed',()=>assert.throws(()=>evaluate([...all(),all()[0]]),/INVALID_REQUEST|DUPLICATE_OBSERVATION/));
test('no production target or observation',()=>{
  const r=req(); r.target.environment='production'; assert.throws(()=>evaluateScenario(catalog,r),/INVALID_STAGING_TARGET/);
  assert.throws(()=>evaluate(change('house-post',{environment:'production'})),/INVALID_OBSERVATION_ENVIRONMENT/);
});
test('reject extra fields, contacts, secrets and missing provenance',()=>{
  assert.throws(()=>evaluate(change('center',{phone:'000'})),/INVALID_FIELDS/);
  assert.throws(()=>evaluate(change('center',{evidenceRef:'https://arbitrary.example/token'})),/INVALID_OBSERVATION_VALUE/);
  const obs=all();delete obs[0].evidenceRef;assert.throws(()=>evaluate(obs),/INVALID_FIELDS/);
});
test('cycle and undefined dependency rejected',()=>{
  const c=structuredClone(catalog);c.nodes[0].dependencies=['mytime-post'];
  assert.throws(()=>evaluateScenario(c,req()),/DEPENDENCY_CYCLE/);
  const d=structuredClone(catalog);d.nodes[0].dependencies=['not-found'];
  assert.throws(()=>evaluateScenario(d,req()),/INVALID_DEPENDENCY/);
});
test('deterministic replay; input not mutated',()=>{
  const r=req(),before=JSON.stringify(r);
  assert.deepEqual(evaluateScenario(catalog,r),evaluateScenario(catalog,r));
  assert.equal(JSON.stringify(r),before);
});
test('no unnecessary visit or purchase prerequisite for MyTime',()=>{
  const r=evaluate(all(),'mytime-feed');assert.deepEqual(r.nodes.map(n=>n.key),['center','mytime-member','mytime-guest','mytime-post']);
});


test('center object must equal the actual target center',()=>assert.equal(get(evaluate(change('center',{objectId:ids['house-student']})),'center').disposition,'RELATION_MISMATCH'));
