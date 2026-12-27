import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {listOffers,saveOffer,quoteOffer} from '../src/modules/billing/application/subscription-v2-offers.ts';
import {dispatchHoProductPlan} from '../src/transport/ho/product-plan-transport.ts';
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY); INSERT INTO access_users VALUES ('founder');");
 sql.exec(readFileSync('migrations/0249_subscription_v2_offers.sql','utf8'));
 const db={prepare(q){const stmt=sql.prepare(q);return {
  bind(...values){return {first:async()=>stmt.get(...values)}},
  all:async()=>({results:stmt.all()})
 }}};
 return {db,sql};
}
const p={purchasedSessions:24,validityMonths:3,priceVnd:1000,enabled:true,expectedVersion:0};
test('no implicit prices, preserve quotes and reject stale updates',async()=>{
 const {db,sql}=setup();
 const offers=await listOffers(db);
 assert.equal(offers.length,24);
 assert(offers.every(x=>!x.enabled&&x.priceVnd===null));
 await assert.rejects(quoteOffer(db,24,3,0));
 await saveOffer(db,'founder',p);
 const original=await quoteOffer(db,24,3,1);
 assert.equal(original.label,'24 buổi học trong 3 tháng');
 await assert.rejects(saveOffer(db,'founder',p));
 await saveOffer(db,'founder',{...p,priceVnd:2000,expectedVersion:1});
 await assert.rejects(quoteOffer(db,24,3,1));
 assert.equal((await quoteOffer(db,24,3,2)).priceVnd,2000);
 assert.equal(original.priceVnd,1000);
 await saveOffer(db,'founder',{...p,expectedVersion:2,enabled:false});
 await assert.rejects(quoteOffer(db,24,3,3));
 assert.equal((await listOffers(db)).filter(x=>x.version===3&&!x.enabled).length,1);
 assert.throws(()=>sql.exec('DELETE FROM subscription_v2_offers'));
 assert.throws(()=>sql.exec('UPDATE subscription_v2_offers SET enabled=1'));
 assert.equal(sql.prepare('SELECT count(*) AS n FROM subscription_v2_offers').get().n,3);
 sql.close();
});
test('do not accept cadence, client actor, negative or fractional prices',async()=>{
 const {db,sql}=setup();
 for(const patch of [{cadence:2},{actor:'spoof'},{priceVnd:0},{priceVnd:1.2},{priceVnd:-1},{validityMonths:2},{purchasedSessions:97}]){
  await assert.rejects(saveOffer(db,'founder',{...p,...patch}));
 }
 sql.close();
});
test('private staging path requires founder and billing authority',async()=>{
 const {db,sql}=setup();
 const calls=[];
 const access={authorizeSurfaceEntry:async()=>{},authorizeFounderHo:async()=>calls.push('founder'),authorize:async(_,key)=>calls.push(key)};
 const ctx={environment:'staging',actor:{actorType:'user',actorId:'founder'}};
 const principal={userId:'founder',externalProvider:'local_password'};
 const req={method:'PATCH',path:'ho/billing/product-plans/v2',body:p};
 const run=(c=ctx,a=access)=>dispatchHoProductPlan({DB:db},c,a,principal,req,true);
 await assert.rejects(run({...ctx,environment:'production'}));
 await assert.rejects(run(ctx,{...access,authorizeFounderHo:async()=>{throw Error('denied')}}));
 assert.equal((await run()).body.data.version,1);
 assert(calls.includes('founder')&&calls.includes('billing.manage'));
 sql.close();
});

test('Full Year requires an explicit offer per validity and preserves IAP quote amounts',async()=>{
 const {db,sql}=setup();
 try {
  await assert.rejects(quoteOffer(db,96,12,0));
  for(const [version,priceVnd] of [13728000,15600000,19728000].entries()){
   await saveOffer(db,'founder',{...p,purchasedSessions:96,validityMonths:12,priceVnd,expectedVersion:version});
   const quote=await quoteOffer(db,96,12,version+1);
   assert.equal(quote.priceVnd,priceVnd);
   assert.equal(quote.label,'96 buổi học trong 12 tháng');
   await assert.rejects(quoteOffer(db,96,9,version+1));
  }
  await assert.rejects(quoteOffer(db,96,12,1));
 } finally {sql.close()}
});
