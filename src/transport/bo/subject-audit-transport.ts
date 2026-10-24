import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessResourceContext } from "../../modules/access-control/domain/types";
import { RunningClassService } from "../../modules/delivery/application/running-class-service";
import { StudentProfileService } from "../../modules/identity/application/student-profile-service";
import { auditInput, scopeUnresolved, SubjectAuditReader } from "../../platform/audit/subject-audit-reader";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

// Private BO service binding only. No HTTP/global audit alias is added.
export async function dispatchSubjectAudit(env: Env, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  if (request.path.replace(/^\/+|\/+$/g, "") !== "audit/subject" || request.method.toUpperCase() !== "GET") return null;
  await access.authorizeSurfaceEntry(principal, "BO");
  const input = auditInput(request.body);
  // Caller-selected resource/Center cannot widen this resource-derived scope.
  if (request.resource) invalidResource();
  const subjectId = parseCanonicalId(input.subject_id);
  const permission = input.subject_type === "student_profile" ? "student.profile.view" : "delivery.schedule.view";
  const globalScope = await access.getAuthorizedBoFeatureCenterScope(principal, permission).catch(error => {
    // PATH / RUNNING_CLASS grants are still evaluated against actual Class below.
    if (input.subject_type === "running_class" && error instanceof DomainError && error.httpStatus === 403) return { global: false, centerIds: [] };
    throw error;
  });
  let resource: AccessResourceContext = {}, version: number, scopeCenter: string | null = null;
  const classes = new RunningClassService(env.DB), students = new StudentProfileService(env.DB);
  if (input.subject_type === "running_class") {
    const current = await classes.get(parseCanonicalId<"running_class">(subjectId));
    if (!current) denied();
    resource = { centerId: current.centerId, pathId: current.pathProgramId, runningClassId: current.id };
    version = current.version;
    if (!globalScope.global) scopeCenter = current.centerId;
  } else {
    // Student profile audit has no immutable Center provenance. Enrollment in a
    // Center is NOT authority to read a Student's global historical profile.
    if (!globalScope.global) denied();
    const current = await students.get(parseCanonicalId<"student_profile">(subjectId));
    if (!current) denied();
    version = current.version;
  }
  await access.authorizeSurface(principal, "BO", resource);
  await access.authorize(principal, permission, resource);
  const binding = JSON.stringify([principal.userId, permission, resource, globalScope.global, version]);
  const page = await new SubjectAuditReader(env.DB, env.STAFF_PASSWORD_PEPPER ?? "", env.APP_ENV).page(input, binding, scopeCenter);
  // Reauthorize and re-read before releasing results; scope/version changes must
  // never turn an earlier authorization into disclosure after a concurrent move.
  await access.validatePrincipal(principal);
  await access.authorizeSurface(principal, "BO", resource);
  await access.authorize(principal, permission, resource);
  if (globalScope.global) {
    const latestScope = await access.getAuthorizedBoFeatureCenterScope(principal, permission);
    if (!latestScope.global) denied();
  }
  const latest = input.subject_type === "running_class"
    ? await classes.get(parseCanonicalId<"running_class">(subjectId)) : await students.get(parseCanonicalId<"student_profile">(subjectId));
  if (!latest || latest.version !== version) scopeUnresolved();
  return { status: 200, body: { data: page } };
}
function denied(): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Audit history is not permitted", category: "forbidden", httpStatus: 403 }); }
function invalidResource(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Subject audit scope is derived from its subject", category: "validation", httpStatus: 400 }); }
