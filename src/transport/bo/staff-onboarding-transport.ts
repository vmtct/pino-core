import { runAvatarBootstrap, runStaffAvatarBootstrapForActiveCenters } from "../../modules/pinoria/application/pinoria-avatar-bootstrap";
import type { RequestContext } from "../../app/request-context";
import { provisionPap1020StagingFixtures } from "../../app/pap1020-staging-fixture-provisioning";
import { provisionPap1159G4StagingFixtures } from "../../app/pap1159-g4-staging-fixture-provisioning";
import { StaffOnboardingService, type StaffOnboardingCommand } from "../../app/staff-onboarding-service";
import { StaffPinoriaReadService } from "../../app/staff-pinoria-read-service";
import { StaffPinoriaIdentityCommandService } from "../../app/staff-pinoria-identity-command-service";
import { StaffRegistrationService } from "../../app/staff-registration-service";
import { StaffRegistrationCenterPolicy } from "../../app/staff-registration-selected-center-policy";
import type { StaffPinoriaIdentityChoice } from "../../app/staff-pinoria-identity-provisioning";
import { StaffPrivateDataService } from "../../app/staff-private-data-service";
import { StaffCurrentProfileReadService } from "../../app/staff-current-profile-read-service";
import { StaffCurrentContactEditService } from "../../app/staff-current-contact-edit-service";
import { StaffCurrentPersonEditService } from "../../app/staff-current-person-edit-service";
import { StaffCurrentBankService } from "../../app/staff-current-bank-service";
import { StaffCenterDirectoryReadService } from "../../app/staff-center-directory-read-service";
import { AccessService } from "../../modules/access-control/application/access-service";
import { StaffPasswordAdminService } from "../../modules/access-control/application/staff-password-admin-service";
import type { AccessPrincipal, AccessScopeType } from "../../modules/access-control/domain/types";
import { StaffRecordsService, type OperationalStaffProfile, type StaffProfileInput } from "../../modules/workforce/application/staff-records-service";
import { prepareActiveStaffMemberCommitGuard, requireActiveStaffMember } from "../../modules/workforce/application/staff-record-creation";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchStaffOnboardingTransport(
  env: Env,
  context: RequestContext,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const method = request.method.toUpperCase();
  const access = new AccessService(env.DB);
  const staff = new StaffRecordsService(env.DB, {
    authorize: access.authorize.bind(access),
    authorizeInternalDirectoryRead: async () => Promise.reject(new Error("BO_SUPPORT_READ_ONLY")),
  });
  const piiEnv = env as Env & { STAFF_REGISTRATION_PII_KEY?: string };
  const registration = new StaffRegistrationService(env.DB, env.STAFF_PASSWORD_PEPPER, piiEnv.STAFF_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
  const privateData = new StaffPrivateDataService(env.DB, access, piiEnv.STAFF_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
  if (path === "workforce/staff-registration-settings") {
    if (method === "GET") return { status: 200, body: { data: await registration.getIntakeSettings(principal) } };
    if (method !== "POST") invalid("Staff registration intake settings require GET or POST");
    const body = object(request.body);
    if (typeof body.enabled !== "boolean") invalid("enabled must be boolean");
    return { status: 200, body: { data: await registration.setIntakeEnabled(context, principal, body.enabled) } };
  }
  if (path === "workforce/staff-registration-eligible-roles") {
    if(method!=="GET" || !request.resource?.centerId || Object.keys(request.resource).some(key=>key!=="centerId") || request.body!==undefined)
      invalid("Explicit Staff registration Center is required");
    return {status:200,body:{data:await new StaffRegistrationCenterPolicy(env.DB,access).listEligibleRoles(principal,request.resource.centerId)}};
  }
  if (path === "workforce/staff-registration-requests") {
    if (method !== "GET") invalid("Staff registration review queue requires GET");
    if (request.resource !== undefined) {
      if (Object.keys(request.resource).some(key => key !== "centerId") || !request.resource.centerId || request.body !== undefined)
        invalid("Explicit Staff registration Center resource is required");
      const policy = new StaffRegistrationCenterPolicy(env.DB, access);
      return { status: 200, body: { data: await policy.list(principal, request.resource.centerId) } };
    }
    return { status: 200, body: { data: await registration.listPending(principal) } };
  }
  if (path === "workforce/staff-registration-upload-cleanup") {
    if (method !== "POST") invalid("Staff registration upload cleanup requires POST");
    const body = request.body === undefined ? {} : object(request.body);
    const limit = body.limit === undefined ? 20 : Number(body.limit);
    return { status: 200, body: { data: await registration.retryUploadCleanup(principal, limit) } };
  }
  const registrationReviewMatch = path.match(/^workforce\/staff-registration-requests\/([0-9a-f-]{36})\/(approve|reject)$/);
  if (registrationReviewMatch) {
    if (method !== "POST") invalid("Staff registration review requires POST");
    const idempotencyKey = request.idempotencyKey?.trim();
    if (!idempotencyKey) invalid("Idempotency-Key is required");
    const requestId = parseCanonicalId<"workforce_staff_registration_request">(registrationReviewMatch[1]!);
    const body = object(request.body);
    const scoped = request.resource === undefined ? undefined : (() => {
      if (Object.keys(request.resource).some(key => key !== "centerId") || !request.resource.centerId)
        invalid("Explicit Staff registration Center resource is required");
      if (typeof body.expectedVersion !== "number" || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1)
        invalid("Expected registration version is required");
      return {centerId:parseId<"center">(request.resource.centerId),expectedVersion:body.expectedVersion};
    })();
    if (!scoped && body.expectedVersion !== undefined) invalid("Expected version requires explicit Center scope");
    if (registrationReviewMatch[2] === "approve") {
      if (body.pin !== undefined) invalid("Manager-supplied Staff PIN is not accepted");
      const grants=assignments(body.assignments);
      const approved=await registration.approve(context, principal, requestId, { idempotencyKey, ...(scoped ? {centerReview:scoped} : {}), assignments: grants, pinoriaIdentity: registrationPinoriaIdentity(body.pinoriaIdentity), ...(body.existingStaffMemberId === undefined ? {} : { existingStaffMemberId: parseCanonicalId<"staff_member">(string(body.existingStaffMemberId)) }) });
      for(const center of new Set(grants.filter(g=>g.scopeType==="CENTER"&&g.scopeId).map(g=>g.scopeId!))){
        await runAvatarBootstrap(env.DB,context,{kind:"STAFF",id:approved.staffMemberId},parseCanonicalId<"center">(center));
      }
      return { status: 201, body: { data: approved } };
    }
    const reason = string(body.reason).trim();
    if (!reason) invalid("A rejection reason is required");
    return { status: 200, body: { data: await registration.reject(context, principal, requestId, { idempotencyKey, reason, ...(scoped ? {centerReview:scoped} : {}) }) } };
  }
  if (path === "access/users" || path === "workforce/staff-records") {
    if (method !== "GET") invalid("Staff onboarding support reads require GET");
    if (path === "workforce/staff-records" && request.resource !== undefined) {
      // PAP-1536: explicit Center reads never fall back to the GLOBAL directory.
      if (!request.resource || Object.keys(request.resource).length !== 1 || !Object.hasOwn(request.resource, "centerId") || request.body !== undefined)
        invalid("Exactly one canonical Staff directory Center is required");
      return { status: 200, body: { data: await new StaffCenterDirectoryReadService(env.DB, access).list(principal, request.resource.centerId) } };
    }
    await access.authorizeSurface(principal, "BO", {});
    if (path === "access/users") return { status: 200, body: { data: await access.listUsers(principal, {}) } };
    return { status: 200, body: { data: await staff.listAdminBroad(principal) } };
  }
  const originalLinkMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/private\/registration-link$/);
  if (originalLinkMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff registration link route not found", category: "not_found", httpStatus: 404 });
    if (method !== "GET" || !request.resource || Object.keys(request.resource).length !== 1 ||
      !Object.hasOwn(request.resource, "centerId") || request.body !== undefined || request.idempotencyKey !== undefined)
      invalid("Staff registration link requires GET and exactly one selected Center");
    const staffMemberId = parseId<"staff_member">(originalLinkMatch[1]!);
    const centerId = parseId<"center">(request.resource.centerId);
    const data = await privateData.resolveApprovedRegistrationLink(context, principal, staffMemberId, centerId);
    return { status: 200, body: { data } };
  }
  // PAP-2488: current operational profile is distinct from original registration evidence.
  const currentProfileMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/current-profile$/);
  if (currentProfileMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff current profile route not found", category: "not_found", httpStatus: 404 });
    if (method !== "GET" || !request.resource || Object.keys(request.resource).length !== 1 ||
      !Object.hasOwn(request.resource, "centerId") || request.body !== undefined || request.idempotencyKey !== undefined)
      invalid("Staff current profile requires GET and exactly one selected Center");
    const data = await new StaffCurrentProfileReadService(env.DB, access).get(context, principal, currentProfileMatch[1], request.resource.centerId);
    return { status: 200, body: { data } };
  }

  // PAP-2488: explicit current Staff contact correction, never original evidence or login identity.
  const contactCorrectionMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/current-contact-correction$/);
  if (contactCorrectionMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff contact correction route not found", category: "not_found", httpStatus: 404 });
    if (method !== "POST" || !request.resource || Object.keys(request.resource).length !== 1 ||
        !Object.hasOwn(request.resource, "centerId") || request.body === undefined || request.idempotencyKey !== undefined)
      invalid("Staff contact correction requires POST, exact selected Center and explicit CAS body");
    const data = await new StaffCurrentContactEditService(env.DB, access).update(context, principal,
      contactCorrectionMatch[1], request.resource.centerId, request.body);
    return { status: 200, body: { data } };
  }


  // PAP-2517/PAP-2534: explicit canonical Person demographics/mobile correction through existing Staff edit authority.
  const personCorrectionMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/current-person-correction$/);
  if (personCorrectionMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff Person correction route not found", category: "not_found", httpStatus: 404 });
    if (method !== "POST" || !request.resource || Object.keys(request.resource).length !== 1 ||
        !Object.hasOwn(request.resource, "centerId") || request.body === undefined || request.idempotencyKey !== undefined)
      invalid("Staff Person correction requires POST, exact selected Center and explicit Person CAS body");
    const data = await new StaffCurrentPersonEditService(env.DB, access).update(context, principal,
      personCorrectionMatch[1], request.resource.centerId, request.body);
    return { status: 200, body: { data } };
  }

  // PAP-2537: current encrypted bank snapshot, separate from immutable registration evidence.
  const currentBankMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/(current-bank-profile|current-bank-correction)$/);
  if (currentBankMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff current bank route not found", category: "not_found", httpStatus: 404 });
    const read = currentBankMatch[2] === "current-bank-profile";
    if (method !== (read ? "GET" : "POST") || !request.resource || Object.keys(request.resource).length !== 1 ||
        !Object.hasOwn(request.resource, "centerId") || (read ? request.body !== undefined : request.body === undefined) ||
        request.idempotencyKey !== undefined)
      invalid("Staff current bank requires exact selected Center and explicit operation");
    const service = new StaffCurrentBankService(env.DB, access, piiEnv.STAFF_REGISTRATION_PII_KEY?.trim() ?? "");
    const data = read
      ? await service.get(context, principal, currentBankMatch[1], request.resource.centerId)
      : await service.update(context, principal, currentBankMatch[1], request.resource.centerId, request.body);
    return { status: 200, body: { data } };
  }


  // PAP-2444: exact original registration read, not a general Staff private export.
  const originalEvidenceMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/private\/registrations\/([0-9a-f-]{36})$/);
  if (originalEvidenceMatch) {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff registration evidence route not found", category: "not_found", httpStatus: 404 });
    if (method !== "GET" || !request.resource || Object.keys(request.resource).length !== 1 ||
      !Object.hasOwn(request.resource, "centerId") || request.body !== undefined || request.idempotencyKey !== undefined)
      invalid("Original Staff registration evidence requires GET and exactly one selected Center");
    const staffMemberId = parseId<"staff_member">(originalEvidenceMatch[1]!);
    const registrationId = parseId<"workforce_staff_registration_request">(originalEvidenceMatch[2]!);
    const centerId = parseId<"center">(request.resource.centerId);
    const verifyRecord = async () => {
      await access.authorizeSurface(principal, "BO", { centerId });
      await access.authorize(principal, "staff.record.view", { centerId, targetStaffMemberId: staffMemberId });
    };
    await verifyRecord();
    const data = await privateData.getApprovedRegistrationEvidence(context, principal, staffMemberId, registrationId, centerId);
    await verifyRecord();
    return { status: 200, body: { data } };
  }
  const privateDocumentMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/private\/documents\/([0-9a-f-]{36})$/);
  if (privateDocumentMatch) {
    if (method !== "GET") invalid("Staff private document read requires GET");
    const centerId = optionalCenterId(request.body);
    await access.authorizeSurface(principal, "BO", centerId ? { centerId } : {});
    const result = await privateData.document(context, principal, parseCanonicalId<"staff_member">(privateDocumentMatch[1]!), parseCanonicalId<"staff_private_document">(privateDocumentMatch[2]!), centerId);
    return { status: 200, body: { data: { ...result.metadata, bytes: result.bytes } } };
  }
  const privateMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/private$/);
  if (privateMatch) {
    if (method !== "GET") invalid("Staff private data read requires GET");
    const centerId = optionalCenterId(request.body);
    await access.authorizeSurface(principal, "BO", centerId ? { centerId } : {});
    const staffMemberId = parseCanonicalId<"staff_member">(privateMatch[1]!);
    const legacy = await privateData.get(context, principal, staffMemberId, centerId);
    if (context.environment === "staging" || context.environment === "development") {
      // PAP-2537: a corrected current bank snapshot must not be presented as the old
      // registration bank by the legacy private route. Preserve its existing independent
      // authority, and require explicit same-Center current provenance before disclosure.
      await privateData.authorize(principal, staffMemberId, centerId);
      const marker = await env.DB.prepare(
        "SELECT version,source_center_id FROM workforce_staff_bank_profile_versions WHERE staff_member_id=? ORDER BY version DESC LIMIT 1",
      ).bind(staffMemberId).first<{version:number;source_center_id:string}>();
      if (marker) {
        if (!centerId || marker.source_center_id !== centerId)
          throw new DomainError({code:ErrorCode.Conflict,message:"Current Staff bank requires exact selected Center",category:"conflict",httpStatus:409});
        const current = await new StaffCurrentBankService(env.DB, access, piiEnv.STAFF_REGISTRATION_PII_KEY?.trim() ?? "").get(context, principal, staffMemberId, centerId);
        if (current.status !== "AVAILABLE" || !current.profile || current.profileVersion !== marker.version)
          throw new DomainError({code:ErrorCode.Conflict,message:"Current Staff bank could not be verified; reload",category:"conflict",httpStatus:409});
        await privateData.authorize(principal, staffMemberId, centerId);
        const confirmed = await env.DB.prepare(
          "SELECT version,source_center_id FROM workforce_staff_bank_profile_versions WHERE staff_member_id=? ORDER BY version DESC LIMIT 1",
        ).bind(staffMemberId).first<{version:number;source_center_id:string}>();
        if (JSON.stringify(confirmed) !== JSON.stringify(marker))
          throw new DomainError({code:ErrorCode.Conflict,message:"Current Staff bank changed; reload",category:"conflict",httpStatus:409});
        await access.authorizeSurface(principal, "BO", { centerId });
        await access.authorize(principal, "staff.record.view", { centerId, targetStaffMemberId: staffMemberId });
        await privateData.authorize(principal, staffMemberId, centerId);
        const bank = current.profile;
        legacy.bank = bank.bankName || bank.bankAccountNumber || bank.bankAccountHolder || bank.bankBranch
          ? {name:bank.bankName,accountNumber:bank.bankAccountNumber,accountHolder:bank.bankAccountHolder,branch:bank.bankBranch} : null;
      }
    }
    return { status: 200, body: { data: legacy } };
  }
  const pinoriaMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/pinoria$/);
  if (pinoriaMatch) {
    if (method !== "GET") invalid("Staff Pinoria read requires GET");
    await access.authorizeSurface(principal, "BO", {});
    const staffMemberId = parseCanonicalId<"staff_member">(pinoriaMatch[1]!);
    await staff.get(principal, staffMemberId);
    return { status: 200, body: { data: await new StaffPinoriaReadService(env.DB).get(staffMemberId) } };
  }
  const statusMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})\/status$/);
  if (statusMatch) {
    if (method !== "POST") invalid("Staff status management requires POST");
    await access.authorizeSurface(principal, "BO", {});
    const body = object(request.body);
    const status = string(body.status);
    if (status !== "active" && status !== "inactive") invalid("Staff status must be active or inactive");
    await staff.setStatus(context, principal, parseCanonicalId<"staff_member">(statusMatch[1]!), status);
    return { status: 200, body: { data: { status } } };
  }
  const recordMatch = path.match(/^workforce\/staff-records\/([0-9a-f-]{36})$/);
  if (recordMatch) {
    await access.authorizeSurface(principal, "BO", {});
    const staffMemberId = parseCanonicalId<"staff_member">(recordMatch[1]!);
    if (method === "GET") {
      const profile = await staff.get(principal, staffMemberId);
      return { status: 200, body: { data: operationalProfile(profile) } };
    }
    if (method === "POST") {
      await staff.update(context, principal, staffMemberId, staffPatch(request.body));
      const profile = await staff.get(principal, staffMemberId);
      return { status: 200, body: { data: operationalProfile(profile) } };
    }
    invalid("Staff record management requires GET or POST");
  }
  const passwordResetMatch = path.match(/^access\/users\/([0-9a-f-]{36})\/staff-password\/reset$/);
  if (passwordResetMatch) {
    if (method !== "POST") invalid("Staff password reset requires POST");
    const body = object(request.body);
    if (Object.keys(body).length !== 0) invalid("Staff password reset does not accept a Manager-supplied password or other body fields");
    const idempotencyKey = request.idempotencyKey?.trim();
    if (!idempotencyKey) invalid("Idempotency-Key is required");
    const result = await new StaffPasswordAdminService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "", {
      assertActive: (staffMemberId) => requireActiveStaffMember(env.DB, staffMemberId),
      prepareCommitGuard: (staffMemberId) => prepareActiveStaffMemberCommitGuard(env.DB, staffMemberId),
    }).reset(context, principal, parseCanonicalId<"access_user">(passwordResetMatch[1]!), idempotencyKey);
    return { status: 200, body: { data: result } };
  }
  if (path !== "workforce/staff-onboarding") return null;
  if (method !== "POST") invalid("Staff onboarding requires POST");
  const body = object(request.body);
  const commandType = string(body.commandType);
  const idempotencyKey = request.idempotencyKey?.trim();
  if (!idempotencyKey) invalid("Idempotency-Key is required");
  if (commandType === "PROVISION_PAP1020_STAGING_FIXTURES") {
    if (Object.keys(body).sort().join(",") !== "commandType,password") invalid("Only fixture command and password are accepted");
    const result = await provisionPap1020StagingFixtures(env, context, principal, body.password);
    return { status: 201, body: { data: result } };
  }
  if (commandType === "PROVISION_PAP1159_G4_STAGING_FIXTURES") {
    if (Object.keys(body).sort().join(",") !== "commandType,founderPassword,managerPassword")
      invalid("PAP1159 G4 command accepts only distinct fixture passwords");
    const result = await provisionPap1159G4StagingFixtures(env, context, principal, body.founderPassword, body.managerPassword);
    return { status: 201, body: { data: result } };
  }
  if (commandType === "ONBOARD_STAFF_WITH_ACCESS" || commandType === "PROVISION_ACCESS_FOR_STAFF") throw new DomainError({ code: ErrorCode.WorkforceStaffOnboardingConflict, message: "Direct Access provisioning is retired; use Staff registration and password approval", category: "conflict", httpStatus: 409 });
  if (commandType === "RESOLVE_PINORIA_IDENTITY") {
    await access.authorizeSurface(principal, "BO", {});
    await access.authorize(principal, "staff.record.update", {});
    const staffMemberId = parseCanonicalId<"staff_member">(string(body.staffMemberId));
    const mode = string(body.mode);
    if (mode !== "CREATE_STAFF_ONLY_PERSON" && mode !== "LINK_EXISTING_STUDENT") invalid("Pinoria identity mode is invalid");
    const studentProfileId = mode === "LINK_EXISTING_STUDENT"
      ? parseCanonicalId<"student_profile">(string(body.studentProfileId))
      : null;
    if (mode === "CREATE_STAFF_ONLY_PERSON" && body.studentProfileId !== undefined) invalid("CREATE_STAFF_ONLY_PERSON does not accept studentProfileId");
    await staff.get(principal, staffMemberId);
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey,
      body: { commandType, staffMemberId, mode, studentProfileId },
    });
    const result = await new StaffPinoriaIdentityCommandService(env.DB).execute(
      context,
      staffMemberId,
      mode,
      studentProfileId,
      evidence,
    );
    await runStaffAvatarBootstrapForActiveCenters(env.DB,context,staffMemberId);
    return { status: 200, body: { data: result } };
  }
  if (commandType !== "ONBOARD_STAFF_RECORD_ONLY") invalid("Unsupported staff onboarding command");
  const command: StaffOnboardingCommand = { commandType, idempotencyKey, staff: staffInput(body.staff) };
  const result = await new StaffOnboardingService(env.DB).execute(context, principal, command);
  return { status: 201, body: { data: result } };
}

