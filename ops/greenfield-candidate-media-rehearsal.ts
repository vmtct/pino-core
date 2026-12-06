// PAP-1017 · Production Preflight. Candidate private storage bindings only.
import { R2ProtectedMemberMediaStorage } from "../src/modules/media/infrastructure/r2/r2-protected-member-media-storage";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { R2PrivateStaffDocumentStorage } from "../src/modules/workforce/infrastructure/r2/r2-private-staff-document-storage";

const candidateConfig = {
  "name": "pino-core-pap1017-candidate-media",
  "account_id": "952c3c8a236f8e4cbcf6ee10b86ad70c",
  "compatibility_date": "2026-08-13",
  "workers_dev": false,
  "preview_urls": false,
  "r2_buckets": [
    {
      "binding": "MEMBER_MEDIA",
      "bucket_name": "pino-member-media-cutover-pap1017",
      "remote": true
    },
    {
      "binding": "STAFF_DOCUMENTS",
      "bucket_name": "pino-staff-documents-cutover-pap1017",
      "remote": true
    }
  ]
};
type CandidateMediaConfig = typeof candidateConfig;
type CandidateMediaBindings = { MEMBER_MEDIA: R2Bucket; STAFF_DOCUMENTS: R2Bucket };
type CandidateMediaSession = { env: CandidateMediaBindings; dispose: () => Promise<void> };

interface CandidateMediaInput {
  config: unknown;
  recheckAdmission: () => Promise<void>;
  open: (config: CandidateMediaConfig) => Promise<CandidateMediaSession>;
}

const bindingNames = ["MEMBER_MEDIA", "STAFF_DOCUMENTS"] as const;
type BindingName = typeof bindingNames[number];
type Probe = { key: string; body: string; bucket: R2Bucket; attempted: boolean };
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;
const contentType = "text/plain";
const cacheControl = "private, no-store";

function requireProof(value: unknown): asserts value {
  if (!value) throw Error("CANDIDATE_MEDIA_EVIDENCE_REQUIRED");
}

async function verifyEmpty(bindings: CandidateMediaBindings) {
  for (const name of bindingNames) {
    const inventory = await bindings[name].list({ limit: 1 });
    requireProof(inventory.objects.length === 0 && !inventory.truncated);
  }
}

export async function executeCandidateMediaRehearsal(input: CandidateMediaInput) {
  let phase = "admission";
  let failure: string | undefined;
  let runtime: CandidateMediaSession | undefined;
  let probes: Record<BindingName, Probe> | undefined;
  let sessionClosed = false;
  let verified = false;
  const owner = crypto.randomUUID();

  try {
    const exact = JSON.stringify(candidateConfig);
    requireProof(JSON.stringify(input.config) === exact);
    await input.recheckAdmission();
    phase = "open";
    runtime = await input.open(JSON.parse(exact) as CandidateMediaConfig);
    const bindings = runtime.env;
    requireProof(Object.keys(bindings).sort().join(",") === bindingNames.join(","));
    const memberKey = "pap1017-rehearsal/" + owner + ".txt";
    const documentKey = "staff/" + createCanonicalId<"staff_member">() + "/government-id/" +
      createCanonicalId<"staff_document">() + "-front.txt";
    probes = {
      MEMBER_MEDIA: { key: memberKey, body: "PAP-1017 synthetic member media " + owner, bucket: bindings.MEMBER_MEDIA, attempted: false },
      STAFF_DOCUMENTS: { key: documentKey, body: "PAP-1017 synthetic staff document " + owner, bucket: bindings.STAFF_DOCUMENTS, attempted: false },
    };

    phase = "prewrite-admission";
    await input.recheckAdmission();
    await verifyEmpty(bindings);
    phase = "fixture-write";
    for (const name of bindingNames) {
      const probe = probes[name];
      probe.attempted = true;
      const object = await probe.bucket.put(probe.key, probe.body, {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType, cacheControl },
        customMetadata: { pap1017Probe: owner, binding: name },
      });
      requireProof(object && object.customMetadata?.pap1017Probe === owner &&
        object.customMetadata.binding === name && object.size === probe.body.length);
    }

    phase = "private-storage-reads";
    const member = await new R2ProtectedMemberMediaStorage(bindings.MEMBER_MEDIA).get(memberKey);
    const document = await new R2PrivateStaffDocumentStorage(bindings.STAFF_DOCUMENTS).get(documentKey);
    requireProof(member && member.mimeType === contentType && member.byteSize === probes.MEMBER_MEDIA.body.length &&
      await new Response(member.body).text() === probes.MEMBER_MEDIA.body);
    requireProof(document && document.httpMetadata?.contentType === contentType &&
      document.httpMetadata.cacheControl === cacheControl &&
      await document.text() === probes.STAFF_DOCUMENTS.body);
    requireProof(await bindings.STAFF_DOCUMENTS.head(memberKey) === null &&
      await bindings.MEMBER_MEDIA.head(documentKey) === null);
    verified = true;
  } catch {
    failure = phase;
  } finally {
    if (runtime) {
      if (probes) {
        for (const name of bindingNames) {
          const probe = probes[name];
          if (!probe.attempted) continue;
          try {
            const head = await probe.bucket.head(probe.key);
            if (head) {
              requireProof(head.customMetadata?.pap1017Probe === owner &&
                head.customMetadata.binding === name && head.size === probe.body.length);
              await probe.bucket.delete(probe.key);
            }
            requireProof(await probe.bucket.head(probe.key) === null);
          } catch {
            failure = "fixture-cleanup";
          }
        }
      }
      if (verified) {
        try {
          await verifyEmpty(runtime.env);
        } catch {
          failure = "storage-readback";
        }
      }
      try {
        await runtime.dispose();
        sessionClosed = true;
      } catch {
        failure = "dispose";
      }
    }
  }

  const writeAttempted = Boolean(probes?.MEMBER_MEDIA.attempted || probes?.STAFF_DOCUMENTS.attempted);
  if (!verified || !sessionClosed || failure) {
    const fixtureKeys = writeAttempted && probes
      ? { member: probes.MEMBER_MEDIA.key, staff: probes.STAFF_DOCUMENTS.key }
      : undefined;
    return { status: "HOLD" as const, phase: failure ?? phase, writeAttempted, sessionClosed,
      outcomeUncertain: writeAttempted, ...(fixtureKeys ? { fixtureKeys, fixtureOwner: owner } : {}), ...noRelease };
  }
  return { status: "CANDIDATE_PRIVATE_MEDIA_BINDINGS_VERIFIED" as const, writeAttempted,
    sessionClosed, outcomeUncertain: false, fixturesRemoved: true, ...noRelease };
}
