// PAP-1885 — Parent-linked Afterschool User & PIN (Epic PAP-1832 PNR-IDENTITY).
// S1-D: privileged BO service-binding ONLY, never a public anonymous HTTP route.
// No global legacy PIN right, no PIN in URLs, audit or credentials readback.
import { readPersonAccountPickerPage } from "../../modules/identity/application/person-account-picker";
import { readAfterschoolAccountPage } from "../../modules/identity/application/afterschool-account-directory";
import { readAfterschoolHistoryPage } from "../../modules/identity/application/afterschool-history-reader";
import { ParentCenterMembershipReadService } from "../../modules/identity/application/parent-center-membership-read-service";
import { AfterschoolHistoryCursor } from "./afterschool-history-cursor";
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { AfterschoolPinIssueCommand } from "../../modules/identity/application/afterschool-pin-issue-command";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
function unavailable(): never {
  throw new DomainError({
    code: ErrorCode.DatabaseUnavailable, message: "PIN issuance is unavailable",
    category: "infrastructure", httpStatus: 503,
  });
}

export async function dispatchAfterschoolPinIssueTransport(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const queryStart = path.indexOf("?");
  const pathname = queryStart === -1 ? path : path.slice(0, queryStart);
  if (pathname === "identity/afterschool-users/person-options") {
    return readPersonPicker(env, context, access, principal, request, new URLSearchParams(
      queryStart === -1 ? "" : path.slice(queryStart + 1),
    ));
  }
  if (pathname === "identity/afterschool-users") {
    return readDirectory(env, context, access, principal, request, new URLSearchParams(
      queryStart === -1 ? "" : path.slice(queryStart + 1),
    ));
  }
  const history = /^identity\/afterschool-users\/([0-9a-f-]{36})\/history$/.exec(pathname);
  if (history) return readHistory(env, context, access, principal, request, history[1]!, new URLSearchParams(
    queryStart === -1 ? "" : path.slice(queryStart + 1),
  ));
  const personIssue = /^identity\/afterschool-users\/person\/([0-9a-f-]{36})\/pin\/issue-initial$/.exec(path);
  if (personIssue) {
    if (request.method.toUpperCase() !== "POST") invalid("Person account activation requires POST");
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0)
      invalid("Person account activation accepts an empty body");
    const selectedRaw = request.resource?.centerId;
    if (typeof selectedRaw !== "string") invalid("Explicit selected BO Center required");
    const selectedCenterId = parseCanonicalId<"center">(selectedRaw);
    const personId = parseCanonicalId<"person">(personIssue[1]!);
    const pinPepper = env.PARENT_PIN_PEPPER;
    if (!pinPepper || pinPepper.length < 16) unavailable();

    const command = new AfterschoolPinIssueCommand(env.DB, access, pinPepper);
    const created = await command.issueForPerson({ context, principal, personId, selectedCenterId });
    return { status: 201, body: { data: {
      personId, centerId: selectedCenterId, temporaryPin: created.temporaryPin,
      expiresAt: created.expiresAt, credentialVersion: created.credentialVersion,
    } } };
  }
  const match = /^identity\/afterschool-users\/([0-9a-f-]{36})\/pin\/(issue-initial|reset)$/.exec(path);
  if (!match) return null;
  if (request.method.toUpperCase() !== "POST") invalid("Afterschool PIN command requires POST");
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, "confirmedPhone"))
    invalid("Only confirmedPhone is accepted");
  const phone = (body as Record<string, unknown>).confirmedPhone;
  if (typeof phone !== "string" || phone.length < 8 || phone.length > 32)
    invalid("Independently confirmed full PHONE is required");
  const selectedRaw = request.resource?.centerId;
  if (typeof selectedRaw !== "string") invalid("Explicit selected BO Center required");
  const selectedCenterId = parseCanonicalId<"center">(selectedRaw);
  const parentId = parseCanonicalId<"parent_user">(match[1]!);
  const pinPepper = env.PARENT_PIN_PEPPER;
  if (!pinPepper || pinPepper.length < 16) unavailable();

  // The BO transport upstream resolves a real authenticated Staff session.
  // Command checks effective permission and Center/Parent/PHONE; INSERT
  // separately rechecks every mutable predicate in the same D1 statement.
  const command = new AfterschoolPinIssueCommand(env.DB, access, pinPepper);
  const input = { context, principal, parentId, selectedCenterId, confirmedPhone: phone };
  const resetting = match[2] === "reset";
  const created = resetting ? await command.reset(input) : await command.issue(input);
  // Temporary PIN is returned ONCE to the already-authorized caller and is
  // never exposed by a subsequent GET, query string, audit or logger.
  return { status: resetting ? 200 : 201, body: { data: {
    parentId, centerId: selectedCenterId, temporaryPin: created.temporaryPin,
    expiresAt: created.expiresAt, credentialVersion: created.credentialVersion,
  } } };
}

