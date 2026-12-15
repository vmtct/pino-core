import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type ProductPlanId=CanonicalId<"product_plan">;
export type BillId=CanonicalId<"bill">;
export type BillItemId=CanonicalId<"bill_item">;
export type SpecialtyBillItemId=CanonicalId<"specialty_bill_item">;
export type PaymentTransactionId=CanonicalId<"payment_transaction">;
export type ProductPlanBadge="ENTRY"|"HERO"|"STANDARD";
export type PaymentTransactionKind="PAYMENT"|"REFUND";
export type PaymentMethod="CASH"|"BANK_TRANSFER"|"CARD"|"OTHER";
export type BillPaymentState="OPEN"|"PARTIALLY_PAID"|"PAID"|"VOID";

export interface ProductPlan {
  id:ProductPlanId;
  displayName:string;
  createdByUserId:CanonicalId<"access_user">|null;
  updatedByUserId:CanonicalId<"access_user">|null;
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

export interface SpecialtyBillItem {
  id:SpecialtyBillItemId;
  billId:BillId;
  specialtyPurchaseId:CanonicalId<"specialty_purchase">;
  specialtyOfferId:CanonicalId<"specialty_offer">;
  studentProfileId:CanonicalId<"student_profile">;
  quantity:number;
  unitPriceMinor:number;
  discountAmountMinor:number;
  descriptionSnapshot:string;
  createdAt:string;
}

export interface OpenStudioWalkinBillItem {
  id:CanonicalId<"open_studio_walkin_bill_item">;
  billId:BillId;
  parentUserId:CanonicalId<"parent_user">;
  centerId:CanonicalId<"center">;
  pathCode:"AC"|"LPP"|"LPA"|"PH";
  childName:string|null;
  quantity:1;
  unitPriceMinor:190000;
  discountAmountMinor:0;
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
  specialtyItems:readonly SpecialtyBillItem[];
  walkinItems:readonly OpenStudioWalkinBillItem[];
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
  /** Actual historical purchased quantity only; null for a no-unit Sale. */
  purchasedUnits:number|null;
  /** Immutable original commercial terms, independent of current Product Plan. */
  saleContract:{cadence:number;termWeeks:12|24|48;plannedSessions:number;contractualStartsOn:string;contractualEndsOn:string|null};
}
