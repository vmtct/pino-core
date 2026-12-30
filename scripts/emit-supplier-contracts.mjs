import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {contractEvidence} from './supplier-contracts.mjs';

const source=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.equal(process.env.CORE_SHA,source);
const entries=execFileSync('git',['ls-tree','-rz','HEAD'],{encoding:'utf8',maxBuffer:16777216})
  .split('\0').filter(Boolean).map(row=>{
    const [mode,type,sha]=row.slice(0,row.indexOf('\t')).split(' ');
    return {mode,type,sha,path:row.slice(row.indexOf('\t')+1)};
  });
writeFileSync('supplier-contracts.json',JSON.stringify(contractEvidence(source,entries)));
