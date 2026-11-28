import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { requireCurrentGuardianLinkPreconditions, requireCurrentGuardianUnlinkPreconditions } from "../src/modules/identity/domain/guardian-current-only-preconditions";
import type { CurrentGuardianLinkSnapshot } from "../src/modules/identity/domain/guardian-current-only-preconditions";
import type { GuardianRelationshipId } from "../src/modules/identity/domain/guardian-relationship";
import type { ParentUserId } from "../src/modules/identity/domain/parent-user";
import type { StudentProfileId } from "../src/modules/identity/domain/student-profile";

const fixtureIds: Record<string, string> = {
  "student-A": "00000000-0000-7000-8000-000000000001",
  "student-B": "00000000-0000-7000-8000-000000000002",
  "guardian-1": "00000000-0000-7000-8000-000000000003",
  "guardian-2": "00000000-0000-7000-8000-000000000004",
  "parent-A": "00000000-0000-7000-8000-000000000005",
  "parent-B": "00000000-0000-7000-8000-000000000006",
  "parent-C": "00000000-0000-7000-8000-000000000007",
  "absent": "00000000-0000-7000-8000-000000000008"
};

const fixtureUuid = (value: string): string => fixtureIds[value] ?? value;
const studentId = fixtureUuid("student-A") as StudentProfileId;
const otherStudentId = fixtureUuid("student-B") as StudentProfileId;
const id = (value: string) => fixtureUuid(value) as GuardianRelationshipId;
const parent = (value: string) => fixtureUuid(value) as ParentUserId;
const link = (
  linkId: string,
  parentId: string,
  version = 1,
  student: StudentProfileId = studentId,
): CurrentGuardianLinkSnapshot => ({
  id: id(linkId),
  studentId: student,
  parentUserId: parent(parentId),
  version,
});
const candidate = (overrides: Partial<Parameters<typeof requireCurrentGuardianUnlinkPreconditions>[1]> = {}) => ({
  studentId,
  guardianRelationshipId: id("guardian-1"),
  expectedVersion: 2,
  ...overrides,
});

function rejectsWithCode(run: () => unknown, code: string, httpStatus: number) {
  assert.throws(run, (error) => {
    assert.ok(error instanceof DomainError);
    assert.equal(error.code, code);
    assert.equal(error.httpStatus, httpStatus);
    return true;
  });
}


const linkCandidate = (overrides: Partial<Parameters<typeof requireCurrentGuardianLinkPreconditions>[1]> = {}) => ({
  studentId,
  parentUserId: parent("parent-C"),
  relationshipType: "PARENT" as const,
  ...overrides,
});

void test("PAP-1548 current-only LINK permits first and additional distinct Parent associations", () => {
  assert.doesNotThrow(() => requireCurrentGuardianLinkPreconditions([], linkCandidate()));
  assert.doesNotThrow(() => requireCurrentGuardianLinkPreconditions([
    link("guardian-1", "parent-A", 2),
    link("guardian-2", "parent-B"),
  ], linkCandidate({ relationshipType: "GUARDIAN" })));
});

void test("PAP-1548 current-only LINK rejects duplicate current Parent-Student association", () => {
  rejectsWithCode(
    () => requireCurrentGuardianLinkPreconditions([link("guardian-1", "parent-A")],
      linkCandidate({ parentUserId: parent("parent-A") })),
    ErrorCode.IdentityGuardianConflict, 409,
  );
});

void test("PAP-1548 current-only LINK rejects ambiguous per-Student snapshot", () => {
  for (const rows of [
    [link("guardian-1", "parent-A"), link("guardian-1", "parent-B")],
    [link("guardian-1", "parent-A"), link("guardian-2", "parent-A")],
    [link("guardian-1", "parent-A", 0)],
    [link("guardian-1", "parent-A", Number.NaN)],
  ]) {
    rejectsWithCode(() => requireCurrentGuardianLinkPreconditions(rows, linkCandidate()),
      ErrorCode.IdentityGuardianConflict, 409);
  }
});

void test("PAP-1548 current-only LINK ignores unrelated Student associations", () => {
  assert.doesNotThrow(() => requireCurrentGuardianLinkPreconditions([
    link("guardian-1", "parent-C", 1, otherStudentId),
    link("guardian-2", "parent-A"),
  ], linkCandidate()));
});

void test("PAP-1548 current-only LINK rejects unsupported relationship type", () => {
  rejectsWithCode(() => requireCurrentGuardianLinkPreconditions([], linkCandidate({
    relationshipType: "PRIMARY" as "PARENT",
  })), ErrorCode.InvalidInput, 400);
});

