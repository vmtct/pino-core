/** PAP-3177: request-local, read-only evidence capture. Only server-owned
 * projection SQL may enter this adapter. No external query or caller evidence.
 * Each exact observed row multiset is re-evaluated in the same D1 batch as
 * the transition/audit. A changed result aborts the entire batch. No evidence
 * rows are persisted or returned to TOS. Exhausted/failed reads fail closed.
 * Not an API or a substitute for feature ACL, leader context, or state CAS.
 */
type Cell = string | number | null;
type CapturedRead = { sql:string; args:readonly Cell[]; columns:readonly string[]; rowsJson:string };
const MAX_READS=200, MAX_BYTES=512*1024, MAX_COLUMNS=64;
const fail=()=>Error("STATION_EVIDENCE_GUARD_UNAVAILABLE");
const isCell=(v:unknown):v is Cell=>v===null||typeof v==="string"||(typeof v==="number"&&Number.isFinite(v));
const quote=(name:string)=>'"'+name.replace(/"/g,'""')+'"';

class StationGuardStatement implements D1PreparedStatement {
 constructor(readonly owner:StationShiftReadGuard,readonly sql:string,readonly args:readonly Cell[]=[]){}
 bind(...values:unknown[]):D1PreparedStatement{
  if(!values.every(isCell)||values.length>=100)throw this.owner.reject();
  return new StationGuardStatement(this.owner,this.sql,[...values]);
 }
 async all<T=Record<string,unknown>>():Promise<D1Result<T>>{
  const result=await this.owner.readOne(this);
  return result as D1Result<T>;
 }
 async first<T=Record<string,unknown>>(colName?:string):Promise<T|null>{
  const rows=(await this.all<Record<string,unknown>>()).results;
  if(rows.length>1)throw this.owner.reject();
  const row=rows[0];
  if(!row)return null;
  if(colName!==undefined&&!Object.prototype.hasOwnProperty.call(row,colName))throw this.owner.reject();
  return (colName===undefined?row:row[colName]) as T|null;
 }
 run<T=Record<string,unknown>>():Promise<D1Result<T>>{return Promise.reject(this.owner.reject());}
 raw():Promise<never>{return Promise.reject(this.owner.reject());}
}

export class StationShiftReadGuard implements D1Database {
 private readonly reads:CapturedRead[]=[];
 private bytes=0;
 private issued=0;
 private pending=0;
 private failed=false;
 private sealed=false;
 constructor(private readonly db:D1Database){}
 reject():Error{this.failed=true;return fail();}
 prepare(query:string):D1PreparedStatement{
  const sql=query.trim().replace(/;$/,"");
  if(this.failed||this.sealed||!/^(SELECT|WITH)\b/i.test(sql))throw this.reject();
  // Wrapping as a subquery enforces SELECT semantics even for a WITH query.
  return new StationGuardStatement(this,sql);
 }
 private begin(n:number):void{
  if(this.failed||this.sealed||n<1||this.issued+n>MAX_READS)throw this.reject();
  this.issued+=n;this.pending++;
 }
 private inner(s:StationGuardStatement):D1PreparedStatement{
  return this.db.prepare("SELECT * FROM ("+s.sql+") AS station_evidence_read").bind(...s.args);
 }
 private capture(s:StationGuardStatement,result:D1Result<unknown>):void{
  if(!result.success||!Array.isArray(result.results))throw this.reject();
  const rows=result.results as Record<string,unknown>[];
  const columns=Object.keys(rows[0]??{}).sort();
  if(columns.length>MAX_COLUMNS)throw this.reject();
  const values=rows.map(row=>{
   if(Object.keys(row).length!==columns.length||!columns.every(c=>Object.prototype.hasOwnProperty.call(row,c)&&isCell(row[c])))throw this.reject();
   return columns.map(c=>row[c]);
  });
  const rowsJson=JSON.stringify(values);
  this.bytes+=new TextEncoder().encode(rowsJson).byteLength+new TextEncoder().encode(JSON.stringify(s.args)).byteLength+s.sql.length;
  if(this.bytes>MAX_BYTES)throw this.reject();
  this.reads.push({sql:s.sql,args:s.args,columns,rowsJson});
 }
 async readOne(s:StationGuardStatement):Promise<D1Result<unknown>>{
  if(s.owner!==this)throw this.reject();
  this.begin(1);
  try{const r=await this.inner(s).all<unknown>();this.capture(s,r);return r;}
  catch(e){this.failed=true;throw e;}finally{this.pending--;}
 }
 async batch<T=unknown>(statements:D1PreparedStatement[]):Promise<D1Result<T>[]>{
  const reads=statements.map(s=>{if(!(s instanceof StationGuardStatement)||s.owner!==this)throw this.reject();return s;});
  this.begin(reads.length);
  try{
   const results=await this.db.batch<T>(reads.map(s=>this.inner(s)));
   if(results.length!==reads.length)throw this.reject();
   results.forEach((r,i)=>this.capture(reads[i]!,r));return results;
  }catch(e){this.failed=true;throw e;}finally{this.pending--;}
 }
 exec():Promise<D1ExecResult>{return Promise.reject(this.reject());}
 dump():Promise<ArrayBuffer>{return Promise.reject(this.reject());}
 withSession():D1DatabaseSession{throw this.reject();}
 /**
  * Atomically re-evaluate all query results before trusted audit/transition
  * statements. json(!) is a deliberate run-time SQL error, not a silent no-op.
  * Row multiplicity matters; rows with NULL values and empty reads are guarded.
  * Caller must never retry unguarded or reuse a sealed observation.
  */
 async commit(writes:readonly D1PreparedStatement[]):Promise<void>{
  if(this.failed||this.sealed||this.pending!==0||!this.reads.length||!writes.length)throw this.reject();
  this.sealed=true;
  const guards=this.reads.map(read=>{
   const {sql,args,columns,rowsJson}=read;
   if(!columns.length){
    return this.db.prepare("SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM ("+sql+")) THEN 1 ELSE json('STATION_EVIDENCE_CHANGED') END AS verified").bind(...args);
   }
   const array=columns.map(c=>"station_source."+quote(c)).join(",");
   const compare="WITH actual AS (SELECT json_array("+array+") row_value FROM ("+sql+") station_source),"+
    " a AS (SELECT row_value,COUNT(*) n FROM actual GROUP BY row_value),"+
    " e AS (SELECT value row_value,COUNT(*) n FROM json_each(?) GROUP BY value)"+
    " SELECT CASE WHEN NOT EXISTS(SELECT * FROM a EXCEPT SELECT * FROM e)"+
    " AND NOT EXISTS(SELECT * FROM e EXCEPT SELECT * FROM a) THEN 1 ELSE json('STATION_EVIDENCE_CHANGED') END AS verified";
   return this.db.prepare(compare).bind(...args,rowsJson);
  });
  const result=await this.db.batch([...guards,...writes]);
  if(result.length!==guards.length+writes.length||result.some(r=>!r.success))throw this.reject();
 }
}
