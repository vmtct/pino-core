// PAP-1017 · Production Preflight. Storage transport for the exact protected rehearsal.
// The caller supplies the exact issue and provider admission check before opening a proxy.
const accountId = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const candidateDb = "b7c0f18c-afc2-4f2c-beed-949838d9bbfd";
const candidateBuckets = {
  MEMBER_MEDIA: "pino-member-media-cutover-pap1017",
  STAFF_DOCUMENTS: "pino-staff-documents-cutover-pap1017",
};

async function startProxy(bindings, options) {
  const { startRemoteProxySession } = await import("wrangler");
  return startRemoteProxySession(bindings, options);
}

export async function withCandidateRehearsalStorage({
  recheckAdmission, apiToken, run, openProxy = startProxy,
}) {
  if (typeof apiToken !== "string" || !apiToken.trim() ||
    typeof recheckAdmission !== "function" || typeof run !== "function") {
    throw Error("CANDIDATE_REHEARSAL_STORAGE_ADMISSION_REQUIRED");
  }
  await recheckAdmission();

  const proxy = await openProxy({
    DB: { type: "d1", database_id: candidateDb, database_name: "pino-core-cutover-20261127-pap1017", remote: true },
    MEMBER_MEDIA: { type: "r2_bucket", bucket_name: candidateBuckets.MEMBER_MEDIA, remote: true },
    STAFF_DOCUMENTS: { type: "r2_bucket", bucket_name: candidateBuckets.STAFF_DOCUMENTS, remote: true },
  }, { auth: async () => ({ accountId, apiToken: { apiToken } }) });
  try {
    await proxy.ready;
    const remoteProxyConnectionString = proxy.remoteProxyConnectionString;
    if (!remoteProxyConnectionString) throw Error("CANDIDATE_REHEARSAL_STORAGE_PROXY_REQUIRED");
    await recheckAdmission();
    const remote = id => ({ id, remoteProxyConnectionString });
    return await run({
      d1Databases: { DB: remote(candidateDb) },
      r2Buckets: {
        MEMBER_MEDIA: remote(candidateBuckets.MEMBER_MEDIA),
        STAFF_DOCUMENTS: remote(candidateBuckets.STAFF_DOCUMENTS),
      },
    });
  } finally {
    await proxy.dispose();
  }
}
