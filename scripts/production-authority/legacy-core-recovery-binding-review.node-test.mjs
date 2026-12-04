import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewLegacyCoreRecoveryBinding as review} from './legacy-core-recovery-binding-review.mjs';
const id='11111111-1111-4111-8111-111111111111',old='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',fresh='b7c0f18c-afc2-4f2c-beed-949838d9bbfd',marker='PINO_CORE_PRODUCTION_RELEASE:'+'a'.repeat(40)+':123:1:22222222-2222-4222-8222-222222222222';
function fixture(){return {marker,versionId:id,versionDetail:{success:true,errors:[],result:{id,resources:{bindings:[{type:'d1',name:'DB',id:old},{type:'r2_bucket',name:'MEDIA',bucket_name:'pino-media'},{type:'secret_text',name:'TEST_FIXTURE_SECRET'}]}}}};}
test('legacy recovery permits review of exact legacy D1 binding, not authority',()=>{const f=fixture(),r=review(f);assert.equal(r.status,'REVIEW_LEGACY_D1_BINDING_ONLY');assert.equal(r.db,old);assert.equal(r.rollbackAuthorized,false);const b=f.versionDetail.result.resources.bindings[0];delete b.id;b.database_id=old;assert.equal(review(f).status,'REVIEW_LEGACY_D1_BINDING_ONLY');});
for(const [name,mutate] of [
 ['greenfield marker',f=>{f.marker=f.marker.replace('PINO_CORE_PRODUCTION_RELEASE','PINO_CORE_FULL_GREENFIELD_RELEASE');}],
 ['unknown mode',f=>{f.marker='unknown';}],
 ['candidate fresh D1',f=>{f.versionDetail.result.resources.bindings[0].id=fresh;}],
 ['conflicting alias',f=>{f.versionDetail.result.resources.bindings[0].database_id=fresh;}],
 ['duplicate DB',f=>{f.versionDetail.result.resources.bindings.push({type:'d1',name:'DB',id:old});}],
 ['second D1',f=>{f.versionDetail.result.resources.bindings.push({type:'d1',name:'OTHER_DB',id:old});}],
 ['wrong version',f=>{f.versionDetail.result.id='33333333-3333-4333-8333-333333333333';}],
 ['provider errors',f=>{f.versionDetail.errors=[{code:9109}];}],
 ['missing bindings',f=>{delete f.versionDetail.result.resources.bindings;}]
])test('legacy recovery HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD');assert.equal(r.rollbackAuthorized,false);});
test('canonical recovery helper verifies both legacy version bindings and re-reads deployment identity before any deploy',()=>{const s=readFileSync(new URL('../recover-worker-promotion.sh',import.meta.url),'utf8');const a=s.indexOf('for version in "$old_version" "$candidate_version"'),b=s.indexOf('legacy-core-recovery-binding-review.mjs',a),c=s.indexOf('REFUSE_LATE_OWNERSHIP'),d=s.indexOf('versions deploy');assert.ok(a>=0&&a<b&&b<c&&c<d);assert.match(s,/REFUSE_LEGACY_DB_BINDING/);assert.match(s,/REFUSE_CROSS_MODE/);assert.match(s,/REFUSE_TRAFFIC_SHAPE/);});
