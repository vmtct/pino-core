// PAP-1406 / PAP-220 — BO Staff queue and Drawer read must fail closed.
import { describe, expect, it } from "vitest";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StaffCenterRegistrationQueueReader } from "../src/app/staff-registration-center-queue-reader";

const centerA = createCanonicalId<"center">();
const centerB = createCanonicalId<"center">();
const requestId = createCanonicalId<"workforce_staff_center_registration_request">();
const principal = { userId: createCanonicalId<"access_user">() } as AccessPrincipal;
type Row = { id: string; center_id: string; display_label: string; submitted_at: string; version: number };
const sample: Row = { id: requestId, center_id: centerA, display_label: "Synthetic Staff", submitted_at: "2026-11-05T00:00:00.000Z", version: 1 };
const projected = { id: requestId, centerId: centerA, displayLabel: sample.display_label, submittedAt: sample.submitted_at, version: 1 };

function setup({
  grant = true,
  global = false,
  rows = [sample],
}: { grant?: boolean; global?: boolean; rows?: Row[] } = {}) {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  let authorizations = 0;
  const db = {
    prepare(sql: string) {
      return { bind(...params: unknown[]) {
        statements.push({ sql, params });
        return {
          all: () => Promise.resolve({ results: rows }),
          first: () => Promise.resolve(rows[0] ?? null),
        };
      }};
    },
  } as unknown as D1Database;
  const access = {
    getAuthorizedBoFeatureCenterScope: () => {
      authorizations++;
      if (!grant) return Promise.reject(new DomainError({
        code: ErrorCode.AccessPermissionDenied, category: "forbidden",
        message: "Denied", httpStatus: 403,
      }));
      return Promise.resolve({ global, centerIds: [centerA] });
    },
  };
  return { reader: new StaffCenterRegistrationQueueReader(db, access), statements, authCalls: () => authorizations };
}

describe("PAP-1406 BO Staff Center registration queue", () => {
  it("denies missing BO/feature permission BEFORE any D1 read", async () => {
    const { reader, statements, authCalls } = setup({ grant: false });
    await expect(reader.listPending(principal, centerA)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(reader.getPending(principal, centerA, requestId)).rejects.toMatchObject({ httpStatus: 403 });
    expect(authCalls()).toBe(2);
    expect(statements).toHaveLength(0);
  });
  it("denies another Center even when BO picker selects it", async () => {
    const { reader, statements } = setup();
    await expect(reader.listPending(principal, centerB)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(reader.getPending(principal, centerB, requestId)).rejects.toMatchObject({ httpStatus: 403 });
    expect(statements).toHaveLength(0);
  });
  it("lists pending applications with bounded Center filter and no private PII", async () => {
    const { reader, statements } = setup();
    const result = await reader.listPending(principal, centerA, 20);
    expect(result).toEqual([projected]);
    expect(statements[0]!.sql).toContain("WHERE center_id=? AND status='PENDING'");
    expect(statements[0]!.params).toEqual([centerA, 20]);
    expect(JSON.stringify(result)).not.toMatch(/bank|government|password|accessUser|cccd/i);
  });
  it("rejects bad Center, ID, or limit before any D1 read", async () => {
    const { reader, statements } = setup();
    await expect(reader.listPending(principal, "bogus")).rejects.toMatchObject({ httpStatus: 400 });
    await expect(reader.listPending(principal, centerA, 101)).rejects.toMatchObject({ httpStatus: 400 });
    await expect(reader.getPending(principal, centerA, "bogus")).rejects.toMatchObject({ httpStatus: 400 });
    expect(statements).toHaveLength(0);
  });
  it("allows GLOBAL BO read only with an explicit Center filter", async () => {
    const { reader, statements } = setup({ global: true, rows: [] });
    await expect(reader.listPending(principal, centerB)).resolves.toEqual([]);
    expect(statements[0]!.params).toEqual([centerB, 50]);
  });
  it("gets a pending Drawer record by BOTH request ID and Center", async () => {
    const { reader, statements } = setup();
    await expect(reader.getPending(principal, centerA, requestId)).resolves.toEqual(projected);
    expect(statements[0]!.sql).toContain("WHERE id=? AND center_id=? AND status='PENDING'");
    expect(statements[0]!.params).toEqual([requestId, centerA]);
  });
  it("does not disclose missing/processed records", async () => {
    const { reader } = setup({ rows: [] });
    await expect(reader.getPending(principal, centerA, requestId)).rejects.toMatchObject({ httpStatus: 404 });
  });
  it("rejects a foreign Center row even if D1 adapter unexpectedly returns it", async () => {
    const { reader } = setup({ rows: [{ ...sample, center_id: centerB }] });
    await expect(reader.listPending(principal, centerA)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(reader.getPending(principal, centerA, requestId)).rejects.toMatchObject({ httpStatus: 403 });
  });
  it("fails closed on malformed persisted UUID/version", async () => {
    for (const row of [{ ...sample, id: "invalid" }, { ...sample, version: -1 }]) {
      const { reader } = setup({ rows: [row] });
      await expect(reader.getPending(principal, centerA, requestId)).rejects.toMatchObject({ httpStatus: 409 });
    }
  });
});
