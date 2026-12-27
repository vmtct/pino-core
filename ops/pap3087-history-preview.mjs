// PAP-3087. Read-only SMS reconciliation. No transport or database access.
import assert from 'node:assert/strict';

const date = value => {
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(value).toISOString().slice(0,10), value);
};
export function previewHistory({rows,state}, today, imported = new Set()) {
  date(today);
  assert.equal(state.version, 1);
  const byId = new Map(rows.map(row=>[row.id,row]));
  assert.equal(byId.size,rows.length);
  const used = new Set(), bills = [], skipped = [];
  for (const row of rows) {
    const decision = state.items[row.id];
    assert.match(row.id,/^[a-f0-9]{32}$/);
    if (decision?.choice === 'skip') { skipped.push(row.id); continue; }
    if (used.has(row.id)) continue;
    const single = decision?.choice === 'accept';
    assert(single || decision?.choice === 'approved', 'review required');
    if(single) assert.equal(decision.scope,'HISTORY_ONLY');
    const ids = single ? [row.id] : decision.sourceIds;
    assert(ids.includes(row.id));
    const lines = ids.map(id=>{
      assert(!used.has(id) && !imported.has(id),'duplicate source');
      const line = byId.get(id);
      assert(line && !line.paid && line.subs.length === 0);
      assert(Number.isSafeInteger(line.amt) && line.amt>0);
      date(line.date);
      assert(line.date<=today);
      if(!single) {
        const item = state.items[id];
        assert.equal(item.choice,'approved');
        assert.equal(item.groupId,decision.groupId);
        assert.deepEqual(item.sourceIds,ids);
        for (const field of ['total','months','sessions','product','paymentCount','students'])
          assert.deepEqual(item[field],decision[field]);
      }
      used.add(id);
      return line;
    });
    const amount = lines.reduce((n,x)=>n+x.amt,0);
    assert(Number.isSafeInteger(amount));
    const students = [...new Set(lines.flatMap(x=>x.students))];
    assert(students.length>0);
    const parents = [...new Set(lines.flatMap(x=>x.parents.map(y=>y[0])))];
    const issues = [];
    if(parents.length!==1 || lines.some(x=>x.flags.includes('parent') || !x.parents.length)) issues.push('PAYER');
    if(!single) {
      assert.equal(amount,decision.total);
      assert.deepEqual(students.slice().sort(),decision.students.slice().sort());
      if(decision.paymentCount!==ids.length) issues.push('INSTALLMENTS');
    }
    const term = single ? row.proposal : decision;
    assert(Number.isInteger(term.sessions)&&term.sessions>0&&Number.isInteger(term.months)&&term.months>0);
    if(single) {
      date(term.start); date(term.end);
      assert(term.start<=term.end && term.end<today,'not historical');
      assert.equal(term.start,row.date);
    } else issues.push('CONTRACT_DATES');
    const receipts = lines.map(x=>({source:x.id,amount:x.amt,day:x.date,
      method:x.method||state.items[x.id].method||null}));
    if(receipts.some(x=>!x.method)) issues.push('UNKNOWN_METHOD');
    if(students.length>1) issues.push('SHARED_BILL');
    if(!row.plans?.length || (single && /^\d+\s/.test(row.plans[0]))) issues.push('UNSPECIFIED_PROGRAM');
    bills.push({source:single?row.id:decision.groupId,students,parents,amount,receipts,issues,
      scope:'HISTORY_ONLY',sessions:term.sessions,months:term.months,
      start:term.start??null,end:term.end??null});
  }
  assert.equal(used.size+skipped.length,rows.length);
  assert.equal(new Set(bills.map(b=>b.source)).size,bills.length);
  return {bills,skipped,total:bills.reduce((n,b)=>n+b.amount,0)};
}