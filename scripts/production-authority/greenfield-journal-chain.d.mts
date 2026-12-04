// PAP-1017: typed contract of the exact-context, review-only journal.
export interface JournalContext {
 readonly mode: 'FULL_GREENFIELD';
 readonly mediaBindingPolicy: 'RETAIN_PUBLIC_MEDIA';
 readonly sourceSha: string;
 readonly manifestHash: string;
 readonly windowId: string;
 readonly oldDb: string;
 readonly candidateDb: string;
 readonly oldVersion: string;
 readonly oldDeployment: string;
 readonly candidateVersion: string;
 readonly authorizationHash: string;
 readonly runId: number;
 readonly runAttempt: 1;
 readonly windowStart: string;
 readonly windowEnd: string;
}
export interface JournalPhaseFields {
 PREPARED: Record<string, never>;
 FROZEN: {fenceEvidenceHash: string; zeroWrites: true};
 ARMED: {fenceEvidenceHash: string};
 PROMOTION_ATTEMPTED: Record<string, never>;
 PROMOTED_FROZEN: {candidateDeployment: string; previousDeployment: string; frozenReadbackHash: string; zeroWrites: true};
 REOPEN_AUTHORIZED: {candidateDeployment: string; reopenAuthorizationHash: string; frozenReadbackHash: string; acknowledgedForwardOnly: true};
 REOPEN_ATTEMPTED: {candidateDeployment: string; reopenAuthorizationHash: string};
 REOPENED: {candidateDeployment: string; reopenAuthorizationHash: string; reopenReadbackHash: string};
 POST_REOPEN_VERIFIED: {candidateDeployment: string; reopenReadbackHash: string; smokeEvidenceHash: string; authenticatedSmoke: 'PASS'; negativeAcl: 'PASS'; integrity: 'PASS'};
}
export type JournalPhase = keyof JournalPhaseFields;
type ReceiptBase<P extends JournalPhase> = JournalContext & {
 readonly phase: P;
 readonly sequence: number;
 readonly at: string;
 readonly previousReceiptHash: string | null;
 readonly receiptHash: string;
};
export type JournalReceipt = {
 [P in JournalPhase]: ReceiptBase<P> & (P extends 'PREPARED' | 'PROMOTION_ATTEMPTED' ? object : JournalPhaseFields[P])
}[JournalPhase];
export const JOURNAL_PHASE_COUNT: number;
export function canonical(value: object): string;
export function validateContext(context: unknown): void;
export function validateChain(context: JournalContext, entries: readonly JournalReceipt[]): string | null;
export function sealGreenfieldJournalReceipt<P extends JournalPhase>(
 context: JournalContext, entries: readonly JournalReceipt[], phase: P, at: string,
 ...fields: P extends 'PREPARED' | 'PROMOTION_ATTEMPTED' ? [fields?: JournalPhaseFields[P]] : [fields: JournalPhaseFields[P]]
): Extract<JournalReceipt, {phase: P}>;
