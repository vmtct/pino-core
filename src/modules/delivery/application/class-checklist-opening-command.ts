/** PAP-2439 / PAP-761. M2 candidate on the existing first-opening boundary.
 * No route is registered by this module. The caller must supply real Core
 * authorization and occurrence resolution; only the server issues receipt IDs. */
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import type {RunningClassId} from "../domain/topology";
import type {OccurrenceResolver} from "./occurrence-resolver";
import type {ClassFirstOpeningStore} from "./class-first-opening-store";
import type {OpeningChecklistConfigurationStore} from "./opening-checklist-configuration-store";
import type {ProjectedOccurrence} from "../domain/occurrence";
import type {ChecklistAnswerInput} from "../domain/opening-checklist-contract";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "./private-opening-photo-producer";
import type {OpeningPhotoStorageRecord} from "./private-opening-photo";

export type ChecklistOpeningInput=Readonly<{centerId:CenterId;runningClassId:RunningClassId;localDate:string;
  fingerprint:string;answers:readonly Readonly<{itemId:string;checked:boolean;photo?:OpeningPhotoUpload}>[]}>;
export class ClassChecklistOpeningCommand{
  constructor(private readonly authorizeWrite:(principal:AccessPrincipal,occurrence:ProjectedOccurrence)=>Promise<void>,
    private readonly resolver:Pick<OccurrenceResolver,"resolve">,
    private readonly configuration:Pick<OpeningChecklistConfigurationStore,"readRequirements">,
    private readonly store:Pick<ClassFirstOpeningStore,"canPersistAdmitted"|"readAdmitted"|"persistChecklistAdmitted">,
    private readonly clock:()=>Date=()=>new Date(),
    private readonly bucket:Pick<R2Bucket,"put"|"head">|null=null,
    private readonly bucketIdentity:string|null=null){}
  async confirm(principal:AccessPrincipal,input:ChecklistOpeningInput){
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
    const snapshot=await this.configuration.readRequirements(occurrence);
    if(input.fingerprint!==snapshot.fingerprint||input.answers.length!==snapshot.requirements.length||
      new Set(input.answers.map(a=>a.itemId)).size!==input.answers.length)return null;
    // Validate and copy the full answer set before any R2 write. The existing
    // review timeline's media envelope is unchanged (10 photos / 10 MiB).
    const ordered:Readonly<{itemId:string;photo?:OpeningPhotoUpload}>[]=[];
    let bytes=0,count=0;
    for(const r of snapshot.requirements){
      const a=input.answers.find(x=>x.itemId===r.itemId);
      if(a?.checked!==true)return null;
      if(r.mode==="CHECK"){
        if(a.photo!==undefined)return null;
        ordered.push({itemId:r.itemId});continue;
      }
      if(!a.photo||!(a.photo.bytes instanceof Uint8Array)||a.photo.bytes.byteLength===0||a.photo.bytes.byteLength>2097152)return null;
      bytes+=a.photo.bytes.byteLength;count++;
      if(bytes>10485760||count>10)return null;
      ordered.push({itemId:r.itemId,photo:{mimeType:a.photo.mimeType,bytes:Uint8Array.from(a.photo.bytes)}});
    }
    const openingReceiptId=createCanonicalId();
    const photos:Readonly<{itemId:string;record:OpeningPhotoStorageRecord}>[]=[],answers:ChecklistAnswerInput[]=[];
    for(const a of ordered){
      if(!a.photo){answers.push({itemId:a.itemId,checked:true});continue;}
      const item=snapshot.requirements.find(r=>r.itemId===a.itemId)!;
      const record=await putAdmittedOpeningPhoto({centerId:occurrence.centerId,openingReceiptId,staffId,
        photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId(),
        checklistBinding:{occurrenceKey:occurrence.occurrenceKey,itemId:item.itemId,itemVersion:item.itemVersion}},
      a.photo,this.bucket,this.bucketIdentity,this.clock);
      if(!record)return null;
      photos.push({itemId:a.itemId,record});answers.push({itemId:a.itemId,checked:true,photoReceiptId:record.receipt.receiptId});
    }
    const current=await resolve();
    if(!valid(current)||current.runningClassVersion!==occurrence.runningClassVersion)return null;
    await this.authorizeWrite(principal,current);
    const at=this.clock().toISOString();
    if(!await this.store.canPersistAdmitted(current,staffId,at))return null;
    const replay=await this.store.readAdmitted(current,staffId,at);
    if(replay)return replay;
    const fresh=await this.configuration.readRequirements(current);
    if(fresh.fingerprint!==snapshot.fingerprint)return null;
    return this.store.persistChecklistAdmitted(current,staffId,this.clock().toISOString(),
      {openingReceiptId,snapshot:fresh,fingerprint:input.fingerprint,answers,photos});
  }
}