function registrationPinoriaIdentity(value: unknown): StaffPinoriaIdentityChoice {
  const source = object(value);
  const mode = string(source.mode);
  if (mode === "CREATE_STAFF_ONLY_PERSON") {
    if (source.studentProfileId !== undefined) invalid("CREATE_STAFF_ONLY_PERSON does not accept studentProfileId");
    return { mode };
  }
  if (mode === "LINK_EXISTING_STUDENT") {
    return { mode, studentProfileId: parseCanonicalId<"student_profile">(string(source.studentProfileId)) };
  }
  invalid("Pinoria identity mode is invalid");
}

function staffInput(value: unknown): { displayLabel: string } & StaffProfileInput {
  const source = object(value);
  const result: Record<string, string | null> = { displayLabel: string(source.displayLabel) };
  const optionalFields = ["email", "mobile", "employmentType", "department", "roleLabel", "dateOfBirth", "gender", "governmentId", "governmentIdIssueDate", "governmentIdIssuePlace", "legalAddress", "startDate"] as const;
  for (const field of optionalFields) {
    if (source[field] === undefined) continue;
    if (source[field] === null) result[field] = null;
    else result[field] = string(source[field]);
  }
  return result as unknown as { displayLabel: string } & StaffProfileInput;
}

function staffPatch(value: unknown): StaffProfileInput {
  const source = object(value);
  const allowed = ["displayLabel", "email", "mobile", "employmentType", "department", "roleLabel", "dateOfBirth", "gender", "governmentId", "governmentIdIssueDate", "governmentIdIssuePlace", "legalAddress", "startDate"] as const;
  const result: Record<string, string | null> = {};
  for (const field of allowed) {
    if (source[field] === undefined) continue;
    if (source[field] === null) result[field] = null;
    else result[field] = string(source[field]);
  }
  if (!Object.keys(result).length) invalid("At least one staff field is required");
  return result;
}

