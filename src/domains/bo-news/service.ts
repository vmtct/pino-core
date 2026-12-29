/**
 * PAP-3165: Lean BO 'Bản tin' (News) <-> Pi3 POM domain service.
 * Only 2 tables (bo_news_briefings + append-only bo_news_responses).
 * No "Trình Founder" state machine: Manager saves -> Pi3 POM reads immediately.
 */

export type NewsPriority = "P0" | "P1" | "P2" | "P3";
export type NewsBriefingStatus = "OPEN" | "CLOSED";
export type NewsAuthorRole = "MANAGER" | "FOUNDER";
export type NewsCategory =
  | "Đã khắc phục"
  | "Ngoại lệ hợp lệ"
  | "Lỗi hệ thống"
  | "Không áp dụng"
  | "Xác nhận vi phạm"
  | "Chờ xác minh";
export type NewsDecision = "Chấp thuận" | "Bổ sung" | "Theo dõi";

export interface NewsBlock {
  id: string;
  order: number;
  type: string;
  priority: NewsPriority;
  requiresResponse: boolean;
  [key: string]: unknown;
}

export interface NewsResponseRow {
  id: string;
  briefing_id: string;
  center_id: string;
  block_id: string;
  priority: NewsPriority;
  author_user_id: string;
  author_role: NewsAuthorRole;
  category: NewsCategory | null;
  decision: NewsDecision | null;
  body: string;
  evidence_url: string | null;
  created_at: string;
}

