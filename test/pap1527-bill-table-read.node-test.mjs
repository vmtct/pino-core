// PAP-1527 / PAP-1362: execute production SQL against real SQLite, no mocked totals.
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BillTableReadService,billTablePage,matchBillLinkedRecord} from '../src/modules/billing/application/bill-table-read-service.ts';
import {dispatchBillingTransport} from '../src/transport/bo/billing-transport.ts';

const id=n=>`019a0000-0000-7000-8000-${String(n).padStart(12,'0')}`;
const center=id(1),other=id(2),payer=id(3),student=id(4),stamp='2026-11-01T01:00:00.000Z';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 CREATE TABLE bill_drafts(id TEXT PRIMARY KEY,center_id TEXT,payer_parent_user_id TEXT,status TEXT,
 issued_bill_id TEXT,created_at TEXT,updated_at TEXT,version INTEGER,currency TEXT,bill_discount_minor INTEGER);
 CREATE INDEX idx_bill_drafts_center_status ON bill_drafts(center_id,status,updated_at,id);
 CREATE TABLE bill_draft_items(bill_draft_id TEXT,student_profile_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER);
 CREATE INDEX draft_items ON bill_draft_items(bill_draft_id);
 CREATE TABLE bills(id TEXT PRIMARY KEY,payer_parent_user_id TEXT,version INTEGER,updated_at TEXT,voided_at TEXT,bill_discount_minor INTEGER);
 CREATE TABLE bill_items(bill_id TEXT,student_profile_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER);
 CREATE INDEX issued_items ON bill_items(bill_id);
 CREATE TABLE payment_transactions(bill_id TEXT,version INTEGER,updated_at TEXT,status TEXT,voided_at TEXT,transaction_kind TEXT,amount_minor INTEGER,occurred_at TEXT);
 CREATE INDEX transactions ON payment_transactions(bill_id);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE parent_user_identity_view(id TEXT,person_id TEXT,display_name TEXT,status TEXT);
 CREATE TABLE student_profile_identity_view(id TEXT,person_id TEXT,display_name TEXT,status TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE guardian_relationships(student_id TEXT,parent_user_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);
 CREATE TABLE bill_issue_authorizations(draft_id TEXT,bill_id TEXT,center_id TEXT);
 CREATE TABLE specialty_bill_items(bill_id TEXT);
 CREATE TABLE open_studio_walkin_bill_items(bill_id TEXT);
 `);
 let reads=0;
 const db={prepare(query){return {bind(...args){return {
  async all(){reads++;return {results:sql.prepare(query).all(...args)};},
 };}};}};
 const service=new BillTableReadService(db,()=>new Date('2026-11-20T00:00:00.000Z'));
 const draft=(n=10,c=center,discount=0)=>{sql.prepare('INSERT INTO bill_drafts VALUES(?,?,?,\'DRAFT\',NULL,?,?,1,\'VND\',?)').run(id(n),c,payer,stamp,stamp,discount);return id(n);};
 const line=(d,s=student,price=1000,discount=0)=>sql.prepare('INSERT INTO bill_draft_items VALUES(?,?,1,?,?)').run(d,s,price,discount);
 const issue=d=>{
  const b=id(Number(d.slice(-12))+1000);
  sql.prepare('INSERT INTO bills VALUES(?,?,1,?,NULL,0)').run(b,payer,'2026-11-03T01:00:00.000Z');
  sql.prepare('INSERT INTO bill_items SELECT ?,student_profile_id,quantity,unit_price_minor,discount_amount_minor FROM bill_draft_items WHERE bill_draft_id=?').run(b,d);
  sql.prepare("UPDATE bill_drafts SET status='ISSUED',issued_bill_id=?,version=2,updated_at=? WHERE id=?").run(b,'2026-11-03T01:00:00.000Z',d);return b;
 };
 const trx=(b,kind,amount,date,status='CONFIRMED',version=1)=>sql.prepare('INSERT INTO payment_transactions VALUES(?,?,?, ?,?,?,?,?)')
  .run(b,version,'2026-11-05T01:00:00.000Z',status,status==='VOID'?stamp:null,kind,amount,date);
 return {sql,db,service,draft,line,issue,trx,reads:()=>reads,page:()=>service.page(center,{limit:50,after:null})};
}

test('0/1/N lines, distinct students, discounts, names/code never invented, one SQL read',async()=>{
 const f=fixture(),empty=f.draft(),single=f.draft(11),many=f.draft(12,center,50);
 f.line(single);f.line(many);f.line(many,student,2000,100);f.line(many,id(5));
 const page=await f.page();assert.equal(f.reads(),1);
 assert.equal(page.items.find(x=>x.draftId===empty).subscriptionLineCount,0);
 assert.equal(page.items.find(x=>x.draftId===single).distinctStudentCount,1);
 const row=page.items[0];assert.equal(row.subscriptionLineCount,3);assert.equal(row.distinctStudentCount,2);
 assert.equal(row.netAmountMinor,3850);assert.equal(row.collectedAmountMinor,0);assert.equal(row.balanceMinor,3850);
 assert.deepEqual(row.payerDisplay,{state:'REDACTED',label:null});assert.equal(row.billCode,null);
 assert.ok(row.students.every(s=>s.display.state==='REDACTED'&&s.display.label===null));
 assert.equal(row.status,'DRAFT');assert.equal(row.financialSource,'DRAFT_SNAPSHOT');
});
test('issued OPEN/PARTIALLY_PAID/PAID, refunds, payment void and original creation',async()=>{
 const f=fixture(),d=f.draft();f.line(d);const b=f.issue(d);
 assert.equal((await f.page()).items[0].status,'OPEN');
 f.trx(b,'PAYMENT',300,'2026-11-02T01:00:00.000Z');
 let row=(await f.page()).items[0];assert.equal(row.status,'PARTIALLY_PAID');
 f.trx(b,'PAYMENT',700,'2026-11-03T09:00:00+07:00');
 row=(await f.page()).items[0];assert.equal(row.status,'PAID');assert.equal(row.collectedAmountMinor,1000);
 f.trx(b,'REFUND',200,'2026-11-05T03:00:00.000Z');
 f.trx(b,'PAYMENT',100,'2026-11-06T01:00:00.000Z','VOID',2);
 row=(await f.page()).items[0];assert.equal(row.collectedAmountMinor,800);assert.equal(row.balanceMinor,200);
 assert.equal(row.latestConfirmedPaymentAt,'2026-11-03T02:00:00.000Z');
 assert.equal(row.createdAt,stamp);assert.equal(row.creationSource,'BILL_DRAFT');
 assert.equal(row.freshness.transactionCount,4);assert.equal(row.freshness.transactionVersionSum,5);
 // Reversing the later payment removes it from latest-payment semantics.
 f.sql.exec("UPDATE payment_transactions SET status='VOID',voided_at='2026-11-05',version=2 WHERE amount_minor=700");
 row=(await f.page()).items[0];assert.equal(row.collectedAmountMinor,100);
 assert.equal(row.latestConfirmedPaymentAt,'2026-11-02T01:00:00.000Z');
});
test('unpaid VOID, null latest date and no legacy/Specialty fallback',async()=>{
 const f=fixture(),d=f.draft();f.line(d);const b=f.issue(d);
 f.sql.prepare('UPDATE bills SET voided_at=?,version=2 WHERE id=?').run(stamp,b);
 f.sql.prepare('INSERT INTO bills VALUES(?,?,1,?,NULL,0)').run(id(500),payer,stamp);
 const row=(await f.page()).items[0];assert.equal(row.status,'VOID');assert.equal(row.latestConfirmedPaymentAt,null);
 assert.equal((await f.page()).items.length,1);
 f.sql.prepare('INSERT INTO specialty_bill_items VALUES(?)').run(b);
 await assert.rejects(f.page(),{code:'BILLING_FINANCIAL_CONFLICT'});
});
test('Center fence, keyset paging, limits and duplicates',async()=>{
 const f=fixture();f.draft(10);f.draft(11);f.draft(12,other);
 const first=await f.service.page(center,{limit:1,after:null});assert.equal(first.hasMore,true);assert.equal(first.nextCursor,`DRAFT~${stamp}~${id(11)}`);
 const next=await f.service.page(center,{limit:1,after:first.nextCursor});assert.equal(next.items[0].draftId,id(10));assert.equal(next.hasMore,false);
 assert.equal((await f.service.page(other,{limit:50,after:null})).items.length,1);
 for(const q of ['limit=0','limit=101','limit=1.5','limit=1&limit=2','other=1','after=nope'])assert.throws(()=>billTablePage('billing?'+q));
 await assert.rejects(f.service.page(center,{limit:101,after:null}));
 assert.deepEqual(billTablePage('billing?limit=1&after='+encodeURIComponent(`DRAFT~${stamp}~${id(10)}`)),{limit:1,after:`DRAFT~${stamp}~${id(10)}`});
});
test('invalid Draft is unavailable; inconsistent issued snapshot fails closed',async()=>{
 const f=fixture(),d=f.draft(10,center,100);
 assert.equal((await f.page()).items[0].financialState,'UNAVAILABLE');
 assert.equal((await f.page()).items[0].netAmountMinor,null);
 f.line(d);const b=f.issue(d);
 f.trx(b,'REFUND',1,stamp);await assert.rejects(f.page(),{code:'BILLING_FINANCIAL_CONFLICT'});
 f.sql.exec('DELETE FROM payment_transactions');
 f.trx(b,'PAYMENT',1,'invalid-date');await assert.rejects(f.page(),{code:'BILLING_FINANCIAL_CONFLICT'});
 f.sql.exec('DELETE FROM payment_transactions');
 f.sql.prepare('UPDATE bills SET payer_parent_user_id=? WHERE id=?').run(id(999),b);
 await assert.rejects(f.page(),{code:'BILLING_FINANCIAL_CONFLICT'});
});
test('student IDs bounded with full distinct count and explicit truncation',async()=>{
 const f=fixture(),d=f.draft();for(let n=100;n<205;n++)f.line(d,id(n));
 const row=(await f.page()).items[0];assert.equal(row.distinctStudentCount,105);assert.equal(row.students.length,100);assert.equal(row.studentsTruncated,true);
});
test('BO rechecks surface and exact Center grant before reading, including Founder-labelled caller',async()=>{
 for(const permission of ['surface','billing.view']){
  const f=fixture(),calls=[];
  const access={authorizeSurfaceEntry:async(...args)=>{calls.push(args);if(permission==='surface')throw Error('denied');},
   authorize:async(...args)=>{calls.push(args);throw Error('denied');}};
  await assert.rejects(dispatchBillingTransport({DB:f.db},{},access,{userId:id(8)},
   {method:'GET',path:'billing/bill-table/center/'+center}),/denied/);
  assert.equal(f.reads(),0);
  if(permission==='billing.view')assert.deepEqual(calls[1].slice(1),['billing.view',{centerId:center}]);
 }
 const f=fixture();f.draft();const calls=[];
 const access={authorizeSurfaceEntry:async(...args)=>calls.push(args),authorize:async(...args)=>calls.push(args)};
 const result=await dispatchBillingTransport({DB:f.db},{},access,{userId:id(8)},
  {method:'GET',path:'billing/bill-table/center/'+center+'?limit=1'});
 assert.equal(result.status,200);assert.equal(f.reads(),1);
 await assert.rejects(dispatchBillingTransport({DB:f.db},{},access,{userId:id(8)},
  {method:'GET',path:'billing/bill-table/center/'+center,resource:{centerId:other}}),{code:'PLATFORM_INVALID_INPUT'});
});

test('linked names within existing authorized Bill scope, no extra identity grant or unlinked contact',async()=>{
 const f=fixture(),d=f.draft();
 f.line(d);f.line(d,id(5));f.line(d,id(6));f.line(d,id(7));
 f.sql.prepare("INSERT INTO centers VALUES(?, 'active')").run(center);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,?,'ACTIVE')").run(payer,id(20),'Synthetic payer');
 for(const [s,label] of [[student,'Synthetic linked student'],[id(5),'Synthetic wrong guardian'],[id(6),'Synthetic other Center'],[id(7),'Synthetic expired relationship']]){
  f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(s,id(30+Number(s.slice(-2))),label);
  f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(s,s===id(6)?other:center);
  f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,?)").run(s,s===id(5)?id(99):payer,'2026-01-01T00:00:00.000Z',s===id(7)?'2026-11-10T00:00:00.000Z':null);
 }
 const assertLinked=row=>{
  assert.deepEqual(row.payerDisplay,{state:'AVAILABLE',label:'Synthetic payer'});
  assert.deepEqual(row.students.find(s=>s.studentProfileId===student).display,{state:'AVAILABLE',label:'Synthetic linked student'});
  assert.ok(row.students.filter(s=>s.studentProfileId!==student).every(s=>s.display.state==='REDACTED'&&s.display.label===null));
 };
 const read=(await f.page()).items[0];assertLinked(read);assert.equal(f.reads(),1);
 assert.ok(!JSON.stringify(read).includes('Synthetic wrong guardian'));
 assert.ok(!JSON.stringify(read).includes('Synthetic other Center'));
 const calls=[];
 const access={authorizeSurfaceEntry:async(...args)=>calls.push(args),authorize:async(...args)=>calls.push(args)};
 const result=await dispatchBillingTransport({DB:f.db},{},access,{userId:id(8)},{method:'GET',path:'billing/bill-table/center/'+center});
 assertLinked(result.body.data.items[0]);
 assert.equal(calls.length,2);assert.deepEqual(calls[1].slice(1),['billing.view',{centerId:center}]);
 const issued=f.issue(d);
 const denied=(await f.page()).items[0];assert.equal(denied.payerDisplay.state,'REDACTED');
 assert.ok(denied.students.every(s=>s.display.state==='REDACTED'));
 f.sql.prepare('INSERT INTO bill_issue_authorizations VALUES(?,?,?)').run(d,issued,other);
 assert.equal((await f.page()).items[0].payerDisplay.state,'REDACTED');
 f.sql.prepare('UPDATE bill_issue_authorizations SET center_id=? WHERE draft_id=?').run(center,d);
 assertLinked((await f.page()).items[0]);
 f.sql.prepare('UPDATE guardian_relationships SET status=? WHERE student_id=?').run('ENDED',student);
 assert.equal((await f.page()).items[0].payerDisplay.state,'REDACTED');
});
test('ambiguous canonical student identity, inactive Center or inactive payer never discloses a label',async()=>{
 const f=fixture(),d=f.draft();f.line(d);
 f.sql.prepare("INSERT INTO centers VALUES(?,'active')").run(center);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,?,'ACTIVE')").run(payer,id(20),'Synthetic payer');
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(student,id(21),'Synthetic student');
 f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)").run(student,payer,'2026-01-01T00:00:00.000Z');
 assert.equal((await f.page()).items[0].students[0].display.state,'AVAILABLE');
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(student,id(22),'Ambiguous synthetic name');
 assert.equal((await f.page()).items[0].students[0].display.state,'REDACTED');
 f.sql.prepare('DELETE FROM student_profile_identity_view WHERE person_id=?').run(id(22));
 f.sql.prepare('UPDATE centers SET status=?').run('inactive');
 assert.equal((await f.page()).items[0].payerDisplay.state,'REDACTED');
 f.sql.prepare('UPDATE centers SET status=?').run('active');
 f.sql.prepare('UPDATE parent_user_identity_view SET status=?').run('INACTIVE');
 assert.equal((await f.page()).items[0].students[0].display.state,'REDACTED');
});

test('internal exact linked record uses one scoped statement; no list scan or foreign record',async()=>{
 const f=fixture(),d=f.draft(),wrong=f.draft(11,other),unrelated=f.draft(12);f.line(d);f.line(wrong);f.line(unrelated);
 f.sql.prepare("INSERT INTO centers VALUES(?, 'active')").run(center);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,?,'ACTIVE')").run(payer,id(20),'Synthetic payer');
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(student,id(21),'Synthetic student');
 f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)").run(student,payer,'2026-01-01T00:00:00.000Z');
 const before=f.reads(),draft=await f.service.linkedRecord(center,{kind:'draft',id:d});
 assert.equal(f.reads(),before+1);assert.equal(draft.draftId,d);assert.equal(draft.billId,null);assert.equal(draft.draftVersion,1);
 assert.deepEqual(draft.payerDisplay,{state:'AVAILABLE',label:'Synthetic payer'});
 assert.deepEqual(draft.students,[{studentProfileId:student,display:{state:'AVAILABLE',label:'Synthetic student'}}]);
 assert.equal(Object.hasOwn(draft,'netAmountMinor'),false);
 assert.equal(await f.service.linkedRecord(center,{kind:'draft',id:wrong}),null);
 assert.equal(await f.service.linkedRecord(other,{kind:'draft',id:d}),null);
 assert.equal(await f.service.linkedRecord(center,{kind:'draft',id:id(999)}),null);
 assert.equal(await f.service.linkedRecord(center,{kind:'issued',id:d}),null);
 await assert.rejects(f.service.linkedRecord(center,{kind:'draft',id:'invalid'}));
 await assert.rejects(f.service.linkedRecord(center,{kind:'invalid',id:d}));
 const issued=f.issue(d);
 const legacy=await f.service.linkedRecord(center,{kind:'issued',id:issued});
 assert.equal(legacy.payerDisplay.state,'REDACTED');
 f.sql.prepare('INSERT INTO bill_issue_authorizations VALUES(?,?,?)').run(d,issued,center);
 const record=await f.service.linkedRecord(center,{kind:'issued',id:issued});
 assert.equal(record.draftId,d);assert.equal(record.billId,issued);assert.equal(record.draftVersion,2);assert.equal(record.billVersion,1);
 assert.equal(record.payerDisplay.state,'AVAILABLE');
 assert.equal(await f.service.linkedRecord(other,{kind:'issued',id:issued}),null);
 f.sql.prepare('UPDATE bill_drafts SET status=?,issued_bill_id=? WHERE id=?').run('ISSUED',issued,unrelated);
 await assert.rejects(f.service.linkedRecord(center,{kind:'issued',id:issued}),{code:'BILLING_FINANCIAL_CONFLICT'});
});

test('linked snapshot matcher never presents stale, foreign, ambiguous or incomplete labels',async()=>{
 const f=fixture(),d=f.draft();f.line(d);f.line(d,student);
 f.sql.prepare("INSERT INTO centers VALUES(?, 'active')").run(center);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,?,'ACTIVE')").run(payer,id(20),'Synthetic payer');
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(student,id(21),'Synthetic student');
 f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)").run(student,payer,'2026-01-01T00:00:00.000Z');
 const snapshot={centerId:center,draftId:d,billId:null,payerParentUserId:payer,draftVersion:1,billVersion:null,studentProfileIds:[student,student]};
 const receipt=await f.service.linkedRecord(center,{kind:'draft',id:d});
 assert.equal(matchBillLinkedRecord(receipt,snapshot),receipt);
 assert.equal(receipt.payerDisplay.state,'AVAILABLE');
 for(const mismatch of [
  {centerId:other},{draftId:id(99)},{billId:id(99)},{payerParentUserId:id(99)},
  {draftVersion:2},{draftVersion:0},{billVersion:1},{studentProfileIds:[]},
  {studentProfileIds:[id(99)]},{studentProfileIds:[student,id(99)]},
 ])assert.equal(matchBillLinkedRecord(receipt,{...snapshot,...mismatch}),null);
 for(const mismatch of [{studentsTruncated:true},{distinctStudentCount:2},{students:[...receipt.students,...receipt.students]},
  {students:[{...receipt.students[0],studentProfileId:id(99)}]}])
  assert.equal(matchBillLinkedRecord({...receipt,...mismatch},snapshot),null);
 assert.equal(matchBillLinkedRecord(null,snapshot),null);
 const issued=f.issue(d);
 f.sql.prepare('INSERT INTO bill_issue_authorizations VALUES(?,?,?)').run(d,issued,center);
 const issuedReceipt=await f.service.linkedRecord(center,{kind:'issued',id:issued});
 const issuedSnapshot={...snapshot,billId:issued,billVersion:1,draftVersion:2};
 assert.equal(matchBillLinkedRecord(issuedReceipt,issuedSnapshot),issuedReceipt);
 assert.equal(matchBillLinkedRecord(issuedReceipt,{...issuedSnapshot,billVersion:2}),null);
 assert.equal(matchBillLinkedRecord(issuedReceipt,{...issuedSnapshot,billVersion:null}),null);
 assert.equal(matchBillLinkedRecord(receipt,issuedSnapshot),null);
});

test('HO internal exact issued batch uses one bounded statement, never returns unrequested bills',async()=>{
 const f=fixture(),a=f.draft(10),b=f.draft(11,other),c=f.draft(12),u=f.draft(13);
 for(const draft of [a,b,c,u])f.line(draft);
 const ai=f.issue(a),bi=f.issue(b),ci=f.issue(c),ui=f.issue(u);
 f.sql.prepare("INSERT INTO centers VALUES(?,'active'),(?,'active')").run(center,other);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,?,'ACTIVE')").run(payer,id(20),'Synthetic payer');
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,?,'ACTIVE')").run(student,id(21),'Synthetic student');
 f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)").run(student,payer,'2026-01-01T00:00:00.000Z');
 for(const [d,i,scope] of [[a,ai,center],[b,bi,other],[c,ci,center],[u,ui,center]])f.sql.prepare('INSERT INTO bill_issue_authorizations VALUES(?,?,?)').run(d,i,scope);
 const start=f.reads(),result=await f.service.linkedIssuedRecords([ai,bi,id(999)]);
 assert.equal(f.reads(),start+1);assert.deepEqual(new Set(result.map(r=>r.billId)),new Set([ai,bi]));
 assert.equal(result.find(r=>r.billId===ai).payerDisplay.state,'AVAILABLE');
 assert.equal(result.find(r=>r.billId===bi).payerDisplay.state,'REDACTED');
 assert.ok(!result.some(r=>r.billId===ci||r.billId===ui));
 assert.deepEqual(await f.service.linkedIssuedRecords([]),[]);assert.equal(f.reads(),start+1);
 await assert.rejects(f.service.linkedIssuedRecords([ai,ai]),{code:'PLATFORM_INVALID_INPUT'});
 await assert.rejects(f.service.linkedIssuedRecords(['bad']));
 await assert.rejects(f.service.linkedIssuedRecords(Array.from({length:101},(_,i)=>id(2000+i))));
 f.sql.prepare("UPDATE bill_drafts SET issued_bill_id=? WHERE id=?").run(ai,u);
 await assert.rejects(f.service.linkedIssuedRecords([ai,bi]),{code:'BILLING_FINANCIAL_CONFLICT'});
});
