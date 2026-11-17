import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const sql = readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql', import.meta.url), 'utf8');
test('explicit versioned offer price and lifecycle', () => {
 assert.match(sql,/price_pls INTEGER NOT NULL CHECK\(price_pls > 0/);
 assert.match(sql,/UNIQUE\(variant_id,version\)/);
 assert.match(sql,/WHERE status='ACTIVE'/);
});
test('immutable debit receipt identity and race-safe balance guard', () => {
 assert.match(sql,/request_key_hash TEXT NOT NULL UNIQUE/);
 assert.match(sql,/UNIQUE\(student_profile_id,variant_id\)/);
 assert.match(sql,/CREATE TRIGGER pinoria_shop_purchase_balance BEFORE INSERT/);
 assert.match(sql,/PINORIA_SHOP_INSUFFICIENT_PLS/);
 assert.match(sql,/command_scope='pinoria\.pls\.toppi_practice\.v1'/);
});test('offers cannot be repriced or deleted, receipts cannot be mutated',()=>{
 assert.match(sql,/CREATE TRIGGER pinoria_shop_offer_no_reprice BEFORE UPDATE/);
 assert.match(sql,/NEW\.price_pls<>OLD\.price_pls/);
 assert.match(sql,/CREATE TRIGGER pinoria_shop_purchase_no_update BEFORE UPDATE/);
 assert.match(sql,/CREATE TRIGGER pinoria_shop_purchase_no_delete BEFORE DELETE/);
});test('trigger definitions are separated from schema comments',()=>{
 assert.doesNotMatch(sql,/END;--/);
 assert.match(sql,/PINORIA_SHOP_INSUFFICIENT_PLS'\); END;\s+-- Offers and receipts/);
});test('purchase rejects checked-out and existing or revoked ownership',()=>{
 assert.match(sql,/CREATE TRIGGER pinoria_shop_purchase_ownership_guard BEFORE INSERT/);
 assert.match(sql,/v\.checked_out_at IS NULL/);
 assert.match(sql,/pinoria_student_wearable_variants o/);
 assert.match(sql,/pinoria_manual_wearable_variant_grants g/);
 assert.match(sql,/pinoria_wearable_variant_revocations r/);
});
test('PLS balance projection subtracts settled purchases and unreversed Wish debits through the canonical view', () => {
 const source = readFileSync(new URL('../src/modules/pinoria/application/pinoria-pls-ledger-service.ts', import.meta.url), 'utf8');
 const migration = readFileSync(new URL('../migrations/0189_pinoria_pls_wish_atomic_economy.sql', import.meta.url), 'utf8');
 const view = migration.match(/CREATE VIEW pinoria_pls_balances AS[\s\S]*?FROM student_profiles s;/)?.[0];
 assert.ok(view);
 assert.match(source,/SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=\?\s+\x60\)\.bind\(studentProfileId\)/);
 assert.match(view,/cr\.command_scope='pinoria\.pls\.toppi_practice\.v1' AND cr\.subject_id=s\.id/);
 assert.match(view,/- COALESCE\(\(SELECT SUM\(p\.price_pls\) FROM pinoria_shop_purchases p WHERE p\.student_profile_id=s\.id\),0\)/);
 assert.match(view,/- COALESCE\(\(SELECT SUM\(d\.unit_cost\*d\.draw_count\) FROM pinoria_wish_pls_debits d\s+WHERE d\.student_profile_id=s\.id AND NOT EXISTS\(SELECT 1 FROM pinoria_wish_pls_refunds r WHERE r\.debit_id=d\.id\)\),0\)/);
 assert.match(migration,/CREATE TRIGGER pinoria_shop_purchase_balance BEFORE INSERT ON pinoria_shop_purchases\s+WHEN NEW\.price_pls > COALESCE\(\(SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=NEW\.student_profile_id\),0\)/);
});
test('canonical grant provenance requires dedicated shop ownership path', () => {
 const legacy = readFileSync(new URL('../migrations/0062_pinoria_wardrobe_loadout.sql',import.meta.url),'utf8');
 assert.match(legacy,/acquisition_provenance TEXT NOT NULL CHECK\(acquisition_provenance IN \('MVP_SEED','STAFF_GRANT'\)\)/);
 assert.doesNotMatch(legacy,/acquisition_provenance IN \([^)]*SHOP_PURCHASE/);
});test('shop purchase is a canonical ownership source in Ward reads', () => {
 const wardrobe = readFileSync(new URL('../src/modules/pinoria/application/pinoria-wardrobe-service.ts',import.meta.url),'utf8');
 assert.match(wardrobe,/SHOP_PURCHASE' acquisition_provenance,id source_reference,purchased_at acquired_at FROM pinoria_shop_purchases/);
 assert.match(wardrobe,/UNION SELECT p.variant_id FROM pinoria_shop_purchases p/);
 assert.match(wardrobe,/EXISTS\(SELECT 1 FROM pinoria_shop_purchases p WHERE p.student_profile_id=\? AND p.variant_id=v.id\)/);
});test('Ward session validates purchased item ownership', () => {
 const source = readFileSync(new URL('../src/modules/pinoria/application/pinoria-ward-session-service.ts',import.meta.url),'utf8');
 assert.match(source,/EXISTS\(SELECT 1 FROM pinoria_shop_purchases p WHERE p.student_profile_id=\? AND p.variant_id=v.id\)/);
});test('Founder catalog owner counts include purchased variants', () => {
 const source=readFileSync(new URL('../src/modules/pinoria/application/founder-pinoria-ward-catalog-service.ts',import.meta.url),'utf8');
 assert.equal(source.split('UNION ALL SELECT student_profile_id,variant_id FROM pinoria_shop_purchases').length-1,2);
});test('onboarding does not duplicate already purchased ownership', () => {
 const source=readFileSync(new URL('../src/modules/pinoria/application/pinoria-onboarding-service.ts',import.meta.url),'utf8');
 assert.match(source,/NOT EXISTS\(SELECT 1 FROM pinoria_shop_purchases p WHERE p.student_profile_id=\? AND p.variant_id=\?\)/);
});test('shop read projection excludes unavailable and owned variants without exposing payment mutation', () => {
 const source = readFileSync(new URL('../src/modules/pinoria/application/pinoria-shop-service.ts',import.meta.url),'utf8');
 assert.match(source,/async activeOffers\(/);
 assert.match(source,/pinoria_shop_offers o/);
 assert.match(source,/pinoria_shop_purchases x/);
 assert.match(source,/pinoria_wearable_variant_revocations x/);
 assert.match(source,/async purchase\(/);
});test('purchase command fails closed without trusted student-scoped ACL', () => {
 const source = readFileSync(new URL('../src/modules/pinoria/application/pinoria-shop-service.ts',import.meta.url),'utf8');
 assert.match(source,/if \(!this.authorizePurchase \|\| !\(await this.authorizePurchase\(context, input.studentProfileId\)\)\)/);
 assert.match(source,/new D1AtomicWriter\(this.db\).commit/);
 assert.match(source,/new AuditRepository\(this.db\).prepareAppend\(audit\)/);
});test('support VIEW mode is never permitted to purchase PLS', () => {
 const source=readFileSync(new URL('../src/modules/pinoria/application/pinoria-shop-service.ts',import.meta.url),'utf8');
 assert.match(source,/context.actor.support !== undefined/);
});test('purchase checks client-confirmed version and price before charging', () => {
 const source=readFileSync(new URL('../src/modules/pinoria/application/pinoria-shop-service.ts',import.meta.url),'utf8');
 assert.match(source,/expectedOfferVersion: number/);
 assert.match(source,/expectedPricePls: number/);
 assert.match(source,/offer.version !== input.expectedOfferVersion \|\| offer.price_pls !== input.expectedPricePls/);
 assert.match(source,/PINORIA_SHOP_STALE_OFFER/);
});test('purchase replay validates settled offer price and version',()=>{
 const source=readFileSync(new URL('../src/modules/pinoria/application/pinoria-shop-service.ts',import.meta.url),'utf8');
 assert.equal(source.split('offer_version !== input.expectedOfferVersion || ').length-1,2);
 assert.equal(source.split('price_pls !== input.expectedPricePls)').length-1,3);
});test('TOS Shop routes use independent permission and learner-scoped purchase ACL',()=>{
 const source=readFileSync(new URL('../src/transport/tos/tos-transport.ts',import.meta.url),'utf8');
 assert.match(source,/method==="GET"&&path==="pinoria\/shop\/offers"/);
 assert.match(source,/access\.authorize\(principal,"pinoria\.shop\.view",\{centerId\}\)/);
 assert.match(source,/method==="POST"&&path==="pinoria\/shop\/purchases"/);
 assert.equal(source.split('access.authorize(principal,"pinoria.shop.purchase",{centerId})').length-1,2);
 assert.match(source,/if\(learnerId!==studentProfileId\)return false/);
 assert.match(source,/requirePinoriaLearnerCenterContext\(env\.DB,learnerId,centerId,true\)/);
 assert.match(source,/const evidence=await commandReplayEvidence\(\{method,path,idempotencyKey:request\.idempotencyKey,body\}\)/);
});test('shop permissions are scoped and never implicitly granted to staff roles',()=>{
 const registry=readFileSync(new URL('../src/modules/access-control/domain/permission-registry.ts',import.meta.url),'utf8');
 assert.match(registry,/permission\("pinoria.shop.view"[^\n]*"read", "TOS", CENTER_SCOPES\)/);
 assert.match(registry,/permission\("pinoria.shop.purchase"[^\n]*"mutation", "TOS", CENTER_SCOPES\)/);
 const sync=readFileSync(new URL('../src/modules/access-control/application/permission-registry-sync.ts',import.meta.url),'utf8');
 assert.match(sync,/Runtime request paths must not call this function/);
 assert.match(sync,/INSERT INTO access_permissions/);
 assert.doesNotMatch(sync,/INSERT INTO access_role_permissions/);
});