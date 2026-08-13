import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import type { AuditEvent } from "../src/platform/audit/audit-event";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { LegacyIdMappingRepository } from "../src/platform/legacy-identity/legacy-id-mapping-repository";
import type { LegacyIdMapping } from "../src/platform/legacy-identity/legacy-id-mapping";
import { AtomicBatch } from "../src/platform/persistence/atomic-batch";
import { D1Executor } from "../src/platform/persistence/d1-executor";

describe("platform persistence", () => {
  it("stores and resolves an immutable legacy mapping", async () => {
    const repository = new LegacyIdMappingRepository(new D1Executor(env.DB));
    const mapping: LegacyIdMapping = {
      id: createCanonicalId<"legacy_id_mapping">(),
      sourceSystem: "notion",
      sourceScope: "example-source",
      legacyId: "legacy-value",
      entityKind: "future_entity",
      canonicalId: createCanonicalId(),
      createdAt: new Date().toISOString(),
      createdBy: null,
      metadata: { imported: false },
    };

    await repository.prepareInsert(mapping).run();
    await expect(repository.findByLegacyId("notion", "example-source", "legacy-value"))
      .resolves.toEqual(mapping);
    await expect(env.DB.prepare("UPDATE legacy_id_mappings SET legacy_id = ? WHERE id = ?")
      .bind("changed", mapping.id).run()).rejects.toThrow(/immutable/);
  });

  it("rolls back mapping and audit writes when an atomic batch statement fails", async () => {
    const executor = new D1Executor(env.DB);
    const mappings = new LegacyIdMappingRepository(executor);
    const audits = new AuditRepository(executor);
    const canonicalId = createCanonicalId();
    const mapping: LegacyIdMapping = {
      id: createCanonicalId<"legacy_id_mapping">(),
      sourceSystem: "notion",
      sourceScope: "example-source",
      legacyId: "duplicate",
      entityKind: "future_entity",
      canonicalId,
      createdAt: new Date().toISOString(),
      createdBy: null,
      metadata: null,
    };
    const audit: AuditEvent = {
      id: createCanonicalId<"audit_event">(),
      occurredAt: new Date().toISOString(),
      requestId: createCanonicalId<"request">(),
      actorType: "system",
      actorId: null,
      action: "legacy_mapping.created",
      subjectType: "future_entity",
      subjectId: canonicalId,
      outcome: "succeeded",
      environment: "development",
      payload: {},
      schemaVersion: 1,
    };

    await mappings.prepareInsert(mapping).run();
    const conflicting = { ...mapping, id: createCanonicalId<"legacy_id_mapping">() };
    const batch = new AtomicBatch(env.DB)
      .add(audits.prepareAppend(audit))
      .add(mappings.prepareInsert(conflicting));

    await expect(batch.commit()).rejects.toThrow();
    const row = await env.DB.prepare("SELECT id FROM audit_events WHERE id = ?").bind(audit.id).first();
    expect(row).toBeNull();
  });

  it("keeps audit events append-only", async () => {
    const executor = new D1Executor(env.DB);
    const repository = new AuditRepository(executor);
    const event: AuditEvent = {
      id: createCanonicalId<"audit_event">(),
      occurredAt: new Date().toISOString(),
      requestId: createCanonicalId<"request">(),
      actorType: "system",
      actorId: null,
      action: "foundation.verified",
      subjectType: "platform",
      subjectId: null,
      outcome: "succeeded",
      environment: "development",
      payload: { safe: true },
      schemaVersion: 1,
    };

    await repository.prepareAppend(event).run();
    await expect(env.DB.prepare("DELETE FROM audit_events WHERE id = ?").bind(event.id).run())
      .rejects.toThrow(/append-only/);
  });
});
