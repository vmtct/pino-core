// PAP-2029: source mapping contract smoke checks; behavioral D1 verification lives in migrated-source.test.ts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/modules/wish/application/person-pls-staff-training-source-candidate.ts',import.meta.url),'utf8');
test('Staff Training award uses assignment-time PLS and exact BO completion audit',()=>{
 assert.match(source,/prepareCandidateStaffTrainingPlsSource/);
 assert.match(source,/e\.action='COMPLETE'/);
 assert.match(source,/e\.source='BO'/);
 assert.match(source,/e\.status_before='ASSIGNED' AND e\.status_after='COMPLETED'/);
 assert.match(source,/assignment_mission_version/);
 assert.match(source,/a\.pls_value_snapshot>=0 AND a\.pls_value_snapshot=\?/);
 assert.doesNotMatch(source,/JOIN learning_missions m/);
 assert.match(source, /\.payload_json/);
 assert.match(source,/\$\.eventId/);
 assert.match(source,/\$\.version/);
});
test('Staff Training REOPEN appends one exact reversal and repeated reopen cannot debit twice',()=>{
 assert.match(source,/r\.action='REOPEN'/);
 assert.match(source,/c\.version=r\.version-1/);
 assert.match(source,/first_complete/);
 assert.match(source,/prior_reversal\.reversal_of=award\.id/);
 assert.match(source,/eligible_reversal=1 AND delta<0 AND reversal_of IS NOT NULL/);
 assert.match(source,/STAFF_TRAINING_REVERSAL/);
 assert.match(source,/a\.pls_value_snapshot=0/);
 assert.match(source,/return \[assertion,appendSource\(db,input\.eventId,"STAFF_TRAINING_REVERSAL"/);
});
