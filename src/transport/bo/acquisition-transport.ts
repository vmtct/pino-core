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
  await access.authorizeSurface(principal, "BO", {});
  await access.authorize(principal, "acquisition.lead.manage", {});
  const body = objectBody(request.body);
  const service = new AcquisitionLeadService(env.DB);
  const pancake = new PancakeConversationService(env.DB);

  if (method === "POST" && path === "acquisition/intents") {
    exactKeys(body, ["phone", "sourceBrand", "intentKind", "childAge"]);
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return created(await service.submitManual(context, {
      ...replay,
      phone: requiredString(body.phone),
      sourceBrand: sourceBrand(body.sourceBrand),
      intentKind: intentKind(body.intentKind),
      childAge: childAge(body.childAge),
    }));
  }

  if (method === "GET" && path === "acquisition/pancake/settings") return ok(await pancake.getSettings());
  if (method === "GET" && path === "acquisition/pancake/channels") return ok(await pancake.listChannels());
  if (method === "POST" && path === "acquisition/pancake/channels") {
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await pancake.registerChannel(context, {
      ...replay,
      providerPageId: requiredString(body.providerPageId),
      channel: requiredString(body.channel),
      sourceBrand: sourceBrand(body.sourceBrand),
      displayName: requiredString(body.displayName),
      enabled: body.enabled === undefined ? true : boolean(body.enabled, "enabled"),
    }));
  }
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
      displayName: requiredString(body.displayName),
      enabled: boolean(body.enabled, "enabled"),
      expectedVersion: integer(body.expectedVersion, 1),
    }));
  }

  if (method === "GET" && path === "acquisition/intents") {
    const status = body.status === undefined ? undefined : intentStatus(body.status);
    const limit = body.limit === undefined ? 50 : integer(body.limit, 1);
    return ok(await service.listIntents(status, limit));
  }
  if (method === "GET" && path === "acquisition/crm/catalog") return ok(await service.crmCatalog());

  const crmConfigMatch = /^acquisition\/intents\/([0-9a-f-]{36})\/crm$/.exec(path);
  if (method === "POST" && crmConfigMatch) {
    exactKeys(body, ["expectedVersion","interestArea","pathProgramId","productPlanId","preferredCenterId","ownerStaffMemberId","nextFollowUpAt","qualificationStatus","qualificationReason"]);
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await service.configureCrm(context, id<"acquisition_intent">(crmConfigMatch[1]!), {
      ...replay,
      expectedVersion: integer(body.expectedVersion,1),
      interestArea: requiredString(body.interestArea),
      pathProgramId: optionalId<"path_program">(body.pathProgramId),
      productPlanId: optionalId<"product_plan">(body.productPlanId),
      preferredCenterId: optionalId<"center">(body.preferredCenterId),
      ownerStaffMemberId: optionalId<"staff_member">(body.ownerStaffMemberId),
      nextFollowUpAt: optionalString(body.nextFollowUpAt),
      qualificationStatus: requiredString(body.qualificationStatus),
      qualificationReason: optionalString(body.qualificationReason),
    }));
  }
  const crmActivityMatch = /^acquisition\/intents\/([0-9a-f-]{36})\/activities$/.exec(path);
  if (method === "POST" && crmActivityMatch) {
    exactKeys(body,["kind","note","contactOutcome"]);
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return created(await service.addCrmActivity(context,id<"acquisition_intent">(crmActivityMatch[1]!),{
      ...replay,
      kind: requiredString(body.kind),
      note: optionalString(body.note),
      contactOutcome: optionalString(body.contactOutcome),
    }));
  }

  const intentMatch = /^acquisition\/intents\/([0-9a-f-]{36})(?:\/(contacted|verify-contact|close))?$/.exec(path);
  if (intentMatch) {
    const intentId = id<"acquisition_intent">(intentMatch[1]!);
    const action = intentMatch[2];
    if (method === "GET" && !action) {
      const intent = await service.getIntent(intentId);
      const [pancakeConversations, crmActivities] = await Promise.all([pancake.listForLead(intent.leadId), service.listCrmActivities(intentId)]);
      return ok({ ...intent, pancakeConversations, crmActivities });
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
    const replay = await commandReplayEvidence({ method: request.method, path: request.path, idempotencyKey: request.idempotencyKey, body });
    return ok(await service.archiveLead(context, leadId, { ...replay, expectedVersion: integer(body.expectedVersion, 1), reason: requiredString(body.reason) }));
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
function optionalId<T extends string>(value: unknown): CanonicalId<T> | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") invalid("Acquisition canonical id is invalid");
  return parseCanonicalId<T>(value);
}
function optionalString(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") invalid("Acquisition optional string is invalid");
  return value.trim() || null;
}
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