// PAP-1017: legacy Core traffic recovery is limited to the exact old
// production D1. A successful ownership/ancestry comparison is not enough
// to establish that a different database is safe to restore.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const legacyDb='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const legacyMarker=/^PINO_CORE_PRODUCTION_RELEASE:[a-f0-9]{40}:[1-9][0-9]*:[1-9][0-9]*:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function reviewLegacyCoreRecoveryBinding({marker,versionId,versionDetail}={}){
 const hold=reason=>({status:'HOLD',reason,rollbackAuthorized:false});
 if(typeof marker!=='string'||!legacyMarker.test(marker)||!uuid.test(versionId??''))return hold('LEGACY_MARKER_OR_VERSION_INVALID');
 const d=versionDetail;
 if(d?.success!==true||!Array.isArray(d.errors)||d.errors.length!==0||d.result?.id!==versionId||!Array.isArray(d.result.resources?.bindings))return hold('VERSION_READBACK_UNPROVEN');
 const bindings=d.result.resources.bindings;
 if(bindings.some(x=>!x||typeof x.name!=='string'||typeof x.type!=='string')||new Set(bindings.map(x=>x.name)).size!==bindings.length)return hold('BINDING_INVENTORY_AMBIGUOUS');
 const dbs=bindings.filter(x=>x.type==='d1');
 if(dbs.length!==1||dbs[0].name!=='DB'||(dbs[0].id!=null&&dbs[0].database_id!=null&&dbs[0].id!==dbs[0].database_id)||(dbs[0].id??dbs[0].database_id)!==legacyDb)return hold('NOT_EXACT_LEGACY_D1');
 return {status:'REVIEW_LEGACY_D1_BINDING_ONLY',versionId,db:legacyDb,rollbackAuthorized:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==4)throw Error('ARGUMENTS');
  const r=reviewLegacyCoreRecoveryBinding({marker:process.argv[2],versionId:process.argv[3],versionDetail:JSON.parse(readFileSync(0,'utf8'))});
  process.stdout.write(r.status+'\n');if(r.status==='HOLD')process.exitCode=1;
 }catch{process.stdout.write('HOLD\n');process.exitCode=1;}
}
