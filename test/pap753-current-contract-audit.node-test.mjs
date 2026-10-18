import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import test from 'node:test';
const core=(name)=>readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
const promotion=core('modules/participation/application/first-attendance-promotion-service.ts');
const claim=core('modules/open-studio/application/open-studio-claim-settlement-service.ts');
const transport=core('transport/tos/day-of-learning-transport.ts');
test('baseline: first attendance is still tied to a required diary',()=>{
 assert.match(promotion,/diary:DiaryInput/);
 assert.match(promotion,/requireForDiary\(/);
 assert.match(promotion,/JOIN classroom_diaries d/);
});
test('baseline: Open Studio PRESENT is coupled to legacy Diary',()=>{
 assert.match(claim,/if\(!input\.diary\)settlementConflict\(\)/);
 assert.match(claim,/requireForDiary\(/);
});
test('baseline: transport still constructs legacy canonical diary on PRESENT',()=>{
 assert.match(transport,/canonicalDiaryInput\(body\.diary/);
 assert.match(transport,/settleWithDiary\(/);
});
test('safety fences: still use committed settlement and idempotent claim receipts',()=>{
 assert.match(claim,/planSettlement\(/);
 assert.match(claim,/consume\(this\.db,claim,at\)/);
 assert.match(claim,/receipt\(this\.db,scope,input,claimId/);
 assert.match(claim,/await this\.commit\(statements\)/);
});
test('safety fences: registration promotion relies on atomic writer',()=>{
 assert.match(promotion,/D1AtomicWriter/);
 assert.match(promotion,/replay<StoredResult>/);
});
