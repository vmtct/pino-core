// PAP-2029: read-only empty legacy source census, not an activation or writer gate.
export interface EmptyPlsCutoverCensus {
 topPiReceipts:number;quickChoicePurchases:number;wishDebits:number;wishRefunds:number;
 wishSettlements:number;wishCommits:number;wishReversals:number;wishReversalCommits:number;
 personLedgerExists:boolean;legacySourcesEmpty:boolean;
}
type Counts=Omit<EmptyPlsCutoverCensus,"personLedgerExists"|"legacySourcesEmpty">&{personLedgerExists:number};
export async function readEmptyPlsCutoverCensus(db:D1Database,environment:string):Promise<EmptyPlsCutoverCensus>{
 if(environment!=="staging"&&environment!=="development")throw Error("PLS_EMPTY_CUTOVER_ENVIRONMENT_DENIED");
 const row=await db.prepare(`SELECT
  (SELECT COUNT(*) FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1') topPiReceipts,
  (SELECT COUNT(*) FROM pinoria_shop_purchases) quickChoicePurchases,
  (SELECT COUNT(*) FROM pinoria_wish_pls_debits) wishDebits,
  (SELECT COUNT(*) FROM pinoria_wish_pls_refunds) wishRefunds,
  (SELECT COUNT(*) FROM pinoria_pls_wish_settlements) wishSettlements,
  (SELECT COUNT(*) FROM pinoria_pls_wish_settlement_commits) wishCommits,
  (SELECT COUNT(*) FROM pinoria_pls_wish_reversals) wishReversals,
  (SELECT COUNT(*) FROM pinoria_pls_wish_reversal_commits) wishReversalCommits,
  (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='candidate_person_pls_events') personLedgerExists
 `).first<Counts>();
 if(!row||Object.keys(row).length!==9||Object.values(row).some(n=>!Number.isSafeInteger(n)||n<0)||row.personLedgerExists>1)throw Error("PLS_EMPTY_CUTOVER_CENSUS_UNAVAILABLE");
 const {personLedgerExists,...counts}=row;
 return {...counts,personLedgerExists:personLedgerExists===1,legacySourcesEmpty:Object.values(counts).every(n=>n===0)};
}
