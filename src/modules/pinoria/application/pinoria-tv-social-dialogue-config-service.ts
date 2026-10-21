import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { validateSocialDialogueConfig, type SocialDialogueConfiguration } from "../domain/pinoria-tv-social-dialogue-config";

/**
 * PAP-664 internal service. No route directly exposes these methods:
 * operator authentication, per-Center ACL and default-scope Founder ACL
 * MUST be checked by the transport before invocation.
 */
export type TvConfigScope = { kind: "DEFAULT" } | { kind: "CENTER"; centerId: CanonicalId<"center"> };
type VersionRow = { id: string; payload_json: string; revision: number; scope_key: string };
const keyOf = (scope: TvConfigScope) => scope.kind === "DEFAULT" ? "DEFAULT" : `CENTER:${scope.centerId}`;
const conflict = (message: string) => new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
const invalid = (message: string, details: Record<string, unknown> = {}) =>
  new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 422, details });
const MAX_JSON_BYTES = 256 * 1024;

export class PinoriaTvSocialDialogueConfigService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}
  async head(scope: TvConfigScope) {
    return this.db.prepare(
      "SELECT revision,active_version_id FROM pinoria_tv_config_heads WHERE scope_key=? AND config_kind='SOCIAL_DIALOGUE'"
    ).bind(keyOf(scope)).first<{ revision: number; active_version_id: string | null }>();
  }
  async draft(scope: TvConfigScope, expectedRevision: number, content: unknown, authorId: string, context: RequestContext) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !authorId.trim()) throw invalid("Invalid draft revision or author");
    const validatedDraft = validateSocialDialogueConfig(content);
    if (!validatedDraft.valid) throw invalid("Invalid social dialogue draft", { issues: validatedDraft.issues });
    let json: string;
    try { json = JSON.stringify(validatedDraft.value); }
    catch { throw invalid("Config draft is not serializable"); }
    if (!json || new TextEncoder().encode(json).length > MAX_JSON_BYTES) throw invalid("Config draft exceeds size limit");
    const scopeKey = keyOf(scope);
    if (((await this.head(scope))?.revision ?? 0) !== expectedRevision) throw conflict("Stale config draft revision");
    const id = createCanonicalId<"pinoria_tv_config_version">();
    const now = this.clock().toISOString();
    const audit = new AuditRepository(this.db).prepareAppend(
      createAuditEvent(context, "PINORIA_TV_CONFIG_DRAFT_SAVED", "pinoria_tv_config", null,
        { configKind: "SOCIAL_DIALOGUE", scopeKey, versionId: id, revision: expectedRevision + 1 }, undefined, now));
    // SQLite changes() is evaluated directly after the guarded UPDATE; if no
    // row was advanced, the witness CHECK aborts the *entire* D1 batch.
    const results = await this.db.batch([
      this.db.prepare("INSERT OR IGNORE INTO pinoria_tv_config_heads(scope_key,config_kind,revision,active_version_id,updated_at) VALUES(?,'SOCIAL_DIALOGUE',0,NULL,?)").bind(scopeKey, now),
      this.db.prepare("UPDATE pinoria_tv_config_heads SET revision=revision+1,updated_at=? WHERE scope_key=? AND config_kind='SOCIAL_DIALOGUE' AND revision=?").bind(now,scopeKey,expectedRevision),
      this.db.prepare("INSERT INTO pinoria_tv_config_cas_witness(value) VALUES(CASE WHEN changes()=1 THEN 'PASS' ELSE 'STALE' END)"),
      this.db.prepare("INSERT INTO pinoria_tv_config_versions(id,scope_key,config_kind,revision,payload_json,created_by,created_at) VALUES(?,?,'SOCIAL_DIALOGUE',?,?,?,?)")
        .bind(id,scopeKey,expectedRevision+1,json,authorId,now),
      audit,
      this.db.prepare("DELETE FROM pinoria_tv_config_cas_witness"),
    ]);
    if (Number(results[1]?.meta?.changes ?? 0) !== 1) throw conflict("Concurrent config draft write");
    return { id, revision: expectedRevision + 1, status: "DRAFT" as const };
  }
  async publish(scope: TvConfigScope, expectedRevision: number, versionId: string, context: RequestContext) {
    return this.activate(scope, expectedRevision, versionId, context, "PUBLISHED");
  }
  private async activate(scope: TvConfigScope, expectedRevision: number, versionId: string, context: RequestContext, action: "PUBLISHED" | "REVERTED") {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw invalid("Invalid revision");
    const scopeKey = keyOf(scope);
    if (((await this.head(scope))?.revision ?? 0) !== expectedRevision) throw conflict("Stale config publish revision");
    const row = await this.db.prepare(
      "SELECT id,scope_key,revision,payload_json FROM pinoria_tv_config_versions WHERE id=? AND scope_key=? AND config_kind='SOCIAL_DIALOGUE'"
    ).bind(versionId,scopeKey).first<VersionRow>();
    if (!row) throw invalid("Draft does not exist in scope");
    let parsed: unknown;
    try { parsed = JSON.parse(row.payload_json); } catch { throw invalid("Invalid stored JSON"); }
    const validated = validateSocialDialogueConfig(parsed);
    if (!validated.valid) throw invalid("Invalid social dialogue configuration", { issues: validated.issues });
    const now = this.clock().toISOString();
    const audit = new AuditRepository(this.db).prepareAppend(
      createAuditEvent(context, `PINORIA_TV_CONFIG_${action}`, "pinoria_tv_config", null,
        { scopeKey, configKind: "SOCIAL_DIALOGUE", versionId, revision: expectedRevision + 1 }, undefined, now));
    const results = await this.db.batch([
      this.db.prepare("UPDATE pinoria_tv_config_heads SET active_version_id=?, revision=revision+1, updated_at=? WHERE scope_key=? AND config_kind='SOCIAL_DIALOGUE' AND revision=?")
        .bind(versionId,now,scopeKey,expectedRevision),
      this.db.prepare("INSERT INTO pinoria_tv_config_cas_witness(value) VALUES(CASE WHEN changes()=1 THEN 'PASS' ELSE 'STALE' END)"),
      audit,
      this.db.prepare("DELETE FROM pinoria_tv_config_cas_witness"),
    ]);
    if (Number(results[0]?.meta?.changes ?? 0) !== 1) throw conflict("Concurrent config publication");
    return { appliedVersion: versionId, revision: expectedRevision + 1 };
  }
  /** Same CAS operation as publish: selecting an older immutable version is an audited revert. */
  async revert(scope: TvConfigScope, expectedRevision: number, olderVersionId: string, context: RequestContext) {
    return this.activate(scope, expectedRevision, olderVersionId, context, "REVERTED");
  }
  /** BO editor list: immutable history with explicit applied marker. */
  async versions(scope: TvConfigScope) {
    return this.db.prepare(
      "SELECT v.id,v.revision,v.created_by,v.created_at,CASE WHEN h.active_version_id=v.id THEN 1 ELSE 0 END AS applied FROM pinoria_tv_config_versions v JOIN pinoria_tv_config_heads h ON h.scope_key=v.scope_key AND h.config_kind=v.config_kind WHERE v.scope_key=? AND v.config_kind='SOCIAL_DIALOGUE' ORDER BY v.revision DESC LIMIT 50"
    ).bind(keyOf(scope)).all<{id:string;revision:number;created_by:string;created_at:string;applied:number}>()
      .then((result) => result.results.map((row) => ({ id:row.id,revision:row.revision,createdBy:row.created_by,createdAt:row.created_at,applied:row.applied===1 })));
  }
  /** BO editor fetches its own scoped immutable draft; no client-local authority. */
  async version(scope: TvConfigScope, versionId: string) {
    const row = await this.db.prepare(
      "SELECT v.id,v.revision,v.payload_json,h.active_version_id FROM pinoria_tv_config_versions v JOIN pinoria_tv_config_heads h ON h.scope_key=v.scope_key AND h.config_kind=v.config_kind WHERE v.scope_key=? AND v.config_kind='SOCIAL_DIALOGUE' AND v.id=?"
    ).bind(keyOf(scope),versionId).first<{id:string;revision:number;payload_json:string;active_version_id:string|null}>();
    if(!row)return null;
    return {id:row.id,revision:row.revision,applied:row.active_version_id===row.id,configuration:JSON.parse(row.payload_json) as unknown};
  }
  /** Read-only TV resolution. Caller owns a last-known-good cache for service outages. */
  async active(centerId: CanonicalId<"center">): Promise<{ configuration: SocialDialogueConfiguration; appliedVersion: string; appliedRevision: number; scope: string } | null> {
    const read = async (scopeKey: string) => this.db.prepare(
      "SELECT v.id,v.revision,v.payload_json FROM pinoria_tv_config_heads h JOIN pinoria_tv_config_versions v ON v.id=h.active_version_id WHERE h.scope_key=? AND h.config_kind='SOCIAL_DIALOGUE'"
    ).bind(scopeKey).first<{ id: string; revision: number; payload_json: string }>();
    const centerKey = `CENTER:${centerId}`;
    // A corrupt/stale center override must not mask a valid published default.
    // The consumer still owns last-known-good for a transport/D1 outage.
    for (const scopeKey of [centerKey, "DEFAULT"]) {
      const selected = await read(scopeKey);
      if (!selected) continue;
      let payload: unknown;
      try { payload = JSON.parse(selected.payload_json); } catch { continue; }
      const validated = validateSocialDialogueConfig(payload);
      if (!validated.valid) continue;
      if (!Number.isSafeInteger(selected.revision) || selected.revision < 1) continue;
      return { configuration: validated.value, appliedVersion: selected.id, appliedRevision: selected.revision, scope: scopeKey };
    }
    return null;
  }
}
