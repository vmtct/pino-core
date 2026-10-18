import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type ProductPlanId=CanonicalId<"product_plan">;
export type BillId=CanonicalId<"bill">;
export type BillItemId=CanonicalId<"bill_item">;
export type PaymentTransactionId=CanonicalId<"payment_transaction">;
export type ProductPlanBadge="ENTRY"|"HERO"|"STANDARD";
export type PaymentTransactionKind="PAYMENT"|"REFUND";
export type PaymentMethod="CASH"|"BANK_TRANSFER"|"CARD"|"OTHER";
export type BillPaymentState="OPEN"|"PARTIALLY_PAID"|"PAID"|"VOID";

export interface ProductPlan {
  id:ProductPlanId;
  cadence:number;
  termWeeks:12|24|48;
  purchasedUnits:number;
  listPriceMinor:number;
  currency:string;
  enabled:boolean;
  badge:ProductPlanBadge;
  createdAt:string;
  updatedAt:string;
  version:number;
}

export interface Bill {
  id:BillId;
  payerParentUserId:CanonicalId<"parent_user">;
  currency:string;
  billDiscountMinor:number;
  dueOn:string|null;
  campaignReference:string|null;
  voidedAt:string|null;
  createdAt:string;
  updatedAt:string;
  version:number;
}

export interface BillItem {
  id:BillItemId;
  billId:BillId;
  productPlanId:ProductPlanId;
  studentProfileId:CanonicalId<"student_profile">;
  subscriptionId:CanonicalId<"subscription">;
  quantity:number;
  unitPriceMinor:number;
  discountAmountMinor:number;
  descriptionSnapshot:string;
  createdAt:string;
}

export interface PaymentTransaction {
  id:PaymentTransactionId;
  billId:BillId;
  transactionKind:PaymentTransactionKind;
  amountMinor:number;
  occurredAt:string;
  method:PaymentMethod;
  reference:string|null;
  note:string|null;
  status:"CONFIRMED"|"VOID";
  createdAt:string;
  updatedAt:string;
  version:number;
}

export interface BillSummary {
  bill:Bill;
  items:readonly BillItem[];
  transactions:readonly PaymentTransaction[];
  grossAmountMinor:number;
  itemDiscountMinor:number;
  netAmountMinor:number;
  collectedAmountMinor:number;
  balanceMinor:number;
  paymentState:BillPaymentState;
  isOverdue:boolean;
}

export interface SaleResult {
  productPlan:ProductPlan;
  bill:BillSummary;
  billItem:BillItem;
  subscriptionId:CanonicalId<"subscription">;
  contractualStartsOn:string;
  contractualEndsOn:string|null;
  purchasedUnits:number;
}
