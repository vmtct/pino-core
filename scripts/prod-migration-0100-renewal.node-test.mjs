import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {validateCanonicalTargetSet as validate99} from './prod-migration-0099.mjs';
import {validateCanonicalTargetSet as validate100,TARGET_FILENAME} from './prod-migration-0100.mjs';
const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
test('0099 guard tolerates later 0100 while 0100 is exact terminal',()=>{assert.doesNotThrow(()=>validate99(files));assert.deepEqual(validate100(files),[TARGET_FILENAME]);});
test('0100 renewal is exact-name and terminal fail closed',()=>{const drift=files.map(name=>name===TARGET_FILENAME?'0100_drift.sql':name);assert.throws(()=>validate100(drift),/0100|drift|target/i);assert.throws(()=>validate100([...files,'0101_unreviewed.sql']),/terminal/i);});
