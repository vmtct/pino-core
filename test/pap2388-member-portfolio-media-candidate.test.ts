import { describe, expect, it } from "vitest";
import { projectStablePortfolioMediaCandidate, type PortfolioMediaFacts } from "../src/modules/piner-post/application/member-portfolio-media-candidate";
import type { AfterschoolScopeCandidate } from "../src/modules/piner-post/application/member-portfolio-scope-candidate";

const id = (n: number) => "00000000-0000-7000-8000-" + String(n).padStart(12, "0");
const scope: AfterschoolScopeCandidate = { programKey: "AFTERSCHOOL", studentId: id(1), personId: id(2) };
const bucket = "synthetic-private-bucket";
function facts(): PortfolioMediaFacts {
  const attachmentId = id(5), assetId = id(6), objectKey = "piner/posts/" + attachmentId;
  const shared = { bucket, objectKey, mimeType: "image/png", byteSize: 512, checksumSha256: "a".repeat(64) };
  return {
    post: { id: id(4), studentId: scope.studentId, personId: scope.personId, centerId: id(3), programKey: scope.programKey, version: 3 },
    attachment: { ...shared, id: attachmentId, postId: id(4), studentId: scope.studentId, centerId: id(3), state: "READY", version: 2, mediaAssetId: assetId, storageEtag: "synthetic-etag", storageVersion: "synthetic-version" },
    asset: { ...shared, id: assetId, provider: "r2", deliveryClass: "PROTECTED_MEMBER", status: "ready" },
  };
}
const project = (a: PortfolioMediaFacts, b: PortfolioMediaFacts = a) => projectStablePortfolioMediaCandidate(scope, bucket, a, b);

describe("PAP-2388 unmounted protected media consistency candidate", () => {
  it("projects only the narrow descriptor; never bucket/key/asset/pin/checksum", () => {
    const value = project(facts(), facts());
    expect(value).toEqual({ attachmentId: id(5), mimeType: "image/png", byteSize: 512 });
    expect(Object.isFrozen(value)).toBe(true);
  });
  it("rejects foreign subject, Student, mismatched stored Center or program", () => {
    const f = facts();
    for (const patch of [{ personId: id(9) }, { studentId: id(9) }, { centerId: id(9) }, { programKey: "MYTIME" }]) {
      expect(project({ ...f, post: { ...f.post, ...patch } })).toBeNull();
    }
  });
  it("accepts consistent historical Center but rejects changed provenance", () => {
    const f = facts();
    const historical = { ...f, post: { ...f.post, centerId: id(9) }, attachment: { ...f.attachment, centerId: id(9) } };
    expect(project(historical)).not.toBeNull();
    expect(project(f, historical)).toBeNull();
  });
  it("rejects detached or foreign attachment", () => {
    const f = facts();
    for (const patch of [{ postId: id(9) }, { studentId: id(9) }, { centerId: id(9) }, { mediaAssetId: id(9) }]) {
      expect(project({ ...f, attachment: { ...f.attachment, ...patch } })).toBeNull();
    }
  });
  it("rejects unready or revoked attachment and archived asset", () => {
    const f = facts();
    for (const state of ["RESERVED", "REVOKED"]) {
      expect(project(f, { ...f, attachment: { ...f.attachment, state } })).toBeNull();
    }
    expect(project(f, { ...f, asset: { ...f.asset, status: "archived" } })).toBeNull();
  });
  it("rejects a public or non-R2 asset", () => {
    const f = facts();
    expect(project({ ...f, asset: { ...f.asset, deliveryClass: "PUBLIC" } })).toBeNull();
    expect(project({ ...f, asset: { ...f.asset, provider: "external" } })).toBeNull();
  });
  it("requires the designated bucket and canonical exclusive object key", () => {
    const f = facts();
    expect(project({ ...f, attachment: { ...f.attachment, bucket: "other" }, asset: { ...f.asset, bucket: "other" } })).toBeNull();
    expect(project({ ...f, attachment: { ...f.attachment, objectKey: "other" }, asset: { ...f.asset, objectKey: "other" } })).toBeNull();
    expect(project({ ...f, asset: { ...f.asset, bucket: "other" } })).toBeNull();
  });
  it("requires matching image MIME, bounded integer size and canonical checksum", () => {
    const f = facts();
    for (const patch of [{ mimeType: "image/svg+xml" }, { byteSize: 0 }, { byteSize: 5242881 }, { byteSize: 1.2 }, { checksumSha256: "B".repeat(64) }]) {
      expect(project({ ...f, attachment: { ...f.attachment, ...patch }, asset: { ...f.asset, ...patch } })).toBeNull();
    }
    for (const patch of [{ mimeType: "image/jpeg" }, { byteSize: 513 }, { checksumSha256: "b".repeat(64) }]) {
      expect(project({ ...f, asset: { ...f.asset, ...patch } })).toBeNull();
    }
  });
  it("rejects missing pin or invalid version", () => {
    const f = facts();
    expect(project({ ...f, attachment: { ...f.attachment, storageVersion: "" } })).toBeNull();
    expect(project({ ...f, attachment: { ...f.attachment, storageEtag: "" } })).toBeNull();
    expect(project({ ...f, post: { ...f.post, version: 0 } })).toBeNull();
    expect(project({ ...f, attachment: { ...f.attachment, version: 1.5 } })).toBeNull();
  });
  it("rejects changes across before/after even if both independently valid", () => {
    const f = facts();
    for (const patch of [{ version: 3 }, { storageEtag: "new" }, { storageVersion: "new" }]) {
      expect(project(f, { ...f, attachment: { ...f.attachment, ...patch } })).toBeNull();
    }
    expect(project(f, { ...f, post: { ...f.post, version: 4 } })).toBeNull();
    expect(project(f, { ...f, attachment: { ...f.attachment, checksumSha256: "b".repeat(64) }, asset: { ...f.asset, checksumSha256: "b".repeat(64) } })).toBeNull();
    expect(project(f, { ...f, attachment: { ...f.attachment, mediaAssetId: id(9) }, asset: { ...f.asset, id: id(9) } })).toBeNull();
  });
});
