import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {validateCanonicalTargetSet as validate99} from './prod-migration-0099.mjs';
import {validateCanonicalTargetSet as validate100,TARGET_FILENAME} from './prod-migration-0100.mjs';
const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
test('0099 and 0100 guards tolerate reviewed later migrations',()=>{assert.doesNotThrow(()=>validate99(files));assert.deepEqual(validate100(files),[TARGET_FILENAME]);});
test('0100 renewal accepts exact reviewed 0101 successor only',()=>{const drift=files.map(name=>name==='0101_lead_crm_detail_followup.sql'?'0101_drift.sql':name);assert.throws(()=>validate100(drift),/0100|successor|drift/i);assert.throws(()=>validate100([...files,'0102_unreviewed.sql']),/successor/i);});
