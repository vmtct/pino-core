import { describe, expect, it } from "vitest";
import {
  addBriefingResponse,
  BoNewsError,
  getBriefing,
  listBriefings,
  upsertBriefing,
  type NewsBriefingRow,
  type NewsDb,
  type NewsResponseRow,
} from "./service";

function makeInMemoryDb(): NewsDb {
  const briefings = new Map<string, NewsBriefingRow>();
  const responses: NewsResponseRow[] = [];

  return {
    prepare(sql: string) {
      const q = sql.replace(/\s+/g, " ");
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        first<T>(): Promise<T | null> {
          if (q.includes("FROM bo_news_briefings WHERE center_id = ? AND report_date = ?")) {
            const [centerId, reportDate] = args as [string, string];
            const found = [...briefings.values()].find(
              (r) => r.center_id === centerId && r.report_date === reportDate
            );
            return Promise.resolve((found ? { id: found.id } : null) as T | null);
          }
          if (q.includes("FROM bo_news_briefings WHERE id = ?")) {
            const [id] = args as [string];
            return Promise.resolve((briefings.get(id) ?? null) as T | null);
          }
          return Promise.resolve(null);
        },
        all<T>(): Promise<{ results?: T[] }> {
          if (q.includes("FROM bo_news_briefings")) {
            const rows = [...briefings.values()].filter((r) => args.includes(r.center_id));
            rows.sort((a, b) => b.report_date.localeCompare(a.report_date));
            return Promise.resolve({ results: rows as T[] });
          }
          if (q.includes("FROM bo_news_responses")) {
            const rows = responses.filter((r) => args.includes(r.briefing_id));
            return Promise.resolve({ results: rows as T[] });
          }
          return Promise.resolve({ results: [] });
        },
        run(): Promise<unknown> {
          if (q.includes("INSERT INTO bo_news_briefings")) {
            const [
              id,
              center_id,
              report_date,
              code,
              source_ref,
              status,
              template_version,
              blocks_json,
              created_by,
              updated_by,
              created_at,
              updated_at,
            ] = args as string[];
            briefings.set(id!, {
              id: id!,
              center_id: center_id!,
              report_date: report_date!,
              code: code!,
              source_ref: source_ref!,
              status: status as "OPEN" | "CLOSED",
              template_version: template_version!,
              blocks_json: blocks_json!,
              created_by: created_by!,
              updated_by: updated_by!,
              created_at: created_at!,
              updated_at: updated_at!,
            });
          } else if (q.includes("UPDATE bo_news_briefings") && q.includes("blocks_json")) {
            const [code, source_ref, status, template_version, blocks_json, updated_by, updated_at, id] =
              args as string[];
            const cur = briefings.get(id!);
            if (cur) {
              briefings.set(id!, {
                ...cur,
                code: code!,
                source_ref: source_ref!,
                status: status as "OPEN" | "CLOSED",
                template_version: template_version!,
                blocks_json: blocks_json!,
                updated_by: updated_by!,
                updated_at: updated_at!,
              });
            }
          } else if (q.includes("UPDATE bo_news_briefings SET updated_by")) {
            const [updated_by, updated_at, id] = args as string[];
            const cur = briefings.get(id!);
            if (cur) {
              briefings.set(id!, { ...cur, updated_by: updated_by!, updated_at: updated_at! });
            }
          } else if (q.includes("INSERT INTO bo_news_responses")) {
            const [
              id,
              briefing_id,
              center_id,
              block_id,
              priority,
              author_user_id,
              author_role,
              category,
              decision,
              body,
              evidence_url,
              created_at,
            ] = args as [
              string,
              string,
              string,
              string,
              NewsResponseRow["priority"],
              string,
              NewsResponseRow["author_role"],
              NewsResponseRow["category"],
              NewsResponseRow["decision"],
              string,
              string | null,
              string,
            ];
            responses.push({
              id,
              briefing_id,
              center_id,
              block_id,
              priority,
              author_user_id,
              author_role,
              category,
              decision,
              body,
              evidence_url,
              created_at,
            });
          }
          return Promise.resolve({ success: true });
        },
      };
      return stmt;
    },
  };
}

describe("PAP-3165 lean BO news domain", () => {
  it("preserves prior Manager responses on re-upsert, enforces Center ACL, and computes P0-P3 counts", async () => {
    const db = makeInMemoryDb();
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
    expect(created.created).toBe(true);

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
    expect(updated.created).toBe(false);
    expect(updated.id).toBe(created.id);

    const detail = await getBriefing(db, { id: created.id, allowedCenterIds: ["ctr-a"] });
    expect(detail.responsesByBlock["EX-01"]?.length).toBe(1);
    expect(detail.counts.openTotal).toBe(2);
    expect(detail.counts.explainedTotal).toBe(1);
    expect(detail.counts.p0).toBe(1);
    expect(detail.counts.p1).toBe(1);

    const list = await listBriefings(db, { allowedCenterIds: ["ctr-a"], priority: "P0" });
    expect(list.length).toBe(1);
    expect(list[0]?.counts.explainedTotal).toBe(1);

    await expect(
      getBriefing(db, { id: created.id, allowedCenterIds: ["ctr-b"] })
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      addBriefingResponse(db, {
        responseId: "00000000-0000-0000-0000-000000000102",
        briefingId: created.id,
        blockId: "EX-999",
        allowedCenterIds: ["ctr-a"],
        authorUserId: "usr-mgr-a",
        authorRole: "MANAGER",
        body: "Invalid block",
        nowIso: "2026-12-29T09:05:00Z",
      })
    ).rejects.toBeInstanceOf(BoNewsError);

    await expect(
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
      })
    ).rejects.toMatchObject({ status: 403 });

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
    expect(afterAccept.counts.openTotal).toBe(1);
    expect(afterAccept.counts.p0).toBe(0);
  });
});
