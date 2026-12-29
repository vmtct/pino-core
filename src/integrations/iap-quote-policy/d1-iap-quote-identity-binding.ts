import { QuoteRecipientLabelReader } from "../../modules/identity/application/quote-recipient-admission";
import type { IapQuoteIdentityBinding } from "./iap-quote-draft-policy";

/** Draft validation only. Core can prove scoped labels, but has no qualified renewal
 * eligibility supplier yet. Never grant a renewal benefit or invent an expiry date.
 * This is intentionally not registered in serving transport or commercial issuance. */
export class D1IapQuoteIdentityBinding implements IapQuoteIdentityBinding {
 private readonly labels:QuoteRecipientLabelReader;
 constructor(db:D1Database){this.labels=new QuoteRecipientLabelReader(db);}
 async resolve(context:Parameters<IapQuoteIdentityBinding["resolve"]>[0]){
  if("learners" in context.recipient){
   const family=await this.labels.resolveFamily(context.recipient,context.centerId,context.at);
   return family?{parentName:family.parentName,learners:family.learners.map(row=>({learnerName:row.learnerName,earlyRenewal:false,earlyRenewalDeadline:""}))}:null;
  }
  const row=await this.labels.resolve(context.recipient,context.centerId,context.at);
  return row?{...row,earlyRenewal:false,earlyRenewalDeadline:""}:null;
 }
}