function operationalProfile(profile: OperationalStaffProfile) { return profile; }

function optionalCenterId(value: unknown) {
  if (value === undefined) return undefined;
  const body = object(value);
  if (body.centerId === undefined || body.centerId === null || body.centerId === "") return undefined;
  return parseId<"center">(body.centerId);
}

function assignments(value: unknown) {
  if (!Array.isArray(value)) invalid("Role assignments are required");
  return value.map((entry) => {
    const item = object(entry);
    const scopeType = string(item.scopeType) as AccessScopeType;
    if (!(["GLOBAL", "CENTER", "PATH", "RUNNING_CLASS"] as const).includes(scopeType)) invalid("Invalid role scope");
    return {
      roleId: parseId<"access_role">(item.roleId),
      scopeType,
      scopeId: item.scopeId === null ? null : parseId(item.scopeId),
      ...(item.effectiveFrom === undefined ? {} : { effectiveFrom: string(item.effectiveFrom) }),
      ...(item.effectiveUntil === undefined ? {} : { effectiveUntil: item.effectiveUntil === null ? null : string(item.effectiveUntil) }),
    };
  });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("A JSON object is required");
  return value as Record<string, unknown>;
}
function string(value: unknown): string { if (typeof value !== "string") invalid("A string value is required"); return value; }
function parseId<TKind extends string>(value: unknown) { try { return parseCanonicalId<TKind>(string(value)); } catch { invalid("A canonical ID is required"); } }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
