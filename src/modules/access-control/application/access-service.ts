import type { RequestContext } from "../../../app/request-context";
import { commandReplayEvidence } from "../../../transport/command-replay-evidence";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { evaluateBoSurfaceEntryEntitlement, evaluateFeatureAuthorization, evaluateFeatureEntryAuthorization, evaluateSurfaceEntitlement } from "../domain/authorization";
import { getPermissionDefinition, PERMISSION_REGISTRY } from "../domain/permission-registry";
import { isReservedStaffFoundationKey, matchesStaffFoundationRole } from "../domain/staff-foundation-role";
import { projectPermissionCatalog } from "./permission-platform-applicability";
import type {
  AccessPrincipal,
  AccessResourceContext,
  AccessScopeType,
  StaffMemberAccessProof,
  TeamSurface,
  VerifiedAccessIdentity,
} from "../domain/types";
import { AccessRepository } from "../infrastructure/d1/access-repository";
import { admitInitialFounderManagerBinding } from "../infrastructure/d1/founder-manager-binding-admission";
import { revokeFounderManagerBinding } from "../infrastructure/d1/founder-manager-binding-revoke";
import { expandFounderManagerBinding } from "../infrastructure/d1/founder-manager-binding-expand";

export class AccessService {
  private readonly repository: AccessRepository;
  private readonly memoizeReads: boolean;
  private readonly userStateCache = new Map<string, Promise<{ staffMemberId: string | null; status: string } | null>>();
  private readonly effectiveGrantsCache = new Map<string, Promise<import("../domain/types").EffectiveGrant[]>>();

  constructor(private readonly db: D1Database, options?: { memoizeReads?: boolean }) {
    this.repository = new AccessRepository(db);
    this.memoizeReads = options?.memoizeReads === true;
  }

  private getUserStateMemo(userId: CanonicalId<"access_user">) {
    if (!this.memoizeReads) return this.repository.getUserState(userId);
    let pending = this.userStateCache.get(userId);
    if (!pending) {
      pending = this.repository.getUserState(userId);
      this.userStateCache.set(userId, pending);
      pending.catch(() => { this.userStateCache.delete(userId); });
    }
    return pending;
  }

  private listEffectiveGrantsMemo(userId: CanonicalId<"access_user">, at?: string) {
    if (!this.memoizeReads) return this.repository.listEffectiveGrants(userId, at ?? new Date().toISOString());
    const cacheKey = at === undefined ? userId : `${userId}\0${at}`;
    let pending = this.effectiveGrantsCache.get(cacheKey);
    if (!pending) {
      pending = this.repository.listEffectiveGrants(userId, at ?? new Date().toISOString());
      this.effectiveGrantsCache.set(cacheKey, pending);
      pending.catch(() => { this.effectiveGrantsCache.delete(cacheKey); });
    }
    return pending;
  }

  async resolvePrincipal(identity: VerifiedAccessIdentity, boundAt = new Date().toISOString()): Promise<AccessPrincipal> {
    const bySubject = await this.repository.findIdentityBySubject(identity.subject);
    if (bySubject) {
      const principal = this.repository.toPrincipal(bySubject, identity.subject);
      if (!principal) userInactive();
      return principal;
    }

    const normalizedEmail = identity.email.trim().toLowerCase();
    const byEmail = await this.repository.findIdentityByEmail(normalizedEmail);
    if (!byEmail) principalUnknown();
    if (byEmail.provider_subject !== null && byEmail.provider_subject !== identity.subject) principalUnknown();
    if (byEmail.provider_subject === null) {
      const bound = await this.repository.bindProviderSubject(parseCanonicalId(byEmail.identity_id), identity.subject, boundAt);
      if (!bound) {
        const raced = await this.repository.findIdentityBySubject(identity.subject);
        if (!raced || raced.user_id !== byEmail.user_id) principalUnknown();
      }
    }
    const principal = this.repository.toPrincipal(byEmail, identity.subject);
    if (!principal) userInactive();
    return principal;
  }

