import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyWorkforceContainmentInvariant,verifyMigrationRunJobs
} from './prod-migration-0093.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedgerPrefix(files,92),complete=canonicalLedgerPrefix(files,93);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0093.yml',import.meta.url),'utf8');

test('canonical 0093 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,"0092_subscription_enrollment_neutralization.sql"]),/Isolated 0093 set drift/);
});
test('production ledger accepts exact 0092 baseline and exact 0093 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0092'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0093'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires reviewed 0093 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
  const drifted=rows.map(row=>({...row})); drifted[0].sql='CREATE '+drifted[0].type+' '+drifted[0].name;
  assert.throws(()=>verifySchemaObjects([{results:drifted}]),/definition drift/);
});
test('workflow verifies reviewed 0093 schema and invariant',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/workforce\-containment\-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
});
test('0093 invariant requires zero violations',()=>{
  assert.deepEqual(verifyWorkforceContainmentInvariant([{results:[{containment_violations:0}]}]),{state:'PASS',containmentViolations:0});
  assert.throws(()=>verifyWorkforceContainmentInvariant([{results:[{containment_violations:1}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:93,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,93);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});

test('standalone 0093 writer is retired without altering canonical 0094 closure',()=>{
  assert.match(workflow,/PINO_RETIRED_SUPERSEDED_OPERATOR/);
  assert.match(workflow,/^    if: \$\{\{ false \}\} # retired standalone migration;/m);
  assert.equal((workflow.match(/^    if:/gm)??[]).length,1);
  const successor=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0094.yml',import.meta.url),'utf8');
  assert.doesNotMatch(successor,/^    if: \$\{\{ false \}\}/m);
  const canonical=fs.readFileSync(new URL('./production-authority/migration-authority.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(canonical,/'core-production-migration-0093\.yml'\s*:/);
  const closure=canonical.split('\n').find(line=>line.includes("'core-production-migration-0094.yml':"));
  assert.ok(closure?.includes('migrations/0093_term_week_workforce_containment_guard.sql'));
  assert.ok(closure?.includes('scripts/prod-migration-0093.mjs'));
  assert.ok(!closure?.includes('.github/workflows/core-production-migration-0093.yml'));
});
