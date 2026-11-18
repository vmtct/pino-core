import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

type Cell=string|number|null;
// Candidate internal rehearsal limits: conservative headroom below D1 per-query limits.
// Not a product period restriction or proof of remote latency/Worker plan capacity.
const MAX_OBSERVATIONS=400,MAX_SQL_BYTES=90_000,MAX_VALUE_BYTES=1_000_000,MAX_TOTAL_BYTES=8_000_000;
const bytes=(value:string)=>new TextEncoder().encode(value).byteLength;
function budgetExceeded():never{
 throw new DomainError({code:ErrorCode.Conflict,message:"PAYROLL_ADJUSTMENT_READ_SET_BUDGET_EXCEEDED",category:"conflict",httpStatus:409});
}
type Fact=Readonly<Record<string,Cell>>;
export interface SourceReadSpec {
 readonly sql:string;
 readonly columns:readonly string[];
}
interface Observation {
 spec:SourceReadSpec;
 bindings:readonly Cell[];
 rows:readonly (readonly Cell[])[];
}
function invalid():never{
 throw new DomainError({code:ErrorCode.Conflict,message:"PAYROLL_ADJUSTMENT_SOURCE_READ_INVALID",category:"conflict",httpStatus:409});
}

/** Internal source-query observations, never constructed from API input.
 * Each observation must be the actual rows used by the canonical calculator,
 * not a second query before or after it. No credentials, actor data or command SQL.
 * Candidate only: callers must enumerate every money-affecting read and use
 * all assertions in one D1 batch; this utility alone is not write admission.
 */
export class PayrollSourceReadSet {
 private readonly observations:Observation[]=[];
 private observedBytes=0;
 private readonly observedQueries=new Map<string,string>();
 observe(spec:SourceReadSpec,bindings:readonly Cell[],rows:readonly Fact[]){
  if(!/^SELECT\s/i.test(spec.sql.trim())||spec.sql.includes(";")||
   !spec.columns.length||new Set(spec.columns).size!==spec.columns.length||
   spec.columns.some(c=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c)))invalid();
  const valid=(v:unknown):v is Cell=>v===null||typeof v==="string"||
   (typeof v==="number"&&Number.isSafeInteger(v));
  if(bindings.some(v=>!valid(v)))invalid();
  if(bindings.length>99||bytes(spec.sql)>MAX_SQL_BYTES)budgetExceeded();
  if(bindings.some(v=>typeof v==="string"&&bytes(v)>MAX_VALUE_BYTES))budgetExceeded();
  const normalized=rows.map(row=>spec.columns.map(c=>{
   if(!Object.prototype.hasOwnProperty.call(row,c)||!valid(row[c]))invalid();
   return row[c]!;
  }));
  const serialized=JSON.stringify(normalized);
  const key=JSON.stringify([spec.sql,spec.columns,bindings]);
  const prior=this.observedQueries.get(key);
  // Repeated identical reads (e.g. center timezone) need only one assertion.
  // Contradictory observations invalidate the preview; never silently keep one.
  if(prior!==undefined){
   if(prior!==serialized)invalid();
   return;
  }
  const payload=bytes(serialized);
  const size=payload+bytes(key);
  if(this.observations.length>=MAX_OBSERVATIONS||payload>MAX_VALUE_BYTES||this.observedBytes+size>MAX_TOTAL_BYTES)budgetExceeded();
  this.observedBytes+=size;
  this.observedQueries.set(key,serialized);
  this.observations.push({spec:{sql:spec.sql,columns:[...spec.columns]},bindings:[...bindings],rows:normalized});
 }
 /** Exact multiset equality: GROUP BY all typed values and compare counts.
  * Grouped comparison preserves duplicates without relying on JSON serialization
  * equality or row order. SQL is from source-owned fixed query definitions only.
  */
 assertions(db:Pick<D1Database,"prepare">):D1PreparedStatement[]{
  return this.observations.map(({spec,bindings,rows})=>{
   const columns=spec.columns.map(c=>'"'+c+'"').join(",");
   const expected=spec.columns.map((c,i)=>"json_extract(value,'$["+i+"]') AS \""+c+"\"").join(",");
   const actualSet="SELECT "+columns+",count(*) n FROM actual GROUP BY "+columns;
   const expectSet="SELECT "+columns+",count(*) n FROM expected GROUP BY "+columns;
   // Bind values for the actual read first, then a single JSON array of expected rows.
   // Statement parameter limit must fail closed, never silently omit an observation.
   if(bindings.length>99)invalid();
   const sql="WITH actual AS ("+spec.sql+"),expected AS (SELECT "+expected+" FROM json_each(?)) "+
    "SELECT CASE WHEN NOT EXISTS("+actualSet+" EXCEPT "+expectSet+") AND NOT EXISTS("+expectSet+" EXCEPT "+actualSet+
    ") THEN 1 ELSE json_extract('!','$') END AS guard_ok";
   if(bytes(sql)>MAX_SQL_BYTES)budgetExceeded();
   return db.prepare(sql).bind(...bindings,JSON.stringify(rows));
  });
 }
}

/** Read the same rows used by the caller, with optional observation. No extra query. */
export async function observedAll<T extends object>(db:D1Database,readSet:PayrollSourceReadSet|undefined,
 spec:SourceReadSpec,bindings:readonly Cell[]):Promise<D1Result<T>>{
 const result=await db.prepare(spec.sql).bind(...bindings).all<T>();
 readSet?.observe(spec,bindings,result.results as unknown as Fact[]);
 return result;
}
export async function observedFirst<T extends object>(db:D1Database,readSet:PayrollSourceReadSet|undefined,
 spec:SourceReadSpec,bindings:readonly Cell[]):Promise<T|null>{
 const result=await db.prepare(spec.sql).bind(...bindings).first<T>();
 readSet?.observe(spec,bindings,result===null?[]:[result as unknown as Fact]);
 return result;
}
