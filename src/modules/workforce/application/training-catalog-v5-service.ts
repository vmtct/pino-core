import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { InternalTrainingAuthorizer } from "./internal-training-service";
import type {
  TrainingCatalogV5Input, TrainingCatalogV5Item, TrainingCatalogV5Page,
  TrainingCatalogV5Query, TrainingCatalogV5Replay, V5TrainingModuleId,
} from "../domain/training-catalog-v5";

interface CatalogRow {
  module_id: string; code: string; title: string; summary: string; description: string;
  path: string; track: string; popular: number; popularity_rank: number; min_hours: number;
  guide_url: string | null; active: number; revision: number; created_at: string; updated_at: string;
}
interface EdgeRow { module_id: string; prerequisite_module_id: string }
interface ReplayRow { request_fingerprint: string; module_id: string; operation: "CREATE" | "UPDATE" }
type Normalized = Required<Omit<TrainingCatalogV5Input, "guideUrl">> & { guideUrl: string | null };

export class TrainingCatalogV5Service {
  constructor(
    private readonly db: D1Database,
    private readonly access: InternalTrainingAuthorizer,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(principal: AccessPrincipal, input: TrainingCatalogV5Query = {}): Promise<TrainingCatalogV5Page> {
    await this.access.authorize(principal, "workforce.training.view", {});
    const limit = integer(input.limit ?? 10, 1, 100, "limit");
    const offset = integer(input.offset ?? 0, 0, 1_000_000, "offset");
    const predicates: string[] = ["v.deleted_at IS NULL"];
    const args: unknown[] = [];
    if (input.activeOnly !== false) predicates.push("v.active=1");
    if (input.popularOnly) predicates.push("v.popular=1");
    if (input.path) {
      predicates.push("v.path=?");
      args.push(requiredString(input.path, "path", 80));
    }
    if (input.query) {
      predicates.push("(LOWER(v.code) LIKE ? OR LOWER(v.title) LIKE ?)");
      const pattern = "%" + requiredString(input.query, "query", 160).toLowerCase().replace(/[\\%_]/g, "\\$&") + "%";
      args.push(pattern, pattern);
    }
    const clause = predicates.join(" AND ");
    const count = await this.db.prepare(`SELECT COUNT(*) total FROM workforce_training_catalog_v5 v WHERE ${clause}`)
      .bind(...args).first<{ total: number }>();
    const rows = await this.db.prepare(`
      SELECT v.module_id,v.code,v.title,v.summary,v.description,v.path,v.track,v.popular,
             v.popularity_rank,v.min_hours,v.guide_url,v.active,v.revision,v.created_at,v.updated_at
      FROM workforce_training_catalog_v5 v WHERE ${clause}
      ORDER BY v.popularity_rank ASC, v.code COLLATE NOCASE ASC, v.module_id ASC
      LIMIT ? OFFSET ?`).bind(...args, limit, offset).all<CatalogRow>();
    const items: TrainingCatalogV5Item[] = [];
    for (const row of rows.results) items.push(await this.project(row));
    return { items, total: Number(count?.total ?? 0), limit, offset };
  }

  async get(principal: AccessPrincipal, id: V5TrainingModuleId): Promise<TrainingCatalogV5Item> {
    await this.access.authorize(principal, "workforce.training.view", {});
    return this.requireItem(id);
  }

  async create(context: RequestContext, principal: AccessPrincipal,
    input: { catalog: TrainingCatalogV5Input; replay: TrainingCatalogV5Replay }): Promise<TrainingCatalogV5Item> {
    await this.access.authorize(principal, "workforce.training.manage", {});
    validateReplay(input.replay);
    const prior = await this.replay(input.replay, "CREATE");
    if (prior) return this.requireItem(parseCanonicalId<"workforce_training_module">(prior.module_id));

    const dto = normalize(input.catalog);
    await this.validatePrerequisites(null, dto.prerequisiteModuleIds);
    const moduleId = createCanonicalId<"workforce_training_module">();
    const time = this.clock().toISOString();
    const mutationId = createCanonicalId<"workforce_training_catalog_mutation">();
    const moduleKey = "v5-" + dto.code.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const event = createAuditEvent(context, "WORKFORCE_TRAINING_V5_CREATED", "workforce_training_module",
      moduleId, { code: dto.code }, { type: "user", id: principal.userId }, time);
    const operations: D1PreparedStatement[] = [
      this.db.prepare("INSERT INTO workforce_training_modules(id,module_key,status,created_by_user_id,created_at,updated_at) VALUES(?,?,'DRAFT',?,?,?)")
        .bind(moduleId, moduleKey, principal.userId, time, time),
      this.db.prepare(`INSERT INTO workforce_training_catalog_v5(
        module_id,code,title,summary,description,path,track,popular,popularity_rank,min_hours,guide_url,
        active,revision,last_mutation_id,created_by_user_id,updated_by_user_id,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)`)
        .bind(moduleId, dto.code, dto.title, dto.summary, dto.description, dto.path, dto.track,
          dto.popular ? 1 : 0, dto.popularityRank, dto.minHours, dto.guideUrl, dto.active ? 1 : 0,
          mutationId, principal.userId, principal.userId, time, time),
      ...dto.prerequisiteModuleIds.map(prereq => this.db.prepare(
        "INSERT INTO workforce_training_catalog_v5_prerequisites(module_id,prerequisite_module_id,created_at) VALUES(?,?,?)")
        .bind(moduleId, prereq, time)),
      this.db.prepare("INSERT INTO workforce_training_catalog_v5_replay(idempotency_key_hash,request_fingerprint,operation,module_id,created_at) VALUES(?,?,'CREATE',?,?)")
        .bind(input.replay.idempotencyKeyHash, input.replay.requestFingerprint, moduleId, time),
      new AuditRepository(this.db).prepareAppend(event),
    ];
    try {
      await new D1AtomicWriter(this.db).commit(operations);
    } catch (cause) {
      const raced = await this.replay(input.replay, "CREATE");
      if (raced) return this.requireItem(parseCanonicalId<"workforce_training_module">(raced.module_id));
      writeFailure(cause);
    }
    return this.requireItem(moduleId);
  }

  async update(context: RequestContext, principal: AccessPrincipal, id: V5TrainingModuleId,
    input: { catalog: TrainingCatalogV5Input; expectedRevision: number; replay: TrainingCatalogV5Replay }): Promise<TrainingCatalogV5Item> {
    await this.access.authorize(principal, "workforce.training.manage", {});
    validateReplay(input.replay);
    const priorReplay = await this.replay(input.replay, "UPDATE");
    if (priorReplay) {
      if (priorReplay.module_id !== id) conflict("Idempotency key already used for another Training");
      return this.requireItem(id);
    }
    const dto = normalize(input.catalog);
    const current = await this.requireItem(id);
    const expected = integer(input.expectedRevision, 1, Number.MAX_SAFE_INTEGER, "expectedRevision");
    if (current.revision !== expected) conflict("Stale Training catalog revision");
    await this.validatePrerequisites(id, dto.prerequisiteModuleIds);
    const time = this.clock().toISOString(), mutationId = createCanonicalId<"workforce_training_catalog_mutation">();
    const event = createAuditEvent(context, "WORKFORCE_TRAINING_V5_UPDATED", "workforce_training_module",
      id, { code: dto.code, fromRevision: expected, toRevision: expected + 1 },
      { type: "user", id: principal.userId }, time);
    const condition = "EXISTS(SELECT 1 FROM workforce_training_catalog_v5 WHERE module_id=? AND last_mutation_id=?)";
    const operations: D1PreparedStatement[] = [
      this.db.prepare(`UPDATE workforce_training_catalog_v5
        SET code=?,title=?,summary=?,description=?,path=?,track=?,popular=?,popularity_rank=?,min_hours=?,guide_url=?,
            active=?,revision=revision+1,last_mutation_id=?,updated_by_user_id=?,updated_at=?
        WHERE module_id=? AND deleted_at IS NULL AND revision=?`)
        .bind(dto.code, dto.title, dto.summary, dto.description, dto.path, dto.track,
          dto.popular ? 1 : 0, dto.popularityRank, dto.minHours, dto.guideUrl, dto.active ? 1 : 0,
          mutationId, principal.userId, time, id, expected),
      this.db.prepare(`DELETE FROM workforce_training_catalog_v5_prerequisites WHERE module_id=? AND ${condition}`)
        .bind(id, id, mutationId),
      ...dto.prerequisiteModuleIds.map(prereq => this.db.prepare(`INSERT INTO workforce_training_catalog_v5_prerequisites(module_id,prerequisite_module_id,created_at)
        SELECT ?,?,? WHERE ${condition}`).bind(id, prereq, time, id, mutationId)),
      this.db.prepare(`INSERT INTO workforce_training_catalog_v5_replay(idempotency_key_hash,request_fingerprint,operation,module_id,created_at)
        SELECT ?,?,'UPDATE',?,? WHERE ${condition}`)
        .bind(input.replay.idempotencyKeyHash, input.replay.requestFingerprint, id, time, id, mutationId),
      this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${condition}`)
        .bind(event.id, event.occurredAt, event.requestId, event.actorType, event.actorId, event.action,
          event.subjectType, event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload),
          event.schemaVersion, id, mutationId),
    ];
    try {
      const result = await new D1AtomicWriter(this.db).commit(operations);
      if (Number(result[0]?.meta.changes ?? 0) !== 1) conflict("Stale Training catalog revision");
    } catch (cause) {
      if (cause instanceof DomainError) throw cause;
      const raced = await this.replay(input.replay, "UPDATE");
      if (raced) return this.requireItem(id);
      writeFailure(cause);
    }
    return this.requireItem(id);
  }

  private async validatePrerequisites(subjectId: V5TrainingModuleId | null, ids: V5TrainingModuleId[]) {
    for (const id of ids) {
      if (id === subjectId) invalid("Training cannot require itself");
      const row = await this.db.prepare("SELECT module_id FROM workforce_training_catalog_v5 WHERE module_id=? AND deleted_at IS NULL AND active=1")
        .bind(id).first<{module_id:string}>();
      if (!row) invalid("Prerequisite Training must exist and be active");
    }
    if (!subjectId || !ids.length) return;
    const all = await this.db.prepare("SELECT module_id, prerequisite_module_id FROM workforce_training_catalog_v5_prerequisites").all<EdgeRow>();
    const graph = new Map<string, string[]>();
    for (const edge of all.results) {
      const entries = graph.get(edge.module_id) ?? [];
      entries.push(edge.prerequisite_module_id);
      graph.set(edge.module_id, entries);
    }
    graph.set(subjectId, ids);
    const visited = new Set<string>(), stack = new Set<string>();
    const dfs = (node: string): boolean => {
      if (stack.has(node)) return true;
      if (visited.has(node)) return false;
      visited.add(node); stack.add(node);
      for (const edge of graph.get(node) ?? []) if (dfs(edge)) return true;
      stack.delete(node); return false;
    };
    if (dfs(subjectId)) invalid("Circular Training prerequisite relation");
  }

  private async requireItem(id: V5TrainingModuleId): Promise<TrainingCatalogV5Item> {
    const row = await this.db.prepare(`SELECT module_id,code,title,summary,description,path,track,popular,popularity_rank,
      min_hours,guide_url,active,revision,created_at,updated_at FROM workforce_training_catalog_v5
      WHERE module_id=? AND deleted_at IS NULL`).bind(id).first<CatalogRow>();
    if (!row) notFound();
    return this.project(row);
  }

  private async project(row: CatalogRow): Promise<TrainingCatalogV5Item> {
    const prerequisites = await this.db.prepare(
      "SELECT prerequisite_module_id FROM workforce_training_catalog_v5_prerequisites WHERE module_id=? ORDER BY prerequisite_module_id")
      .bind(row.module_id).all<{prerequisite_module_id:string}>();
    return {
      moduleId: parseCanonicalId<"workforce_training_module">(row.module_id), code: row.code,
      title: row.title, summary: row.summary, description: row.description,
      path: row.path, track: row.track, popular: row.popular === 1, popularityRank: row.popularity_rank,
      minHours: row.min_hours, guideUrl: row.guide_url, active: row.active === 1, revision: row.revision,
      prerequisiteModuleIds: prerequisites.results.map(r => parseCanonicalId<"workforce_training_module">(r.prerequisite_module_id)),
      createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  private async replay(replay: TrainingCatalogV5Replay, op: "CREATE"|"UPDATE"): Promise<ReplayRow|null> {
    const found = await this.db.prepare(
      "SELECT request_fingerprint,module_id,operation FROM workforce_training_catalog_v5_replay WHERE idempotency_key_hash=?")
      .bind(replay.idempotencyKeyHash).first<ReplayRow>();
    if (!found) return null;
    if (found.request_fingerprint !== replay.requestFingerprint || found.operation !== op)
      conflict("Idempotency key reused with different command");
    return found;
  }
}

export function normalizeTrainingCatalogV5(input: TrainingCatalogV5Input) { return normalize(input); }

function normalize(input: TrainingCatalogV5Input): Normalized {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("Training catalog body is required");
  const code = requiredString(input.code, "code", 60).toUpperCase();
  if (!/^[A-Z][A-Z0-9_.:-]*$/.test(code)) invalid("Training code must use uppercase canonical code syntax");
  const guideUrl = input.guideUrl === undefined || input.guideUrl === null || input.guideUrl === "" ? null :
    requiredString(input.guideUrl, "guideUrl", 2000);
  if (guideUrl && !(/^https?:\/\/[^\s]+$/i.test(guideUrl) || /^\/(?!\/)[^\s]*$/.test(guideUrl)))
    invalid("guideUrl must be HTTP(S) or a relative root path");
  const prerequisiteModuleIds: V5TrainingModuleId[] = [];
  if (input.prerequisiteModuleIds !== undefined) {
    if (!Array.isArray(input.prerequisiteModuleIds) || input.prerequisiteModuleIds.length > 50)
      invalid("prerequisiteModuleIds must be an array of up to 50 IDs");
    const seen = new Set<string>();
    for (const value of input.prerequisiteModuleIds) {
      if (typeof value !== "string") invalid("Prerequisite IDs must be strings");
      let id: V5TrainingModuleId;
      try { id = parseCanonicalId<"workforce_training_module">(value); } catch { invalid("Invalid prerequisite Training ID"); }
      if (seen.has(id)) invalid("Duplicate prerequisite Training");
      seen.add(id); prerequisiteModuleIds.push(id);
    }
  }
  return {
    code, title: requiredString(input.title, "title", 160),
    summary: optionalString(input.summary, "summary", 500),
    description: optionalString(input.description, "description", 4000),
    path: requiredString(input.path, "path", 80), track: requiredString(input.track, "track", 80),
    popular: optionalBool(input.popular, "popular", false),
    popularityRank: integer(input.popularityRank ?? 100, 1, 9999, "popularityRank"),
    minHours: integer(input.minHours ?? 0, 0, 100000, "minHours"),
    guideUrl, active: optionalBool(input.active, "active", true), prerequisiteModuleIds,
  };
}
function requiredString(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    invalid(`${field} must have 1-${max} characters`);
  return value.trim();
}
function optionalString(value: unknown, field: string, max: number): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string" || value.length > max) invalid(`${field} exceeds ${max} characters`);
  return value.trim();
}
function optionalBool(value: unknown, field: string, fallback: boolean) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") invalid(`${field} must be boolean`);
  return value;
}
function integer(value: unknown, min: number, max: number, field: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max)
    invalid(`${field} must be integer ${min}..${max}`);
  return Number(value);
}
function validateReplay(value: TrainingCatalogV5Replay) {
  if (!value || !/^[0-9a-f]{64}$/.test(value.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(value.requestFingerprint))
    invalid("Training Catalog V5 replay evidence is invalid");
}
function invalid(message: string): never {
  throw new DomainError({code:ErrorCode.WorkforceTrainingInvalidInput,message,category:"validation",httpStatus:400});
}
function conflict(message: string): never {
  throw new DomainError({code:ErrorCode.WorkforceTrainingConflict,message,category:"conflict",httpStatus:409});
}
function notFound(): never {
  throw new DomainError({code:ErrorCode.WorkforceTrainingNotFound,message:"Training not found",category:"not_found",httpStatus:404});
}
function writeFailure(cause: unknown): never {
  const message = String(cause);
  if (/UNIQUE|FOREIGN KEY|constraint/i.test(message)) conflict("Training catalog constraint or concurrent mutation conflict");
  throw new DomainError({code:ErrorCode.Internal,message:"Training catalog write failed",category:"internal",httpStatus:500,cause});
}
