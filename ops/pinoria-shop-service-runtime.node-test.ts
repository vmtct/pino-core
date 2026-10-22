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