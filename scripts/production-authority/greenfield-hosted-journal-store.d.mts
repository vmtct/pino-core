// PAP-1017: typed review-only R2 journal result, not provider authority.
import type { JournalContext, JournalPhase, JournalReceipt } from './greenfield-journal-chain.mjs';
interface NoAuthority {
 readonly releaseAuthorized: false;
 readonly rollbackAuthorized: false;
 readonly reopenAuthorized: false;
 readonly providerEvidenceVerified: false;
 readonly hostedDurabilityVerified: false;
}
type Hold = NoAuthority & {readonly status: 'HOLD'; readonly reason: string};
type Observation<S extends string> = NoAuthority & {
 readonly status: S;
 readonly entries: readonly JournalReceipt[];
 readonly head: string | null;
 readonly phase: JournalPhase | null;
 readonly attemptOutcomeUnknown: boolean;
};
export interface HostedJournalReader {
 read(): Promise<Hold | Observation<'HOSTED_JOURNAL_READBACK_REVIEW_ONLY'>>;
}
export function openHostedGreenfieldJournalReader(bucket: Pick<R2Bucket, 'get' | 'list'>, context: JournalContext): HostedJournalReader;
export interface HostedJournal extends HostedJournalReader {
 appendIfHead(expectedHead: string | null, receipt: JournalReceipt): Promise<Hold | Observation<'HOSTED_JOURNAL_APPENDED_REVIEW_ONLY'>>;
}
export function openHostedGreenfieldJournal(bucket: Pick<R2Bucket, 'get' | 'list' | 'put'>, context: JournalContext): HostedJournal;