async function readPersonPicker(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
  query: URLSearchParams,
) {
  if (request.method.toUpperCase() !== "GET" || request.body != null)
    invalid("Person picker requires GET without a body");
  if ([...query.keys()].some(key => key !== "limit" && key !== "afterPersonId") ||
      query.getAll("limit").length > 1 || query.getAll("afterPersonId").length > 1)
    invalid("Unexpected or repeated Person picker query parameter");
  const raw = query.get("limit");
  if (raw !== null && !/^[0-9]{1,2}$/.test(raw)) invalid("Invalid Person picker page size");
  const limit = raw === null ? 25 : Number(raw);
  if (limit < 1 || limit > 50) invalid("Invalid Person picker page size");
  const cursor = query.get("afterPersonId");
  const centerId = await authorizeDirectory(env, context, access, principal, request);
  const rolePermissions = [
    ["Student", "student.profile.view"],
    ["Parent", "identity.parent_directory.view"],
    ["Guest", "identity.mytime_guest.view"],
    ["Staff", "staff.record.view"],
  ] as const;
  const readRoles = async () => {
    const decisions = await Promise.all(rolePermissions.map(async ([role, permission]) => {
      const [allowed] = await access.evaluateAnyFeatureResources(principal, "BO", [permission], [{ centerId }]);
      return allowed ? role : null;
    }));
    return new Set(decisions.filter(role => role !== null));
  };
  const readableRoles = await readRoles();
  const canReadSubscriptionScope = async () => {
    const [allowed] = await access.evaluateAnyFeatureResources(
      principal, "BO", ["membership.subscription.view"], [{ centerId }],
    );
    return allowed === true;
  };
  const includeInheritedParentScope = readableRoles.has("Student") && await canReadSubscriptionScope();
  const page = await readPersonAccountPickerPage(env.DB, {
    centerId, readableRoles, limit, includeInheritedParentScope,
    ...(cursor === null ? {} : { afterPersonId: parseCanonicalId<"person">(cursor) }),
  });
  await access.validatePrincipal(principal);
  await authorizeDirectory(env, context, access, principal, request);
  const currentRoles = await readRoles();
  if ([...readableRoles].some(role => !currentRoles.has(role)) ||
      (includeInheritedParentScope && !await canReadSubscriptionScope())) {
    throw new DomainError({
      code: ErrorCode.AccessPermissionDenied, message: "Person picker access changed",
      category: "forbidden", httpStatus: 403,
    });
  }
  return { status: 200, body: { data: { ...page, scopeCenterId: centerId } } };
}

async function readDirectory(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
  query: URLSearchParams,
) {
  if (request.method.toUpperCase() !== "GET") invalid("Afterschool accounts directory requires GET");
  const centerId = await authorizeDirectory(env, context, access, principal, request);
  if ([...query.keys()].some(key => key !== "limit" && key !== "afterParentId") ||
      query.getAll("limit").length > 1 || query.getAll("afterParentId").length > 1) {
    invalid("Unexpected or repeated Afterschool pagination parameter");
  }
  const limit = query.get("limit");
  if (limit !== null && !/^\d{1,2}$/.test(limit)) invalid("Invalid Afterschool page size");
  const afterParentId = query.get("afterParentId");

  const page = await readAfterschoolAccountPage(env.DB, {
    authorizedCenterId: centerId,
    ...(limit === null ? {} : { limit: Number(limit) }),
    ...(afterParentId === null ? {} : { afterParentId: parseCanonicalId<"parent_user">(afterParentId) }),
  });
  return { status: 200, body: { data: { ...page, scopeCenterId: centerId } } };
}

