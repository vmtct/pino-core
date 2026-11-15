import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import type {RunningClassId} from "../domain/topology";
import type {OccurrenceResolver} from "./occurrence-resolver";
import type {ClassFirstOpeningStore} from "./class-first-opening-store";
import type {ProjectedOccurrence} from "../domain/occurrence";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "./private-opening-photo-producer";

/** Independent opening authorization; no schedule read or Diary permission alias. */
export class ClassFirstOpeningCommand{
  constructor(private readonly authorizeWrite:(principal:AccessPrincipal,occurrence:ProjectedOccurrence)=>Promise<void>,
    private readonly resolver:Pick<OccurrenceResolver,"resolve">,
    private readonly store:Pick<ClassFirstOpeningStore,"canPersistAdmitted"|"readAdmitted"|"persistAdmitted">,
    private readonly clock:()=>Date=()=>new Date(),
    private readonly bucket:Pick<R2Bucket,"put"|"head">|null=null,
    private readonly bucketIdentity:string|null=null){}
  async confirm(principal:AccessPrincipal,input:Readonly<{centerId:CenterId;runningClassId:RunningClassId;localDate:string;photo?:OpeningPhotoUpload}>){
    const staffId=principal.staffMemberId;
    if(!staffId)return null;
    const resolve=()=>this.resolver.resolve({runningClassId:input.runningClassId,localDate:input.localDate,asOfEffectiveInstant:this.clock().toISOString()});
    const valid=(o:ProjectedOccurrence)=>o.status==="PROJECTED"&&o.centerId===input.centerId&&
      o.runningClassId===input.runningClassId&&o.localDate===input.localDate;
    const occurrence=await resolve();
    if(!valid(occurrence))return null;
    await this.authorizeWrite(principal,occurrence);
    const now=this.clock().toISOString();
    if(!await this.store.canPersistAdmitted(occurrence,staffId,now))return null;
    const prior=await this.store.readAdmitted(occurrence,staffId,now);
    if(prior)return prior;
    if(!input.photo)return null;
    const photo=await putAdmittedOpeningPhoto({centerId:input.centerId,openingReceiptId:createCanonicalId(),staffId,
      photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId()},input.photo,this.bucket,this.bucketIdentity,this.clock);
    if(!photo)return null;
    const current=await resolve();
    if(!valid(current)||current.runningClassVersion!==occurrence.runningClassVersion)return null;
    await this.authorizeWrite(principal,current);
    return this.store.persistAdmitted(current,staffId,this.clock().toISOString(),photo);
  }
}
