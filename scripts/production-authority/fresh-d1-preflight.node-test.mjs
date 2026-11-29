// PAP-1017 / PAP-184 GOV. Fixture-only tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyFreshSchema} from './fresh-d1-preflight.mjs';
const source={sha:'a'.repeat(40),digest:'b'.repeat(64),names:['0001.sql','0002.sql']};
const expected={sha:source.sha,digest:source.digest,candidateDbId:'11111111-1111-1111-1111-111111111111',liveDbId:'22222222-2222-2222-2222-222222222222'};
const observed={candidateDbId:expected.candidateDbId,liveDbId:expected.liveDbId,ledger:['0002.sql','0001.sql'],foreignKeyViolations:0,counts:Object.fromEntries(['access_users','access_staff_password_credentials','parent_users','persons','workforce_staff_members','centers','access_roles','access_role_assignments','student_profiles','subscriptions','running_classes'].map(t=>[t,0]))};
test('blank exact source never grants release authority',()=>{const r=verifyFreshSchema(source,expected,observed);assert.equal(r.status,'PASS_SCHEMA_ONLY');assert.equal(r.releaseAuthorized,false)});
for(const [label,patch] of [['wrong binding',{candidateDbId:expected.liveDbId}],['live drift',{liveDbId:expected.candidateDbId}],['missing migration',{ledger:['0001.sql']}],['extra migration',{ledger:[...source.names,'0003.sql']}],['duplicate migration',{ledger:[...source.names,'0002.sql']}],['FK issue',{foreignKeyViolations:1}],['FK absent',{foreignKeyViolations:undefined}],['business rows',{counts:{...observed.counts,student_profiles:1}}],['missing count',{counts:{}}]])test(label,()=>assert.equal(verifyFreshSchema(source,expected,{...observed,...patch}).status,'FAIL'));
test('reject live database as candidate',()=>assert.equal(verifyFreshSchema(source,{...expected,candidateDbId:expected.liveDbId},observed).status,'FAIL'));
test('reject source digest drift',()=>assert.equal(verifyFreshSchema(source,{...expected,digest:'c'.repeat(64)},observed).status,'FAIL'));
test('reject source SHA drift',()=>assert.equal(verifyFreshSchema(source,{...expected,sha:'c'.repeat(40)},observed).status,'FAIL'));


test('missing or invalid manifest inputs fail closed',()=>{
  for(const invalid of [null,undefined,[],{}]){
    const r=verifyFreshSchema(invalid,expected,observed);
    assert.equal(r.status,'FAIL'); assert.equal(r.releaseAuthorized,false);
  }
});
for(const [label,patch] of [
  ['malformed SHA',{sha:'not-sha'}],['missing digest',{digest:undefined}],
  ['malformed digest',{digest:'xyz'}],['empty migration set',{names:[]}],
  ['duplicate source migration',{names:['0001.sql','0001.sql']}],
  ['unsorted source migrations',{names:['0002.sql','0001.sql']}],
  ['non-filename path',{names:['../0001.sql']}],
  ['non-string migration',{names:[42]}]
])test(label+' cannot pass even with matching caller metadata',()=>{
  const s={...source,...patch}, e={...expected,sha:s.sha,digest:s.digest}, o={...observed,ledger:s.names};
  const r=verifyFreshSchema(s,e,o);
  assert.equal(r.status,'FAIL'); assert.ok(r.reasons.includes('INVALID_SOURCE_MANIFEST')); assert.equal(r.releaseAuthorized,false);
});