async function authorizeDirectory(env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  if (context.actor?.actorType !== "user" || context.actor.actorId !== principal.userId) {
    throw new DomainError({
      code: ErrorCode.Unauthorized, message: "Verified BO identity required",
      category: "unauthorized", httpStatus: 401,
    });
  }
  const selectedCenter = request.resource?.centerId;
  if (typeof selectedCenter !== "string") invalid("Explicit selected BO Center required");
  const centerId = parseCanonicalId<"center">(selectedCenter);
  await access.authorizeSurface(principal, "BO", { centerId });
  await access.authorize(principal, "identity.parent_directory.view", { centerId });
  const [canManageAccounts] = await access.evaluateAnyFeatureResources(
    principal, "BO", ["identity.afterschool_pin.issue", "identity.afterschool_pin.reset"], [{ centerId }],
  );
  if (!canManageAccounts && !(await access.hasFounderCenterAuthority(principal, centerId))) {
    throw new DomainError({
      code: ErrorCode.AccessPermissionDenied, message: "Afterschool directory access is not permitted",
      category: "forbidden", httpStatus: 403,
    });
  }
  const activeCenter = await env.DB.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first();
  if (!activeCenter) {
    throw new DomainError({
      code: ErrorCode.NotFound, message: "Selected active Center was not found",
      category: "not_found", httpStatus: 404,
    });
  }
  return centerId;
}

async function readHistory(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal,
  request: BoAccessRequest, parentRaw: string, query: URLSearchParams,
) {
  if (request.method.toUpperCase() !== "GET" || request.body != null) invalid("Afterschool history requires GET without body");
  if ([...query.keys()].some(key => key !== "limit" && key !== "cursor") ||
      query.getAll("limit").length > 1 || query.getAll("cursor").length > 1) invalid("Unexpected or repeated history query");
  const rawLimit = query.get("limit");
  if (rawLimit !== null && !/^\d{1,2}$/.test(rawLimit)) invalid("Invalid history page size");
  const limit = rawLimit === null ? 25 : Number(rawLimit);
  if (limit < 1 || limit > 50) invalid("Invalid history page size");
  const parentId = parseCanonicalId<"parent_user">(parentRaw);
  const centerId = await authorizeDirectory(env, context, access, principal, request);
  const requireVisibleAccount = async () => {
    const membership = await new ParentCenterMembershipReadService(env.DB).read({
      parentId, selectedCenterId: centerId, authorizedCenterIds: [centerId],
    });
    const exists = membership && await env.DB.prepare("SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=?").bind(parentId).first();
    if (!exists) throw new DomainError({ code: ErrorCode.NotFound, message: "Afterschool account not found", category: "not_found", httpStatus: 404 });
  };
  await requireVisibleAccount();
  const cursor = new AfterschoolHistoryCursor(env.STAFF_PASSWORD_PEPPER ?? "", JSON.stringify([env.APP_ENV, principal.userId, parentId, centerId]));
  const token = query.get("cursor");
  const page = await readAfterschoolHistoryPage(env.DB, {
    parentId, authorizedCenterId: centerId, environment: env.APP_ENV, limit,
    ...(token === null ? {} : { position: await cursor.decode(token) }),
  });
  const nextCursor = page.nextPosition ? await cursor.encode(page.nextPosition) : null;
  // No results leave the service before current access and membership are rechecked.
  await access.validatePrincipal(principal);
  await authorizeDirectory(env, context, access, principal, request);
  await requireVisibleAccount();
  return { status: 200, body: { data: { events: page.events, nextCursor } } };
}
