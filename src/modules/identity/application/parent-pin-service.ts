import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { conditionalIdentityAudit } from "./identity-support";
import { ParentCenterMembershipReadService } from "./parent-center-membership-read-service";
import {
  PARENT_PIN_CHANGE_SESSION_LIFETIME_MS,
  PARENT_PIN_LOCKOUT_MS,
  PARENT_PIN_MAX_FAILURES,
  PARENT_PIN_PBKDF2_ITERATIONS,
  PARENT_PIN_PEPPER_VERSION,
  PARENT_PIN_TEMPORARY_LIFETIME_MS,
  isParentPin,
  type ParentPinLoginResult,
} from "../domain/parent-pin";
import { AFTERSCHOOL_PIN_SESSION_LIFETIME_MS, PARENT_SESSION_LIFETIME_MS, type ParentAuthSessionIssuance, type ParentPinSessionPolicy } from "../domain/parent-auth";
import { normalizeParentContact, type ParentUserId } from "../domain/parent-user";

interface CredentialRow {
  parent_user_id: string;
  credential_version: number;
  pin_hash: string;
  pin_salt: string;
  pepper_version: number;
  must_change: number;
  status: "ACTIVE" | "REVOKED";
  issued_at: string;
  expires_at: string | null;
  changed_at: string | null;
  temporary_authenticated_at: string | null;
  failed_attempt_count: number;
  locked_until: string | null;
}

interface ChangeSessionRow {
  id: string;
  parent_user_id: string;
  credential_version: number;
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
  parent_status: string;
  pin_hash: string;
  pin_salt: string;
  pepper_version: number;
  must_change: number;
  credential_status: string;
  credential_expires_at: string | null;
  temporary_authenticated_at: string | null;
}

