/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/require-await, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- local SQLite/D1 adapter and Node test harness */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PinoriaShopService } from '../src/modules/pinoria/application/pinoria-shop-service';

const input = { studentProfileId:'learner' as never, offerId:'offer', expectedOfferVersion:1, expectedPricePls:80, idempotencyKeyHash:'a'.repeat(64), requestFingerprint:'b'.repeat(64) };
const actor = { requestId:'request' as never, environment:'development' as const, actor:{actorType:'user' as const, actorId:'user' as never, subject:'test'} };
function forbiddenDb() { return {prepare(){throw new Error('UNAUTHORIZED_DB_ACCESS');}} as unknown as D1Database; }

test('shop denies missing trusted ACL without accessing database',async () => {
 const service=new PinoriaShopService(forbiddenDb());
 await assert.rejects(service.purchase(actor,input),/PINORIA_SHOP_PERMISSION_DENIED/);
});
test('shop denies support VIEW even when caller provides an allow callback',async () => {
 const service=new PinoriaShopService(forbiddenDb(), async()=>true);
 await assert.rejects(service.purchase({...actor,actor:{...actor.actor,support:{sessionId:'support' as never,mode:'VIEW',subjectUserId:'user' as never,subjectStaffMemberId:null}}},input),/PINORIA_SHOP_AUTH_REQUIRED/);
});
test('shop rejects unauthorized student before attempting database access',async () => {
 const service=new PinoriaShopService(forbiddenDb(),async()=>false);
 await assert.rejects(service.purchase(actor,input),/PINORIA_SHOP_PERMISSION_DENIED/);
});
test('purchase replays matching receipt without charging again',async () => {
 let writes=0;
 const receipt={id:'purchase1',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:'b'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return {bind(){return {first:async()=>receipt};}};throw new Error('UNEXPECTED_DB_QUERY');},batch(){writes++;return Promise.resolve([]);}} as unknown as D1Database;
 const service=new PinoriaShopService(db,async()=>true);
 const result=await service.purchase(actor,input);
 assert.equal(result.replayed,true);
 assert.equal(result.purchaseId,'purchase1');
 assert.equal(writes,0);
});
test('purchase fails conflicting replay without writing',async () => {
 const receipt={id:'purchase1',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:'c'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return {bind(){return {first:async()=>receipt};}};throw new Error('UNEXPECTED_DB_QUERY');}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),/PINORIA_SHOP_REPLAY_CONFLICT/);
});
test('successful purchase submits debit and audit together in one D1 batch',async () => {
 const submitted:{sql:string;args:unknown[]}[][]=[];
 const db={
   prepare(sql:string){return {bind(...args:unknown[]){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null,sql,args};}};},
   batch(statements:{sql:string;args:unknown[]}[]){submitted.push(statements);return Promise.resolve([{success:true},{success:true}]);},
 } as unknown as D1Database;
 const result=await new PinoriaShopService(db,async()=>true).purchase(actor,input);
 assert.equal(result.replayed,false);
 assert.equal(result.pricePls,80);
 assert.equal(submitted.length,1);
 assert.equal(submitted[0]?.length,2);
 assert.match(submitted[0]![0]!.sql,/INSERT INTO pinoria_shop_purchases/);
 assert.match(submitted[0]![1]!.sql,/INSERT INTO audit_events/);
 assert.equal(submitted[0]![0]!.args[4],80);
});
test('failed atomic batch propagates failure when no receipt settled',async () => {
 let batches=0;
 const failure=new Error('DB_BATCH_ABORTED');
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null};}};},batch(){batches++;return Promise.reject(failure);}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),(error:unknown)=>error===failure);
 assert.equal(batches,1);
});
test('concurrent same-key collision replays settled receipt after atomic batch rejection',async () => {
 let reads=0, batches=0;
 const settled={id:'purchase-race',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:'b'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:sql.includes('FROM pinoria_shop_purchases p JOIN')?(++reads===1?null:settled):null};}};},batch(){batches++;return Promise.reject(new Error('UNIQUE request_key_hash'));}} as unknown as D1Database;
 const result=await new PinoriaShopService(db,async()=>true).purchase(actor,input);
 assert.equal(result.replayed,true);
 assert.equal(result.purchaseId,'purchase-race');
 assert.equal(batches,1);
 assert.equal(reads,2);
});
test('concurrent key collision with different fingerprint fails closed with original cause',async () => {
 let reads=0;
 const settled={id:'purchase-other',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:'c'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const failure=new Error('UNIQUE request_key_hash');
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:sql.includes('FROM pinoria_shop_purchases p JOIN')?(++reads===1?null:settled):null};}};},batch(){return Promise.reject(failure);}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),(error:unknown)=>error instanceof Error && error.message==='PINORIA_SHOP_REPLAY_CONFLICT' && error.cause===failure);
 assert.equal(reads,2);
});
test('matching fingerprint cannot replay with altered confirmed price or version',async () => {
 const receipt={id:'original',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:'b'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return {bind(){return {first:async()=>receipt};}};throw new Error('UNEXPECTED_DB_QUERY');}} as unknown as D1Database;
 const service=new PinoriaShopService(db,async()=>true);
 await assert.rejects(service.purchase(actor,{...input,expectedPricePls:81}),/PINORIA_SHOP_REPLAY_CONFLICT/);
 await assert.rejects(service.purchase(actor,{...input,expectedOfferVersion:2}),/PINORIA_SHOP_REPLAY_CONFLICT/);
});
test('fresh purchase rejects stale offer version and price without submitting D1 writes',async () => {
 let batches=0;
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null};}};},batch(){batches++;return Promise.resolve([]);}} as unknown as D1Database;
 const service=new PinoriaShopService(db,async()=>true);
 await assert.rejects(service.purchase(actor,{...input,expectedPricePls:81}),/PINORIA_SHOP_STALE_OFFER/);
 await assert.rejects(service.purchase(actor,{...input,expectedOfferVersion:2}),/PINORIA_SHOP_STALE_OFFER/);
 assert.equal(batches,0);
});
test('replay is not transferable to a different actor even with same key and fingerprint',async () => {
 const receipt={id:'original',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'another-user',request_fingerprint:'b'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return {bind(){return {first:async()=>receipt};}};throw new Error('UNEXPECTED_DB_QUERY');}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),/PINORIA_SHOP_REPLAY_CONFLICT/);
});
test('invalid replay evidence and purchase expectations fail before DB access',async () => {
 const service=new PinoriaShopService(forbiddenDb(),async()=>true);
 await assert.rejects(service.purchase(actor,{...input,idempotencyKeyHash:'not-a-sha256'}),/PINORIA_SHOP_INVALID_REPLAY_EVIDENCE/);
 await assert.rejects(service.purchase(actor,{...input,requestFingerprint:'ABC'}),/PINORIA_SHOP_INVALID_REPLAY_EVIDENCE/);
 for (const expectedPricePls of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1]) {
  await assert.rejects(service.purchase(actor,{...input,expectedPricePls}),/PINORIA_SHOP_INVALID_EXPECTATION/);
 }
 for (const expectedOfferVersion of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1]) {
  await assert.rejects(service.purchase(actor,{...input,expectedOfferVersion}),/PINORIA_SHOP_INVALID_EXPECTATION/);
 }
});
test('racing replay cannot transfer another buyer receipt after batch collision',async () => {
 let reads=0;
 const settled={id:'other-purchase',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'different-user',request_fingerprint:'b'.repeat(64),purchased_at:'2026-10-22T00:00:00.000Z'};
 const failure=new Error('UNIQUE request_key_hash');
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:sql.includes('FROM pinoria_shop_purchases p JOIN')?(++reads===1?null:settled):null};}};},batch(){return Promise.reject(failure);}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),(error:unknown)=>error instanceof Error && error.message==='PINORIA_SHOP_REPLAY_CONFLICT' && error.cause===failure);
 assert.equal(reads,2);
});test('support ACT impersonation cannot spend learner PLS',async()=>{
 const service=new PinoriaShopService(forbiddenDb(),async()=>true);
 await assert.rejects(service.purchase({...actor,actor:{...actor.actor,support:{sessionId:'support' as never,mode:'ACT',subjectUserId:'user' as never,subjectStaffMemberId:null}}},input),/PINORIA_SHOP_AUTH_REQUIRED/);
});test('unconfirmed D1 batch result never reports purchase success',async()=>{
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null};}};},batch(){return Promise.resolve([{success:true},{success:false}]);}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),/PINORIA_SHOP_BATCH_UNCONFIRMED/);
});
test('short successful D1 batch response is unconfirmed, not a completed purchase',async()=>{
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null};}};},batch(){return Promise.resolve([{success:true}]);}} as unknown as D1Database;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,input),/PINORIA_SHOP_BATCH_UNCONFIRMED/);
});test('successful purchase batch binds the same canonical receipt to audit payload',async()=>{
 const submitted:{sql:string;args:unknown[]}[][]=[];
 const db={prepare(sql:string){return {bind(...args:unknown[]){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'variant1',price_pls:80,version:1}:null,sql,args};}};},batch(statements:{sql:string;args:unknown[]}[]){submitted.push(statements);return Promise.resolve([{success:true},{success:true}]);}} as unknown as D1Database;
 const result=await new PinoriaShopService(db,async()=>true).purchase(actor,input);
 const [receipt,audit]=submitted[0]!;
 assert.equal(receipt!.args[0],result.purchaseId);
 assert.equal(receipt!.args[1],input.studentProfileId);
 assert.equal(receipt!.args[2],input.offerId);
 assert.equal(receipt!.args[8],actor.actor.actorId);
 assert.equal(audit!.args[6],'student_profile');
 assert.equal(audit!.args[7],input.studentProfileId);
 const payload=JSON.parse(audit!.args[10] as string);
 assert.equal(payload.purchaseId,result.purchaseId);
 assert.equal(payload.offerId,input.offerId);
 assert.equal(payload.pricePls,input.expectedPricePls);
});
test('shop with equip refuses to charge when wardrobe preparation rejects before batch',async()=>{
 let batchCount=0;
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:'v1',price_pls:80,version:1}:null};}};},batch(){batchCount++;return Promise.resolve([]);}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,null])) as never;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase(actor,{...input,equip:{expectedVersion:0,slots}}));
 assert.equal(batchCount,0);
});
test('matching equip purchase replay does not execute Ward preparation or a second debit',async()=>{
 let writes=0;
 const receipt={id:'purchase1',student_profile_id:'learner',offer_id:'offer',variant_id:'variant1',price_pls:80,offer_version:1,actor_user_id:'user',request_fingerprint:input.requestFingerprint,purchased_at:'2026-10-22T00:00:00.000Z'};
 const db={prepare(sql:string){if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return {bind(){return {first:async()=>receipt};}};throw new Error('UNEXPECTED_WARD_QUERY');},batch(){writes++;return Promise.resolve([]);}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,slot==='FACE'?'variant1':null])) as never;
 const result=await new PinoriaShopService(db,async()=>true).purchase(actor,{...input,equip:{expectedVersion:1,slots}});
 assert.equal(result.replayed,true);
 assert.equal(result.purchaseId,'purchase1');
 assert.equal(writes,0);
});
test('shop service composes purchase and canonical Ward equip in one ordered D1 batch',async()=>{
 const variant='019a0000-0000-7000-8000-000000000001'; const character='019a0000-0000-7000-8000-000000000002'; const user='019a0000-0000-7000-8000-000000000003';
 const equipActor={...actor,actor:{...actor.actor,actorId:user as never}};
 const calls:{sql:string;args:unknown[]}[][]=[];
 const db={prepare(sql:string){return {bind(...args:unknown[]){return {sql,args,first:async()=>{
  if(sql.includes('FROM pinoria_shop_purchases p JOIN'))return null;
  if(sql.includes('FROM pinoria_shop_offers'))return {variant_id:variant,price_pls:80,version:1};
  if(sql.includes('FROM student_profile_identity_view'))return {id:'learner'};
  if(sql.includes('FROM pinoria_characters'))return {id:character,pinoria_self_id:null};
  if(sql.includes('FROM pinoria_character_loadouts'))return null;
  if(sql.includes('FROM pinoria_wearable_variants'))return {id:variant,slot:'FACE',rarity:'COMMON',variant_status:'ACTIVE',wearable_status:'ACTIVE',variant_metadata_json:'{}'};
  throw new Error('UNEXPECTED_PREPARE_READ '+sql);
 }};}};},batch(stmts:{sql:string;args:unknown[]}[]){calls.push(stmts);return Promise.resolve(stmts.map(()=>({success:true})));}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,slot==='FACE'?variant:null])) as never;
 const result=await new PinoriaShopService(db,async()=>true).purchase(equipActor,{...input,equip:{expectedVersion:0,slots}});
 assert.equal(result.replayed,false);
 assert.equal(calls.length,1);
 const commands=calls[0]!.map(stmt=>stmt.sql);
 assert.match(commands[0]!,/INSERT INTO pinoria_shop_purchases/);
 assert.match(commands[1]!,/INSERT INTO pinoria_character_loadouts/);
 assert.match(commands[2]!,/INSERT INTO pinoria_shop_equip_guards/);
 assert.ok(commands.some(sql=>sql.includes('pinoria_character_loadout_slots')));
 assert.ok(commands.some(sql=>sql.includes('pinoria_house_projection_stream')));
 assert.ok(commands.filter(sql=>sql.includes('INSERT INTO audit_events')).length>=1);
 assert.equal(calls[0]![2]!.args[0],result.purchaseId);
 assert.equal(calls[0]![2]!.args[3],input.idempotencyKeyHash);
});
test('shop equip rejects loadout missing purchased variant before any settlement batch',async()=>{
 let writes=0;
 const variant='019a0000-0000-7000-8000-000000000001';
 const user='019a0000-0000-7000-8000-000000000003';
 const db={prepare(sql:string){return {bind(){return {first:async()=>sql.includes('FROM pinoria_shop_offers')?{variant_id:variant,price_pls:80,version:1}:null};}};},batch(){writes++;return Promise.resolve([]);}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,null])) as never;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase({...actor,actor:{...actor.actor,actorId:user as never}},{...input,equip:{expectedVersion:0,slots}}));
 assert.equal(writes,0);
});
test('shop equip rejects catalog slot mismatch before any purchase batch',async()=>{
 let writes=0;
 const variant='019a0000-0000-7000-8000-000000000001';
 const user='019a0000-0000-7000-8000-000000000003';
 const character='019a0000-0000-7000-8000-000000000002';
 const db={prepare(sql:string){return {bind(){return {first:async()=>{
  if(sql.includes('FROM pinoria_shop_offers'))return {variant_id:variant,price_pls:80,version:1};
  if(sql.includes('FROM student_profile_identity_view'))return {id:'learner'};
  if(sql.includes('FROM pinoria_characters'))return {id:character,pinoria_self_id:null};
  if(sql.includes('FROM pinoria_character_loadouts'))return null;
  if(sql.includes('FROM pinoria_wearable_variants'))return {id:variant,slot:'OUTFIT',rarity:'COMMON',variant_status:'ACTIVE',wearable_status:'ACTIVE',variant_metadata_json:'{}'};
  return null;
 }};}};},batch(){writes++;return Promise.resolve([]);}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,slot==='FACE'?variant:null])) as never;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase({...actor,actor:{...actor.actor,actorId:user as never}},{...input,equip:{expectedVersion:0,slots}}));
 assert.equal(writes,0);
});
test('failed equip atomic D1 batch cannot report a settled shop purchase',async()=>{
 const variant='019a0000-0000-7000-8000-000000000001';
 const user='019a0000-0000-7000-8000-000000000003';
 const character='019a0000-0000-7000-8000-000000000002';
 let batches=0;
 const db={prepare(sql:string){return {bind(){return {first:async()=>{
  if(sql.includes('FROM pinoria_shop_offers'))return {variant_id:variant,price_pls:80,version:1};
  if(sql.includes('FROM student_profile_identity_view'))return {id:'learner'};
  if(sql.includes('FROM pinoria_characters'))return {id:character,pinoria_self_id:null};
  if(sql.includes('FROM pinoria_character_loadouts'))return null;
  if(sql.includes('FROM pinoria_wearable_variants'))return {id:variant,slot:'FACE',rarity:'COMMON',variant_status:'ACTIVE',wearable_status:'ACTIVE',variant_metadata_json:'{}'};
  return null;
 }};}};},batch(){batches++;return Promise.reject(new Error('PINORIA_SHOP_EQUIP_STALE'));}} as unknown as D1Database;
 const slots=Object.fromEntries(['HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK'].map(slot=>[slot,slot==='FACE'?variant:null])) as never;
 await assert.rejects(new PinoriaShopService(db,async()=>true).purchase({...actor,actor:{...actor.actor,actorId:user as never}},{...input,equip:{expectedVersion:0,slots}}),/PINORIA_SHOP_EQUIP_STALE/);
 assert.equal(batches,1);
});