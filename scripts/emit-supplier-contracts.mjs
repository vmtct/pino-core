import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {contractEvidence} from './supplier-contracts.mjs';

const source=process.argv[2];
assert.equal(process.env.CORE_SHA,source);
const entries=readFileSync(0,'utf8')
  .split('\0').filter(Boolean).map(row=>{
    const [mode,type,sha]=row.slice(0,row.indexOf('\t')).split(' ');
    return {mode,type,sha,path:row.slice(row.indexOf('\t')+1)};
  });
writeFileSync('supplier-contracts.json',JSON.stringify(contractEvidence(source,entries)));