export interface NewsBriefingRow {
  id: string;
  center_id: string;
  report_date: string;
  code: string;
  source_ref: string;
  status: NewsBriefingStatus;
  template_version: string;
  blocks_json: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface NewsCounts {
  openTotal: number;
  explainedTotal: number;
  p0: number;
  p1: number;
  p2: number;
  p3: number;
}

export interface NewsStatement {
  bind(...values: unknown[]): NewsStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface NewsDb {
  prepare(sql: string): NewsStatement;
}

export class BoNewsError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const VALID_PRIORITIES = new Set<string>(["P0", "P1", "P2", "P3"]);
const VALID_CATEGORIES = new Set<string>([
  "Đã khắc phục",
  "Ngoại lệ hợp lệ",
  "Lỗi hệ thống",
  "Không áp dụng",
  "Xác nhận vi phạm",
  "Chờ xác minh",
]);
const VALID_DECISIONS = new Set<string>(["Chấp thuận", "Bổ sung", "Theo dõi"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseBlocks(blocksJson: string): NewsBlock[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(blocksJson);
  } catch {
    throw new BoNewsError(400, "INVALID_BLOCKS_JSON", "blocksJson không hợp lệ");
  }
  if (!Array.isArray(parsed)) {
    throw new BoNewsError(400, "INVALID_BLOCKS_ARRAY", "blocks phải là mảng");
  }
  const seen = new Set<string>();
  return parsed.map((raw, idx) => {
    const b = raw as Partial<NewsBlock>;
    if (!b || typeof b.id !== "string" || !b.id.trim() || b.id.length > 64) {
      throw new BoNewsError(400, "INVALID_BLOCK_ID", `block[${idx}].id không hợp lệ`);
    }
    if (seen.has(b.id)) {
      throw new BoNewsError(400, "DUPLICATE_BLOCK_ID", `Trùng block id: ${b.id}`);
    }
    seen.add(b.id);
    if (!b.priority || !VALID_PRIORITIES.has(b.priority)) {
      throw new BoNewsError(400, "INVALID_BLOCK_PRIORITY", `block[${b.id}].priority phải là P0..P3`);
    }
    return {
      ...b,
      id: b.id,
      order: typeof b.order === "number" ? b.order : idx + 1,
      type: typeof b.type === "string" ? b.type : "text",
      priority: b.priority,
      requiresResponse: Boolean(b.requiresResponse),
    };
  });
}

export function computeNewsCounts(blocks: NewsBlock[], responses: NewsResponseRow[]): NewsCounts {
  const byBlock = new Map<string, NewsResponseRow[]>();
  for (const r of responses) {
    const arr = byBlock.get(r.block_id) ?? [];
    arr.push(r);
    byBlock.set(r.block_id, arr);
  }
  const counts: NewsCounts = { openTotal: 0, explainedTotal: 0, p0: 0, p1: 0, p2: 0, p3: 0 };
  for (const b of blocks) {
    if (!b.requiresResponse) continue;
    const list = byBlock.get(b.id) ?? [];
    const accepted = list.some((r) => r.author_role === "FOUNDER" && r.decision === "Chấp thuận");
    if (accepted) continue;
    counts.openTotal++;
    if (b.priority === "P0") counts.p0++;
    else if (b.priority === "P1") counts.p1++;
    else if (b.priority === "P2") counts.p2++;
    else counts.p3++;
    if (list.some((r) => r.author_role === "MANAGER")) {
      counts.explainedTotal++;
    }
  }
  return counts;
}

function assertCenterAllowed(centerId: string, allowedCenterIds: readonly string[]) {
  if (!allowedCenterIds.includes(centerId)) {
    throw new BoNewsError(403, "CENTER_FORBIDDEN", "Không có quyền truy cập Center này");
  }
}

export async function listBriefings(
  db: NewsDb,
  params: {
    allowedCenterIds: readonly string[];
    centerId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    priority?: NewsPriority | undefined;
    limit?: number | undefined;
  }
) {
  if (!params.allowedCenterIds.length) return [];
  const targetCenters = params.centerId
    ? (() => {
        assertCenterAllowed(params.centerId, params.allowedCenterIds);
        return [params.centerId];
      })()
    : [...params.allowedCenterIds];

  const clauses: string[] = [`center_id IN (${targetCenters.map(() => "?").join(",")})`];
  const args: unknown[] = [...targetCenters];
  if (params.from) {
    if (!DATE_RE.test(params.from)) throw new BoNewsError(400, "INVALID_DATE", "from phải có dạng YYYY-MM-DD");
    clauses.push("report_date >= ?");
    args.push(params.from);
  }
  if (params.to) {
    if (!DATE_RE.test(params.to)) throw new BoNewsError(400, "INVALID_DATE", "to phải có dạng YYYY-MM-DD");
    clauses.push("report_date <= ?");
    args.push(params.to);
  }
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
  args.push(limit);

  const res = await db
    .prepare(
      `SELECT id, center_id, report_date, code, source_ref, status, template_version, blocks_json, created_by, updated_by, created_at, updated_at
       FROM bo_news_briefings
       WHERE ${clauses.join(" AND ")}
       ORDER BY report_date DESC, center_id ASC
       LIMIT ?`
    )
    .bind(...args)
    .all<NewsBriefingRow>();
  const rows = res.results ?? [];
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const respRes = await db
    .prepare(
      `SELECT id, briefing_id, center_id, block_id, priority, author_user_id, author_role, category, decision, body, evidence_url, created_at
       FROM bo_news_responses
       WHERE briefing_id IN (${ids.map(() => "?").join(",")})
       ORDER BY created_at ASC`
    )
    .bind(...ids)
    .all<NewsResponseRow>();
  const respByBriefing = new Map<string, NewsResponseRow[]>();
  for (const r of respRes.results ?? []) {
    const arr = respByBriefing.get(r.briefing_id) ?? [];
    arr.push(r);
    respByBriefing.set(r.briefing_id, arr);
  }

  return rows
    .map((row) => {
      const blocks = parseBlocks(row.blocks_json);
      const responses = respByBriefing.get(row.id) ?? [];
      const counts = computeNewsCounts(blocks, responses);
      return {
        id: row.id,
        centerId: row.center_id,
        reportDate: row.report_date,
        code: row.code,
        sourceRef: row.source_ref,
        status: row.status,
        templateVersion: row.template_version,
        updatedAt: row.updated_at,
        counts,
        blocks,
      };
    })
    .filter((item) => {
      if (!params.priority) return true;
      return item.blocks.some((b) => b.requiresResponse && b.priority === params.priority);
    })
    .map((item) => ({
      id: item.id,
      centerId: item.centerId,
      reportDate: item.reportDate,
      code: item.code,
      sourceRef: item.sourceRef,
      status: item.status,
      templateVersion: item.templateVersion,
      updatedAt: item.updatedAt,
      counts: item.counts,
    }));
}

export async function getBriefing(
  db: NewsDb,
  params: { id: string; allowedCenterIds: readonly string[] }
) {
  const row = await db
    .prepare(
      `SELECT id, center_id, report_date, code, source_ref, status, template_version, blocks_json, created_by, updated_by, created_at, updated_at
       FROM bo_news_briefings
       WHERE id = ?`
    )
    .bind(params.id)
    .first<NewsBriefingRow>();
  if (!row) throw new BoNewsError(404, "BRIEFING_NOT_FOUND", "Không tìm thấy bản tin");
  assertCenterAllowed(row.center_id, params.allowedCenterIds);

  const respRes = await db
    .prepare(
      `SELECT id, briefing_id, center_id, block_id, priority, author_user_id, author_role, category, decision, body, evidence_url, created_at
       FROM bo_news_responses
       WHERE briefing_id = ?
       ORDER BY created_at ASC`
    )
    .bind(row.id)
    .all<NewsResponseRow>();
  const responses = respRes.results ?? [];
  const blocks = parseBlocks(row.blocks_json);
  const responsesByBlock: Record<string, NewsResponseRow[]> = {};
  for (const r of responses) {
    (responsesByBlock[r.block_id] ??= []).push(r);
  }
  return {
    id: row.id,
    centerId: row.center_id,
    reportDate: row.report_date,
    code: row.code,
    sourceRef: row.source_ref,
    status: row.status,
    templateVersion: row.template_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    counts: computeNewsCounts(blocks, responses),
    blocks,
    responsesByBlock,
  };
}

export async function addBriefingResponse(
  db: NewsDb,
  params: {
    responseId: string;
    briefingId: string;
    blockId: string;
    allowedCenterIds: readonly string[];
    authorUserId: string;
    authorRole: NewsAuthorRole;
    category?: NewsCategory | null;
    decision?: NewsDecision | null;
    body: string;
    evidenceUrl?: string | null;
    nowIso: string;
  }
) {
  const trimmedBody = (params.body ?? "").trim();
  if (!trimmedBody || trimmedBody.length > 4000) {
    throw new BoNewsError(400, "INVALID_BODY", "Nội dung giải trình không hợp lệ");
  }
  if (params.category && !VALID_CATEGORIES.has(params.category)) {
    throw new BoNewsError(400, "INVALID_CATEGORY", "Phân loại giải trình không hợp lệ");
  }
  if (params.decision) {
    if (params.authorRole !== "FOUNDER") {
      throw new BoNewsError(403, "FOUNDER_ONLY_DECISION", "Chỉ Founder mới được ghi quyết định duyệt");
    }
    if (!VALID_DECISIONS.has(params.decision)) {
      throw new BoNewsError(400, "INVALID_DECISION", "Quyết định duyệt không hợp lệ");
    }
  }
  const briefing = await db
    .prepare(`SELECT id, center_id, blocks_json FROM bo_news_briefings WHERE id = ?`)
    .bind(params.briefingId)
    .first<Pick<NewsBriefingRow, "id" | "center_id" | "blocks_json">>();
  if (!briefing) throw new BoNewsError(404, "BRIEFING_NOT_FOUND", "Không tìm thấy bản tin");
  assertCenterAllowed(briefing.center_id, params.allowedCenterIds);

  const blocks = parseBlocks(briefing.blocks_json);
  const block = blocks.find((b) => b.id === params.blockId);
  if (!block) {
    throw new BoNewsError(404, "BLOCK_NOT_FOUND", `Không tìm thấy block ${params.blockId} trong bản tin`);
  }

  await db
    .prepare(
      `INSERT INTO bo_news_responses (
        id, briefing_id, center_id, block_id, priority,
        author_user_id, author_role, category, decision, body, evidence_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.responseId,
      briefing.id,
      briefing.center_id,
      block.id,
      block.priority,
      params.authorUserId,
      params.authorRole,
      params.category ?? null,
      params.decision ?? null,
      trimmedBody,
      params.evidenceUrl ?? null,
      params.nowIso
    )
    .run();

  await db
    .prepare(`UPDATE bo_news_briefings SET updated_by = ?, updated_at = ? WHERE id = ?`)
    .bind(params.authorUserId, params.nowIso, briefing.id)
    .run();

  return {
    id: params.responseId,
    briefingId: briefing.id,
    centerId: briefing.center_id,
    blockId: block.id,
    priority: block.priority,
    authorRole: params.authorRole,
    category: params.category ?? null,
    decision: params.decision ?? null,
    body: trimmedBody,
    evidenceUrl: params.evidenceUrl ?? null,
    createdAt: params.nowIso,
  };
}

export async function upsertBriefing(
  db: NewsDb,
  params: {
    id: string;
    centerId: string;
    reportDate: string;
    code: string;
    sourceRef?: string;
    status?: NewsBriefingStatus;
    templateVersion?: string;
    blocks: NewsBlock[];
    actorUserId: string;
    nowIso: string;
  }
) {
  if (!DATE_RE.test(params.reportDate)) {
    throw new BoNewsError(400, "INVALID_DATE", "reportDate phải có dạng YYYY-MM-DD");
  }
  const normalizedBlocks = parseBlocks(JSON.stringify(params.blocks));
  const blocksJson = JSON.stringify(normalizedBlocks);
  const existing = await db
    .prepare(`SELECT id FROM bo_news_briefings WHERE center_id = ? AND report_date = ?`)
    .bind(params.centerId, params.reportDate)
    .first<{ id: string }>();

  if (existing) {
    // Re-importing updated Markdown NEVER deletes or overwrites bo_news_responses.
    await db
      .prepare(
        `UPDATE bo_news_briefings
         SET code = ?, source_ref = ?, status = ?, template_version = ?, blocks_json = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(
        params.code,
        params.sourceRef ?? "",
        params.status ?? "OPEN",
        params.templateVersion ?? "news-md-v1",
        blocksJson,
        params.actorUserId,
        params.nowIso,
        existing.id
      )
      .run();
    return { id: existing.id, created: false, blockCount: normalizedBlocks.length };
  }

  await db
    .prepare(
      `INSERT INTO bo_news_briefings (
        id, center_id, report_date, code, source_ref, status, template_version,
        blocks_json, created_by, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.id,
      params.centerId,
      params.reportDate,
      params.code,
      params.sourceRef ?? "",
      params.status ?? "OPEN",
      params.templateVersion ?? "news-md-v1",
      blocksJson,
      params.actorUserId,
      params.actorUserId,
      params.nowIso,
      params.nowIso
    )
    .run();
  return { id: params.id, created: true, blockCount: normalizedBlocks.length };
}
