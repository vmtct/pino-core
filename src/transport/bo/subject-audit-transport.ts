import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessResourceContext } from "../../modules/access-control/domain/types";
import { RunningClassService } from "../../modules/delivery/application/running-class-service";
import { StudentProfileService } from "../../modules/identity/application/student-profile-service";
import { SubscriptionService } from "../../modules/membership/application/subscription-service";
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
  const permission = input.subject_type === "student_profile" ? "student.profile.view" : input.subject_type === "subscription" ? "membership.subscription.view" : "delivery.schedule.view";
  // Only canonical GLOBAL/CENTER intersections have proved historical scope.
  // A separate PATH/Class grant must not bypass this Center read boundary.
  const globalScope = await access.getAuthorizedBoFeatureCenterScope(principal, permission);
  let resource: AccessResourceContext = {}, version: number, scopeCenter: string | null = null;
  const classes = new RunningClassService(env.DB), students = new StudentProfileService(env.DB), subscriptions = new SubscriptionService(env.DB);
  if (input.subject_type === "running_class") {
    const current = await classes.get(parseCanonicalId<"running_class">(subjectId));
    if (!current) denied();
    if (!globalScope.global && !globalScope.centerIds.includes(current.centerId)) denied();
    resource = { centerId: current.centerId, pathId: current.pathProgramId, runningClassId: current.id };
    version = current.version;
    if (!globalScope.global) scopeCenter = current.centerId;
  } else if (input.subject_type === "subscription") {
    // Historical subscription audit events have no immutable Center provenance.
    // Until Core owns such provenance, authorize GLOBAL BO and membership read only.
    // PATH/CENTER/RunningClass grants cannot infer a historical Center via enrollment.
    if (!globalScope.global) denied();
    const current = await subscriptions.get(parseCanonicalId<"subscription">(subjectId));
    if (!current) denied();
    resource = { pathId: current.pathProgramId };
    version = current.version;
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
  const latestScope = await access.getAuthorizedBoFeatureCenterScope(principal, permission);
  if (globalScope.global && !latestScope.global) denied();
  if (!latestScope.global && (!resource.centerId || !latestScope.centerIds.includes(resource.centerId))) denied();
  const latest = input.subject_type === "running_class"
    ? await classes.get(parseCanonicalId<"running_class">(subjectId))
    : input.subject_type === "subscription"
      ? await subscriptions.get(parseCanonicalId<"subscription">(subjectId))
      : await students.get(parseCanonicalId<"student_profile">(subjectId));
  if (!latest || latest.version !== version) scopeUnresolved();
  if (input.subject_type === "subscription" && (!latestScope.global || !("pathProgramId" in latest) || latest.pathProgramId !== resource.pathId)) scopeUnresolved();
  return { status: 200, body: { data: page } };
}
function denied(): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Audit history is not permitted", category: "forbidden", httpStatus: 403 }); }
function invalidResource(): never { throw new DomainError({ code: ErrorCode.InvalidInput, message: "Subject audit scope is derived from its subject", category: "validation", httpStatus: 400 }); }
