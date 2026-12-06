// PAP-1017 · Production Preflight. Uses sandboxed R2 buckets from the test pool.
import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { executeCandidateMediaRehearsal } from "../ops/greenfield-candidate-media-rehearsal";
import config from "../ops/wrangler.greenfield-candidate-media.json";

const memberMedia = env.MEMBER_MEDIA;
if (!memberMedia) throw Error("Local MEMBER_MEDIA test binding is required");
const buckets = { MEMBER_MEDIA: memberMedia, STAFF_DOCUMENTS: env.STAFF_DOCUMENTS };

it("verifies candidate storage through both native adapters and removes the isolated fixtures", async () => {
  const dispose = vi.fn(() => Promise.resolve());
  const recheckAdmission = vi.fn(() => Promise.resolve());
  const result = await executeCandidateMediaRehearsal({
    config, recheckAdmission, open: () => Promise.resolve({ env: buckets, dispose }),
  });
  expect(result).toMatchObject({ status: "CANDIDATE_PRIVATE_MEDIA_BINDINGS_VERIFIED", fixturesRemoved: true,
    sessionClosed: true, outcomeUncertain: false, releaseAuthorized: false });
  expect(recheckAdmission).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledOnce();
  expect((await buckets.MEMBER_MEDIA.list()).objects).toEqual([]);
  expect((await buckets.STAFF_DOCUMENTS.list()).objects).toEqual([]);
});

it("rejects config drift before any provider access and preserves existing candidate objects", async () => {
  const existing = "existing-synthetic-fixture";
  const open = vi.fn(() => Promise.resolve({ env: buckets, dispose: () => Promise.resolve() }));
  expect(await executeCandidateMediaRehearsal({
    config: { ...config, workers_dev: true }, recheckAdmission: () => Promise.resolve(), open,
  })).toMatchObject({ status: "HOLD", phase: "admission", writeAttempted: false });
  expect(open).not.toHaveBeenCalled();

  await buckets.MEMBER_MEDIA.put(existing, "must remain");
  try {
    expect(await executeCandidateMediaRehearsal({
      config, recheckAdmission: () => Promise.resolve(), open,
    })).toMatchObject({ status: "HOLD", phase: "prewrite-admission", writeAttempted: false, sessionClosed: true });
    expect(await (await buckets.MEMBER_MEDIA.get(existing))?.text()).toBe("must remain");
  } finally {
    await buckets.MEMBER_MEDIA.delete(existing);
  }
});

it("rejects aliased buckets and cleans only the owned test objects", async () => {
  const result = await executeCandidateMediaRehearsal({
    config, recheckAdmission: () => Promise.resolve(),
    open: () => Promise.resolve({ env: { MEMBER_MEDIA: buckets.MEMBER_MEDIA, STAFF_DOCUMENTS: buckets.MEMBER_MEDIA },
      dispose: () => Promise.resolve() }),
  });
  expect(result).toMatchObject({ status: "HOLD", phase: "private-storage-reads",
    writeAttempted: true, outcomeUncertain: true, sessionClosed: true });
  expect((await buckets.MEMBER_MEDIA.list()).objects).toEqual([]);
});
