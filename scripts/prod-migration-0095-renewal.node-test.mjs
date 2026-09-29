import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { canonicalLedgerPrefix as prefixWaveA, classifyProductionLedger as classifyWaveA } from './prod-migration-wave-0081-0085.mjs';
import { canonicalLedgerPrefix as prefixWaveB, classifyProductionLedger as classifyWaveB } from './prod-migration-wave-0086-0087.mjs';
import { canonicalLedgerPrefix as prefix88, classifyProductionLedger as classify88 } from './prod-migration-0088.mjs';
import { canonicalLedgerPrefix as prefix89, classifyProductionLedger as classify89 } from './prod-migration-0089.mjs';
import { canonicalLedgerPrefix as prefix90, classifyProductionLedger as classify90 } from './prod-migration-0090.mjs';
import { canonicalLedgerPrefix as prefix91, classifyProductionLedger as classify91 } from './prod-migration-0091.mjs';
import { canonicalLedgerPrefix as prefix92, classifyProductionLedger as classify92 } from './prod-migration-0092.mjs';
import { canonicalLedgerPrefix as prefix94, classifyProductionLedger as classify94 } from './prod-migration-0094.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));

test('all release migration guards treat exact canonical 0095 as already complete',()=>{
  const cases=[
    ['0081-0085',prefixWaveA,classifyWaveA,'ALREADY_COMPLETE_0095'],
    ['0086-0087',prefixWaveB,classifyWaveB,'ALREADY_COMPLETE_0095'],
    ['0088',prefix88,classify88,'ALREADY_COMPLETE'],
    ['0089',prefix89,classify89,'ALREADY_COMPLETE'],
    ['0090',prefix90,classify90,'ALREADY_COMPLETE'],
    ['0091',prefix91,classify91,'ALREADY_COMPLETE'],
    ['0092',prefix92,classify92,'ALREADY_COMPLETE'],
    ['0094',prefix94,classify94,'ALREADY_COMPLETE'],
  ];
  for(const [name,prefix,classify,state] of cases){
    const exact=prefix(files,95);
    assert.deepEqual(classify(exact,files),{state,head:'0095'},String(name));
  }
});

test('0095 renewal remains exact-name fail closed',()=>{
  const drifted=[...files.filter((name)=>name.endsWith('.sql')&&Number(name.slice(0,4))<=95)];
  const index=drifted.findIndex((name)=>name.startsWith('0095_'));
  assert.ok(index>=0);
  drifted[index]='0095_drift.sql';
  for(const prefix of [prefixWaveA,prefixWaveB,prefix88,prefix89,prefix90,prefix91,prefix92,prefix94]){
    assert.throws(()=>prefix(drifted,95),/0095|drift/i);
  }
});
