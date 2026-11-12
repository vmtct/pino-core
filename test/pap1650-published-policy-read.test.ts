import { describe, expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { safeDefaultTvProjectionPolicy } from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";
import { readPublishedTvPolicy, type PublishedPolicyReader } from "../src/modules/pinoria/application/pinoria-tv-published-policy-read";
import { dispatchTosTvPublishedPolicyRead } from "../src/transport/tos/tos-tv-published-policy-read";
import { dispatchFounderTvPublishedPolicyRead } from "../src/transport/founder/founder-tv-published-policy-read";

const center = createCanonicalId<"center">();
const foreign = createCanonicalId<"center">();
const version = createCanonicalId<"pinoria_tv_config_version">();
const staff = createCanonicalId<"staff_member">();
const policy = safeDefaultTvProjectionPolicy();
const ref = `tvp1-center-${center}`;
function reader(scope: string = `CENTER:${center}`): PublishedPolicyReader {
  return {
    active: vi.fn(() => Promise.resolve({ configuration: policy, appliedVersion: version, scope })),
    head: vi.fn(() => Promise.resolve({ revision: 2, active_version_id: version })),
    version: vi.fn(() => Promise.resolve({ id: version, revision: 2, applied: true, configuration: policy })),
  };
}
function access() {
  return { authorizeSurface: vi.fn(async () => {}), authorize: vi.fn(async () => {}) };
}
const principal = { staffMemberId: staff, userId: createCanonicalId<"access_user">() } as never;
const proof = { active: true, staffMemberId: staff } as never;
const env = { APP_ENV: "staging" } as never;

describe("PAP-1650 / PNR-TV published-only read", () => {
  it("registers a separate TOS-only Center read without auto-granting private config", () => {
    const permission = PERMISSION_REGISTRY.find(p => p.key === "pinoria.tv.published.view");
    expect(permission).toMatchObject({ accessKind: "read", surfaceApplicability: "TOS", allowedScopes: ["CENTER"] });
    expect(PERMISSION_REGISTRY.filter(p => p.key === "pinoria.tv.published.view")).toHaveLength(1);
  });

  it("projects only allowlisted published fields and never version ID or private payload", async () => {
    const result = await readPublishedTvPolicy(reader(), ref, center, false);
    expect(result).toMatchObject({ policyRef: ref, selectedCenterId: center, type: "Ambient Welcome",
      aspectRatio: "16:9", scope: "CENTER", effectiveScope: "CENTER", inherited: false,
      appliedRevision: 2, configuration: policy });
    expect(JSON.stringify(result)).not.toContain(version);
    expect(Object.keys(result).sort()).toEqual([
      "appliedRevision", "aspectRatio", "configuration", "effectiveScope", "inherited",
      "policyRef", "scope", "selectedCenterId", "type",
    ].sort());
  });

  it("allows published DEFAULT inheritance only behind a selected Center", async () => {
    const r = reader("DEFAULT");
    expect(await readPublishedTvPolicy(r, ref, center, false)).toMatchObject({
      inherited: true, effectiveScope: "DEFAULT", appliedRevision: 2,
    });
    expect(r.version).toHaveBeenCalledWith({ kind: "DEFAULT" }, version);
  });

  it("fails closed on SAFE_DEFAULT, missing active revision, unverified content and changed publish", async () => {
    const fallback = reader("SAFE_DEFAULT");
    await expect(readPublishedTvPolicy(fallback, ref, center, false)).rejects.toMatchObject({ httpStatus: 404 });
    const none = reader();
    vi.mocked(none.active).mockResolvedValueOnce({ configuration: policy, appliedVersion: null, scope: "SAFE_DEFAULT" });
    await expect(readPublishedTvPolicy(none, ref, center, false)).rejects.toMatchObject({ httpStatus: 404 });
    const changed = reader();
    vi.mocked(changed.version).mockResolvedValueOnce({ id: version, revision: 2, applied: false, configuration: policy });
    await expect(readPublishedTvPolicy(changed, ref, center, false)).rejects.toMatchObject({ httpStatus: 503 });
    const corrupted = reader();
    vi.mocked(corrupted.version).mockResolvedValueOnce({ id: version, revision: 2, applied: true, configuration: { student: "private" } });
    await expect(readPublishedTvPolicy(corrupted, ref, center, false)).rejects.toMatchObject({ httpStatus: 503 });
  });

  it("rejects malformed, foreign Center refs and direct DEFAULT on TOS before reading", async () => {
    const r = reader();
    await expect(readPublishedTvPolicy(r, `tvp1-center-${foreign}`, center, false)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(readPublishedTvPolicy(r, "tvp1-default", center, false)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(readPublishedTvPolicy(r, "unsafe-version", center, false)).rejects.toMatchObject({ httpStatus: 404 });
    expect(r.active).not.toHaveBeenCalled();
    expect(r.version).not.toHaveBeenCalled();
  });

  it("TOS enforces active Staff proof, selected Center surface and dedicated feature permission", async () => {
    const a = access(),r = reader();
    const result = await dispatchTosTvPublishedPolicyRead(env, a, principal,
      { method: "GET", path: "pinoria/tv-policies/published", body: { centerId: center, policyRef: ref } },
      proof, { reader: r, activeCenter: () => Promise.resolve(true) });
    expect(result?.status).toBe(200);
    expect(a.authorizeSurface).toHaveBeenCalledWith(principal, "TOS", { centerId: center }, proof);
    expect(a.authorize).toHaveBeenCalledWith(principal, "pinoria.tv.published.view", { centerId: center });
    const denied = access();
    denied.authorize.mockRejectedValueOnce(Object.assign(new Error("denied"), { httpStatus: 403 }));
    await expect(dispatchTosTvPublishedPolicyRead(env, denied as never, principal,
      { method: "GET", path: "pinoria/tv-policies/published", body: { centerId: center, policyRef: ref } },
      proof, { reader: r, activeCenter: () => Promise.resolve(true) })).rejects.toMatchObject({ httpStatus: 403 });
    await expect(dispatchTosTvPublishedPolicyRead(env, a as never, principal,
      { method: "GET", path: "pinoria/tv-policies/published", body: { centerId: center, policyRef: ref } },
      null, { reader: r, activeCenter: () => Promise.resolve(true) })).rejects.toMatchObject({ httpStatus: 403 });
  });

  it("Founder HO independently enforces Founder identity and effective selected-Center authority", async () => {
    const a = { authorizeFounderHo: vi.fn(async () => {}), hasFounderCenterAuthority: vi.fn(() => Promise.resolve(true)) };
    const result = await dispatchFounderTvPublishedPolicyRead(env, {
      method: "GET", path: "pinoria/tv-policies/published/tvp1-default", body: { selectedCenterId: center },
    }, principal, a, { reader: reader("DEFAULT") });
    expect(result?.status).toBe(200);
    expect(a.authorizeFounderHo).toHaveBeenCalledWith(principal);
    expect(a.hasFounderCenterAuthority).toHaveBeenCalledWith(principal, center);
    a.hasFounderCenterAuthority.mockResolvedValueOnce(false);
    await expect(dispatchFounderTvPublishedPolicyRead(env, {
      method: "GET", path: `pinoria/tv-policies/published/${ref}`, body: { selectedCenterId: center },
    }, principal, a as never, { reader: reader() })).rejects.toMatchObject({ httpStatus: 403 });
    a.authorizeFounderHo.mockRejectedValueOnce(Object.assign(new Error("Manager denied"), { httpStatus: 403 }));
    await expect(dispatchFounderTvPublishedPolicyRead(env, {
      method: "GET", path: `pinoria/tv-policies/published/${ref}`, body: { selectedCenterId: center },
    }, principal, a as never, { reader: reader() })).rejects.toMatchObject({ httpStatus: 403 });
  });

  it("rejects unsupported fields and mutation methods before any projection read", async () => {
    const a = access(),r=reader();
    await expect(dispatchTosTvPublishedPolicyRead(env, a as never, principal,
      { method: "POST", path: "pinoria/tv-policies/published", body: { centerId: center, policyRef: ref } },
      proof, { reader: r, activeCenter: () => Promise.resolve(true) })).rejects.toMatchObject({ httpStatus: 405 });
    await expect(dispatchTosTvPublishedPolicyRead(env, a as never, principal,
      { method: "GET", path: "pinoria/tv-policies/published", body: { centerId: center, policyRef: ref, draft: true } },
      proof, { reader: r, activeCenter: () => Promise.resolve(true) })).rejects.toMatchObject({ httpStatus: 400 });
    expect(r.active).not.toHaveBeenCalled();
  });
});