export class ParentPinService {
  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly clock: () => Date = () => new Date(),
    // Trusted Core/BFF service composition only. Public headers/body cannot choose this.
    private readonly sessionPolicy: ParentPinSessionPolicy = "LEGACY",
  ) {
    if (!pepper || pepper.length < 32 || pepper.length > 256) configurationUnavailable();
  }

  async issueInitialParentPin(context: RequestContext, parentUserId: ParentUserId, effectiveAt?: string): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "ISSUE", effectiveAt);
  }

  /**
   * PAP-1885 F1/F2 internal primitive. The future BO transport MUST first enforce
   * effective selected-Center/Parent ownership and role ACL; this method is not
   * an independent permission grant and is not exposed on any HTTP route.
   * Unlike the legacy ISSUE command it never reactivates a REVOKED credential.
   */
  async issueAfterschoolInitialParentPin(context: RequestContext, parentUserId: ParentUserId, effectiveAt?: string): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "STRICT_ISSUE", effectiveAt);
  }

  /**
   * PAP-1885 S1-C3 — internal protected command target only. The caller MUST
   * obtain real Founder/Center/confirmed-phone authorization via
   * AfterschoolPinIssueCommand. This INSERT then rechecks selected-Center
   * membership and the confirmed PHONE atomically with strict credential
   * uniqueness. It is NOT an HTTP route or an entitlement.
   */
  async issueAfterschoolInitialParentPinForCenter(
    context: RequestContext,
    parentUserId: ParentUserId,
    selectedCenterId: CanonicalId<"center">,
    confirmedPhone: string,
    effectiveAt?: string,
  ): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "STRICT_ISSUE", effectiveAt, {
      selectedCenterId: parseCanonicalId<"center">(selectedCenterId),
      confirmedPhone: normalizeParentContact("PHONE", confirmedPhone),
    });
  }

  /**
   * PAP-2211 · Person-linked Piner User: activate through the explicit Person link
   * while preserving the existing Parent-keyed credential compatibility bridge.
   * The canonical Person mobile is rechecked inside the atomic credential INSERT.
   */
  async issueAfterschoolInitialParentPinForPerson(
    context: RequestContext,
    parentUserId: ParentUserId,
    personId: CanonicalId<"person">,
    selectedCenterId: CanonicalId<"center">,
    confirmedPhone: string,
    effectiveAt?: string,
  ): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "STRICT_ISSUE", effectiveAt, {
      selectedCenterId: parseCanonicalId<"center">(selectedCenterId),
      confirmedPhone: normalizeParentContact("PHONE", confirmedPhone),
      personId: parseCanonicalId<"person">(personId),
    });
  }

  /** Internal command target. The caller must authorize the actor for the selected Center. */
  async resetAfterschoolParentPinForCenter(
    context: RequestContext,
    parentUserId: ParentUserId,
    selectedCenterId: CanonicalId<"center">,
    confirmedPhone: string,
    effectiveAt?: string,
  ): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "RESET", effectiveAt, {
      selectedCenterId: parseCanonicalId<"center">(selectedCenterId),
      confirmedPhone: normalizeParentContact("PHONE", confirmedPhone),
    });
  }

  async resetParentPin(context: RequestContext, parentUserId: ParentUserId, effectiveAt?: string): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    requireStaffActor(context);
    return this.writeTemporaryCredential(context, parentUserId, "RESET", effectiveAt);
  }

  async login(context: RequestContext, input: { identifierType: "PHONE"; identifierValue: string; pin: string; effectiveAt?: string }): Promise<ParentPinLoginResult> {
    const at = instant(input.effectiveAt ?? this.clock().toISOString());
    if (input.identifierType !== "PHONE" || !isParentPin(input.pin)) invalidCredentials();
    let normalized: string;
    try { normalized = normalizeParentContact("PHONE", input.identifierValue); }
    catch { await this.dummyVerify(input.pin); invalidCredentials(); }
    const credential = await this.db.prepare(`SELECT pc.* FROM parent_contact_identifiers c
      JOIN parent_user_identity_view p ON p.id=c.parent_user_id
      JOIN parent_pin_credentials pc ON pc.parent_user_id=p.id
      WHERE c.identifier_type='PHONE' AND c.normalized_value=? AND c.retired_at IS NULL AND p.status='ACTIVE'
      ORDER BY c.id LIMIT 2`).bind(normalized).all<CredentialRow>();
    const row = credential.results.length === 1 ? credential.results[0]! : null;
    if (!row) { await this.dummyVerify(input.pin); invalidCredentials(); }
    const candidate = await deriveParentPinVerifier(row.parent_user_id, input.pin, this.pepper, decodeBase64Url(row.pin_salt));
    const matches = constantTimeEqual(candidate, decodeBase64Url(row.pin_hash));
    const locked = row.locked_until !== null && row.locked_until > at;
    const expired = row.expires_at !== null && row.expires_at <= at;
    const consumedTemporary = row.must_change === 1 && row.temporary_authenticated_at !== null;
    if (row.status !== "ACTIVE" || row.pepper_version !== PARENT_PIN_PEPPER_VERSION || expired || consumedTemporary || locked || !matches) {
      if (!matches && row.status === "ACTIVE" && !expired && !consumedTemporary && !locked) await this.recordFailure(row, at);
      invalidCredentials();
    }
    return row.must_change === 1 ? this.issueRestrictedSession(row, at) : this.issueFullSession(context, row, at);
  }

  async changePin(context: RequestContext, rawToken: string, newPin: string, effectiveAt?: string): Promise<ParentAuthSessionIssuance> {
    const at = instant(effectiveAt ?? this.clock().toISOString());
    if (!isParentPin(newPin)) invalidPin();
    if (!rawToken || rawToken.length !== 43) restrictedInvalid();
    const tokenHash = await sha256(rawToken);
    const session = await this.db.prepare(`SELECT s.*,p.status parent_status,c.pin_hash,c.pin_salt,c.pepper_version,c.must_change,
      c.status credential_status,c.expires_at credential_expires_at,c.temporary_authenticated_at
      FROM parent_pin_change_sessions s JOIN parent_user_identity_view p ON p.id=s.parent_user_id
      JOIN parent_pin_credentials c ON c.parent_user_id=s.parent_user_id AND c.credential_version=s.credential_version
      WHERE s.token_hash=?`).bind(tokenHash).first<ChangeSessionRow>();
    assertRestrictedUsable(session, at);
    const repeated = await deriveParentPinVerifier(session.parent_user_id, newPin, this.pepper, decodeBase64Url(session.pin_salt));
    if (constantTimeEqual(repeated, decodeBase64Url(session.pin_hash))) invalidPin("New PIN must differ from the temporary PIN");

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const verifier = await deriveParentPinVerifier(session.parent_user_id, newPin, this.pepper, salt);
    const nextVersion = session.credential_version + 1;
    const sessionId = createCanonicalId<"parent_auth_session">(Date.parse(at));
    const rawSessionToken = randomToken();
    const fullTokenHash = await sha256(rawSessionToken);
    const expiresAt = new Date(Date.parse(at) + this.fullSessionLifetimeMs()).toISOString();
    const changed = createAuditEvent(context, "identity.parent_pin_changed", "parent_pin_credential", parseCanonicalId(session.parent_user_id), { credentialVersion: nextVersion }, { type: "parent_user", id: parseCanonicalId(session.parent_user_id) }, at);
    const issued = createAuditEvent(context, "identity.parent_session_issued", "parent_auth_session", sessionId, { parentUserId: session.parent_user_id, authMethod: "PIN", credentialVersion: nextVersion, expiresAt }, { type: "parent_user", id: parseCanonicalId(session.parent_user_id) }, at);
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE parent_pin_credentials SET credential_version=?,pin_hash=?,pin_salt=?,pepper_version=1,must_change=0,status='ACTIVE',expires_at=NULL,changed_at=?,temporary_authenticated_at=NULL,failed_attempt_count=0,locked_until=NULL,updated_at=?
        WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND status='ACTIVE' AND must_change=1 AND expires_at>? AND temporary_authenticated_at IS NOT NULL`)
        .bind(nextVersion, encodeBase64Url(verifier), encodeBase64Url(salt), at, at, session.parent_user_id, session.credential_version, session.pin_hash, at),
      this.db.prepare(`UPDATE parent_pin_change_sessions SET consumed_at=? WHERE id=? AND token_hash=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?`).bind(at, session.id, tokenHash, at),
      this.db.prepare(`INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,token_hash,issued_at,expires_at,created_at,version)
        SELECT ?,?,'PIN',NULL,?,?, ?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND must_change=0)
          AND EXISTS(SELECT 1 FROM parent_pin_change_sessions WHERE id=? AND token_hash=? AND consumed_at=? AND revoked_at IS NULL)`)
        .bind(sessionId, session.parent_user_id, nextVersion, session.id, fullTokenHash, at, expiresAt, at, session.parent_user_id, nextVersion, encodeBase64Url(verifier), session.id, tokenHash, at),
      conditionalIdentityAudit(this.db, changed, "EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND credential_version=? AND pin_hash=?)", [session.parent_user_id, nextVersion, encodeBase64Url(verifier)]),
      conditionalIdentityAudit(this.db, issued, "EXISTS(SELECT 1 FROM parent_auth_sessions WHERE id=? AND token_hash=?)", [sessionId, fullTokenHash]),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[1]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1) restrictedInvalid();
    return { token: rawSessionToken, expiresAt, principal: { principalType: "PARENT_USER", parentUserId: parseCanonicalId(session.parent_user_id), sessionId } };
  }

  private async writeTemporaryCredential(
    context: RequestContext,
    parentUserId: ParentUserId,
    mode: "ISSUE" | "STRICT_ISSUE" | "RESET",
    effectiveAt?: string,
    scope?: { selectedCenterId: CanonicalId<"center">; confirmedPhone: string; personId?: CanonicalId<"person"> },
  ) {
    const at = instant(effectiveAt ?? this.clock().toISOString());
    const expiresAt = new Date(Date.parse(at) + PARENT_PIN_TEMPORARY_LIFETIME_MS).toISOString();
    const pin = generatePin();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const verifier = await deriveParentPinVerifier(parentUserId, pin, this.pepper, salt);
    const prior = await this.db.prepare("SELECT credential_version,status FROM parent_pin_credentials WHERE parent_user_id=?").bind(parentUserId).first<{ credential_version: number; status: string }>();
    if (mode === "STRICT_ISSUE" && prior) conflict("Afterschool Parent User already exists");
    if (mode === "ISSUE" && prior?.status === "ACTIVE") conflict("An active Parent PIN credential already exists");
    const nextVersion = (prior?.credential_version ?? 0) + 1;
    const action = mode !== "RESET" ? "identity.parent_pin_issued" : "identity.parent_pin_reset";
    const event = createAuditEvent(context, action, "parent_pin_credential", parentUserId, {
      credentialVersion: nextVersion,
      expiresAt,
      ...(scope ? { afterschoolCenterId: scope.selectedCenterId } : {}),
      ...(scope?.personId ? { personId: scope.personId } : {}),
    });
    // Database uniqueness is the final race guard: even REVOKED must conflict
    // for Afterschool create. Preserve legacy ISSUE/RESET behavior separately.
    // PAP-1885 / PAP-2211: the atomic INSERT requires one active primary
    // PHONE with unique active ownership. First issue deliberately omits the
    // verified_at gate; scoped reset retains it. The preflight alone is not
    // sufficient because contact state can race the credential write.
    const strictPrimaryPhoneGuard = mode === "STRICT_ISSUE" || scope
      ? ` AND EXISTS (SELECT 1 FROM parent_contact_identifiers phone
          WHERE phone.parent_user_id=parent_users.id AND phone.identifier_type='PHONE'
            AND phone.is_primary=1 AND phone.retired_at IS NULL
            ${mode === "RESET" ? "AND phone.verified_at IS NOT NULL" : ""}
            ${scope ? "AND phone.normalized_value=?" : ""}
            AND NOT EXISTS (SELECT 1 FROM parent_contact_identifiers other
              WHERE other.identifier_type='PHONE' AND other.normalized_value=phone.normalized_value
                AND other.retired_at IS NULL AND other.parent_user_id<>parent_users.id))`
      : "";
    // PAP-2211: bind Person activation to the explicit immutable Parent link and
    // current canonical mobile in the same atomic write as the Parent PIN.
    const strictPersonGuard = scope?.personId
      ? ` AND EXISTS (SELECT 1 FROM person_parent_user_links link
          JOIN persons person ON person.id=link.person_id
          WHERE link.parent_user_id=parent_users.id AND link.person_id=?
            AND person.mobile=? AND person.mobile IS NOT NULL)`
      : "";
    // PAP-1885 S1-C3: the selected Center must STILL be active and directly
    // or inheritedly linked to the Parent at the instant of credential INSERT.
    // Match PAP-1768 membership projection; no cross-Center browser scope.
    const localDate = scope ? new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(at)) : "";
    const strictCenterGuard = scope ? `
        AND EXISTS (SELECT 1 FROM centers c WHERE c.id=? AND c.status='active')
        AND (
          EXISTS (SELECT 1 FROM parent_center_affiliations pca
            WHERE pca.parent_user_id=parent_users.id AND pca.center_id=? AND pca.status='ACTIVE')
          OR EXISTS (SELECT 1 FROM guardian_relationships gr
            JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
            JOIN student_center_affiliations sa ON sa.student_profile_id=sp.id
            WHERE gr.parent_user_id=parent_users.id AND gr.status='ACTIVE' AND gr.effective_from<=?
              AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
              AND sa.center_id=?)
          OR EXISTS (SELECT 1 FROM guardian_relationships gr
            JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
            JOIN subscriptions sb ON sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE'
            JOIN enrollments en ON en.subscription_id=sb.id
            JOIN running_classes rc ON rc.id=en.running_class_id
            WHERE gr.parent_user_id=parent_users.id AND gr.status='ACTIVE' AND gr.effective_from<=?
              AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
              AND en.effective_from_local_date<=?
              AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?)
              AND rc.center_id=?)
        )` : "";
    const strictScopeBindings = scope ? [
      scope.confirmedPhone,
      ...(scope.personId ? [scope.personId, scope.confirmedPhone] : []),
      scope.selectedCenterId, scope.selectedCenterId,
      at, at, scope.selectedCenterId,
      at, at, localDate, localDate, scope.selectedCenterId,
    ] : [];
    const initialConflict = mode === "STRICT_ISSUE"
      ? "ON CONFLICT(parent_user_id) DO NOTHING"
      : "ON CONFLICT(parent_user_id) DO UPDATE SET credential_version=excluded.credential_version,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pepper_version=1,must_change=1,status='ACTIVE',issued_at=excluded.issued_at,expires_at=excluded.expires_at,changed_at=NULL,temporary_authenticated_at=NULL,failed_attempt_count=0,locked_until=NULL,updated_at=excluded.updated_at WHERE parent_pin_credentials.status='REVOKED'";
    const credentialWrite = mode !== "RESET"
      ? this.db.prepare(`INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,expires_at,changed_at,temporary_authenticated_at,failed_attempt_count,locked_until,updated_at)
          SELECT ?,?,?,?,?,1,'ACTIVE',?,?,NULL,NULL,0,NULL,? FROM parent_user_identity_view AS parent_users WHERE parent_users.id=? AND parent_users.status='ACTIVE'
          ${strictPrimaryPhoneGuard}
          ${strictPersonGuard}
          ${strictCenterGuard}
          ${initialConflict}`)
        .bind(parentUserId, nextVersion, encodeBase64Url(verifier), encodeBase64Url(salt), PARENT_PIN_PEPPER_VERSION, at, expiresAt, at, parentUserId, ...strictScopeBindings)
      : this.db.prepare(`INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,expires_at,changed_at,temporary_authenticated_at,failed_attempt_count,locked_until,updated_at)
          SELECT ?,?,?,?,?,1,'ACTIVE',?,?,NULL,NULL,0,NULL,? FROM parent_user_identity_view AS parent_users WHERE parent_users.id=? AND parent_users.status='ACTIVE'
          ${strictPrimaryPhoneGuard}
          ${strictPersonGuard}
          ${strictCenterGuard}
          ${scope ? "AND EXISTS (SELECT 1 FROM parent_pin_credentials existing WHERE existing.parent_user_id=parent_users.id)" : ""}
          ON CONFLICT(parent_user_id) DO UPDATE SET credential_version=excluded.credential_version,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pepper_version=1,must_change=1,status='ACTIVE',issued_at=excluded.issued_at,expires_at=excluded.expires_at,changed_at=NULL,temporary_authenticated_at=NULL,failed_attempt_count=0,locked_until=NULL,updated_at=excluded.updated_at WHERE parent_pin_credentials.credential_version=?`)
        .bind(parentUserId, nextVersion, encodeBase64Url(verifier), encodeBase64Url(salt), PARENT_PIN_PEPPER_VERSION, at, expiresAt, at, parentUserId, ...strictScopeBindings, prior?.credential_version ?? 0);
    const statements: D1PreparedStatement[] = [credentialWrite];
    if (mode === "RESET") statements.push(
      this.db.prepare(`UPDATE parent_auth_sessions SET revoked_at=?,revocation_reason='Parent PIN reset',version=version+1 WHERE parent_user_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND pin_hash=? AND updated_at=?)`).bind(at, parentUserId, parentUserId, encodeBase64Url(verifier), at),
      this.db.prepare(`UPDATE parent_pin_change_sessions SET revoked_at=?,revocation_reason='PARENT_PIN_RESET' WHERE parent_user_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND pin_hash=? AND updated_at=?)`).bind(at, parentUserId, parentUserId, encodeBase64Url(verifier), at),
    );
    statements.push(conditionalIdentityAudit(this.db, event, "EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND pin_hash=? AND issued_at=?)", [parentUserId, encodeBase64Url(verifier), at]));
    const results = await new D1AtomicWriter(this.db).commit(statements);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      if (mode === "STRICT_ISSUE") {
        // Differentiate inactive/nonexistent Parent from a concurrent INSERT;
        // never reissue an existing credential, regardless of its status.
        const existing = await this.db.prepare("SELECT 1 present FROM parent_pin_credentials WHERE parent_user_id=?")
          .bind(parentUserId).first<{ present: number }>();
        if (existing) conflict("Afterschool Parent User already exists");
        const active = await this.db.prepare(
          "SELECT 1 present FROM parent_user_identity_view AS parent_users WHERE parent_users.id=? AND parent_users.status='ACTIVE' LIMIT 1",
        ).bind(parentUserId).first<{ present: number }>();
        if (active && scope) {
          const stillVisible = await new ParentCenterMembershipReadService(this.db).read({
            parentId: parentUserId,
            selectedCenterId: scope.selectedCenterId,
            authorizedCenterIds: [scope.selectedCenterId],
            now: at,
          });
          if (!stillVisible) throw new DomainError({
            code: ErrorCode.NotFound,
            message: "Parent not found in selected authorized Center",
            category: "not_found",
            httpStatus: 404,
          });
        }
        if (active) conflict("A unique primary phone owned by this Parent is required");
        parentUnavailable();
      }
      if (mode === "ISSUE") conflict("An active Parent PIN credential already exists");
      parentUnavailable();
    }
    const persisted = await this.db.prepare("SELECT credential_version FROM parent_pin_credentials WHERE parent_user_id=? AND pin_hash=?").bind(parentUserId, encodeBase64Url(verifier)).first<{ credential_version: number }>();
    if (!persisted) parentUnavailable();
    return { temporaryPin: pin, expiresAt, credentialVersion: persisted.credential_version };
  }

  private fullSessionLifetimeMs(): number {
    return this.sessionPolicy === "AFTERSCHOOL" ? AFTERSCHOOL_PIN_SESSION_LIFETIME_MS : PARENT_SESSION_LIFETIME_MS;
  }

  private async issueRestrictedSession(row: CredentialRow, at: string): Promise<ParentPinLoginResult> {
    const id = createCanonicalId<"parent_pin_change_session">(Date.parse(at));
    const token = randomToken();
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.parse(at) + PARENT_PIN_CHANGE_SESSION_LIFETIME_MS).toISOString();
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE parent_pin_credentials SET temporary_authenticated_at=?,failed_attempt_count=0,locked_until=NULL,updated_at=?
        WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND status='ACTIVE' AND must_change=1 AND expires_at>? AND temporary_authenticated_at IS NULL AND (locked_until IS NULL OR locked_until<=?)`)
        .bind(at, at, row.parent_user_id, row.credential_version, row.pin_hash, at, at),
      this.db.prepare(`INSERT INTO parent_pin_change_sessions(id,parent_user_id,credential_version,token_hash,issued_at,expires_at,created_at)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND credential_version=? AND temporary_authenticated_at=?)`)
        .bind(id, row.parent_user_id, row.credential_version, tokenHash, at, expiresAt, at, row.parent_user_id, row.credential_version, at),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[1]?.meta.changes ?? 0) !== 1) invalidCredentials();
    return { authState: "PIN_CHANGE_REQUIRED", token, tokenType: "Bearer", expiresAt };
  }

  private async issueFullSession(context: RequestContext, row: CredentialRow, at: string): Promise<ParentPinLoginResult> {
    const sessionId = createCanonicalId<"parent_auth_session">(Date.parse(at));
    const token = randomToken();
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.parse(at) + this.fullSessionLifetimeMs()).toISOString();
    const event = createAuditEvent(context, "identity.parent_session_issued", "parent_auth_session", sessionId, { parentUserId: row.parent_user_id, authMethod: "PIN", credentialVersion: row.credential_version, expiresAt }, { type: "parent_user", id: parseCanonicalId(row.parent_user_id) }, at);
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE parent_pin_credentials SET failed_attempt_count=0,locked_until=NULL,updated_at=? WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND status='ACTIVE' AND must_change=0 AND (locked_until IS NULL OR locked_until<=?)`).bind(at, row.parent_user_id, row.credential_version, row.pin_hash, at),
      this.db.prepare(`INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,token_hash,issued_at,expires_at,created_at,version)
        SELECT ?,?,'PIN',NULL,?,NULL,?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND must_change=0 AND failed_attempt_count=0 AND locked_until IS NULL)`)
        .bind(sessionId, row.parent_user_id, row.credential_version, tokenHash, at, expiresAt, at, row.parent_user_id, row.credential_version, row.pin_hash),
      conditionalIdentityAudit(this.db, event, "EXISTS(SELECT 1 FROM parent_auth_sessions WHERE id=? AND token_hash=?)", [sessionId, tokenHash]),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[1]?.meta.changes ?? 0) !== 1) invalidCredentials();
    return { authState: "AUTHENTICATED", token, expiresAt, principal: { principalType: "PARENT_USER", parentUserId: parseCanonicalId(row.parent_user_id), sessionId } };
  }

  private async recordFailure(row: CredentialRow, at: string): Promise<void> {
    for (let retry = 0; retry < PARENT_PIN_MAX_FAILURES; retry += 1) {
      const current = await this.db.prepare("SELECT * FROM parent_pin_credentials WHERE parent_user_id=?").bind(row.parent_user_id).first<CredentialRow>();
      if (!current || current.credential_version !== row.credential_version || current.pin_hash !== row.pin_hash || current.status !== "ACTIVE") return;
      if (current.locked_until !== null && current.locked_until > at) return;
      const priorFailures = current.locked_until !== null && current.locked_until <= at ? 0 : current.failed_attempt_count;
      const next = Math.min(priorFailures + 1, PARENT_PIN_MAX_FAILURES);
      const lockedUntil = next === PARENT_PIN_MAX_FAILURES ? new Date(Date.parse(at) + PARENT_PIN_LOCKOUT_MS).toISOString() : null;
      const result = await this.db.prepare(`UPDATE parent_pin_credentials SET failed_attempt_count=?,locked_until=?,updated_at=?
        WHERE parent_user_id=? AND credential_version=? AND pin_hash=? AND failed_attempt_count=? AND locked_until IS ?`)
        .bind(next, lockedUntil, at, row.parent_user_id, current.credential_version, current.pin_hash, current.failed_attempt_count, current.locked_until).run();
      if (Number(result.meta.changes ?? 0) === 1) return;
    }
  }

  private async dummyVerify(pin: string): Promise<void> {
    await deriveParentPinVerifier("00000000-0000-7000-8000-000000000000", isParentPin(pin) ? pin : "000000", this.pepper, new Uint8Array(16));
  }
}

export async function deriveParentPinVerifier(parentUserId: string, pin: string, pepper: string, salt: Uint8Array, iterations = PARENT_PIN_PBKDF2_ITERATIONS): Promise<Uint8Array> {
  const normalized = new TextEncoder().encode(`${parentUserId}:${pin}`);
  const hmacKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const peppered = await crypto.subtle.sign("HMAC", hmacKey, normalized);
  const pbkdfKey = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBuffer, iterations }, pbkdfKey, 256));
}

export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function assertRestrictedUsable(row: ChangeSessionRow | null, at: string): asserts row is ChangeSessionRow {
  if (!row || row.consumed_at || row.revoked_at || row.expires_at <= at || row.parent_status !== "ACTIVE" || row.credential_status !== "ACTIVE" || row.must_change !== 1 || row.credential_expires_at === null || row.credential_expires_at <= at || row.temporary_authenticated_at === null || row.pepper_version !== PARENT_PIN_PEPPER_VERSION) restrictedInvalid();
}
function generatePin(): string { const values = new Uint32Array(1); const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000; do crypto.getRandomValues(values); while (values[0]! >= limit); return String(values[0]! % 1_000_000).padStart(6, "0"); }
function randomToken(): string { return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))); }
async function sha256(value: string): Promise<string> { const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""); }
function encodeBase64Url(bytes: Uint8Array): string { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function decodeBase64Url(value: string): Uint8Array { const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="); return Uint8Array.from(atob(base64), c => c.charCodeAt(0)); }
function instant(value: string): string { const parsed = Date.parse(value); if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) invalidPin("Authentication time is invalid"); return value; }
function requireStaffActor(context: RequestContext): void { if (context.actor?.actorType !== "user") throw new DomainError({ code: ErrorCode.Unauthorized, message: "Authorized staff actor is required", category: "unauthorized", httpStatus: 401 }); }
function invalidCredentials(): never { throw new DomainError({ code: ErrorCode.ParentPinInvalidCredentials, message: "Phone or PIN is invalid", category: "unauthorized", httpStatus: 401 }); }
function restrictedInvalid(): never { throw new DomainError({ code: ErrorCode.ParentPinChangeAuthorizationInvalid, message: "PIN change authorization is invalid", category: "unauthorized", httpStatus: 401 }); }
function invalidPin(message = "PIN must contain exactly six decimal digits"): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
function parentUnavailable(): never { throw new DomainError({ code: ErrorCode.NotFound, message: "Active Parent was not found", category: "not_found", httpStatus: 404 }); }
function configurationUnavailable(): never { throw new DomainError({ code: ErrorCode.ParentPinConfigurationUnavailable, message: "Parent PIN authentication is unavailable", category: "infrastructure", httpStatus: 503 }); }
