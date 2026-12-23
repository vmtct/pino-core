// PAP-1887 — Afterschool Secure PIN Session (Epic PAP-1832 PNR-IDENTITY).
// Service-binding RPC only; the public Core HTTP router must NEVER dispatch here.
import { createRequestContext } from "../../app/request-context";
import { listAfterschoolMemberStudents } from "../../modules/identity/application/afterschool-member-students";
import { ParentAuthService } from "../../modules/identity/application/parent-auth-service";
import { createPinerOwnProfileReader } from "../../modules/identity/application/piner-own-profile-reader";
import { ParentPinService } from "../../modules/identity/application/parent-pin-service";
import { ParentStudentAccessService } from "../../modules/identity/application/parent-student-access-service";
import { PersonIdentityService } from "../../modules/identity/application/person-identity-service";
import { ParentUserService } from "../../modules/identity/application/parent-user-service";
import { AFTERSCHOOL_PIN_SESSION_LIFETIME_MS } from "../../modules/identity/domain/parent-auth";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { toErrorResponse } from "../../platform/errors/error-response";
import { PinoriaSelfItemOwnershipReadService } from "../../modules/pinoria/application/pinoria-self-item-ownership-read-service";
import { PinoriaSelfSetService } from "../../modules/pinoria/application/pinoria-self-set-service";
import { projectHouseCharacterLayers } from "./afterschool-house-character-layers";
import { PinoriaItemService } from "../../modules/pinoria/application/pinoria-item-service";
import { PinoriaSelfService } from "../../modules/pinoria/application/pinoria-self-service";
import { PinoriaWorldService } from "../../modules/pinoria/application/pinoria-world-service";
import { resolveAvatarWorldLearner, type AvatarWorldSubject } from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { parentMemberAuth } from "../http/routes/parent-member-auth";

type AfterschoolPrivateEnv = Omit<Env, "AFTERSCHOOL_OWN_PROFILE_READ_ENABLED"> & {
  AFTERSCHOOL_PIN_BFF_ENABLED?: string;
  AFTERSCHOOL_PIN_BFF_SERVICE_KEY?: string;
  AFTERSCHOOL_PINORIA_READ_ENABLED?: string;
  AFTERSCHOOL_OWN_PROFILE_READ_ENABLED?: string;
};

const PATHS: Record<string, { path: string; method: string }> = {
  "/private/afterschool/pin/login": { path: "/v1/parent-auth/pin/login", method: "POST" },
  "/private/afterschool/pin/change": { path: "/v1/parent-auth/pin/change", method: "POST" },
  "/private/afterschool/session": { path: "/v1/member/session", method: "GET" },
  "/private/afterschool/students": { path: "/v1/member/students", method: "GET" },
  "/private/afterschool/session/logout": { path: "/v1/member/session/logout", method: "POST" },
};
const noStore = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const ownProfilePath = "/private/afterschool/own-profile";

function denied(code: ErrorCode, message: string, status: number): never {
  throw new DomainError({
    code, message,
    category: status === 503 ? "infrastructure" : "unauthorized",
    httpStatus: status,
  });
}

async function equalSecret(expected: string, supplied: string): Promise<boolean> {
  if (expected.length < 32 || expected.length > 256 || supplied.length !== expected.length) return false;
  const enc = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
    crypto.subtle.digest("SHA-256", enc.encode(supplied)),
  ]);
  const a = new Uint8Array(left), b = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  return difference === 0;
}

/**
 * Private trusted Piner BFF RPC (NOT public fetch).
 * A caller must possess both a configured Core Worker service binding to this
 * entrypoint AND the separate server-held staging capability. No browser input
 * may choose the session policy or use this entrypoint through HTTP routing.
 *
 * The caller's future BFF must store the bearer in a Secure, HttpOnly cookie;
 * check Origin/CSRF/rate and live Guardian+Center before returning child data.
 */
