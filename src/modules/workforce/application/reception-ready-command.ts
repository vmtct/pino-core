import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import type { ShiftTemplateId } from "../domain/shift-operations";
import type { ReceptionScheduledSlotReader } from "./reception-scheduled-slot-reader";
import type { ReceptionReadyReceiptStore } from "../infrastructure/reception-ready-receipt-store";
import { putAdmittedOpeningPhoto, type OpeningPhotoUpload } from "../../delivery/application/private-opening-photo-producer";

/** Server composition only. Write admission is independent of schedule read.
 * No HTTP caller until the dedicated READY permission and private binding are admitted.
 */
export class ReceptionReadyCommand {
  constructor(
    private readonly authorizeWrite: (principal: AccessPrincipal,centerId: CenterId) => Promise<void>,
    private readonly reader: Pick<ReceptionScheduledSlotReader,"resolveOwnFrontDeskAssignment">,
    private readonly store: Pick<ReceptionReadyReceiptStore,"canPersistAdmitted"|"persistAdmitted">,
    private readonly bucket: Pick<R2Bucket,"put"|"head"> | null,
    private readonly bucketIdentity: string | null,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async confirm(principal: AccessPrincipal,input: Readonly<{
    centerId: CenterId; workDate: string; shiftTemplateId: ShiftTemplateId; photo?: OpeningPhotoUpload;
  }>) {
    await this.authorizeWrite(principal,input.centerId);
    const staffId=principal.staffMemberId;
    if(!staffId) return null;
    const resolved=await this.reader.resolveOwnFrontDeskAssignment(principal,input.centerId,input.workDate,input.shiftTemplateId);
    if(!resolved || resolved.slot.key.centerId!==input.centerId ||
       resolved.slot.key.shiftTemplateId!==input.shiftTemplateId || resolved.slot.key.workDate!==input.workDate) return null;
    const receiptId=createCanonicalId<"reception_ready_receipt">();
    const base={slot:resolved.slot,assignmentId:resolved.assignmentId,staffId,receiptId,
      confirmedAt:this.clock().toISOString()};
    if(!await this.store.canPersistAdmitted(base)) return null;
    // Atomic recheck/read of an existing receipt before writing a new object.
    const existing=await this.store.persistAdmitted(base);
    if(existing) return existing;
    if(!input.photo) return null;
    const photo=await putAdmittedOpeningPhoto({centerId:input.centerId,openingReceiptId:receiptId,staffId,
      photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId()},input.photo,
      this.bucket,this.bucketIdentity,this.clock);
    if(!photo) return null;
    // Revalidate write admission after external I/O. Store independently checks
    // current assignment, role, Center and actual time at the atomic save.
    await this.authorizeWrite(principal,input.centerId);
    return this.store.persistAdmitted({...base,firstPhoto:photo,confirmedAt:this.clock().toISOString()});
  }
}
