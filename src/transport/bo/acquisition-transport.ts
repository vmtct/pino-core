import { dispatchLeadHouseholdTransport } from "./lead-household-transport";
import type { RequestContext } from "../../app/request-context";
import { AcquisitionLeadService } from "../../modules/acquisition/application/acquisition-lead-service";
import { PancakeConversationService } from "../../modules/acquisition/application/pancake-conversation-service";
import { childAge, intentKind, sourceBrand, type AcquisitionIntentStatus } from "../../modules/acquisition/domain/acquisition";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

export interface AcquisitionDispatchResult { status: number; body: { data: unknown } }

export async function dispatchAcquisitionTransport(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<AcquisitionDispatchResult | null> {
  const method = request.method.toUpperCase();
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith("acquisition/")) return null;
  const household=await dispatchLeadHouseholdTransport(env,context,access,principal,request);
  if(household)return household;
  const body = objectBody(request.body);
  const service = new AcquisitionLeadService(env.DB);
  const pancake = new PancakeConversationService(env.DB);

  if (method === "GET" && path === "acquisition/centers") {
    const scope = await access.getAuthorizedBoFeatureCenterScope(principal, "acquisition.lead.manage");
    return ok(await service.listCenters(scope.global ? null : scope.centerIds));
  }

  if (method === "POST" && path === "acquisition/intents") {
    exactKeys(body, ["centerId", "phone", "sourceBrand", "intentKind", "childAge"]);
    const centerId = id<"center">(requiredString(body.centerId));
    await access.authorizeSurface(principal, "BO", { centerId });
    await access.authorize(principal, "acquisition.lead.manage", { centerId });
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return created(await service.submitManual(context, {
      ...replay, centerId,
      phone: requiredString(body.phone),
      sourceBrand: sourceBrand(body.sourceBrand),
      intentKind: intentKind(body.intentKind),
      childAge: childAge(body.childAge),
    }));
  }

  if (path === "acquisition/pancake/settings" || path === "acquisition/pancake/channels" || /^acquisition\/pancake\/channels\/[0-9a-f-]{36}\/configure$/.test(path)) {
    const scope = await access.getAuthorizedBoFeatureCenterScope(principal, "acquisition.lead.manage");
    if (!scope.global) {
      throw new DomainError({
        code: ErrorCode.AccessPermissionDenied,
        message: "Global acquisition configuration requires GLOBAL BO and Lead grants",
        category: "forbidden",
        httpStatus: 403,
      });
    }
  }

  if (method === "GET" && path === "acquisition/pancake/settings") return ok(await pancake.getSettings());
  if (method === "GET" && path === "acquisition/pancake/channels") return ok(await pancake.listChannels());
  if (method === "POST" && path === "acquisition/pancake/settings") {
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await pancake.updateSettings(context, {
      ...replay,
      autoDiscoverChannels: boolean(body.autoDiscoverChannels, "autoDiscoverChannels"),
      expectedVersion: integer(body.expectedVersion, 1),
    }));
  }
  const channelMatch = /^acquisition\/pancake\/channels\/([0-9a-f-]{36})\/configure$/.exec(path);
  if (method === "POST" && channelMatch) {
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await pancake.configureChannel(context, id<"acquisition_pancake_channel">(channelMatch[1]!), {
      ...replay,
      displayName: displayString(body.displayName, "displayName"),
      enabled: boolean(body.enabled, "enabled"),
      expectedVersion: integer(body.expectedVersion, 1),
    }));
  }

  if (method === "GET" && path === "acquisition/intents") {
    const centerId = body.centerId === undefined ? undefined : id<"center">(requiredString(body.centerId));
    let centerIds: CanonicalId<"center">[] | null;
    if (centerId) {
      await access.authorizeSurface(principal, "BO", { centerId });
      await access.authorize(principal, "acquisition.lead.manage", { centerId });
      centerIds = [centerId];
    } else {
      const scope = await access.getAuthorizedBoFeatureCenterScope(principal, "acquisition.lead.manage");
      centerIds = scope.global ? null : scope.centerIds;
    }
    const status = body.status === undefined ? undefined : intentStatus(body.status);
    const limit = body.limit === undefined ? 50 : integer(body.limit, 1);
    return ok(await service.listIntents(status, limit, centerIds));
  }

  const intentMatch = /^acquisition\/intents\/([0-9a-f-]{36})(?:\/(contacted|verify-contact|close))?$/.exec(path);
  if (intentMatch) {
    const intentId = id<"acquisition_intent">(intentMatch[1]!);
    const centerId = await service.intentCenterId(intentId); const resource = centerId ? { centerId } : {};
    await access.authorizeSurface(principal, "BO", resource);
    await access.authorize(principal, "acquisition.lead.manage", resource);
    const action = intentMatch[2];
    if (method === "GET" && !action) {
      const intent = await service.getIntent(intentId);
      return ok({ ...intent, pancakeConversations: await pancake.listForLead(intent.leadId) });
    }
    if (method === "POST" && action) {
      const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
      const expectedVersion = integer(body.expectedVersion, 1);
      if (action === "contacted") return ok(await service.markContacted(context, intentId, { ...replay, expectedVersion }));
      if (action === "verify-contact") return ok(await service.verifyContact(context, intentId, { ...replay, expectedVersion }));
      return ok(await service.closeIntent(context, intentId, { ...replay, expectedVersion, reason: requiredString(body.reason) }));
    }
  }

  const archiveMatch = /^acquisition\/leads\/([0-9a-f-]{36})\/archive$/.exec(path);
  if (method === "POST" && archiveMatch) {
    const leadId = id<"acquisition_lead">(archiveMatch[1]!);
    const resource = await service.leadResource(leadId);
    await access.authorizeSurface(principal, "BO", resource);
    await access.authorize(principal, "acquisition.lead.manage", resource);
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await service.archiveLead(context, leadId, { ...replay, expectedVersion: integer(body.expectedVersion, 1), reason: requiredString(body.reason), ...(resource.centerId ? { authorizedCenterId: resource.centerId } : {}) }));
  }

  notFound();
}

function ok(data: unknown): AcquisitionDispatchResult { return { status: 200, body: { data } }; }
function created(data: unknown): AcquisitionDispatchResult { return { status: 201, body: { data } }; }
function objectBody(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Acquisition request body must be an object");
  return value as Record<string, unknown>;
}
function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required acquisition string is missing");
  return value.trim();
}
function displayString(value: unknown, label: string): string {
  if (typeof value !== "string") invalid(`Acquisition ${label} must be a string`);
  return value;
}
function exactKeys(body: Record<string, unknown>, allowed: string[]): void {
  const allow = new Set(allowed);
  if (Object.keys(body).some((key) => !allow.has(key))) invalid("Manual acquisition contains unsupported fields");
}
function integer(value: unknown, min: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min) invalid("Acquisition integer is invalid");
  return Number(value);
}
function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") invalid(`Acquisition ${label} must be boolean`);
  return value;
}
function id<T extends string>(value: string): CanonicalId<T> { return parseCanonicalId<T>(value); }
function intentStatus(value: unknown): AcquisitionIntentStatus {
  if (!["SUBMITTED", "CONTACTED", "CONTACT_VERIFIED", "CLOSED"].includes(String(value))) invalid("Acquisition status is invalid");
  return value as AcquisitionIntentStatus;
}
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}
function notFound(): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: "Acquisition BO operation was not found", category: "not_found", httpStatus: 404 });
}