import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import {
  addBriefingResponse,
  getBriefing,
  listBriefings,
  upsertBriefing,
  BoNewsError,
  type NewsDb,
} from "./service";

function makeTestDb(): NewsDb {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE centers (id TEXT PRIMARY KEY);
    CREATE TABLE access_users (id TEXT PRIMARY KEY);
    INSERT INTO centers (id) VALUES ('ctr-a'), ('ctr-b');
    INSERT INTO access_users (id) VALUES ('usr-founder'), ('usr-mgr-a');
  `);
  const sql = fs.readFileSync(path.resolve("migrations/0256_bo_news_briefings.sql"), "utf8");
  sqlite.exec(sql);
  return {
    prepare(query: string) {
      let bound: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          bound = values;
          return this;
        },
        first<T>() {
          const stmt = sqlite.prepare(query);
          return Promise.resolve((stmt.get(...(bound as never[])) as T | undefined) ?? null);
        },
        all<T>() {
          const stmt = sqlite.prepare(query);
          return Promise.resolve({ results: stmt.all(...(bound as never[])) as T[] });
        },
        run() {
          const stmt = sqlite.prepare(query);
          return Promise.resolve(stmt.run(...(bound as never[])));
        },
      };
    },
  };
}

void test("PAP-3165 lean BE: upsert -> Manager response -> re-upsert preserves response -> POM list counts", async () => {
  const db = makeTestDb();
  const blocks = [
    { id: "B-00", order: 1, type: "callout", priority: "P1" as const, requiresResponse: false, content: "Summary" },
    { id: "EX-01", order: 2, type: "action_item", priority: "P0" as const, requiresResponse: true, content: "Phúc chưa checkout" },
    { id: "EX-02", order: 3, type: "action_item", priority: "P1" as const, requiresResponse: true, content: "F07 chờ duyệt" },
  ];

  const created = await upsertBriefing(db, {
    id: "00000000-0000-0000-0000-000000000001",
    centerId: "ctr-a",
    reportDate: "2026-12-28",
    code: "CT-2026-12-28",
    sourceRef: "Gemini md v1",
    blocks,
    actorUserId: "usr-founder",
    nowIso: "2026-12-29T07:00:00Z",
  });
  assert.equal(created.created, true);

  await addBriefingResponse(db, {
    responseId: "00000000-0000-0000-0000-000000000101",
    briefingId: created.id,
    blockId: "EX-01",
    allowedCenterIds: ["ctr-a"],
    authorUserId: "usr-mgr-a",
    authorRole: "MANAGER",
    category: "Chờ xác minh",
    body: "Đã liên hệ Phúc đối chiếu ảnh ra ca",
    nowIso: "2026-12-29T08:00:00Z",
  });

  // Re-upsert updated markdown: must keep EX-01 response intact!
  const updated = await upsertBriefing(db, {
    id: "00000000-0000-0000-0000-000000000002",
    centerId: "ctr-a",
    reportDate: "2026-12-28",
    code: "CT-2026-12-28",
    sourceRef: "Gemini md v1 (refresh)",
    blocks,
    actorUserId: "usr-founder",
    nowIso: "2026-12-29T09:00:00Z",
  });
  assert.equal(updated.created, false);
  assert.equal(updated.id, created.id);

  const detail = await getBriefing(db, { id: created.id, allowedCenterIds: ["ctr-a"] });
  assert.equal(detail.responsesByBlock["EX-01"]?.length, 1);
  assert.equal(detail.counts.openTotal, 2);
  assert.equal(detail.counts.explainedTotal, 1);
  assert.equal(detail.counts.p0, 1);
  assert.equal(detail.counts.p1, 1);

  const list = await listBriefings(db, { allowedCenterIds: ["ctr-a"], priority: "P0" });
  assert.equal(list.length, 1);
  assert.equal(list[0]?.counts.explainedTotal, 1);

  // Negative Center ACL check
  await assert.rejects(
    () => getBriefing(db, { id: created.id, allowedCenterIds: ["ctr-b"] }),
    (e: unknown) => e instanceof BoNewsError && e.status === 403
  );

  // Negative unknown block check
  await assert.rejects(
    () =>
      addBriefingResponse(db, {
        responseId: "00000000-0000-0000-0000-000000000102",
        briefingId: created.id,
        blockId: "EX-999",
        allowedCenterIds: ["ctr-a"],
        authorUserId: "usr-mgr-a",
        authorRole: "MANAGER",
        body: "Invalid block",
        nowIso: "2026-12-29T09:05:00Z",
      }),
    (e: unknown) => e instanceof BoNewsError && e.status === 404
  );

  // Manager cannot issue Founder decision
  await assert.rejects(
    () =>
      addBriefingResponse(db, {
        responseId: "00000000-0000-0000-0000-000000000103",
        briefingId: created.id,
        blockId: "EX-01",
        allowedCenterIds: ["ctr-a"],
        authorUserId: "usr-mgr-a",
        authorRole: "MANAGER",
        decision: "Chấp thuận",
        body: "Unauthorized approval",
        nowIso: "2026-12-29T09:06:00Z",
      }),
    (e: unknown) => e instanceof BoNewsError && e.status === 403
  );

  // Founder accepts EX-01 -> openTotal drops from 2 to 1
  await addBriefingResponse(db, {
    responseId: "00000000-0000-0000-0000-000000000104",
    briefingId: created.id,
    blockId: "EX-01",
    allowedCenterIds: ["ctr-a", "ctr-b"],
    authorUserId: "usr-founder",
    authorRole: "FOUNDER",
    decision: "Chấp thuận",
    body: "OK",
    nowIso: "2026-12-29T09:10:00Z",
  });
  const afterAccept = await getBriefing(db, { id: created.id, allowedCenterIds: ["ctr-a"] });
  assert.equal(afterAccept.counts.openTotal, 1);
  assert.equal(afterAccept.counts.p0, 0);
});
