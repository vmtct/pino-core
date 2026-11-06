// PAP-1527 / PAP-1362 / PLT-BILL-HO.
// Read-only provenance of modern subscription Bills for the HO Center column.
// Caller must authorize active Founder HO financial read independently.
// Never infer historical Bill Center from a student or guardian affiliation.
// Non-draft-issued or inconsistent Bills return UNAVAILABLE; never fabricate.
import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type BillCenterProvenance =
  | {state:"VERIFIED";centerId:CanonicalId<"center">;centerName:string}
  | {state:"UNAVAILABLE";centerId:null;centerName:null};

export class BillCenterProvenanceReader {
  private readonly db:D1Database;
  constructor(db:D1Database){this.db=db;}

  async lookup(billId:CanonicalId<"bill">):Promise<BillCenterProvenance>{
    const row=await this.db.prepare(`
      SELECT c.id centerId,c.display_name centerName
      FROM bill_issue_authorizations a
      JOIN bill_drafts d ON d.id=a.draft_id
        AND d.status='ISSUED' AND d.issued_bill_id=a.bill_id
        AND d.center_id=a.center_id
      JOIN bills b ON b.id=a.bill_id
        AND b.payer_parent_user_id=d.payer_parent_user_id
      JOIN centers c ON c.id=a.center_id
      WHERE a.bill_id=? AND EXISTS (
        SELECT 1 FROM bill_items bi WHERE bi.bill_id=b.id
      )
      LIMIT 2
    `).bind(billId).all<{centerId:string;centerName:string}>();
    if(row.results.length!==1)return unavailable();
    const center=row.results[0]!;
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(center.centerId)
      ||typeof center.centerName!=="string"||!center.centerName.trim())return unavailable();
    return {state:"VERIFIED",centerId:center.centerId as CanonicalId<"center">,centerName:center.centerName};
  }
}
function unavailable():BillCenterProvenance {
  return {state:"UNAVAILABLE",centerId:null,centerName:null};
}
