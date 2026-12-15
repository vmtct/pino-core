import type {AppEnvironment} from "../../../platform/audit/audit-event";
import type {SqlExecutor} from "../../../platform/persistence/sql-executor";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {SubscriptionUnitWriteMode} from "./subscription-service";

type Guard={name:string;tbl_name:string;sql:string|null};
const fence="service_unit_retired_insert_guard";
const names=[fence,"subscription_activate_guard","participation_contractual_recurring_guard","participation_contractual_swap_guard"] as const;
const compact=(sql:string|null)=>sql?.toLowerCase().replace(/\s+/g,"").replace(/;$/,"")??"";
function unavailable():never{
 throw new DomainError({code:ErrorCode.Internal,message:"Subscription contractual cutover schema is not ready",category:"infrastructure",httpStatus:503});
}
// PAP-2794/PAP-2796. The durable insert fence is the cutover marker, never
// a user-supplied flag. Compatibility rehearsal may install the other guards
// before the fence. Partial/foreign schema must not admit retired writes.
// This check supplements the exact approved migration and native custody; it
// neither runs migrations nor grants authority. A concurrent legacy write is
// still rejected atomically by the fence if it arrives after cutover.
export function resolveSubscriptionUnitWriteMode(environment:AppEnvironment,guards:readonly Guard[]):SubscriptionUnitWriteMode{
 const marker=guards.find(g=>g.name===fence);
 if(!marker)return "LEGACY_COMPATIBILITY";
 if(environment==="production"||new Set(guards.map(g=>g.name)).size!==guards.length||
  marker.tbl_name!=="service_unit_movements"||
  compact(marker.sql)!=="createtriggerservice_unit_retired_insert_guardbeforeinsertonservice_unit_movementsbeginselectraise(abort,'membership_service_unit_writes_retired');end")unavailable();
 const activation=guards.find(g=>g.name==="subscription_activate_guard");
 const activationSql=compact(activation?.sql??null);
 if(activation?.tbl_name!=="subscriptions"||!activationSql.includes("json_type(a.payload_json,'$.purchasedunits')='null'")||
  !activationSql.includes("r.command_scope='billing.sale.create'")||!activationSql.includes("membership_subscription_activation_proof_required"))unavailable();
 for(const basis of ["recurring","swap"] as const){
  const guard=guards.find(g=>g.name==="participation_contractual_"+basis+"_guard"),sql=compact(guard?.sql??null);
  if(guard?.tbl_name!=="session_participations"||!sql.includes("new.participation_basis='"+(basis==="swap"?"occurrence_swap":"recurring")+"'")||
   !sql.includes("new.commercial_consequence='no_service_unit'")||!sql.includes("participation_source_conflict"))unavailable();
 }
 return "RETIRED";
}
export async function readSubscriptionUnitWriteMode(db:SqlExecutor,environment:AppEnvironment):Promise<SubscriptionUnitWriteMode>{
 const guards=(await db.prepare("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger' AND name IN (?,?,?,?)").bind(...names).all<Guard>()).results;
 return resolveSubscriptionUnitWriteMode(environment,guards);
}
