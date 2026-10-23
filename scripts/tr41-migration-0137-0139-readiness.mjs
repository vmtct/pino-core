/** TR-41 read-only 0137–0139 migration admission. Does NOT apply SQL or authorize release. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalLedger, normalizeRows } from './prod-migration-wave-tr39.mjs';

export const TR41_FILES = Object.freeze([
  '0137_pinoria_tv_runtime_observations.sql',
  '0138_pinoria_quick_choice_shop.sql',
  '0139_bo_shared_public_views.sql',
]);
export function assessMigrationWave({fileNames,ledgerRows,backupVerified=false}) {
  const failures=[];
  const additions=fileNames.filter(s=>/^\d{4}_.+\.sql$/.test(s)&&Number(s.slice(0,4))>136).sort();
  if(JSON.stringify(additions)!==JSON.stringify([...TR41_FILES].sort()))failures.push('MIGRATION_SOURCE_DRIFT');
  const baseline=canonicalLedger('0135-0136',fileNames,{complete:true});
  const completed=baseline.concat(TR41_FILES.map((name,i)=>({id:baseline.length+i+1,name})));
  const got=normalizeRows(ledgerRows).map(r=>({id:Number(r.id),name:r.name}));
  const exact=want=>want.length===got.length&&want.every((r,i)=>r.id===got[i].id&&r.name===got[i].name);
  const state=exact(completed)?'ALREADY_COMPLETE':exact(baseline)?'READY':'UNKNOWN_LEDGER';
  if(state==='UNKNOWN_LEDGER')failures.push('LEDGER_UNEXPECTED_OR_PARTIAL');
  if(!backupVerified&&state==='READY')failures.push('DURABLE_BACKUP_UNVERIFIED');
  return {status:failures.length?'HOLD':'STATIC_READY_NOT_PRODUCTION_AUTHORIZED',state,failures,baselineHead:baseline.at(-1),expectedHead:completed.at(-1),files:TR41_FILES};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=process.argv[2];
  if(!arg){console.error('Provide a file containing an independently obtained read-only D1 ledger JSON; never assume backup verified.');process.exit(2)}
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const payload=JSON.parse(fs.readFileSync(arg,'utf8'));
  const result=assessMigrationWave({fileNames:fs.readdirSync(path.join(root,'migrations')),ledgerRows:payload,backupVerified:false});
  console.log(JSON.stringify(result,null,2));
  if(result.failures.length)process.exitCode=1;
}