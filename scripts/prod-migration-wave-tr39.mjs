import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const WAVES = {
  '0114-0123': {
    before: 113, after: 123, files: [
      '0114_ai_data_apply_attempt_provenance.sql',
      '0115_pinoria_accessory_loadout_f1.sql',
      '0116_workforce_shift_leader.sql',
      '0117_learning_mission_catalog_greenfield.sql',
      '0118_workforce_timekeeping_presence_truth.sql',
      '0119_subscription_deferred_activation_contract_end.sql',
      '0120_workforce_staff_compensation_history.sql',
      '0121_workforce_duty_definition_registry.sql',
      '0122_workforce_duty_target_identity.sql',
      '0123_classroom_roster_inclusions.sql'
    ]
  },
  '0124-0133': {
    before: 123, after: 133, files: [
      '0124_payroll_manual_periods.sql',
      '0125_sessionfree_classroom_booking_requests.sql',
      '0126_payroll_daily_override_events.sql',
      '0127_payroll_staff_settlements.sql',
      '0128_payroll_extra_time_requests.sql',
      '0129_payroll_extra_time_decisions.sql',
      '0132_payroll_staff_adjustments.sql',
      '0133_payroll_extra_decision_settlement_guard.sql'
    ]
  },
  '0135-0136': {
    before: 133, after: 136, files: [
      '0135_pinoria_tv_config_authority.sql',
      '0136_pinoria_tv_replay_commands.sql'
    ]
  },
  '0137-0139': {
    before: 136, after: 139, files: [
      '0137_pinoria_tv_runtime_observations.sql',
      '0138_pinoria_quick_choice_shop.sql',
      '0139_bo_shared_public_views.sql'
    ]
  }
};

function fail(message){ throw new Error('TR39_PRODUCTION_MIGRATION_HOLD: '+message); }
const norm = s => String(s??'').toLowerCase().replace(/\s+/g,' ').trim();
const isSql = s => /^\d{4}_.+\.sql$/.test(s);
const number = s => Number(s.slice(0,4));
export const availableWaves = Object.freeze(Object.keys(WAVES));

