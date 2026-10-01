import { asPublicAnonymousRequestContext, type RequestContext } from "../../../app/request-context";
import { PancakeInboundWebhookService } from "../../../modules/acquisition/application/pancake-inbound-webhook-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { boundedObjectBody } from "../bounded-json-body";

const PATH = "/v1/integrations/pancake/webhook";
const MAX_REQUEST_BYTES = 131_072;

type WebhookEnv = Pick<Env, "DB"> & { PANCAKE_WEBHOOK_TOKEN_V1?: string };

export async function pancakeInboundWebhook(
  request: Request,
  env: WebhookEnv,
  context: RequestContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== PATH) return null;
  if (request.method !== "POST") methodNotAllowed();
  await authenticate(request, env.PANCAKE_WEBHOOK_TOKEN_V1);

  const body = await boundedObjectBody(request, MAX_REQUEST_BYTES);
  const eventType = requiredString(body.event_type, "event_type", 80);
  if (eventType !== "messaging") return ack({ outcome: "IGNORED_UNSUPPORTED_EVENT", eventType });

  const providerPageId = requiredString(body.page_id, "page_id", 160);
  const data = object(body.data, "data");
  const message = object(data.message, "data.message");
  const messageType = requiredString(message.type, "data.message.type", 40);
  if (messageType === "COMMENT") return ack({ outcome: "IGNORED_COMMENT", providerPageId });
  if (messageType !== "INBOX") return ack({ outcome: "IGNORED_UNSUPPORTED_MESSAGE_TYPE", providerPageId });

  const providerMessageId = requiredString(message.id, "data.message.id", 320);
  const messagePageId = optionalString(message.page_id, 160);
  if (messagePageId && messagePageId !== providerPageId) invalid("Pancake message page_id does not match webhook page_id");

  const from = object(message.from, "data.message.from");
  const providerCustomerId = optionalString(from.page_customer_id, 160);
  const messageSenderId = optionalString(from.id, 320);
  const conversation = optionalObject(data.conversation);
  const conversationFrom = conversation ? optionalObject(conversation.from) : null;
  const conversationCustomerSenderId = conversationFrom ? optionalString(conversationFrom.id, 320) : null;
  if (!providerCustomerId || !messageSenderId || !conversationCustomerSenderId || messageSenderId !== conversationCustomerSenderId) {
    return ack({ outcome: "IGNORED_NON_CUSTOMER", providerPageId });
  }

  const messageConversationId = optionalString(message.conversation_id, 320);
  const dataConversationId = conversation ? optionalString(conversation.id, 320) : null;
  if (messageConversationId && dataConversationId && messageConversationId !== dataConversationId) {
    invalid("Pancake conversation ids disagree");
  }
  const providerConversationId = messageConversationId ?? dataConversationId;
  if (!providerConversationId) invalid("Pancake conversation id is missing");

  const result = await new PancakeInboundWebhookService(env.DB).process(
    asPublicAnonymousRequestContext(context),
    { providerPageId, providerMessageId, providerConversationId, providerCustomerId },
  );
  if (result.outcome === "IN_PROGRESS") {
    return Response.json({ data: result }, {
      status: 503,
      headers: { "cache-control": "no-store", "retry-after": "1" },
    });
  }
  return ack(result);
}

function ack(data: unknown): Response {
  return Response.json({ data }, { status: 200, headers: { "cache-control": "no-store" } });
}

async function authenticate(request: Request, configured: string | undefined): Promise<void> {
  const secret = configured?.trim() ?? "";
  if (secret.length < 32) {
    throw new DomainError({
      code: ErrorCode.Internal,
      message: "Pancake webhook authentication is unavailable",
      category: "infrastructure",
      httpStatus: 503,
    });
  }
  const headerToken = optionalString(request.headers.get("x-pino-webhook-token"), 512);
  const authorization = request.headers.get("authorization");
  const bearer = authorization ? /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim() ?? null : null;
  const candidates = [headerToken, bearer].filter((value): value is string => Boolean(value));
  if (candidates.length === 0 || new Set(candidates).size !== 1 || !(await secureEqual(candidates[0]!, secret))) {
    throw new DomainError({
      code: ErrorCode.Unauthorized,
      message: "Pancake webhook authentication failed",
      category: "unauthorized",
      httpStatus: 401,
    });
  }
}

async function secureEqual(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const av = new Uint8Array(a);
  const bv = new Uint8Array(b);
  let diff = av.length ^ bv.length;
  for (let index = 0; index < Math.max(av.length, bv.length); index += 1) {
    diff |= (av[index] ?? 0) ^ (bv[index] ?? 0);
  }
  return diff === 0;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`Pancake ${label} must be an object`);
  return value as Record<string, unknown>;
}
function optionalObject(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  return object(value, "conversation");
}
function requiredString(value: unknown, label: string, max: number): string {
  const normalized = optionalString(value, max);
  if (!normalized) invalid(`Pancake ${label} is missing`);
  return normalized;
}
function optionalString(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid("Pancake webhook string field is invalid");
  const normalized = value.trim();
  if (!normalized || normalized.length > max || [...normalized].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  })) invalid("Pancake webhook string field is invalid");
  return normalized;
}
function methodNotAllowed(): never {
  throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for Pancake webhook", category: "validation", httpStatus: 405 });
}
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}
