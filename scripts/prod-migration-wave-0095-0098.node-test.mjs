import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {TARGET_FILENAMES,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight} from './prod-migration-wave-0095-0098.mjs';const files=fs.readdirSync(new URL('../migrations/',import.meta.url));const b=canonicalLedger(files),c=canonicalLedger(files,{includeTargets:true});test('exact 0095-0098 wave includes duplicate 0095 filenames in stable order',()=>{assert.deepEqual(validateCanonicalTargetSet(files),TARGET_FILENAMES);assert.deepEqual(validateIsolatedTargetSet(TARGET_FILENAMES),TARGET_FILENAMES);assert.equal(c.length,b.length+5);});test('ledger accepts exact baseline/completion only',()=>{assert.deepEqual(classifyProductionLedger(b,files),{state:'READY',head:'0094'});assert.deepEqual(classifyProductionLedger(c,files),{state:'ALREADY_COMPLETE',head:'0098'});assert.deepEqual(verifyPostflight(c,files),{state:'PASS',head:'0098'});assert.throws(()=>classifyProductionLedger(c.slice(0,-1),files));});
test('target wave schema footprint is explicit and bounded',()=>{
  const expected={
    '0095_access_staff_password_change_required.sql':['idx_access_staff_password_change_required'],
    '0095_workforce_shift_role_assignment.sql':['workforce_shift_role_assignments','idx_workforce_shift_roles_assignment','idx_workforce_shift_roles_target'],
    '0096_workforce_teaching_session_time_basis.sql':['workforce_shift_time_basis_teacher_only'],
    '0097_workforce_week_control.sql':['workforce_week_controls','workforce_week_control_context_insert'],
    '0098_access_staff_password_reset_challenges.sql':['access_staff_password_reset_challenges','idx_access_staff_password_reset_expiry'],
  };
  for(const [file,names] of Object.entries(expected)){const sql=fs.readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8');for(const name of names)assert.match(sql,new RegExp('\\b'+name+'\\b'));}
});

test('schema verifier rejects missing bounded footprint',async()=>{const m=await import('./prod-migration-wave-0095-0098.mjs');const rows=m.REQUIRED_SCHEMA_NAMES.map(name=>({name}));assert.deepEqual(m.verifySchema([{results:rows}]),{state:'PASS',count:m.REQUIRED_SCHEMA_NAMES.length});assert.throws(()=>m.verifySchema([{results:rows.slice(1)}]),/missing/);});
