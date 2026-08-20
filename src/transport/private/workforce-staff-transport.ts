import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { StaffRecordsService } from "../../modules/workforce/application/staff-records-service";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export type WorkforceStaffPrivateRequest =
  | { operation: "profile.get_self" }
  | { operation: "documents.list_self" }
  | { operation: "documents.get_self"; documentId: string };

export type WorkforceStaffPrivateResponse =
  | { kind: "json"; body: unknown; headers: Readonly<Record<string, string>> }
  | { kind: "stream"; body: R2ObjectBody; headers: Readonly<Record<string, string>> };

/** Private service-binding transport. It is deliberately not registered on the public HTTP router. */
export async function executeWorkforceStaffPrivateRequest(service: StaffRecordsService, principal: AccessPrincipal, request: WorkforceStaffPrivateRequest): Promise<WorkforceStaffPrivateResponse> {
  if (request.operation === "profile.get_self") return privateJson(await service.getSelfProfile(principal));
  if (request.operation === "documents.list_self") return privateJson(await service.listSelfDocuments(principal));
  const delivery = await service.getSelfDocument(principal, parseCanonicalId<"staff_document">(request.documentId));
  return { kind: "stream", body: delivery.body, headers: delivery.headers };
}

function privateJson(body: unknown): WorkforceStaffPrivateResponse { return { kind: "json", body, headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff" } }; }