  async validatePrincipal(principal: AccessPrincipal): Promise<AccessPrincipal> {
    const state = await this.getUserStateMemo(principal.userId);
    if (!state) principalUnknown();
    if (state.status !== "active") userInactive();
    const linkedStaffMemberId = state.staffMemberId ? parseCanonicalId<"staff_member">(state.staffMemberId) : null;
    if (linkedStaffMemberId !== principal.staffMemberId) principalUnknown();
    return principal;
  }
  /**
   * PAP-2025: fixed Staging-only initial Student operational policy.
   * The authenticated Founder supplies intent and CAS only, never user/role/keys.
   * Policy membership comes from the reviewed source and current stored role.
   */
  async admitFounderManagerStudentPolicy(context: RequestContext, principal: AccessPrincipal, expectedRevision: number) {
    if (context.environment !== "staging" || principal.externalProvider === "support") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staging authenticated Founder required",category:"forbidden",httpStatus:403});
    }
    await this.authorizeFounderHo(principal);
    if (expectedRevision !== 0) {
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Initial policy requires revision zero",category:"validation",httpStatus:400});
    }
    const roleId = parseCanonicalId<"access_role">("01a1813f-8cb2-7d42-98e8-0a6ba576af92");
    return admitInitialFounderManagerBinding(this.db, context, principal, {
      founderUserId:principal.userId,managerRoleId:roleId,
      permissionKeys:["student.profile.edit","student.intake.create_center"],expectedRevision:0,
    });
  }

  /** PAP-2065: only the reviewed five-key Staging policy, CAS from revision one. */
  async expandFounderManagerOperationalPolicy(context: RequestContext, principal: AccessPrincipal, expectedRevision: number) {
    if (context.environment !== "staging" || principal.externalProvider === "support") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staging authenticated Founder required",category:"forbidden",httpStatus:403});
    }
    await this.authorizeFounderHo(principal);
    return expandFounderManagerBinding(this.db,context,principal,expectedRevision);
  }

  async revokeFounderManagerStudentPolicy(context: RequestContext, principal: AccessPrincipal, expectedRevision: number) {
    if (context.environment !== "staging" || principal.externalProvider === "support") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staging authenticated Founder required",category:"forbidden",httpStatus:403});
    }
    await this.authorizeFounderHo(principal);
    return revokeFounderManagerBinding(this.db,context,principal,expectedRevision);
  }
  /** PAP-1057: HO is a Founder-only surface, independent of feature grants. */
  async authorizeFounderHo(principal: AccessPrincipal): Promise<void> {
    await this.validatePrincipal(principal);
    if (!(await this.isFounder(principal))) {
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "HO requires an active Founder identity", category: "forbidden", httpStatus: 403 });
    }
  }

  /**
   * PAP-1807 / PAP-1808: verified Founder superpower for an explicit BO Center.
   * Each feature opts in explicitly; entity affiliation, CAS and audit remain enforced.
   */
  async hasFounderCenterAuthority(principal: AccessPrincipal, centerId: CanonicalId<"center">): Promise<boolean> {
    await this.validatePrincipal(principal);
    if (!(await this.isFounder(principal))) return false;
    const center = await this.db.prepare(
      "SELECT 1 AS present FROM centers WHERE id=? AND status='active' LIMIT 1",
    ).bind(centerId).first<{ present: number }>();
    return Boolean(center?.present);
  }

  // PAP-2946 BO Center Operations. Require the action on the Manager assignment itself.
  // PAP-2947 TOS PA Execution. Classroom and learner checks remain mandatory at the caller.
  async authorizeGardenPaActor(principal: AccessPrincipal, centerId: CanonicalId<"center">,
    proof: StaffMemberAccessProof | null): Promise<void> {
    const at = new Date().toISOString();
    const deny = (): never => {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden PA access denied",category:"forbidden",httpStatus:403});
    };
    if (principal.externalProvider !== "local_password" || !principal.staffMemberId ||
        !proof?.active || proof.staffMemberId !== principal.staffMemberId) return deny();
    await this.validatePrincipal(principal);
    await this.authorizeSurface(principal, "TOS", {centerId,targetStaffMemberId:principal.staffMemberId}, proof, at);
    await this.authorize(principal, "pinoria.garden.execute", {centerId}, at);
    const grants = await this.repository.listEffectiveGrants(principal.userId, at);
    const scoped = grants.filter(g => g.scopeType === "CENTER" && g.scopeId === centerId);
    if (!scoped.some(g => g.roleKey === "pa-staff") ||
        !scoped.some(g => g.permissionKey === "pinoria.garden.execute") ||
        !await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first()) deny();
  }

  async authorizeGardenOperation(principal: AccessPrincipal, centerId: CanonicalId<"center">,
    action: "view" | "initialize" | "grant" | "unlock" | "window"): Promise<"Founder" | "Manager"> {
    const at = new Date().toISOString();
    const scope = { centerId };
    await this.validatePrincipal(principal);
    await this.authorizeSurface(principal, "BO", scope, null, at);
    if (await this.hasFounderCenterAuthority(principal, centerId)) return "Founder";
    const key = "pinoria.garden." + action;
    await this.authorize(principal, key, scope, at);
    const grants = await this.repository.listEffectiveGrants(principal.userId, at);
    if (principal.staffMemberId && grants.some(g =>
      g.roleId === "01a1813f-8cb2-7d42-98e8-0a6ba576af92" && g.roleType === "custom" &&
      g.scopeType === "CENTER" && g.scopeId === centerId && g.permissionKey === key
    ) && await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first()) {
      return "Manager";
    }
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden operation denied",category:"forbidden",httpStatus:403});
  }

  async authorizeSurface(
    principal: AccessPrincipal,
    surface: TeamSurface,
    resource: AccessResourceContext,
    staffMemberProof: StaffMemberAccessProof | null = null,
    at?: string,
  ): Promise<void> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    const decision = evaluateSurfaceEntitlement(principal, surface, resource, grants, staffMemberProof);
    if (!decision.allowed) {
      throw new DomainError({
        code: ErrorCode.AccessSurfaceDenied,
        message: "Access to this PINO Team surface is denied",
        category: "forbidden",
        httpStatus: 403,
        details: { surface, reason: decision.reason },
      });
    }
  }

  async authorizeSurfaceEntry(
    principal: AccessPrincipal,
    surface: "BO",
    at?: string,
  ): Promise<void> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    const decision = evaluateBoSurfaceEntryEntitlement(grants);
    if (!decision.allowed) {
      throw new DomainError({
        code: ErrorCode.AccessSurfaceDenied,
        message: "Access to this PINO Team surface is denied",
        category: "forbidden",
        httpStatus: 403,
        details: { surface, reason: decision.reason },
      });
    }
  }


  async authorizeFeatureEntry(
    principal: AccessPrincipal,
    permissionKey: string,
    at?: string,
  ): Promise<void> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    const decision = evaluateFeatureEntryAuthorization(permissionKey, grants);
    if (!decision.allowed) {
      throw new DomainError({
        code: ErrorCode.AccessPermissionDenied,
        message: "This action is not permitted",
        category: "forbidden",
        httpStatus: 403,
        details: { permissionKey, reason: decision.reason },
      });
    }
  }

  async authorize(
    principal: AccessPrincipal,
    permissionKey: string,
    resource: AccessResourceContext,
    at?: string,
  ): Promise<void> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    const decision = evaluateFeatureAuthorization(principal, permissionKey, resource, grants);
    if (!decision.allowed) {
      throw new DomainError({
        code: ErrorCode.AccessPermissionDenied,
        message: "This action is not permitted",
        category: "forbidden",
        httpStatus: 403,
        details: { permissionKey, reason: decision.reason },
      });
    }
  }

  async evaluateAnyFeatureResources(
    principal: AccessPrincipal,
    surface: TeamSurface,
    permissionKeys: readonly string[],
    resources: readonly AccessResourceContext[],
    staffMemberProof: StaffMemberAccessProof | null = null,
    at?: string,
  ): Promise<boolean[]> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    return resources.map((resource) =>
      evaluateSurfaceEntitlement(principal, surface, resource, grants, staffMemberProof).allowed
      && permissionKeys.some((permissionKey) => evaluateFeatureAuthorization(principal, permissionKey, resource, grants).allowed),
    );
  }
  async authorizeSelfProfileMutation(
    principal: AccessPrincipal,
    targetStaffMemberId: CanonicalId<"staff_member">,
    at = new Date().toISOString(),
  ): Promise<void> {
    const permissionKey = "staff.profile.update_self";
    try {
      await this.authorize(principal, permissionKey, { targetStaffMemberId }, at);
      return;
    } catch (error) {
      if (!isAuthorizationScopeMismatch(error, permissionKey)) throw error;
    }
    const scope = await this.getAuthorizedCenterScope(principal, permissionKey, at);
    let lastScopeMismatch: DomainError | null = null;
    for (const centerId of scope.centerIds) {
      try {
        await this.authorize(principal, permissionKey, { targetStaffMemberId, centerId }, at);
        return;
      } catch (error) {
        if (!isAuthorizationScopeMismatch(error, permissionKey)) throw error;
        lastScopeMismatch = error;
      }
    }
    if (lastScopeMismatch) throw lastScopeMismatch;
    await this.authorize(principal, permissionKey, { targetStaffMemberId }, at);
  }

  async getAuthorizedCenterScope(principal: AccessPrincipal, permissionKey: string, at?: string): Promise<{ global: boolean; centerIds: CanonicalId<"center">[] }> {
    const definition = getPermissionDefinition(permissionKey);
    if (!definition) {
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "This action is not permitted", category: "forbidden", httpStatus: 403, details: { permissionKey, reason: "PERMISSION_UNKNOWN" } });
    }
    const grants = (await this.listEffectiveGrantsMemo(principal.userId, at))
      .filter((grant) => grant.permissionKey === permissionKey && definition.allowedScopes.includes(grant.scopeType));
    if (grants.some((grant) => grant.scopeType === "GLOBAL" && grant.scopeId === null)) return { global: true, centerIds: [] };
    const centerIds = [...new Set(grants.filter((grant) => grant.scopeType === "CENTER" && grant.scopeId !== null).map((grant) => parseCanonicalId<"center">(grant.scopeId!)))];
    if (centerIds.length === 0) {
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "This action is not permitted", category: "forbidden", httpStatus: 403, details: { permissionKey, reason: "SCOPE_MISMATCH" } });
    }
    return { global: false, centerIds };
  }

  async getAuthorizedBoFeatureCenterScope(
    principal: AccessPrincipal,
    permissionKey: string,
    at?: string,
  ): Promise<{ global: boolean; centerIds: CanonicalId<"center">[] }> {
    const [boScope, featureScope] = await Promise.all([
      this.getAuthorizedCenterScope(principal, "team.bo.access", at),
      this.getAuthorizedCenterScope(principal, permissionKey, at),
    ]);
    if (boScope.global) return featureScope;
    if (featureScope.global) return boScope;
    const boCenters = new Set(boScope.centerIds);
    const centerIds = featureScope.centerIds.filter((centerId) => boCenters.has(centerId));
    if (centerIds.length === 0) {
      throw new DomainError({
        code: ErrorCode.AccessSurfaceDenied,
        message: "Access to this PINO Team surface is denied",
        category: "forbidden",
        httpStatus: 403,
        details: { surface: "BO", reason: "SCOPE_MISMATCH" },
      });
    }
    return { global: false, centerIds };
  }

  async getEntitlementProjection(
    principal: AccessPrincipal,
    resource: AccessResourceContext,
    staffMemberProof: StaffMemberAccessProof | null = null,
    at?: string,
    menuScope?: AccessResourceContext,
  ): Promise<{ tos: boolean; bo: boolean; permissionKeys: string[];
    boMenu?:{centerId:string;guests:boolean;posts:boolean;workshop:boolean;audit:boolean} }> {
    const grants = await this.listEffectiveGrantsMemo(principal.userId, at);
    const tos = evaluateSurfaceEntitlement(principal, "TOS", resource, grants, staffMemberProof).allowed;
    const bo = evaluateSurfaceEntitlement(principal, "BO", resource, grants, staffMemberProof).allowed;
    // Hints can skip denied list probes. Never use them to admit a read or write.
    const allowed=(permission:string,scope:AccessResourceContext)=>evaluateFeatureAuthorization(principal,permission,scope,grants).allowed;
    const boMenu=menuScope?.centerId?{
      centerId:menuScope.centerId,
      guests:allowed("identity.mytime_guest.view",menuScope),
      posts:allowed("piner.post.view",menuScope),
      workshop:allowed("learning.mytime_workshop.bo_view",menuScope),
      audit:allowed("access.audit.view",{}),
    }:undefined;
    return { tos, bo, ...(boMenu?{boMenu}:{}), permissionKeys: [...new Set(grants.map((grant) => grant.permissionKey))].sort() };
  }

  async listUsers(principal: AccessPrincipal, resource: AccessResourceContext): Promise<unknown[]> {
    await this.authorize(principal, "access.user.view", resource);
    return this.repository.listUsers();
  }

  async listRoles(principal: AccessPrincipal, resource: AccessResourceContext): Promise<unknown[]> {
    await this.authorize(principal, "access.role.view", resource);
    return this.repository.listRoles();
  }

  async getRole(principal: AccessPrincipal, roleId: CanonicalId<"access_role">, resource: AccessResourceContext): Promise<unknown> {
    await this.authorize(principal, "access.role.view", resource);
    const role = await this.repository.getRoleDetail(roleId);
    if (!role) notFound("Role not found");
    return role;
  }

  async listPermissionRegistry(principal: AccessPrincipal, resource: AccessResourceContext): Promise<unknown[]> {
    await this.authorize(principal, "access.role.view", resource);
    return projectPermissionCatalog(PERMISSION_REGISTRY);
  }

  async listAudit(principal: AccessPrincipal, resource: AccessResourceContext, limit = 100): Promise<unknown[]> {
    await this.authorize(principal, "access.audit.view", resource);
    return this.repository.listAccessAudit(Math.max(1, Math.min(250, Math.trunc(limit))));
  }

  async listAuditPage(
    principal: AccessPrincipal,
    resource: AccessResourceContext,
    input: { limit?: number; offset?: number; query?: string; outcome?: string } = {},
  ): Promise<{ events: unknown[]; total: number; limit: number; offset: number }> {
    await this.authorize(principal, "access.audit.view", resource);
    const limit = Math.max(1, Math.min(250, Math.trunc(input.limit ?? 100)));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const query = input.query?.trim() || undefined;
    const outcome = input.outcome?.trim() || undefined;
    const page = await this.repository.listAccessAuditPage({
      limit,
      offset,
      ...(query ? { query } : {}),
      ...(outcome ? { outcome } : {}),
    });
    return { ...page, limit, offset };
  }

  async createRole(
    context: RequestContext,
    principal: AccessPrincipal,
    input: { roleKey: string; displayName: string; description?: string | null; permissionKeys?: string[] },
  ): Promise<CanonicalId<"access_role">> {
    await this.authorize(principal, "access.role.create", {});
    const roleKey = normalizeRoleKey(input.roleKey);
    if (roleKey === "founder") protectedFounder();
    if (isReservedStaffFoundationKey(roleKey)) conflict("Staff foundation role key is reserved");
    const displayName = requiredLabel(input.displayName, 120, "Role display name");
    const description = optionalText(input.description, 1000);
    const permissionKeys = validatePermissionKeys(input.permissionKeys ?? []);
    await this.assertMaterializedPermissionKeys(permissionKeys);
    const id = createCanonicalId<"access_role">();
    const at = new Date().toISOString();
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO access_roles (
          id, role_key, display_name, role_type, status, description, created_at, updated_at, archived_at
        ) VALUES (?, ?, ?, 'custom', 'active', ?, ?, ?, NULL)
      `).bind(id, roleKey, displayName, description, at, at),
      ...permissionKeys.map((key) => this.db.prepare(`
        INSERT INTO access_role_permissions (role_id, permission_id, granted_at)
        SELECT ?, id, ? FROM access_permissions WHERE permission_key = ?
      `).bind(id, at, key)),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_ROLE_CREATED",
        "access_role",
        id,
        { roleKey, displayName, permissionKeys },
        { type: "user", id: principal.userId },
        at,
      )),
    ];
    await commitConflictSafe(this.db, statements, "Role could not be created");
    return id;
  }

  private async authorizeNativeHoRoleLifecycle(context: RequestContext, principal: AccessPrincipal, action: "access.role.create" | "access.role.archive"): Promise<void> {
    if (context.environment !== "staging" || principal.externalProvider === "support" ||
        context.actor?.actorType !== "user" || context.actor.support ||
        context.actor.actorId !== principal.userId || context.actor.subject !== principal.externalSubject) {
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Authenticated Staging HO Founder required", category: "forbidden", httpStatus: 403 });
    }
    await this.authorizeFounderHo(principal);
    await this.authorize(principal, action, {});
  }

  /** PAP-2409: native HO Staff identity remains unavailable until the complete forward-only
   * custom-role successor is present. Old schema, generic create/duplicate and unrelated
   * roles retain their existing behavior. No grant or assignment is created here. */
  private async staffCustomRoleSchemaReady(): Promise<boolean> {
    const row = await this.db.prepare(
      "SELECT COUNT(*) AS ready FROM sqlite_master WHERE type='trigger' AND ((tbl_name='access_roles' AND name IN ('access_staff_custom_key_insert','access_staff_custom_key_update','access_staff_custom_key_delete')) OR (tbl_name='access_role_assignments' AND name IN ('access_staff_custom_assignment_insert','access_staff_foundation_assignment_update','access_staff_foundation_assignment_reactivation')))"
    ).first<{ ready: number }>();
    const legacy = await this.db.prepare(
      "SELECT COUNT(*) AS present FROM sqlite_master WHERE type='trigger' AND name IN ('access_staff_foundation_role_insert','access_staff_foundation_role_update','access_staff_foundation_role_delete','access_staff_foundation_permission_insert','access_staff_foundation_permission_update','access_staff_foundation_permission_delete','access_staff_foundation_assignment_insert')"
    ).first<{ present: number }>();
    return row?.ready === 6 && legacy?.present === 0;
  }

  /** PAP-2373: native HO identity-only creation. No transport admission here. */
  async createNativeHoCustomRole(
    context: RequestContext,
    principal: AccessPrincipal,
    input: unknown,
    idempotencyKey: string,
  ): Promise<CanonicalId<"access_role">> {
    const authorize = () => this.authorizeNativeHoRoleLifecycle(context, principal, "access.role.create");
    await authorize();
    if (!input || typeof input !== "object" || Array.isArray(input)) invalid("Exact role identity payload required");
    const body = input as Record<string, unknown>;
    const fields = ["roleKey", "displayName", "description", "permissionKeys"];
    if (Object.keys(body).length !== fields.length || !fields.every(key => Object.hasOwn(body, key)) ||
        typeof body.roleKey !== "string" || !/^[a-z][a-z0-9_-]{2,79}$/.test(body.roleKey) ||
        typeof body.displayName !== "string" ||
        !(body.description === null || typeof body.description === "string") ||
        !Array.isArray(body.permissionKeys) || body.permissionKeys.length !== 0) invalid("Exact empty-role identity payload required");
    if (body.roleKey === "founder") protectedFounder();
    if (isReservedStaffFoundationKey(body.roleKey) && !(await this.staffCustomRoleSchemaReady())) conflict("Staff custom-role schema is not admitted");
    const roleKey = body.roleKey;
    const displayName = requiredLabel(body.displayName, 120, "Role display name");
    if (typeof body.description === "string" && body.description.trim().length > 500) invalid("Role description is invalid");
    const description = optionalText(body.description, 500);
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) invalid("Valid Idempotency-Key required");

    const scope = "access.ho-role.create";
    const evidence = await commandReplayEvidence({
      method: "POST", path: "ho/system/roles/create", idempotencyKey: principal.userId + ":" + idempotencyKey,
      body: { actorUserId: principal.userId, roleKey, displayName, description, permissionKeys: [] },
    });
    const findReceipt = () => this.db.prepare("SELECT subject_id, request_fingerprint, result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
      .bind(scope, evidence.idempotencyKeyHash).first<{subject_id: string; request_fingerprint: string; result_json: string}>();
    const replay = async (receipt: NonNullable<Awaited<ReturnType<typeof findReceipt>>>) => {
      await authorize();
      if (receipt.request_fingerprint !== evidence.requestFingerprint) conflict("Idempotency key was used for a different role identity");
      let parsed: unknown;
      try { parsed = JSON.parse(receipt.result_json); } catch { conflict("Role receipt integrity mismatch"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
          Object.keys(parsed).length !== 1 || !("id" in parsed) || parsed.id !== receipt.subject_id) conflict("Role receipt integrity mismatch");
      try { return parseCanonicalId<"access_role">(receipt.subject_id); } catch { return conflict("Role receipt integrity mismatch"); }
    };
    const prior = await findReceipt();
    if (prior) return replay(prior);

    const id = createCanonicalId<"access_role">();
    const at = new Date().toISOString();
    const statements = [
      this.db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,?,?,'custom','active',?,?,?,NULL)")
        .bind(id, roleKey, displayName, description, at, at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "ACCESS_ROLE_CREATED", "access_role", id,
        { roleKey, displayName, permissionKeys: [] }, { type: "user", id: principal.userId }, at)),
      this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)")
        .bind(createCanonicalId(), scope, evidence.idempotencyKeyHash, evidence.requestFingerprint, id, JSON.stringify({id}), at),
    ];
    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (cause) {
      const raced = await findReceipt();
      if (raced) return replay(raced);
      if (roleKey === "staff" && /STAFF_CUSTOM_IDENTITY|STAFF_FOUNDATION_RESERVED/i.test(String(cause))) conflict("Staff role identity already exists or is unavailable");
      if (/unique constraint/i.test(String(cause))) conflict("Role identity already exists");
      throw cause;
    }
    return id;
  }

  async duplicateRole(
    context: RequestContext,
    principal: AccessPrincipal,
    sourceRoleId: CanonicalId<"access_role">,
    input: { roleKey: string; displayName: string; description?: string | null },
  ): Promise<CanonicalId<"access_role">> {
    await this.authorize(principal, "access.role.create", {});
    const source = await this.repository.getRole(sourceRoleId);
    if (!source) notFound("Source role not found");
    if (source.roleKey === "founder") protectedFounder("Founder cannot be duplicated");
    if (source.status !== "active") conflict("Archived roles cannot be duplicated");
    const roleKey = normalizeRoleKey(input.roleKey);
    if (roleKey === "founder") protectedFounder();
    if (isReservedStaffFoundationKey(roleKey)) conflict("Staff foundation role key is reserved");
    const displayName = requiredLabel(input.displayName, 120, "Role display name");
    const description = input.description === undefined ? source.description : optionalText(input.description, 1000);
    const id = createCanonicalId<"access_role">();
    const at = new Date().toISOString();
    const statements = [
      this.db.prepare(`
        INSERT INTO access_roles (
          id, role_key, display_name, role_type, status, description, created_at, updated_at, archived_at
        ) VALUES (?, ?, ?, 'custom', 'active', ?, ?, ?, NULL)
      `).bind(id, roleKey, displayName, description, at, at),
      this.db.prepare(`
        INSERT INTO access_role_permissions (role_id, permission_id, granted_at)
        SELECT ?, permission_id, ? FROM access_role_permissions WHERE role_id = ?
      `).bind(id, at, sourceRoleId),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_ROLE_CREATED",
        "access_role",
        id,
        { roleKey, displayName, duplicatedFromRoleId: sourceRoleId },
        { type: "user", id: principal.userId },
        at,
      )),
    ];
    await commitConflictSafe(this.db, statements, "Role could not be duplicated");
    return id;
  }

  async updateRole(
    context: RequestContext,
    principal: AccessPrincipal,
    roleId: CanonicalId<"access_role">,
    input: { displayName?: string; description?: string | null; permissionKeys?: string[]; expectedUpdatedAt?: string },
  ): Promise<void> {
    await this.authorize(principal, "access.role.edit", {});
    const role = await this.repository.getRole(roleId);
    if (!role) notFound("Role not found");
    if (role.roleType !== "custom" || role.roleKey === "founder") protectedFounder();
    if (role.status !== "active") conflict("Archived roles cannot be edited");
    if (await this.roleAssignedToUser(roleId, principal.userId)) protectedFounder("A user cannot edit a role assigned to themselves");
    if (!input.expectedUpdatedAt) invalid("expectedUpdatedAt is required for privileged role edits");
    const expectedUpdatedAt = canonicalInstant(input.expectedUpdatedAt, "expectedUpdatedAt");
    if (role.updatedAt !== expectedUpdatedAt) conflict("Role was changed by another request");
    const displayName = input.displayName === undefined ? role.displayName : requiredLabel(input.displayName, 120, "Role display name");
    const description = input.description === undefined ? role.description : optionalText(input.description, 1000);
    const permissionKeys = input.permissionKeys === undefined ? undefined : validatePermissionKeys(input.permissionKeys);
    if (permissionKeys !== undefined) await this.assertMaterializedPermissionKeys(permissionKeys);
    // Compare actual persisted keys, not the filtered permission catalog projection.
    const persisted = permissionKeys === undefined ? undefined : await this.db.prepare(
      "SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? ORDER BY p.permission_key",
    ).bind(roleId).all<{ permission_key: string }>();
    const unchanged = permissionKeys !== undefined && persisted !== undefined &&
      JSON.stringify([...permissionKeys].sort()) === JSON.stringify(persisted.results.map(row => row.permission_key).sort());
    const at = new Date(Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)).toISOString();
    const event = createAuditEvent(context, "ACCESS_ROLE_UPDATED", "access_role", roleId, { displayName, description, ...(permissionKeys !== undefined ? { permissionKeys } : {}) }, { type: "user", id: principal.userId }, at);
    const statements: D1PreparedStatement[] = [
      this.db.prepare("UPDATE access_roles SET display_name = ?, description = ?, updated_at = ? WHERE id = ? AND status = 'active' AND updated_at = ?").bind(displayName, description, at, roleId, expectedUpdatedAt),
      prepareConditionalAudit(this.db, event, "changes() = 1 AND EXISTS (SELECT 1 FROM access_roles WHERE id = ? AND updated_at = ?)", [roleId, at]),
    ];
    // Metadata-only changes preserve grant provenance. A real permission edit
    // remains governed by the existing authorization and a successful exact CAS.
    if (permissionKeys !== undefined && !unchanged) {
      statements.push(
        this.db.prepare("DELETE FROM access_role_permissions WHERE role_id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)").bind(roleId, event.id),
        ...permissionKeys.map(key => this.db.prepare("INSERT INTO access_role_permissions (role_id, permission_id, granted_at) SELECT ?, p.id, ? FROM access_permissions p WHERE p.permission_key = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)").bind(roleId, at, key, event.id)),
      );
    }
    const results = await new D1AtomicWriter(this.db).commit(statements);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Role was changed by another request");
  }

  async archiveRole(context: RequestContext, principal: AccessPrincipal, roleId: CanonicalId<"access_role">): Promise<void> {
    await this.authorize(principal, "access.role.archive", {});
    const role = await this.repository.getRole(roleId);
    if (!role) notFound("Role not found");
    if (role.roleType !== "custom" || role.roleKey === "founder") protectedFounder();
    if (await this.roleAssignedToUser(roleId, principal.userId)) protectedFounder("A user cannot archive a role assigned to themselves");
    const at = new Date().toISOString();
    const event = createAuditEvent(context, "ACCESS_ROLE_ARCHIVED", "access_role", roleId, { roleKey: role.roleKey }, { type: "user", id: principal.userId }, at);
    const statements = [
      this.db.prepare(`UPDATE access_roles SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ? AND status = 'active'`).bind(at, at, roleId),
      prepareConditionalAudit(this.db, event, "EXISTS (SELECT 1 FROM access_roles WHERE id = ? AND archived_at = ?)", [roleId, at]),
    ];
    const results = await new D1AtomicWriter(this.db).commit(statements);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Role is already archived");
  }

  /** PAP-2192 Native HO lifecycle: deliberately stricter than legacy archive.
   * Not exposed by the legacy route; callers still require canonical authorization. */
  async archiveUnassignedRole(context: RequestContext, principal: AccessPrincipal, roleId: CanonicalId<"access_role">, expectedUpdatedAt: string): Promise<void> {
    await this.authorize(principal, "access.role.archive", {});
    await this.archiveUnassignedRoleTransaction(context, principal, roleId, expectedUpdatedAt);
  }

  private async archiveUnassignedRoleTransaction(
    context: RequestContext, principal: AccessPrincipal, roleId: CanonicalId<"access_role">, expectedUpdatedAt: string,
    receipt?: {scope:string;keyHash:string;fingerprint:string},
  ): Promise<void> {
    const expected = canonicalInstant(expectedUpdatedAt, "expectedUpdatedAt");
    const role = await this.repository.getRole(roleId);
    if (!role) notFound("Role not found");
    if (role.roleType !== "custom" || role.roleKey === "founder") protectedFounder();
    if (role.status !== "active" || role.updatedAt !== expected) conflict("Role was changed by another request");
    const at = new Date(Math.max(Date.now(), Date.parse(expected) + 1)).toISOString();
    const event = createAuditEvent(context, "ACCESS_ROLE_ARCHIVED", "access_role", roleId, { roleKey: role.roleKey }, { type: "user", id: principal.userId }, at);
    const statements = [
      this.db.prepare(`UPDATE access_roles SET status = 'archived', archived_at = ?, updated_at = ?
        WHERE id = ? AND role_type = 'custom' AND role_key <> 'founder' AND status = 'active' AND updated_at = ?
          AND NOT EXISTS (SELECT 1 FROM access_role_assignments WHERE role_id = ? AND status = 'active')`).bind(at, at, roleId, expected, roleId),
      prepareConditionalAudit(this.db, event, "changes() = 1 AND EXISTS (SELECT 1 FROM access_roles WHERE id = ? AND status = 'archived' AND archived_at = ?)", [roleId, at]),
    ];
    if (receipt) {
      // Only the unique audit row from this successful CAS admits its receipt.
      statements.push(this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM audit_events WHERE id=?)")
        .bind(createCanonicalId(), receipt.scope, receipt.keyHash, receipt.fingerprint, roleId, JSON.stringify({id:roleId}), at, event.id));
    }
    const results = await new D1AtomicWriter(this.db).commit(statements);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Role changed or still has an active assignment");
    if (receipt && (Number(results[1]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1)) {
      conflict("Archive receipt integrity mismatch");
    }
  }


  /** PAP-2373: native HO archive with a receipt atomic to the existing restrictive CAS. */
  async archiveNativeHoCustomRole(context: RequestContext, principal: AccessPrincipal, id: string, input: unknown, idempotencyKey: string): Promise<CanonicalId<"access_role">> {
    const authorize = () => this.authorizeNativeHoRoleLifecycle(context, principal, "access.role.archive");
    await authorize();
    let roleId: CanonicalId<"access_role">;
    try { roleId = parseCanonicalId<"access_role">(id); } catch { return invalid("Canonical Role ID required"); }
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
        !("expectedUpdatedAt" in input) || typeof input.expectedUpdatedAt !== "string") invalid("Exact archive version payload required");
    const expectedUpdatedAt = canonicalInstant(input.expectedUpdatedAt, "expectedUpdatedAt");
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) invalid("Valid Idempotency-Key required");
    const scope = "access.ho-role.archive";
    const evidence = await commandReplayEvidence({
      method: "POST", path: "ho/system/roles/" + roleId + "/archive", idempotencyKey: principal.userId + ":" + idempotencyKey,
      body: { actorUserId: principal.userId, roleId, expectedUpdatedAt },
    });
    const findReceipt = () => this.db.prepare("SELECT subject_id, request_fingerprint, result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
      .bind(scope, evidence.idempotencyKeyHash).first<{subject_id:string;request_fingerprint:string;result_json:string}>();
    const replay = async (row: NonNullable<Awaited<ReturnType<typeof findReceipt>>>) => {
      await authorize();
      if (row.request_fingerprint !== evidence.requestFingerprint || row.subject_id !== roleId) conflict("Idempotency key was used for a different archive");
      let parsed: unknown;
      try { parsed = JSON.parse(row.result_json); } catch { conflict("Archive receipt integrity mismatch"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length !== 1 ||
          !("id" in parsed) || parsed.id !== roleId) conflict("Archive receipt integrity mismatch");
      return roleId;
    };
    const prior = await findReceipt();
    if (prior) return replay(prior);
    try {
      await this.archiveUnassignedRoleTransaction(context, principal, roleId, expectedUpdatedAt, {
        scope, keyHash: evidence.idempotencyKeyHash, fingerprint: evidence.requestFingerprint,
      });
    } catch (cause) {
      const raced = await findReceipt();
      if (raced) return replay(raced);
      throw cause;
    }
    return roleId;
  }

  async assignRole(
    context: RequestContext,
    principal: AccessPrincipal,
    input: {
      userId: CanonicalId<"access_user">;
      roleId: CanonicalId<"access_role">;
      scopeType: AccessScopeType;
      scopeId: CanonicalId | null;
      effectiveFrom?: string;
      effectiveUntil?: string | null;
    },
  ): Promise<CanonicalId<"access_role_assignment">> {
    await this.authorize(principal, "access.role.assign", scopeResource(input.scopeType, input.scopeId));
    if (input.userId === principal.userId) protectedFounder("Self-assignment of roles is denied");
    const role = await this.repository.getRole(input.roleId);
    if (!role) notFound("Role not found");
    if (role.status !== "active") conflict("Archived roles cannot be assigned");
    if (role.roleKey === "founder" && !(await this.isFounder(principal))) protectedFounder();
    validateScope(input.scopeType, input.scopeId);
    if (isReservedStaffFoundationKey(role.roleKey)) {
      const rawPermissions = await this.db.prepare(
        "SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=?",
      ).bind(input.roleId).all<{ permission_key: string }>();
      if (!matchesStaffFoundationRole({ ...role, permissionKeys: rawPermissions.results.map(row => row.permission_key) })) {
        conflict("Staff foundation role composition is invalid");
      }
      if (input.scopeType !== "CENTER" || input.scopeId === null ||
          !(await this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active'").bind(input.scopeId).first())) {
        conflict("Staff foundation requires an active Center assignment");
      }
    }
    const at = new Date().toISOString();
    const effectiveFrom = input.effectiveFrom === undefined ? at : canonicalInstant(input.effectiveFrom, "effectiveFrom");
    const effectiveUntil = input.effectiveUntil === undefined || input.effectiveUntil === null
      ? null
      : canonicalInstant(input.effectiveUntil, "effectiveUntil");
    if (effectiveUntil !== null && effectiveUntil <= effectiveFrom) invalid("effectiveUntil must be later than effectiveFrom");
    if (role.roleKey === "founder" && (input.scopeType !== "GLOBAL" || input.scopeId !== null || effectiveUntil !== null)) {
      protectedFounder("Founder assignments must be permanent GLOBAL assignments");
    }
    const id = createCanonicalId<"access_role_assignment">();
    const statements = [
      this.db.prepare(`
        INSERT INTO access_role_assignments (
          id, user_id, role_id, scope_type, scope_id, effective_from, effective_until,
          status, created_at, created_by_user_id, removed_at, removed_by_user_id
        ) VALUES (?, ?, (SELECT id FROM access_roles WHERE id = ? AND status = 'active'), ?, ?, ?, ?, 'active', ?, ?, NULL, NULL)
      `).bind(id, input.userId, input.roleId, input.scopeType, input.scopeId, effectiveFrom, effectiveUntil, at, principal.userId),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "ACCESS_ROLE_ASSIGNED", "access_role_assignment", id, { userId: input.userId, roleId: input.roleId, scopeType: input.scopeType, scopeId: input.scopeId }, { type: "user", id: principal.userId }, at)),
    ];
    await commitConflictSafe(this.db, statements, "Role assignment conflicts with an existing active assignment");
    return id;
  }

  async removeRoleAssignment(context: RequestContext, principal: AccessPrincipal, assignmentId: CanonicalId<"access_role_assignment">): Promise<void> {
    const assignment = await this.db.prepare(`
      SELECT a.id, a.user_id userId, a.scope_type scopeType, a.scope_id scopeId, r.role_key roleKey
      FROM access_role_assignments a JOIN access_roles r ON r.id = a.role_id
      WHERE a.id = ? AND a.status = 'active'
    `).bind(assignmentId).first<{ id: string; userId: string; scopeType: AccessScopeType; scopeId: string | null; roleKey: string }>();
    if (!assignment) notFound("Role assignment not found");
    await this.authorize(principal, "access.role.assign", scopeResource(assignment.scopeType, assignment.scopeId ? parseCanonicalId(assignment.scopeId) : null));
    if (assignment.userId === principal.userId) protectedFounder("Removing your own role assignment is denied");
    if (assignment.roleKey === "founder" && !(await this.isFounder(principal))) protectedFounder();
    const at = new Date().toISOString();
    const event = createAuditEvent(context, "ACCESS_ROLE_REMOVED", "access_role_assignment", assignmentId, { userId: assignment.userId, roleKey: assignment.roleKey }, { type: "user", id: principal.userId }, at);
    const statements = [
      this.db.prepare(`UPDATE access_role_assignments SET status = 'removed', removed_at = ?, removed_by_user_id = ? WHERE id = ? AND status = 'active'`).bind(at, principal.userId, assignmentId),
      prepareConditionalAudit(this.db, event, "EXISTS (SELECT 1 FROM access_role_assignments WHERE id = ? AND removed_at = ?)", [assignmentId, at]),
    ];
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Role assignment is no longer active");
    } catch (cause) {
      if (String(cause).includes("last active founder")) protectedFounder();
      throw cause;
    }
  }

  async setUserStatus(context: RequestContext, principal: AccessPrincipal, userId: CanonicalId<"access_user">, status: "active" | "suspended", reason?: string): Promise<void> {
    await this.authorize(principal, "access.user.manage", {});
    if (principal.userId === userId) protectedFounder("Changing your own access status is denied");
    if (status === "suspended" && (!reason || !reason.trim())) invalid("Suspend reason is required");
    const targetFounder = await this.userIsFounder(userId);
    if (targetFounder && !(await this.isFounder(principal))) protectedFounder();
    const at = new Date().toISOString();
    const eventName = status === "active" ? "ACCESS_USER_ACTIVATED" : "ACCESS_USER_SUSPENDED";
    const event = createAuditEvent(context, eventName, "access_user", userId, { reason: status === "suspended" ? reason!.trim().slice(0, 1000) : null }, { type: "user", id: principal.userId }, at);
    const statements = [
      this.db.prepare(`UPDATE access_users SET status = ?, updated_at = ?, suspended_at = ?, suspension_reason = ? WHERE id = ? AND status <> ?`).bind(status, at, status === "suspended" ? at : null, status === "suspended" ? reason!.trim().slice(0, 1000) : null, userId, status),
      prepareConditionalAudit(this.db, event, "EXISTS (SELECT 1 FROM access_users WHERE id = ? AND updated_at = ? AND status = ?)", [userId, at, status]),
    ];
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("User status is already in the requested state or user does not exist");
    } catch (cause) {
      if (String(cause).includes("last active founder")) protectedFounder();
      throw cause;
    }
  }

  async linkVerifiedStaffMember(
    context: RequestContext,
    principal: AccessPrincipal,
    userId: CanonicalId<"access_user">,
    proof: StaffMemberAccessProof,
  ): Promise<void> {
    await this.authorize(principal, "access.user.manage", {});
    const at = new Date().toISOString();
    const event = createAuditEvent(context, "ACCESS_USER_STAFF_MEMBER_LINKED", "access_user", userId, { staffMemberId: proof.staffMemberId, staffMemberActive: proof.active }, { type: "user", id: principal.userId }, at);
    const statements = [
      this.db.prepare(`UPDATE access_users SET staff_member_id=?, updated_at=? WHERE id=? AND staff_member_id IS NULL`).bind(proof.staffMemberId, at, userId),
      prepareConditionalAudit(this.db, event, "EXISTS (SELECT 1 FROM access_users WHERE id=? AND updated_at=? AND staff_member_id=?)", [userId, at, proof.staffMemberId]),
    ];
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("User is missing or already linked");
    } catch (cause) {
      if (cause instanceof DomainError) throw cause;
      conflict("StaffMember link conflicts with canonical state");
    }
  }

  /**
   * Source registry semantics are authoritative, but role permission identities
   * must be provisioned by the release control plane before they can be granted.
   * A missing D1 identity makes INSERT ... SELECT a silent no-op, so fail closed
   * before either role creation or privileged update can claim success.
   */
  private async assertMaterializedPermissionKeys(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    // PAP-2410: D1 permits at most 100 bound parameters per statement.
    const present = new Set<string>();
    for (let offset = 0; offset < keys.length; offset += 100) {
      const chunk = keys.slice(offset, offset + 100);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = await this.db.prepare(
        `SELECT permission_key FROM access_permissions WHERE permission_key IN (${placeholders})`,
      ).bind(...chunk).all<{ permission_key: string }>();
      for (const row of rows.results) present.add(row.permission_key);
    }
    const missing = keys.filter((key) => !present.has(key));
    if (missing.length > 0) conflict("Permission registry identities have not been reconciled");
  }

  private async isFounder(principal: AccessPrincipal): Promise<boolean> {
    const grants = await this.repository.listEffectiveGrants(principal.userId, new Date().toISOString());
    return grants.some((grant) => grant.roleKey === "founder" && grant.roleType === "system" && grant.scopeType === "GLOBAL" && grant.scopeId === null);
  }

  private async userIsFounder(userId: CanonicalId<"access_user">): Promise<boolean> {
    const now = new Date().toISOString();
    const row = await this.db.prepare(`
      SELECT 1 present
      FROM access_role_assignments a JOIN access_roles r ON r.id = a.role_id
      WHERE a.user_id = ? AND a.status = 'active' AND r.role_key = 'founder'
        AND a.scope_type = 'GLOBAL' AND a.scope_id IS NULL AND a.effective_until IS NULL
        AND a.effective_from <= ?
      LIMIT 1
    `).bind(userId, now).first<{ present: number }>();
    return Boolean(row);
  }

  private async roleAssignedToUser(roleId: CanonicalId<"access_role">, userId: CanonicalId<"access_user">): Promise<boolean> {
    const row = await this.db.prepare(`
      SELECT 1 present FROM access_role_assignments
      WHERE role_id = ? AND user_id = ? AND status = 'active'
      LIMIT 1
    `).bind(roleId, userId).first<{ present: number }>();
    return Boolean(row);
  }
}

function validatePermissionKeys(keys: readonly string[]): string[] {
  const unique = [...new Set(keys)];
  for (const key of unique) {
    if (!getPermissionDefinition(key)) invalid(`Unknown permission key: ${key}`);
    // PAP-2439: Checklist HO identities are reserved for the system Founder.
    if (key === "delivery.checklist.ho_view" || key === "delivery.checklist.ho_manage") {
      invalid("HO Checklist permissions are reserved for the system Founder role");
    }
    // PAP-2404: never delegate these two dedicated Founder HO identities to a custom role.
    if (key === "piner.post.ho_view" || key === "piner.post.ho_manage") {
      invalid("HO Editorial permissions are reserved for the system Founder role");
    }
  }
  return unique.sort();
}
function normalizeRoleKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._-]{1,95}$/.test(normalized)) invalid("Role key must be a stable lowercase machine key");
  return normalized;
}
function requiredLabel(value: string, max: number, name: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) invalid(`${name} is invalid`);
  return trimmed;
}
function optionalText(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined || !value.trim()) return null;
  return value.trim().slice(0, max);
}
function validateScope(scopeType: AccessScopeType, scopeId: CanonicalId | null): void {
  if (scopeType === "GLOBAL" && scopeId !== null) invalid("GLOBAL assignments must not have a scopeId");
  if (scopeType !== "GLOBAL" && scopeId === null) invalid(`${scopeType} assignments require a canonical scopeId`);
}
function scopeResource(scopeType: AccessScopeType, scopeId: CanonicalId | null): AccessResourceContext {
  validateScope(scopeType, scopeId);
  if (scopeType === "GLOBAL") return {};
  if (scopeType === "CENTER") return { centerId: scopeId as CanonicalId<"center"> };
  if (scopeType === "PATH") return { pathId: scopeId as CanonicalId<"path_program"> };
  return { runningClassId: scopeId as CanonicalId<"running_class"> };
}
function canonicalInstant(value: string, name: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) invalid(`${name} must be a valid UTC instant`);
  const canonical = new Date(parsed).toISOString();
  if (canonical !== value) invalid(`${name} must use canonical UTC ISO format`);
  return canonical;
}
function prepareConditionalAudit(db: D1Database, event: AuditEvent, conditionSql: string, conditionArgs: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events (id, occurred_at, request_id, actor_type, actor_id, action, subject_type, subject_id, outcome, environment, payload_json, schema_version) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${conditionSql}`).bind(event.id, event.occurredAt, event.requestId, event.actorType, event.actorId, event.action, event.subjectType, event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload), event.schemaVersion, ...conditionArgs);
}
async function commitConflictSafe(db: D1Database, statements: D1PreparedStatement[], message: string): Promise<void> {
  try { await new D1AtomicWriter(db).commit(statements); }
  catch (cause) { throw new DomainError({ code: ErrorCode.AccessAssignmentConflict, message, category: "conflict", httpStatus: 409, cause }); }
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.NotFound, message, category: "not_found", httpStatus: 404 }); }
function principalUnknown(): never { throw new DomainError({ code: ErrorCode.AccessPrincipalUnknown, message: "Authenticated identity is not provisioned", category: "unauthorized", httpStatus: 403 }); }
function isAuthorizationScopeMismatch(error: unknown, permissionKey: string): error is DomainError {
  return error instanceof DomainError
    && error.code === ErrorCode.AccessPermissionDenied
    && (error.details as { permissionKey?: unknown; reason?: unknown } | undefined)?.permissionKey === permissionKey
    && (error.details as { permissionKey?: unknown; reason?: unknown } | undefined)?.reason === "SCOPE_MISMATCH";
}

function userInactive(): never { throw new DomainError({ code: ErrorCode.AccessUserInactive, message: "User access is not active", category: "forbidden", httpStatus: 403 }); }
function protectedFounder(message = "Founder recovery authority is protected"): never { throw new DomainError({ code: ErrorCode.AccessProtectedFounder, message, category: "forbidden", httpStatus: 403 }); }
