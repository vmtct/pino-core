// PAP-1017: actual conditional-create semantics in the existing local Workers
// Vitest pool. The explicit test binding identity excludes production resources.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { openHostedGreenfieldJournal as open, openHostedGreenfieldJournalReader as openReader } from "../scripts/production-authority/greenfield-hosted-journal-store.mjs";
import { sealGreenfieldJournalReceipt as seal } from "../scripts/production-authority/greenfield-journal-chain.mjs";
import type { JournalContext } from "../scripts/production-authority/greenfield-journal-chain.mjs";

const u = (n: number) => n + "1111111-1111-4111-8111-111111111111";
const h = (c: string) => c.repeat(64);
const t = (n: number) => "2026-12-04T00:" + String(n).padStart(2, "0") + ":00.000Z";
const context: JournalContext = {
  mode: "FULL_GREENFIELD", mediaBindingPolicy: "RETAIN_PUBLIC_MEDIA",
  sourceSha: "a".repeat(40), manifestHash: h("a"), windowId: u(1),
  oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
  oldVersion: u(2), oldDeployment: u(3), candidateVersion: u(4),
  authorizationHash: h("b"), runId: 123, runAttempt: 1, windowStart: t(10), windowEnd: t(30),
};

it("PAP-1017 local R2 conditional journal has one winner and independent readback", async () => {
  expect(env.MEMBER_MEDIA_BUCKET_IDENTITY).toBe("pino-member-media-test");
  const bucket = env.MEMBER_MEDIA;
  if (!bucket) throw Error("Missing local R2 fixture binding");
  const a = open(bucket, context), b = open(bucket, context);
  const initial = await a.read();
  if (initial.status === "HOLD") throw Error(initial.reason);
  expect(initial.head).toBeNull();
  const x = seal(context, [], "PREPARED", t(8)), y = seal(context, [], "PREPARED", t(9));
  const results = await Promise.all([a.appendIfHead(null, x), b.appendIfHead(null, y)]);
  expect(results.filter(r => r.status === "HOSTED_JOURNAL_APPENDED_REVIEW_ONLY")).toHaveLength(1);
  expect(results.filter(r => r.status === "HOLD")).toHaveLength(1);
  const observed = await open(bucket, context).read();
  if (observed.status === "HOLD") throw Error(observed.reason);
  expect(observed.entries).toHaveLength(1);
  expect([x.receiptHash, y.receiptHash]).toContain(observed.head);
  expect(observed.hostedDurabilityVerified).toBe(false);
  expect(observed.releaseAuthorized).toBe(false);
  const next = seal(context, observed.entries, "FROZEN", t(10), {fenceEvidenceHash: h("c"), zeroWrites: true});
  expect((await a.appendIfHead(observed.head, next)).status).toBe("HOSTED_JOURNAL_APPENDED_REVIEW_ONLY");
  const reader = openReader(bucket, context);
  expect(reader).not.toHaveProperty("appendIfHead");
  const after = await reader.read();
  if (after.status === "HOLD") throw Error(after.reason);
  expect(after.head).toBe(next.receiptHash);
  expect(after.entries).toHaveLength(2);
}, 15000);
