import assert from "node:assert/strict";
import test from "node:test";
import { withCandidateRehearsalStorage } from "./greenfield-candidate-rehearsal-storage.mjs";

const fixtures = {
  recheckAdmission: async () => {},
  apiToken: "local-fixture",
  run: async () => assert.fail("unexpected runner"),
};

test("passes precisely the three candidate bindings to the proxy and runner", async () => {
  const events = [];
  const result = await withCandidateRehearsalStorage({
    ...fixtures,
    recheckAdmission: async () => { events.push("admit"); },
    openProxy: async (bindings, options) => {
      events.push("open");
      assert.deepEqual(Object.keys(bindings), ["DB", "MEMBER_MEDIA", "STAFF_DOCUMENTS"]);
      assert.deepEqual(await options.auth(), {
        accountId: "952c3c8a236f8e4cbcf6ee10b86ad70c", apiToken: { apiToken: fixtures.apiToken },
      });
      assert.equal(bindings.DB.database_id, "b7c0f18c-afc2-4f2c-beed-949838d9bbfd");
      assert.equal(bindings.MEMBER_MEDIA.bucket_name, "pino-member-media-cutover-pap1017");
      assert.equal(bindings.STAFF_DOCUMENTS.bucket_name, "pino-staff-documents-cutover-pap1017");
      assert(Object.values(bindings).every(binding => binding.remote === true));
      return { ready: Promise.resolve(), remoteProxyConnectionString: "local-fixture-proxy",
        dispose: async () => { events.push("dispose"); } };
    },
    run: async ({ d1Databases, r2Buckets }) => {
      events.push("run");
      assert.deepEqual(Object.keys(d1Databases), ["DB"]);
      assert.deepEqual(Object.keys(r2Buckets), ["MEMBER_MEDIA", "STAFF_DOCUMENTS"]);
      assert(Object.values({ ...d1Databases, ...r2Buckets }).every(binding =>
        binding.remoteProxyConnectionString === "local-fixture-proxy"));
      return "verified";
    },
  });
  assert.equal(result, "verified");
  assert.deepEqual(events, ["admit", "open", "admit", "run", "dispose"]);
});

test("rejects admission failures before opening and disposes on later drift", async () => {
  await assert.rejects(withCandidateRehearsalStorage({
    ...fixtures,
    recheckAdmission: async () => { throw Error("initial drift"); },
    openProxy: async () => assert.fail("unexpected proxy"),
  }), /initial drift/);

  let checks = 0;
  let disposed = false;
  await assert.rejects(withCandidateRehearsalStorage({
    ...fixtures,
    recheckAdmission: async () => { if (++checks > 1) throw Error("late drift"); },
    openProxy: async () => ({
      ready: Promise.resolve(), remoteProxyConnectionString: "local-fixture-proxy",
      dispose: async () => { disposed = true; },
    }),
  }), /late drift/);
  assert.equal(disposed, true);
});

test("closes a failed or incomplete proxy without starting the runner", async () => {
  let disposed = 0;
  for (const ready of [Promise.resolve(), { then: (_, reject) => reject(Error("not ready")) }]) {
    await assert.rejects(withCandidateRehearsalStorage({
      ...fixtures,
      openProxy: async () => ({ ready, dispose: async () => { disposed++; } }),
    }), /PROXY_REQUIRED|not ready/);
  }
  assert.equal(disposed, 2);
});