export async function executeAfterschoolPrivateAuthRequest(
  env: AfterschoolPrivateEnv,
  request: Request,
  capability: string,
  clock: () => Date = () => new Date(),
): Promise<Response> {
  const context = createRequestContext(env.APP_ENV);
  try {
    // Neither deployed Staging nor Production gains an active route until the
    // separate BFF service secret, exact binding and gate are provisioned.
    if ((env.APP_ENV !== "staging" && env.APP_ENV !== "development")
      || env.AFTERSCHOOL_PIN_BFF_ENABLED !== "true"
      || !env.AFTERSCHOOL_PIN_BFF_SERVICE_KEY
      || !env.PARENT_PIN_PEPPER) {
      denied(ErrorCode.DatabaseUnavailable, "Afterschool BFF is unavailable", 503);
    }
    if (typeof capability !== "string" || !await equalSecret(env.AFTERSCHOOL_PIN_BFF_SERVICE_KEY, capability)) {
      denied(ErrorCode.ParentAuthSessionInvalid, "Afterschool BFF request not authorized", 401);
    }

    const url = new URL(request.url);
    const pinoriaMatch = /^\/private\/afterschool\/pinoria\/([0-9a-f-]+)(?:\/(scene|item)\/([0-9a-f-]+))?$/.exec(url.pathname);
    const mediaKind = pinoriaMatch?.[2];
    const mediaId = pinoriaMatch?.[3];
    const studentId = pinoriaMatch?.[1];
    const pinoria = studentId !== undefined && isCanonicalId(studentId)
      && (mediaId === undefined || isCanonicalId(mediaId))
      && env.AFTERSCHOOL_PINORIA_READ_ENABLED === "true";
    const ownProfile = url.pathname === ownProfilePath && env.AFTERSCHOOL_OWN_PROFILE_READ_ENABLED === "true";
    const target = ownProfile ? { path: "/v1/member/own-profile", method: "GET" }
      : pinoria ? { path: "/v1/member/pinoria", method: "GET" } : PATHS[url.pathname];
    if (!target || request.method !== target.method || url.search || ((pinoria || ownProfile) && url.href.endsWith("?"))) {
      return Response.json({ error: { code: ErrorCode.NotFound, message: "Not found" } },
        { status: 404, headers: noStore });
    }

    const auth = new ParentAuthService(env.DB, {
      deliver: () => Promise.reject(new Error("Afterschool OTP delivery is not permitted")),
    }, clock);
    const pin = new ParentPinService(env.DB, env.PARENT_PIN_PEPPER, clock, "AFTERSCHOOL");

    // Block a 90-day legacy PIN bearer or any misclassified long-lived session
    // even if it was minted by another Core surface. Expiry is enforced in D1.
    if (target.path.startsWith("/v1/member/")) {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
      if (!match) denied(ErrorCode.ParentAuthSessionInvalid, "Member authentication required", 401);
      const at = clock().toISOString();
      const principal = await auth.validateParentSession(match[1]!, at);
      const summary = await auth.getParentSessionSummary(principal);
      const issued = Date.parse(summary.issuedAt), expires = Date.parse(summary.expiresAt);
      if (!Number.isFinite(issued) || !Number.isFinite(expires)
        || expires > issued + AFTERSCHOOL_PIN_SESSION_LIFETIME_MS) {
        denied(ErrorCode.ParentAuthSessionInvalid, "Member authentication required", 401);
      }
      // Own account only; never use a selected student or browser-supplied Person ID.
      // This service-binding operation is deliberately not mapped to a public HTTP route.
      if (ownProfile) {
        const profile = await createPinerOwnProfileReader(env.DB, auth, match[1]!, clock)();
        return profile === null
          ? Response.json({ error: { code: ErrorCode.NotFound, message: "Not found" } }, { status: 404, headers: noStore })
          : Response.json({ data: profile }, { headers: noStore });
      }
      if (pinoria && studentId !== undefined) {
        const id = parseCanonicalId<"student_profile">(studentId);
        const unavailable = () => Response.json({ error: { code: ErrorCode.NotFound, message: "Not found" } },
          { status: 404, headers: noStore });
        const resolveScope = async (effectiveAt: string) => {
          const student = (await listAfterschoolMemberStudents(env.DB, principal.parentUserId, effectiveAt))
            .find((candidate) => candidate.id === id);
          if (!student) return null;
          const link = await new PersonIdentityService(env.DB, clock).studentLink(id);
          const self = link ? await new PinoriaSelfService(env.DB, clock).forPerson(link.personId) : null;
          let wardrobe: AvatarWorldSubject | null = null;
          if (self?.status === "ACTIVE") {
            for (const center of student.centers) {
              try {
                const candidate = await resolveAvatarWorldLearner(env.DB, self.id, center.id);
                if (candidate.studentProfileId === id && candidate.personId === self.personId) {
                  wardrobe = candidate;
                  break;
                }
              } catch (cause) {
                if (!(cause instanceof DomainError) || cause.code !== ErrorCode.AccessPermissionDenied) throw cause;
              }
            }
          }
          return { personId: link?.personId ?? null, wardrobe };
        };
        const scope = await resolveScope(at);
        if (!scope) return unavailable();
        const readWorld = () => new PinoriaWorldService(env.DB, clock).liveForStudent(id, false);
        const readInventory = () => scope.wardrobe
          ? new PinoriaSelfItemOwnershipReadService(env.DB, clock).owned(scope.wardrobe.selfId, scope.wardrobe.centerId)
          : null;
        const stillAuthorized = async () => {
          const freshAt = clock().toISOString();
          const fresh = await auth.validateParentSession(match[1]!, freshAt);
          return fresh.parentUserId === principal.parentUserId && fresh.sessionId === principal.sessionId
            && JSON.stringify(await resolveScope(freshAt)) === JSON.stringify(scope);
        };
        if (mediaKind && mediaId) {
          // Resolve storage references from current domain records, never from the caller.
          const mediaReference = async () => {
            if (mediaKind === "scene") {
              const instance = await readWorld();
              if (instance?.world.status !== "ACTIVE" || !instance.sceneAccess[mediaId]) return null;
              const scene = instance.world.scenes.find((candidate) => candidate.id === mediaId && candidate.status === "ACTIVE");
              return scene && /^pinoria\/world\/uploads\/[0-9a-f]{64}\.png$/.test(scene.baseAssetKey)
                ? { key: scene.baseAssetKey, mime: "image/png", version: scene.version, owner: instance.id,
                  source: "PNR-WORLD/V1", sha: null, size: null } : null;
            }
            const inventory = await readInventory();
            const item = inventory?.items.find((candidate) => candidate.itemId === mediaId
              && candidate.itemStatus === "PUBLISHED" && candidate.ownership.status === "ACTIVE");
            if (!item) return null;
            const current = await new PinoriaItemService(env.DB, clock).get(parseCanonicalId<"pinoria_item">(mediaId));
            const asset = current.asset;
            const ext = /^pinoria\/item\/uploads\/[0-9a-f]{64}\.(png|webp)$/.exec(asset?.key ?? "")?.[1];
            return asset && ext && asset.key === item.assetKey && asset.mimeType === "image/" + ext
              && current.status === "PUBLISHED" && current.revision === item.itemRevision
              ? { key: asset.key, mime: asset.mimeType, version: current.revision, owner: String(item.ownership.revision),
                source: "PNR-ITEM/V1", sha: asset.sha256, size: asset.byteSize } : null;
          };
          const reference = await mediaReference();
          if (!reference) return unavailable();
          const object = await env.MEDIA.get(reference.key);
          if (!object) return unavailable();
          // Match the canonical BO World and Item upload ceilings. Keep R2 bytes streaming.
          const maxBytes = (mediaKind === "scene" ? 25 : 10) * 1024 * 1024;
          let serve = false;
          try {
            if (object.httpMetadata?.contentType !== reference.mime || !Number.isSafeInteger(object.size)
              || object.size <= 0 || object.size > maxBytes
              || (reference.size !== null && reference.size !== object.size)
              || object.customMetadata?.source !== reference.source
              || !/^[0-9a-f]{64}$/.test(object.customMetadata.contentSha256 ?? "")
              || (reference.sha !== null && reference.sha !== object.customMetadata.contentSha256)
              || JSON.stringify(await mediaReference()) !== JSON.stringify(reference)
              || !await stillAuthorized()) return unavailable();
            const response = new Response(object.body, { headers: { ...noStore, "content-type": reference.mime } });
            serve = true;
            return response;
          } finally {
            if (!serve) await object.body.cancel();
          }
        }
        const [instance, inventory] = await Promise.all([readWorld(), readInventory()]);
        const character = instance?.world.status === "ACTIVE" && scope.wardrobe && inventory
          ? projectHouseCharacterLayers(
            await new PinoriaSelfSetService(env.DB, clock).read(scope.wardrobe.selfId, scope.wardrobe.centerId),
            inventory,
          )
          : null;
        if (!await stillAuthorized()) return unavailable();
        const avatar = instance?.world.status === "ACTIVE" ? {
          ...(character ?? {}),
          displayName: instance.world.displayName,
          scenes: instance.world.scenes.filter((scene) => scene.status === "ACTIVE" && instance.sceneAccess[scene.id])
            .map((scene) => ({ id: scene.id, displayName: scene.displayName })),
        } : null;
        const wardrobe = inventory?.items.filter((item) => item.ownership.status === "ACTIVE" && item.itemStatus === "PUBLISHED")
          .map((item) => ({ id: item.itemId, displayName: item.displayName, slot: item.slot })) ?? [];
        return Response.json({ data: { avatar, wardrobe } }, { headers: noStore });
      }
      if (target.path === "/v1/member/students") {
        const students = await listAfterschoolMemberStudents(env.DB, principal.parentUserId, at);
        return Response.json({ data: students }, { headers: noStore });
      }
    }

    const mapped = new Request(new URL(target.path, url.origin), request);
    const response = await parentMemberAuth(mapped, env, context, {
      auth, pin,
      parents: new ParentUserService(env.DB, clock),
      students: new ParentStudentAccessService(env.DB),
      clock,
    });
    if (!response) return new Response(null, { status: 404, headers: noStore });
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  } catch (cause) {
    const response = toErrorResponse(cause, context.requestId);
    const path = new URL(request.url).pathname;
    if (path !== ownProfilePath && !path.startsWith("/private/afterschool/pinoria/")) return response;
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(noStore)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  }
}
