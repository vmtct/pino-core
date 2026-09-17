import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { evaluateMergeReadiness } from './lib/merge-governance.mjs';

async function readStdin(){
  const chunks=[];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function readEvidence(argv){
  if(argv.length>1) throw new Error('usage: node scripts/merge-readiness.mjs [evidence.json|-]');
  if(argv.length===0 || argv[0]==='-') return readStdin();
  return readFile(argv[0],'utf8');
}

async function main(){
  const raw=await readEvidence(process.argv.slice(2));
  if(!raw.trim()) throw new Error('evidence input is empty');

  let evidence;
  try { evidence=JSON.parse(raw); }
  catch { throw new Error('evidence input is not valid JSON'); }

  const projection=evaluateMergeReadiness(evidence);
  process.stdout.write(`${JSON.stringify(projection,null,2)}\n`);
}

main().catch((error)=>{
  process.stderr.write(`PLT_MERGE_READINESS_INPUT_ERROR: ${error.message}\n`);
  process.exitCode=2;
});
