import {contractualRecurringSourceSql} from "../src/modules/participation/application/contractual-recurring-admission";
import {contractualSwapSourceSql} from "../src/modules/participation/application/contractual-occurrence-swap-admission";

// PAP-2794 / PAP-2796 local migration REHEARSAL ONLY.
// Never execute against a hosted binding. The resulting exact SQL, FK closure,
// and all commercial bases must be reviewed and frozen before a numbered migration.
type SchemaRow={type:string;name:string;tbl_name:string;sql:string};
type Column={name:string};
type FK={table:string};
const root="session_participations",suffix="_pap2794_rehearsal";
function ident(s:string):string{
  if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s))throw Error("Unexpected schema identifier: "+s);
  return '"'+s+'"';
}
function mentions(sql:string,name:string):boolean{return new RegExp("\\b"+name+"\\b","i").test(sql);}
function exactReplace(sql:string,from:RegExp,to:string):string{
  if(!from.test(sql))throw Error("Missing expected schema fragment: "+from);
  return sql.replace(from,to);
}
export async function planParticipationRebuildRehearsal(db:D1Database){
  const schema=(await db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid").all<SchemaRow>()).results;
  const tables=schema.filter(s=>s.type==="table");
  const fkMap=new Map<string,FK[]>();
  for(const table of tables){
    fkMap.set(table.name,(await db.prepare("PRAGMA foreign_key_list("+ident(table.name)+")").all<FK>()).results);
  }
  const closure=new Set([root]);
  let grew=true;
  while(grew){
    grew=false;
    for(const table of tables)if(!closure.has(table.name)&&fkMap.get(table.name)?.some(f=>closure.has(f.table))){closure.add(table.name);grew=true;}
  }
  const affected=tables.filter(t=>closure.has(t.name));
  if(!["attendance_records","classroom_diaries",root].every(n=>closure.has(n)))throw Error("Incomplete participation dependency closure");
  if(affected.some(t=>schema.some(s=>s.name===t.name+suffix)))throw Error("Rehearsal shadow table collision");
  const affectedViews=new Set<string>();
  grew=true;
  while(grew){
    grew=false;
    for(const v of schema.filter(s=>s.type==="view"))if(!affectedViews.has(v.name)&&[...closure,...affectedViews].some(n=>mentions(v.sql,n))){affectedViews.add(v.name);grew=true;}
  }
  const views=schema.filter(s=>affectedViews.has(s.name)&&s.type==="view");
  const triggers=schema.filter(s=>s.type==="trigger"&&([...closure,...affectedViews].some(n=>mentions(s.sql,n))||closure.has(s.tbl_name)||affectedViews.has(s.tbl_name)));
  const indexes=schema.filter(s=>s.type==="index"&&closure.has(s.tbl_name));
  const statements=["PRAGMA defer_foreign_keys=ON"];
  // Remove only local rehearsal schema dependents; restore their exact definitions
  // after the FK closure has been copied and the shadow names normalized.
  for(const t of triggers)statements.push("DROP TRIGGER "+ident(t.name));
  for(const v of [...views].reverse())statements.push("DROP VIEW "+ident(v.name));
  for(const table of affected){
    let sql=exactReplace(table.sql,new RegExp("^CREATE TABLE\\s+(?:\""+table.name+"\"|"+table.name+")\\b|^CREATE TABLE\\s+\""+table.name+"\"","i"),"CREATE TABLE "+ident(table.name+suffix));
    for(const name of closure){
      const ref=new RegExp("(REFERENCES\\s+)(?:\""+name+"\"|"+name+")(?=\\s*\\()","gi");
      sql=sql.replace(ref,(_match,prefix:string)=>prefix+ident(name+suffix));
    }
    if(table.name===root){
      sql=exactReplace(sql,/participation_basis='RECURRING' AND commercial_consequence='CONSUME_SERVICE_UNIT'/,"participation_basis='RECURRING' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT')");
      sql=exactReplace(sql,/participation_basis='OCCURRENCE_SWAP' AND commercial_consequence='CONSUME_SERVICE_UNIT'/,"participation_basis='OCCURRENCE_SWAP' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT')");
    }
    statements.push(sql);
  }
  for(const table of affected){
    const cols=(await db.prepare("PRAGMA table_info("+ident(table.name)+")").all<Column>()).results.map(c=>ident(c.name)).join(",");
    if(!cols)throw Error("Missing columns for "+table.name);
    statements.push("INSERT INTO "+ident(table.name+suffix)+"("+cols+") SELECT "+cols+" FROM "+ident(table.name));
  }
  for(const table of [...affected].reverse())statements.push("DROP TABLE "+ident(table.name));
  for(const table of affected)statements.push("ALTER TABLE "+ident(table.name+suffix)+" RENAME TO "+ident(table.name));
  for(const s of indexes)statements.push(s.sql);
  for(const s of views)statements.push(s.sql);
  for(const s of triggers){
    if(s.name==="participation_source_guard"){
      // Historical consumed ABSENT sources remain valid. A newly admitted
      // contractual RECURRING ABSENT source is equivalent for make-up,
      // never a recursive make-up or an unrelated free event.
      statements.push(exactReplace(s.sql,/source\.commercial_consequence=\x27CONSUME_SERVICE_UNIT\x27/,"(source.commercial_consequence='CONSUME_SERVICE_UNIT' OR (source.commercial_consequence='NO_SERVICE_UNIT' AND source.subscription_id IS NOT NULL AND ((source.participation_basis='RECURRING' AND source.enrollment_id IS NOT NULL) OR (source.participation_basis='OCCURRENCE_SWAP' AND source.booking_id IS NOT NULL AND source.source_session_id IS NOT NULL)) AND source_session.center_id=target.center_id))"));
    }else statements.push(s.sql);
  }
  statements.push("CREATE TRIGGER participation_contractual_recurring_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='RECURRING' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS("+contractualRecurringSourceSql("TRIGGER")+") BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END");
  statements.push("CREATE TRIGGER participation_contractual_swap_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='OCCURRENCE_SWAP' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS("+contractualSwapSourceSql("TRIGGER")+") BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END");
  return {tables:[...closure].sort(),views:views.map(v=>v.name).sort(),triggers:triggers.map(t=>t.name).sort(),indexes:indexes.map(i=>i.name).sort(),statements};
}
