import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { dispatchStaffOnboardingTransport } from "../src/transport/bo/staff-onboarding-transport";
import { dispatchFounderStaffRegistrationFinalization } from "../src/transport/ho/staff-registration-finalization-transport";
import { StaffRegistrationCenterPolicy } from "../src/app/staff-registration-selected-center-policy";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createRequestContext, asPublicAnonymousRequestContext } from "../src/app/request-context";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import type { StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import { ensureRitualStagingOperator } from "./pinoria-companion-ritual-staging-operator";

// Test-only in-memory SQLite adapter. No network, worker binding, remote D1, or real account.
class Statement {
  constructor(readonly raw: DatabaseSync, readonly query: string, readonly params: SQLInputValue[] = []) {}
  bind(...params: SQLInputValue[]) { return new Statement(this.raw, this.query, params); }
  first<T>(column?: string): Promise<T | null> {
    const row = this.raw.prepare(this.query).get(...this.params);
    return Promise.resolve((row ? (column ? row[column] : row) : null) as T | null);
  }
  all<T>(): Promise<{ results: T[]; success: boolean; meta: { changes: number } }> {
    return Promise.resolve({ results: this.raw.prepare(this.query).all(...this.params) as T[], success: true, meta: { changes: 0 } });
  }
  run() {
    const changes = Number(this.raw.prepare(this.query).run(...this.params).changes);
    return Promise.resolve({ results: [], success: true, meta: { changes } });
  }
}

function inMemory() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys=ON");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < "0217_workforce_staff_registration_two_stage.sql").sort()) {
    raw.exec("BEGIN");
    raw.exec(readFileSync(new URL(file, migrations), "utf8"));
    raw.exec("COMMIT");
  }
  const db = {
    prepare: (query: string) => new Statement(raw, query),
    batch: async (items: Statement[]) => {
      raw.exec("BEGIN");
      try {
        const results = [];
        for (const statement of items) results.push(await statement.run());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  return { raw, db };
}

function memoryDocumentBucket(): R2Bucket {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string; sha256: string; etag: string }>();
  let nextEtag = 0;
  return {
    head(key: string) {
      const stored = objects.get(key);
      return Promise.resolve(stored ? {
        size: stored.bytes.byteLength,
        httpMetadata: { contentType: stored.contentType },
        customMetadata: { sha256: stored.sha256 },
        httpEtag: stored.etag,
      } as unknown as R2Object : null);
    },
    put(key: string, body: ArrayBuffer, options?: R2PutOptions) {
      const bytes = new Uint8Array(body).slice();
      const metadata = options?.httpMetadata as unknown as { contentType?: string } | undefined;
      const stored = {
        bytes,
        contentType: metadata?.contentType ?? "application/octet-stream",
        sha256: options?.customMetadata?.sha256 ?? "",
        etag: "local-etag-" + (++nextEtag),
      };
      objects.set(key, stored);
      return Promise.resolve({ size: bytes.byteLength, httpEtag: stored.etag } as unknown as R2Object);
    },
    get(key: string) {
      const stored = objects.get(key);
      if (!stored) return Promise.resolve(null);
      return Promise.resolve({
        size: stored.bytes.byteLength,
        httpMetadata: { contentType: stored.contentType },
        customMetadata: { sha256: stored.sha256 },
        body: new Response(stored.bytes.buffer as ArrayBuffer).body!,
      } as unknown as R2ObjectBody);
    },
    delete(key: string) {
      objects.delete(key);
      return Promise.resolve();
    },
  } as unknown as R2Bucket;
}

const dev = () => createRequestContext("development");
const publicContext = () => asPublicAnonymousRequestContext(dev());
const PII_KEY = "local-only-staff-registration-pii-key-over-32-chars";
const PASSWORD_PEPPER = "local-only-test-password-pepper-at-least-32-chars";

const makeSubmission = (selectedCenterId: string | undefined, email: string): StaffRegistrationSubmissionInput => ({
  ...(selectedCenterId === undefined ? {} : { selectedCenterId }),
  consentAccepted: true,
  displayLabel: "Local QA Applicant",
  email,
  password: "Local-Only-Test-Password-1!",
  mobile: "0900000000",
  dateOfBirth: "1995-05-15",
  currentAddress: "Can Tho, Viet Nam",
  governmentIdNumber: "079123456789",
  bankName: "Vietcombank",
  bankAccountNumber: "1234567890",
  bankAccountHolder: "LOCAL QA APPLICANT",
  bankBranch: "Can Tho",
  governmentIdFront: null,
  governmentIdBack: null,
});

void test("PAP-2444 actual service: Manager review is non-provisioning; Founder finalizes the exact receipt", async () => {
  const { raw, db } = inMemory();
  try {
    const at = new Date().toISOString();
    const centerA = createCanonicalId<"center">();
    const centerB = createCanonicalId<"center">();
    const inactiveCenter = createCanonicalId<"center">();

    // Historical intake predates affirmative-consent tracking and must remain explicitly unknown.
    const legacyRequest = createCanonicalId<"workforce_staff_registration_request">();
    raw.prepare(`INSERT INTO workforce_staff_registration_requests
      (id,status,display_label,email_normalized,pending_email_key,submitted_at)
      VALUES(?,'PENDING','Legacy',?,?,?)`).run(legacyRequest, "legacy@pino.invalid", "legacy@pino.invalid", at);
    raw.exec(readFileSync(new URL("../migrations/0217_workforce_staff_registration_two_stage.sql", import.meta.url), "utf8"));
    const legacyConsent = raw.prepare("SELECT consent_recorded_at,consent_version FROM workforce_staff_registration_requests WHERE id=?").get(legacyRequest);
    assert.equal(legacyConsent?.consent_recorded_at, null);
    assert.equal(legacyConsent?.consent_version, null);

    for (const [id, key, status] of [[centerA, "test-a", "active"], [centerB, "test-b", "active"], [inactiveCenter, "test-inactive", "inactive"]]) {
      raw.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)
        VALUES(?,?,?,'Asia/Ho_Chi_Minh',?,?,?)`).run(id!, key!, key!, status!, at, at);
    }

    const boot = await ensureFounderBootstrap(db, dev(), "founder-local-only@pino.invalid");
    const founder: AccessPrincipal = {
      userId: boot.founderUserId,
      staffMemberId: null,
      externalProvider: "local_password",
      externalSubject: "local-founder",
      email: boot.normalizedEmail,
    };
    const access = new AccessService(db);
    const documentBucket = memoryDocumentBucket();
    const service = new StaffRegistrationService(db, PASSWORD_PEPPER, PII_KEY, documentBucket);
    const policy = new StaffRegistrationCenterPolicy(db, access);
    const managerRole = await access.createRole(dev(), founder, {
      roleKey: "local-manager-review",
      displayName: "Local Manager",
      permissionKeys: ["team.bo.access", "staff.registration.view", "staff.registration.review"],
    });
    const staffRole = await access.createRole(dev(), founder, {
      roleKey: "local-staff-review",
      displayName: "Local Staff",
      permissionKeys: ["staff.schedule.view_self", "session.roster.view", "session.evidence.submit", "delivery.class_opening.confirm_self"],
    });
    const managerId = createCanonicalId<"access_user">();
    raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(managerId, at, at);
    const manager: AccessPrincipal = {
      userId: managerId,
      staffMemberId: null,
      externalProvider: "local_password",
      externalSubject: "local-manager",
      email: "manager-local-only@pino.invalid",
    };
    await access.assignRole(dev(), founder, { userId: managerId, roleId: managerRole, scopeType: "CENTER", scopeId: centerA });
    await service.setIntakeEnabled(dev(), founder, true);

    // Exercise the approved pause semantics in the same disposable local database.
    const openState = await service.intakeState();
    const closed = await service.setIntakeEnabled(dev(), founder, false);
    assert.equal(closed.enabled,false);
    assert.equal(closed.version,openState.version+1);
    assert.deepEqual(await service.listPublicRegistrationCenters(),[]);
    const beforeClosedSubmit = raw.prepare("SELECT count(*) AS n FROM workforce_staff_registration_requests").get()?.n;
    await assert.rejects(service.submitPublic(publicContext(),makeSubmission(centerA,"closed-local@pino.invalid")));
    assert.equal(raw.prepare("SELECT count(*) AS n FROM workforce_staff_registration_requests").get()?.n,beforeClosedSubmit);
    const reopened = await service.setIntakeEnabled(dev(), founder, true);
    assert.equal(reopened.enabled,true);
    assert.equal(reopened.version,closed.version+1);

    assert.deepEqual((await service.listPublicRegistrationCenters()).map((item) => item.id), [centerA, centerB]);
    await service.submitPublic(publicContext(), makeSubmission(undefined, "global@pino.invalid"));
    const global = raw.prepare(`SELECT selected_center_id,consent_recorded_at,consent_version
      FROM workforce_staff_registration_requests WHERE email_normalized=?`).get("global@pino.invalid");
    assert.equal(global?.selected_center_id, null);
    assert.equal(global?.consent_version, "staff-registration-v1");
    assert.ok(global?.consent_recorded_at);
    await assert.rejects(service.submitPublic(publicContext(), { ...makeSubmission(undefined, "no-consent@pino.invalid"), consentAccepted: false }));
    await assert.rejects(service.submitPublic(publicContext(), makeSubmission(inactiveCenter, "inactive@pino.invalid")));
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_registration_requests WHERE selected_center_id IS NOT NULL").get()?.n, 0);

    const frontBytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const backBytes = new Uint8Array([5, 6, 7, 8]).buffer;
    await service.submitPublic(publicContext(), {
      ...makeSubmission(centerA, "applicant-a@pino.invalid"),
      governmentIdFront: { fileName: "cccd-front.jpg", mimeType: "image/jpeg", byteSize: frontBytes.byteLength, body: frontBytes },
      governmentIdBack: { fileName: "cccd-back.jpg", mimeType: "image/jpeg", byteSize: backBytes.byteLength, body: backBytes },
    });
    await service.submitPublic(publicContext(), makeSubmission(centerB, "applicant-b@pino.invalid"));
    // A duplicate email keeps the existing request and cannot reroute it across Centers.
    await service.submitPublic(publicContext(), makeSubmission(centerB, "applicant-a@pino.invalid"));
    const legacyGlobal = raw.prepare("SELECT selected_center_id FROM workforce_staff_registration_requests WHERE id=?").get(legacyRequest);
    assert.equal(legacyGlobal?.selected_center_id, null);

    assert.deepEqual(await policy.listEligibleRoles(manager, centerA), [{ id: staffRole, displayName: "Local Staff" }]);
    await assert.rejects(policy.listEligibleRoles(manager, centerB));
    const centerQueue = await policy.list(manager, centerA);
    assert.equal(centerQueue.length, 1);
    assert.deepEqual(Object.keys(centerQueue[0]!).sort(), ["centerId", "displayLabel", "id", "submittedAt", "version"]);
    const requestId = parseCanonicalId<"workforce_staff_registration_request">(centerQueue[0]!.id);
    const foreignRow = raw.prepare("SELECT id FROM workforce_staff_registration_requests WHERE selected_center_id=?").get(centerB);
    const foreignRequestId = parseCanonicalId<"workforce_staff_registration_request">(String(foreignRow?.id));
    await assert.rejects(policy.list(manager, centerB));
    await assert.rejects(service.listPending(manager));
    await assert.rejects(service.reject(dev(), manager, legacyRequest, {
      idempotencyKey: "legacy-denied-test",
      reason: "QA",
      centerReview: { centerId: centerA, expectedVersion: 1 },
    }));
    await assert.rejects(service.reject(dev(), manager, foreignRequestId, {
      idempotencyKey: "foreign-denied-test",
      reason: "QA",
      centerReview: { centerId: centerA, expectedVersion: 1 },
    }));
    await assert.rejects(service.reject(dev(), manager, requestId, {
      idempotencyKey: "stale-denied-test",
      reason: "QA",
      centerReview: { centerId: centerA, expectedVersion: 2 },
    }));

    const dossier = await service.getCenterDossier(dev(), manager, centerA, requestId);
    assert.equal(dossier.personal.dateOfBirth, "1995-05-15");
    assert.equal(dossier.personal.currentAddress, "Can Tho, Viet Nam");
    assert.equal(dossier.governmentId.number, "079123456789");
    assert.equal(dossier.bank.accountNumber, "1234567890");
    assert.equal(dossier.consent?.version, "staff-registration-v1");
    assert.equal(dossier.centerId, centerA);
    assert.equal(dossier.documents.length, 2);
    assert.deepEqual(dossier.documents.map(({ side }) => side), ["back", "front"]);
    assert.ok(dossier.documents.every((document) => !("objectKey" in document)));
    const frontDocument = dossier.documents.find((document) => document.side === "front")!;
    const viewedFront = await service.getCenterDocument(dev(), manager, centerA, requestId, frontDocument.id);
    assert.equal(viewedFront.side, "front");
    assert.equal(viewedFront.mimeType, "image/jpeg");
    assert.deepEqual([...new Uint8Array(viewedFront.bytes)], [1, 2, 3, 4]);
    await assert.rejects(service.getCenterDocument(dev(), manager, centerB, requestId, frontDocument.id));

    const beforeReview = raw.prepare(`SELECT
      (SELECT count(*) FROM workforce_staff_members) staff,
      (SELECT count(*) FROM access_users) users,
      (SELECT count(*) FROM access_role_assignments) assignments`).get();
    const reviewInput = {
      centerId: centerA,
      expectedVersion: dossier.version,
      decision: "APPROVE" as const,
      idempotencyKey: "local-manager-review-" + requestId,
    };
    const transportEnv = {DB:db,STAFF_PASSWORD_PEPPER:PASSWORD_PEPPER,STAFF_REGISTRATION_PII_KEY:PII_KEY,STAFF_DOCUMENTS:documentBucket} as unknown as Env;
    const reviewPath = "workforce/staff-registration-center-reviews/" + requestId + "/approve";
    const reviewCommand = {method:"POST",path:reviewPath,resource:{centerId:centerA},
      body:{expectedVersion:dossier.version},idempotencyKey:reviewInput.idempotencyKey};
    await assert.rejects(dispatchStaffOnboardingTransport(transportEnv,dev(),manager,{
      method:"POST",path:reviewPath,body:{expectedVersion:dossier.version},idempotencyKey:"missing-center"
    }));
    await assert.rejects(dispatchStaffOnboardingTransport(transportEnv,dev(),manager,{
      ...reviewCommand,resource:{centerId:centerB},idempotencyKey:"foreign-center"
    }));
    await assert.rejects(dispatchStaffOnboardingTransport(transportEnv,dev(),manager,{
      ...reviewCommand,body:{expectedVersion:dossier.version,assignments:[]},idempotencyKey:"extra-assignment"
    }));
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_registration_review_receipts WHERE registration_request_id=?").get(requestId)?.n,0);
    const transportReview = await dispatchStaffOnboardingTransport(transportEnv,dev(),manager,reviewCommand);
    assert.equal(transportReview?.status,200);
    const reviewed = await service.reviewCenter(dev(), manager, requestId, reviewInput);
    assert.deepEqual(transportReview?.body.data,reviewed);
    assert.deepEqual(await dispatchStaffOnboardingTransport(transportEnv,dev(),manager,reviewCommand),transportReview);
    assert.equal(reviewed.status, "PENDING_FOR_FOUNDER");
    assert.deepEqual(await service.reviewCenter(dev(), manager, requestId, reviewInput), reviewed);
    await assert.rejects(service.approve(dev(), manager, requestId, {
      idempotencyKey: "legacy-coupled-route-denied",
      assignments: [{ roleId: staffRole, scopeType: "CENTER", scopeId: centerA }],
      pinoriaIdentity: { mode: "CREATE_STAFF_ONLY_PERSON" },
      centerReview: { centerId: centerA, expectedVersion: dossier.version },
    }));
    const afterReview = raw.prepare(`SELECT
      (SELECT count(*) FROM workforce_staff_members) staff,
      (SELECT count(*) FROM access_users) users,
      (SELECT count(*) FROM access_role_assignments) assignments`).get();
    assert.deepEqual(afterReview, beforeReview);
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.status, "PENDING");
    assert.deepEqual(await service.listCenterReviewQueue(manager, centerA), []);
    await assert.rejects(service.getCenterDocument(dev(), manager, centerA, requestId, frontDocument.id));
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_registration_review_receipts WHERE registration_request_id=?").get(requestId)?.n, 1);

    const pendingFinalizations = await service.listFounderFinalizations(founder);
    const founderReceipt = pendingFinalizations.find((item) => item.receiptId === reviewed.receiptId);
    assert.ok(founderReceipt);
    const finalizationDossier = await service.getFounderFinalizationDossier(dev(), founder, reviewed.receiptId);
    assert.equal(finalizationDossier.dossier.governmentId.number, "079123456789");
    assert.equal(finalizationDossier.dossier.bank.accountNumber, "1234567890");
    assert.equal(finalizationDossier.dossier.consent?.version, "staff-registration-v1");
    assert.deepEqual(await service.listFounderFinalizationRoles(founder, reviewed.receiptId), [{ id: staffRole, displayName: "Local Staff" }]);
    await assert.rejects(service.finalizeFromCenterReview(dev(), manager, reviewed.receiptId, {
      expectedVersion: reviewed.expectedVersion,
      idempotencyKey: "manager-cannot-finalize",
      assignments: [{ roleId: staffRole, scopeType: "CENTER", scopeId: centerA }],
    }));

    const finalizationInput = {
      expectedVersion: reviewed.expectedVersion,
      idempotencyKey: "local-founder-finalize-" + reviewed.receiptId,
      assignments: [{ roleId: staffRole, scopeType: "CENTER" as const, scopeId: centerA }],
    };
    const historicalCommand = {method:"POST",path:"workforce/staff-registration-finalizations/"+reviewed.receiptId+"/receipt",
      idempotencyKey:finalizationInput.idempotencyKey,body:{expectedVersion:finalizationInput.expectedVersion,assignments:finalizationInput.assignments}};
    const historicalActor = {actorType:"founder" as const,subject:founder.userId};
    const beforeHistory=raw.prepare("SELECT total_changes() n").get()?.n;
    assert.deepEqual(await service.readFounderFinalizationReceipt(founder,reviewed.receiptId,finalizationInput),{state:"NOT_OBSERVED"});
    assert.deepEqual(await dispatchFounderStaffRegistrationFinalization(transportEnv,historicalCommand,historicalActor,dev()),
      {status:200,body:{data:{state:"NOT_OBSERVED"}}});
    await assert.rejects(service.readFounderFinalizationReceipt(manager,reviewed.receiptId,finalizationInput));
    assert.equal(raw.prepare("SELECT total_changes() n").get()?.n,beforeHistory);
    const finalized = await service.finalizeFromCenterReview(dev(), founder, reviewed.receiptId, finalizationInput);
    assert.equal(finalized.status, "APPROVED");
    assert.deepEqual(await service.finalizeFromCenterReview(dev(), founder, reviewed.receiptId, finalizationInput), finalized);
    const afterHistory=raw.prepare("SELECT total_changes() n").get()?.n;
    assert.deepEqual(await dispatchFounderStaffRegistrationFinalization(transportEnv,historicalCommand,historicalActor,dev()),
      {status:200,body:{data:{state:"COMMITTED",receipt:finalized}}});
    assert.deepEqual(await service.readFounderFinalizationReceipt(founder,reviewed.receiptId,finalizationInput),
      {state:"COMMITTED",receipt:finalized});
    assert.deepEqual(await service.readFounderFinalizationReceipt(founder,reviewed.receiptId,{...finalizationInput,idempotencyKey:"not-observed"}),
      {state:"NOT_OBSERVED"});
    await assert.rejects(service.readFounderFinalizationReceipt(founder,reviewed.receiptId,{...finalizationInput,expectedVersion:finalizationInput.expectedVersion+1}));
    await assert.rejects(service.readFounderFinalizationReceipt(founder,reviewed.receiptId,{...finalizationInput,assignments:[{roleId:staffRole,scopeType:"CENTER",scopeId:centerB}]}));
    await assert.rejects(service.readFounderFinalizationReceipt(founder,reviewed.receiptId,{...finalizationInput,assignments:[{roleId:staffRole,scopeType:"CENTER",scopeId:centerA,effectiveFrom:at}]}));
    await assert.rejects(service.readFounderFinalizationReceipt(manager,reviewed.receiptId,finalizationInput));
    await assert.rejects(dispatchFounderStaffRegistrationFinalization(transportEnv,{...historicalCommand,method:"GET"},historicalActor,dev()));
    await assert.rejects(dispatchFounderStaffRegistrationFinalization(transportEnv,{...historicalCommand,body:{...historicalCommand.body,extra:true}},historicalActor,dev()));
    assert.equal(raw.prepare("SELECT total_changes() n").get()?.n,afterHistory);
    const grant = raw.prepare("SELECT scope_type,scope_id,role_id FROM access_role_assignments WHERE user_id=?").get(finalized.userId);
    assert.equal(grant?.scope_type, "CENTER");
    assert.equal(grant?.scope_id, centerA);
    assert.equal(grant?.role_id, staffRole);
    const persisted = raw.prepare("SELECT status,selected_center_id,version,reviewed_by_user_id FROM workforce_staff_registration_requests WHERE id=?").get(requestId);
    assert.equal(persisted?.status, "APPROVED");
    assert.equal(persisted?.selected_center_id, centerA);
    assert.equal(persisted?.version, dossier.version + 1);
    assert.equal(persisted?.reviewed_by_user_id, founder.userId);
    const receipt = raw.prepare("SELECT reviewed_by_user_id,decision FROM workforce_staff_registration_review_receipts WHERE registration_request_id=?").get(requestId);
    assert.equal(receipt?.reviewed_by_user_id, managerId);
    assert.equal(receipt?.decision, "APPROVE");
    assert.equal(raw.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId)?.n, 1);
    const approvalAudit = raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId);
    assert.equal((JSON.parse(String(approvalAudit?.payload_json)) as { centerId: string }).centerId, centerA);
    assert.deepEqual(await service.listFounderFinalizations(founder), []);

    // Isolated SQLite proof: a canonical finalized Staff identity and a separately
    // assigned Ritual-only role are distinct. No staging database is connected.
    const ritualRole = await access.createRole(dev(), founder, {
      roleKey: "local-ritual-only",
      displayName: "Local Ritual",
      permissionKeys: ["pinoria.companion.ritual"],
    });
    const diagnosticInput = {db, context:createRequestContext("staging"),
      userId:finalized.userId, roleId:ritualRole, centerId:centerA};
    await assert.rejects(ensureRitualStagingOperator(diagnosticInput), /CANONICAL_PREREQUISITE_REQUIRED/);
    const ritualAssignment = await access.assignRole(dev(), founder, {
      userId:finalized.userId, roleId:ritualRole, scopeType:"CENTER", scopeId:centerA, effectiveFrom:at,
    });
    assert.equal(raw.prepare("SELECT count(*) n FROM access_role_assignments WHERE id=? AND effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')").get(ritualAssignment)?.n,1);
    const changesBefore = raw.prepare("SELECT total_changes() AS n").get()?.n;
    const diagnostic = await ensureRitualStagingOperator(diagnosticInput);
    assert.equal(diagnostic.operatorTransition,"EXISTING");
    assert.equal(diagnostic.target.user_id,finalized.userId);
    assert.equal(diagnostic.target.staff_member_id,finalized.staffMemberId);
    assert.equal(diagnostic.target.assignment_id,ritualAssignment);
    assert.equal(diagnostic.target.role_id,ritualRole);
    assert.equal(diagnostic.target.center_id,centerA);
    assert.equal(diagnostic.target.finalization_id,raw.prepare(
      "SELECT finalization_id FROM workforce_staff_registration_finalizations WHERE registration_request_id=?"
    ).get(requestId)?.finalization_id);
    await assert.rejects(ensureRitualStagingOperator({...diagnosticInput,centerId:centerB}), /CANONICAL_PREREQUISITE_REQUIRED/);
    assert.equal(raw.prepare("SELECT total_changes() AS n").get()?.n,changesBefore);

    await service.submitPublic(publicContext(), makeSubmission(centerA, "reject-local@pino.invalid"));
    const rejectRequest = (await policy.list(manager, centerA))[0]!;
    const rejectId = parseCanonicalId<"workforce_staff_registration_request">(rejectRequest.id);
    const beforeReject = raw.prepare(`SELECT
      (SELECT count(*) FROM workforce_staff_members) staff,
      (SELECT count(*) FROM access_users) users,
      (SELECT count(*) FROM access_role_assignments) assignments`).get();
    const rejectionInput = {
      centerId: centerA,
      expectedVersion: rejectRequest.version,
      decision: "REJECT" as const,
      reason: "QA no longer requires",
      idempotencyKey: "local-manager-reject-" + rejectId,
    };
    const rejectCommand = {method:"POST",path:"workforce/staff-registration-center-reviews/"+rejectId+"/reject",
      resource:{centerId:centerA},body:{expectedVersion:rejectRequest.version,reason:rejectionInput.reason},
      idempotencyKey:rejectionInput.idempotencyKey};
    await assert.rejects(dispatchStaffOnboardingTransport(transportEnv,dev(),manager,{
      method:"POST",path:rejectCommand.path,body:{reason:rejectionInput.reason},idempotencyKey:"missing-reject-center"
    }));
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(rejectId)?.status,"PENDING");
    const transportReject = await dispatchStaffOnboardingTransport(transportEnv,dev(),manager,rejectCommand);
    assert.equal(transportReject?.status,200);
    const rejected = await service.reviewCenter(dev(), manager, rejectId, rejectionInput);
    assert.deepEqual(transportReject?.body.data,rejected);
    assert.deepEqual(await dispatchStaffOnboardingTransport(transportEnv,dev(),manager,rejectCommand),transportReject);
    assert.equal(rejected.status, "REJECTED");
    assert.deepEqual(await service.reviewCenter(dev(), manager, rejectId, rejectionInput), rejected);
    const afterReject = raw.prepare(`SELECT
      (SELECT count(*) FROM workforce_staff_members) staff,
      (SELECT count(*) FROM access_users) users,
      (SELECT count(*) FROM access_role_assignments) assignments`).get();
    assert.deepEqual(afterReject, beforeReject);
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(rejectId)?.status, "REJECTED");

    raw.prepare("UPDATE access_role_assignments SET effective_until=? WHERE user_id=? AND role_id=?")
      .run(new Date().toISOString(), managerId, managerRole);
    await assert.rejects(service.reviewCenter(dev(), manager, rejectId, {
      centerId: centerA,
      expectedVersion: rejectRequest.version,
      decision: "REJECT",
      reason: "replay after expiry",
      idempotencyKey: "expired-manager-review",
    }));
    assert.equal(raw.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    raw.close();
  }
});
