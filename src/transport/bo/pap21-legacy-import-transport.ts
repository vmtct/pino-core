import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { Pap21LegacyImportService, type Pap21Database, type Pap21ImportEnvelope } from "../../modules/legacy-import/application/pap21-legacy-import-service";
import { readSubscriptionUnitWriteMode } from "../../modules/membership/application/subscription-unit-runtime-mode";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";

type Result = { status: number; body: unknown };
type Pap21Env = { DB: Pap21Database };

export async function dispatchPap21LegacyImportTransport(
  env: Pap21Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<Result | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "legacy-imports/pap21/dry-run" && path !== "legacy-imports/pap21/execute") return null;
  if (request.method.toUpperCase() !== "POST") invalid("PAP21 legacy import endpoints require POST");
  await access.authorizeSurfaceEntry(principal, "BO");
  await requireFounder(env.DB, principal);
  const envelope = request.body as Pap21ImportEnvelope;
  const service = new Pap21LegacyImportService(env.DB, undefined, await readSubscriptionUnitWriteMode(env.DB, context.environment));
  if (path.endsWith("/dry-run")) return { status: 200, body: { data: await service.dryRun(envelope) } };
  if (!request.idempotencyKey || request.idempotencyKey !== envelope?.bundleDigest) invalid("PAP21 execute idempotency key must equal bundleDigest");
  const applied = await service.execute(context, principal, envelope);
  return { status: applied.imported ? 201 : 200, body: { data: applied } };
}

async function requireFounder(db: Pap21Database, principal: AccessPrincipal): Promise<void> {
  const now = new Date().toISOString();
  const row = await db.prepare(`
    SELECT 1 present
    FROM access_role_assignments a
    JOIN access_roles r ON r.id=a.role_id
    JOIN access_users u ON u.id=a.user_id
    WHERE a.user_id=? AND a.status='active' AND u.status='active' AND r.status='active'
      AND r.role_key='founder' AND r.role_type='system'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from<=? AND (a.effective_until IS NULL OR ?<a.effective_until)
    LIMIT 1
  `).bind(principal.userId, now, now).first<{ present: number }>();
  if (!row) throw new DomainError({ code: ErrorCode.AccessProtectedFounder, message: "PAP21 legacy import requires authenticated Founder authority", category: "forbidden", httpStatus: 403 });
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