export function waveSpec(wave){
  if(!Object.hasOwn(WAVES,wave))fail('Unknown wave '+wave);
  return {...WAVES[wave], files:[...WAVES[wave].files]};
}
export function validateFiles(wave, names, isolated=false){
  const w=waveSpec(wave);
  const got=names.filter(isSql).filter(n=>isolated || (number(n)>w.before && number(n)<=w.after)).sort();
  const expected=[...w.files].sort();
  if(JSON.stringify(got)!==JSON.stringify(expected))fail('Wave '+wave+' file set drift. got='+got.join(','));
  if(isolated && names.some(n=>n.endsWith('.sql')&&!w.files.includes(n)))fail('Isolated migration includes unexpected SQL');
  return expected;
}
export function canonicalLedger(wave,names,{complete=false}={}){
  const w=waveSpec(wave);
  validateFiles(wave,names);
  const prior=names.filter(isSql).filter(n=>number(n)<=w.before).sort();
  if(!prior.length || number(prior.at(-1))!==w.before) fail('Baseline migration catalog drift: '+wave);
  const set=complete?[...prior,...w.files]:prior;
  return set.map((name,i)=>({id:i+1,name}));
}
export function normalizeRows(payload){
  const containers=Array.isArray(payload)?payload:[payload], rows=[];
  for(const item of containers) rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));
  return rows;
}
function normalizedLedger(payload){return normalizeRows(payload).map(r=>({id:Number(r.id),name:r.name}));}
function same(a,b){return a.length===b.length && a.every((r,i)=>r.id===b[i].id&&r.name===b[i].name);}
export function classifyLedger(wave,payload,names){
  const got=normalizedLedger(payload),before=canonicalLedger(wave,names),after=canonicalLedger(wave,names,{complete:true});
  if(same(got,after))return {state:'ALREADY_COMPLETE',head:String(waveSpec(wave).after).padStart(4,'0')};
  if(same(got,before))return {state:'READY',head:String(waveSpec(wave).before).padStart(4,'0')};
  fail('Ledger neither exact baseline nor exact completion for '+wave+' (observed '+got.length+' rows)');
}
export function verifyPostflight(wave,payload,names){
  const state=classifyLedger(wave,payload,names);
  if(state.state!=='ALREADY_COMPLETE')fail('Postflight ledger incomplete for '+wave);
  return {state:'PASS',head:state.head};
}
export function readExpectedObjects(wave,dir='migrations'){
  const spec=waveSpec(wave),required=new Map(),removed=new Set(),alterColumns=new Map();
  for(const file of spec.files){
    const original=fs.readFileSync(path.join(dir,file),'utf8');
    const sql=original.replace(/--[^\n]*/g,'');
    const create=/\bCREATE\s+(?:(UNIQUE)\s+)?(TABLE|INDEX|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?(["\w]+)/gi;
    for(const hit of sql.matchAll(create)){
      required.set(hit[3].replaceAll('"',''),{type:hit[2].toLowerCase(),unique:!!hit[1]});
      removed.delete(hit[3].replaceAll('"',''));
    }
    const dropped=/\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?(["\w]+)/gi;
    for(const hit of sql.matchAll(dropped)){
      const name=hit[1].replaceAll('"','');
      if(!required.has(name))removed.add(name);
    }
    const add=/\bALTER\s+TABLE\s+(["\w]+)\s+ADD\s+COLUMN\s+(["\w]+)/gi;
    for(const hit of sql.matchAll(add)){
      const table=hit[1].replaceAll('"',''),column=hit[2].replaceAll('"','');
      if(!alterColumns.has(table))alterColumns.set(table,[]);
      alterColumns.get(table).push(column);
    }
  }
  // Guard replacements in a later migration must remain present rather than be considered dropped.
  for(const name of required.keys())removed.delete(name);
  return {required,removed,alterColumns};
}
export function schemaQuery(wave,dir='migrations'){
  const {required,removed,alterColumns}=readExpectedObjects(wave,dir);
  const keys=[...new Set([...required.keys(),...removed,...alterColumns.keys()])].sort();
  const quotes=keys.map(n=>"'"+n.replaceAll("'","''")+"'");
  return 'SELECT type,name,sql FROM sqlite_master WHERE name IN ('+quotes.join(',')+') ORDER BY type,name';
}
export function verifySchema(wave,payload,dir='migrations'){
  const {required,removed,alterColumns}=readExpectedObjects(wave,dir);
  const rows=normalizeRows(payload),byName=new Map(rows.map(r=>[r.name,r]));
  for(const [name,spec] of required){
    const row=byName.get(name);
    if(!row||row.type!==spec.type||!row.sql)fail('Missing or mistyped required '+spec.type+': '+name);
    const normalized=norm(row.sql);
    if(!normalized.includes(norm(name)))fail('Required object definition invalid: '+name);
    if(spec.unique && !normalized.includes('unique'))fail('Required unique index drift: '+name);
  }
  for(const name of removed)if(byName.has(name))fail('Dropped trigger still active: '+name);
  for(const [name,columns] of alterColumns){
    const row=byName.get(name);
    if(!row||row.type!=='table')fail('Altered source table missing: '+name);
    const normalized=norm(row.sql);
    for(const column of columns)if(!new RegExp('\\b'+column+'\\b','i').test(normalized))fail('Altered column missing: '+name+'.'+column);
  }
  const requiredGuards=['subscription_product_plan_pair_insert_guard','subscription_product_plan_pair_update_guard','subscription_product_plan_contract_insert_guard','subscription_product_plan_contract_update_guard'];
  if(wave==='0114-0123'){
    for(const guard of requiredGuards)if(!byName.has(guard))fail('Subscription guard replacement missing: '+guard);
    if(byName.has('workforce_teaching_timekeeping_requires_reconciled_sessions'))fail('Retired timekeeping trigger still active');
  }
  if(wave==='0124-0133'){
    for(const guard of ['payroll_settlement_adjustment_snapshot_guard','payroll_settlement_extra_decision_snapshot_guard'])
      if(!byName.has(guard))fail('Payroll settlement safety guard missing: '+guard);
  }
  return {state:'PASS',wave,required:required.size,removed:removed.size,altered:alterColumns.size};
}
export function validateTargetHashes(wave,canonicalDir,isolatedDir){
  const spec=waveSpec(wave);
  const candidates=fs.readdirSync(canonicalDir),isolated=fs.readdirSync(isolatedDir);
  validateFiles(wave,candidates);
  validateFiles(wave,isolated,true);
  for(const file of spec.files){
    const digest=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(p,file))).digest('hex');
    if(digest(canonicalDir)!==digest(isolatedDir))fail('Isolated SQL content drift: '+file);
  }
  return {state:'PASS',wave,files:spec.files.length};
}

if(process.argv[1] && process.argv[1].endsWith('prod-migration-wave-tr39.mjs')){
  try{
    const [wave,cmd,arg]=process.argv.slice(2);
    const names=fs.readdirSync('migrations');
    if(cmd==='verify-files') console.log(JSON.stringify({state:'PASS',files:validateFiles(wave,names)}));
    else if(cmd==='verify-target-files')console.log(JSON.stringify(validateTargetHashes(wave,'migrations',arg)));
    else if(cmd==='preflight-ledger')console.log(JSON.stringify(classifyLedger(wave,JSON.parse(fs.readFileSync(arg,'utf8')),names)));
    else if(cmd==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(wave,JSON.parse(fs.readFileSync(arg,'utf8')),names)));
    else if(cmd==='schema-query')console.log(schemaQuery(wave));
    else if(cmd==='postflight-schema')console.log(JSON.stringify(verifySchema(wave,JSON.parse(fs.readFileSync(arg,'utf8')))));
    else fail('Unknown command '+cmd);
  }catch(e){console.error(e.message);process.exit(1);}
}