void test("PAP-1548 current-only: permits version-matched unlink with a second distinct current Parent", () => {
  const first = link("guardian-1", "parent-A", 2);
  const second = link("guardian-2", "parent-B");
  assert.equal(requireCurrentGuardianUnlinkPreconditions([first, second], candidate()), first);
});

void test("PAP-1548 current-only: final Guardian is never unlinked", () => {
  rejectsWithCode(
    () => requireCurrentGuardianUnlinkPreconditions([link("guardian-1", "parent-A", 2)], candidate()),
    ErrorCode.IdentityGuardianConflict,
    409,
  );
});

void test("PAP-1548 current-only: a link belonging to another Student cannot prevent last-Guardian denial", () => {
  rejectsWithCode(
    () => requireCurrentGuardianUnlinkPreconditions([
      link("guardian-1", "parent-A", 2),
      link("guardian-2", "parent-B", 1, otherStudentId),
    ], candidate()),
    ErrorCode.IdentityGuardianConflict,
    409,
  );
});

void test("PAP-1548 current-only: stale and invalid expected versions fail closed", () => {
  const rows = [link("guardian-1", "parent-A", 2), link("guardian-2", "parent-B")];
  rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate({ expectedVersion: 1 })),
    ErrorCode.IdentityGuardianConflict, 409);
  for (const invalid of [0, -1, Number.NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate({ expectedVersion: invalid })),
      ErrorCode.InvalidInput, 400);
  }
});

void test("PAP-1548 current-only: missing or wrong-Student relationship returns not-found", () => {
  const rows = [link("guardian-1", "parent-A", 2), link("guardian-2", "parent-B")];
  rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate({ guardianRelationshipId: id("absent") })),
    ErrorCode.NotFound, 404);
  rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate({ studentId: otherStudentId })),
    ErrorCode.NotFound, 404);
});

void test("PAP-1548 current-only: duplicate identifiers or duplicate Parent rows never manufacture another Guardian", () => {
  for (const rows of [
    [link("guardian-1", "parent-A", 2), link("guardian-1", "parent-B")],
    [link("guardian-1", "parent-A", 2), link("guardian-2", "parent-A")],
    [link("guardian-1", "parent-A", 2), link("guardian-2", "parent-B", -1)],
  ]) {
    rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate()),
      ErrorCode.IdentityGuardianConflict, 409);
  }
});

void test("PAP-1548 current-only: rejects noncanonical Link and Unlink command identifiers", () => {
  const rows = [link("guardian-1", "parent-A", 2), link("guardian-2", "parent-B")];
  for (const malformed of ["", "   ", "not-a-uuid", "00000000-0000-4000-8000-000000000001", "AAAAAAAA-AAAA-7AAA-8AAA-AAAAAAAAAAAA"]) {
    rejectsWithCode(() => requireCurrentGuardianLinkPreconditions(rows,
      linkCandidate({ studentId: malformed as StudentProfileId })), ErrorCode.InvalidInput, 400);
    rejectsWithCode(() => requireCurrentGuardianLinkPreconditions(rows,
      linkCandidate({ parentUserId: parent(malformed) })), ErrorCode.InvalidInput, 400);
    rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows,
      candidate({ studentId: malformed as StudentProfileId })), ErrorCode.InvalidInput, 400);
    rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows,
      candidate({ guardianRelationshipId: id(malformed) })), ErrorCode.InvalidInput, 400);
  }
});

void test("PAP-1548 current-only: fails closed on malformed or repeated IDs in current snapshots", () => {
  const good = link("guardian-1", "parent-A", 2);
  const wrongSnapshots = [
    [link("guardian-1", "", 2), link("guardian-2", "parent-B")],
    [link("guardian-1", "parent-A", 2, "bad" as StudentProfileId), link("guardian-2", "parent-B")],
    [link("", "parent-A", 2), link("guardian-2", "parent-B")],
    [good, link("guardian-1", "parent-B", 1, otherStudentId)],
  ];
  for (const rows of wrongSnapshots) {
    rejectsWithCode(() => requireCurrentGuardianLinkPreconditions(rows, linkCandidate()),
      ErrorCode.IdentityGuardianConflict, 409);
    rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(rows, candidate()),
      ErrorCode.IdentityGuardianConflict, 409);
  }
});

void test("PAP-1548 current-only: malformed non-array snapshot never authorizes Link or Unlink", () => {
  const malformed = null as unknown as CurrentGuardianLinkSnapshot[];
  rejectsWithCode(() => requireCurrentGuardianLinkPreconditions(malformed, linkCandidate()),
    ErrorCode.IdentityGuardianConflict, 409);
  rejectsWithCode(() => requireCurrentGuardianUnlinkPreconditions(malformed, candidate()),
    ErrorCode.IdentityGuardianConflict, 409);
});
