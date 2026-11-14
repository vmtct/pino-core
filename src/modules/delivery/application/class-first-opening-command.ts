import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import type {RunningClassId} from "../domain/topology";
import type {OccurrenceResolver} from "./occurrence-resolver";
import type {ClassFirstOpeningStore} from "./class-first-opening-store";
import type {ProjectedOccurrence} from "../domain/occurrence";

/** Independent opening authorization; no schedule read or Diary permission alias. */
export class ClassFirstOpeningCommand{
  constructor(private readonly authorizeWrite:(principal:AccessPrincipal,occurrence:ProjectedOccurrence)=>Promise<void>,
    private readonly resolver:Pick<OccurrenceResolver,"resolve">,
    private readonly store:Pick<ClassFirstOpeningStore,"persistAdmitted">,
    private readonly clock:()=>Date=()=>new Date()){}
  async confirm(principal:AccessPrincipal,input:Readonly<{centerId:CenterId;runningClassId:RunningClassId;localDate:string}>){
    if(!principal.staffMemberId)return null;
    const occurrence=await this.resolver.resolve({runningClassId:input.runningClassId,localDate:input.localDate,asOfEffectiveInstant:this.clock().toISOString()});
    if(occurrence.status!=="PROJECTED"||occurrence.centerId!==input.centerId||
      occurrence.runningClassId!==input.runningClassId||occurrence.localDate!==input.localDate)return null;
    await this.authorizeWrite(principal,occurrence);
    return this.store.persistAdmitted(occurrence,principal.staffMemberId,this.clock().toISOString());
  }
}
