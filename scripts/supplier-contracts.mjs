import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export function contractEvidence(source,entries) {
  assert(/^[a-f0-9]{40}$/.test(source));
  const rules={
    checklist:/checklist/i,
    dualCamera:/camera|timekeeping|shift-runtime/i,
    shiftLead:/workforce|shift-lead|station-shift/i,
    shared:/^src\/(app\/|transport\/(private|workforce)\/|modules\/(access-control|workforce)\/)|^src\/[^/]+$|^wrangler|^package-lock\.json/
  };
  const contracts={};
  for(const [key,pattern] of Object.entries(rules)){
    const rows=entries.filter(x=>pattern.test(x.path)).map(x=>{
      assert(/^[a-f0-9]{40}$/.test(x.sha) && x.type==='blob');
      return JSON.stringify([x.path,x.mode,x.sha]);
    }).sort();
    assert(rows.length>0,'Empty contract: '+key);
    contracts[key]=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  return {schema:1,source,contracts};
}
