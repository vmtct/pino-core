import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { validateCanonicalTargetSet as validateWaveA } from './prod-migration-wave-0081-0085.mjs';
import { validateCanonicalTargetSet as validateWaveB } from './prod-migration-wave-0086-0087.mjs';
import { validateCanonicalTargetSet as validate88 } from './prod-migration-0088.mjs';
import { validateCanonicalTargetSet as validate89 } from './prod-migration-0089.mjs';
import { validateCanonicalTargetSet as validate90 } from './prod-migration-0090.mjs';
import { validateCanonicalTargetSet as validate91 } from './prod-migration-0091.mjs';
import { validateCanonicalTargetSet as validate92 } from './prod-migration-0092.mjs';
import { validateCanonicalTargetSet as validate94 } from './prod-migration-0094.mjs';
import { validateCanonicalTargetSet as validate99, TARGET_FILENAME } from './prod-migration-0099.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));

test('older production migration guards remain valid with later 0099 present',()=>{
  for(const validate of [validateWaveA,validateWaveB,validate88,validate89,validate90,validate91,validate92,validate94]){
    assert.doesNotThrow(()=>validate(files));
  }
});

test('0099 renewal remains exact-name and successor fail closed',()=>{
  assert.deepEqual(validate99(files),[TARGET_FILENAME]);
  const drifted=files.map(name=>name===TARGET_FILENAME?'0099_drift.sql':name);
  assert.throws(()=>validate99(drifted),/0099|drift|target/i);
  assert.doesNotThrow(()=>validate99(files));
  const withUnknownLater=[...files,'0102_unreviewed.sql'];
  assert.throws(()=>validate99(withUnknownLater),/successor|drift/i);
});
