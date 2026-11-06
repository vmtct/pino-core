// PAP-1527 / PAP-1362 / PLT-BILL-HO.
// Read-only provenance for modern subscription Bills and HO Center column.
// Callers must separately authorize Founder HO financial read.
// Never attribute legacy Bills by students or guardians. Missing/ambiguous
// origin is UNAVAILABLE. Batch reads are bounded to avoid per-row SQL N+1.
import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type BillCenterProvenance =
  | {state:"VERIFIED";centerId:CanonicalId<"center">;centerName:string}
  | {state:"UNAVAILABLE";centerId:null;centerName:null};

interface OriginRow {billId:string;centerId:string;centerName:string}
const canonical=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unavailable=():BillCenterProvenance=>({state:"UNAVAILABLE",centerId:null,centerName:null});

export class BillCenterProvenanceReader {
  private readonly db:D1Database;
  constructor(db:D1Database){this.db=db;}

  async lookup(billId:CanonicalId<"bill">):Promise<BillCenterProvenance>{
    return (await this.lookupBatch([billId])).get(billId)??unavailable();
  }

  async lookupBatch(billIds:readonly CanonicalId<"bill">[]):Promise<Map<string,BillCenterProvenance>>{
    const unique=[...new Set(billIds)];
    if(unique.length>100||unique.some(id=>!canonical.test(id))){
      throw new Error("BILL_ORIGIN_BATCH_INVALID");
    }
    const result=new Map<string,BillCenterProvenance>(unique.map(id=>[id,unavailable()]));
    if(!unique.length)return result;
    // One bounded prepared D1 statement; no frontend or Core per-Bill fanout.
    const placeholders=unique.map(()=>"?").join(",");
    const rows=(await this.db.prepare(`
      SELECT a.bill_id billId,c.id centerId,c.display_name centerName
      FROM bill_issue_authorizations a
      JOIN bill_drafts d ON d.id=a.draft_id
        AND d.status='ISSUED' AND d.issued_bill_id=a.bill_id
        AND d.center_id=a.center_id
      JOIN bills b ON b.id=a.bill_id
        AND b.payer_parent_user_id=d.payer_parent_user_id
      JOIN centers c ON c.id=a.center_id
      WHERE a.bill_id IN (${placeholders}) AND EXISTS (
        SELECT 1 FROM bill_items bi WHERE bi.bill_id=b.id
      )
    `).bind(...unique).all<OriginRow>()).results;
    const evidence=new Map<string,OriginRow[]>();
    for(const row of rows){
      if(!result.has(row.billId))continue;
      const group=evidence.get(row.billId)??[];
      group.push(row);evidence.set(row.billId,group);
    }
    for(const id of unique){
      const group=evidence.get(id);
      if(group?.length!==1)continue;
      const row=group[0]!;
      if(!canonical.test(row.centerId)||
         typeof row.centerName!=="string"||!row.centerName.trim())continue;
      result.set(id,{state:"VERIFIED",centerId:row.centerId as CanonicalId<"center">,centerName:row.centerName});
    }
    return result;
  }
}
