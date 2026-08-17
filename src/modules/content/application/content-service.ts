import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {
  PINER_CONTENT_PRODUCT,
  PINER_DEFAULT_LOCALE,
  assertContentLocale,
  assertContentValue,
  assertPinerContentKey,
  type PublishedContentBundle,
} from "../domain/content";
import { PINER_CONTENT_DEFAULTS } from "../domain/piner-content-defaults";
import { ContentRepository } from "../infrastructure/d1/content-repository";

export class ContentService {
  private readonly repository: ContentRepository;
  private readonly writer: D1AtomicWriter;
  private readonly audit: AuditRepository;

  constructor(private readonly db: D1Database) {
    this.repository = new ContentRepository(db);
    this.writer = new D1AtomicWriter(db);
    this.audit = new AuditRepository(db);
  }

  async getPublished(localeInput: unknown = PINER_DEFAULT_LOCALE): Promise<PublishedContentBundle> {
    const locale = safeLocale(localeInput);
    const release = await this.repository.latestRelease(PINER_CONTENT_PRODUCT, locale);
    const persisted = await this.repository.publishedValues(PINER_CONTENT_PRODUCT, locale, release);
    const fallbacks = Object.fromEntries(PINER_CONTENT_DEFAULTS.map((entry) => [entry.key, entry.value]));
    return {
      product: PINER_CONTENT_PRODUCT,
      locale,
      release,
      copy: { ...fallbacks, ...persisted },
    };
  }

  async getFounderRegistry(localeInput: unknown = PINER_DEFAULT_LOCALE) {
    const locale = safeLocale(localeInput);
    await this.repository.ensureDefaults(PINER_CONTENT_DEFAULTS, PINER_CONTENT_PRODUCT, locale);
    const release = await this.repository.latestRelease(PINER_CONTENT_PRODUCT, locale);
    const [entries, releases] = await Promise.all([
      this.repository.listFounderEntries(PINER_CONTENT_PRODUCT, locale, release),
      this.repository.listReleases(PINER_CONTENT_PRODUCT, locale),
    ]);
    return { product: PINER_CONTENT_PRODUCT, locale, release, entries, releases };
  }

  async saveDraft(context: RequestContext, input: Record<string, unknown>) {
    const locale = safeLocale(input.locale);
    await this.repository.ensureDefaults(PINER_CONTENT_DEFAULTS, PINER_CONTENT_PRODUCT, locale);
    const key = safeKey(input.key);
    const value = safeValue(input.value);
    const entry = await this.repository.findEntryByKey(key, PINER_CONTENT_PRODUCT, locale);
    if (!entry) notFound("Content key not found");

    const at = new Date().toISOString();
    const actor = context.actor?.subject ?? "founder";
    const entryId = parseCanonicalId<"content_entry">(entry.id);
    await this.writer.commit([
      this.repository.prepareDraft(entry.id, value, actor, at),
      this.repository.prepareTouchEntry(entry.id, at),
      this.audit.prepareAppend(createAuditEvent(
        context,
        "content.piner_draft_saved",
        "content_entry",
        entryId,
        { key, locale },
        undefined,
        at,
      )),
    ]);
    return { key, locale, draftValue: value };
  }

  async publish(context: RequestContext, localeInput: unknown = PINER_DEFAULT_LOCALE) {
    const locale = safeLocale(localeInput);
    await this.repository.ensureDefaults(PINER_CONTENT_DEFAULTS, PINER_CONTENT_PRODUCT, locale);
    const priorRelease = await this.repository.latestRelease(PINER_CONTENT_PRODUCT, locale);
    const entries = await this.repository.listFounderEntries(PINER_CONTENT_PRODUCT, locale, priorRelease);
    if (!entries.length) invalid("Piner content registry is empty");

    const at = new Date().toISOString();
    const actor = context.actor?.subject ?? "founder";
    const releaseId = createCanonicalId<"content_release">();
    const releaseKey = `piner-copy-${at.replace(/[-:.TZ]/g, "").slice(0, 14)}-${releaseId.slice(0, 8)}`;
    const statements: D1PreparedStatement[] = [
      this.repository.prepareRelease(releaseId, PINER_CONTENT_PRODUCT, locale, releaseKey, actor, at),
      ...entries.map((entry) => this.repository.prepareSnapshot(
        entry.id,
        createCanonicalId<"content_version">(),
        releaseId,
        priorRelease,
        actor,
        at,
      )),
      this.repository.prepareClearDrafts(PINER_CONTENT_PRODUCT, locale),
      this.audit.prepareAppend(createAuditEvent(
        context,
        "content.piner_release_published",
        "content_release",
        releaseId,
        { locale, releaseKey, entryCount: entries.length, previousReleaseId: priorRelease?.id ?? null },
        undefined,
        at,
      )),
    ];
    await this.writer.commit(statements);
    const release = await this.repository.getRelease(releaseId, PINER_CONTENT_PRODUCT, locale);
    if (!release) throw new Error("Published content release could not be reloaded");
    return { release };
  }

  async rollback(context: RequestContext, input: Record<string, unknown>) {
    const locale = safeLocale(input.locale);
    await this.repository.ensureDefaults(PINER_CONTENT_DEFAULTS, PINER_CONTENT_PRODUCT, locale);
    if (typeof input.releaseId !== "string") invalid("releaseId is required");
    let sourceReleaseId: CanonicalId<"content_release">;
    try {
      sourceReleaseId = parseCanonicalId<"content_release">(input.releaseId);
    } catch {
      return invalid("releaseId must be a canonical UUIDv7");
    }
    const source = await this.repository.getRelease(sourceReleaseId, PINER_CONTENT_PRODUCT, locale);
    if (!source) notFound("Source content release not found");
    const current = await this.repository.latestRelease(PINER_CONTENT_PRODUCT, locale);
    const entries = await this.repository.listFounderEntries(PINER_CONTENT_PRODUCT, locale, current);

    const at = new Date().toISOString();
    const actor = context.actor?.subject ?? "founder";
    const releaseId = createCanonicalId<"content_release">();
    const releaseKey = `piner-copy-rollback-${source.releaseNumber}-${at.replace(/[-:.TZ]/g, "").slice(0, 14)}-${releaseId.slice(0, 8)}`;
    await this.writer.commit([
      this.repository.prepareRelease(releaseId, PINER_CONTENT_PRODUCT, locale, releaseKey, actor, at),
      ...entries.map((entry) => this.repository.prepareRollbackSnapshot(
        entry.id,
        createCanonicalId<"content_version">(),
        releaseId,
        sourceReleaseId,
        actor,
        at,
      )),
      this.repository.prepareClearDrafts(PINER_CONTENT_PRODUCT, locale),
      this.audit.prepareAppend(createAuditEvent(
        context,
        "content.piner_release_rolled_back",
        "content_release",
        releaseId,
        { locale, sourceReleaseId, sourceReleaseNumber: source.releaseNumber, entryCount: entries.length },
        undefined,
        at,
      )),
    ]);
    const release = await this.repository.getRelease(releaseId, PINER_CONTENT_PRODUCT, locale);
    if (!release) throw new Error("Rollback content release could not be reloaded");
    return { release, rolledBackFrom: source };
  }
}

function safeLocale(value: unknown): string {
  try {
    const locale = assertContentLocale(value);
    if (locale !== PINER_DEFAULT_LOCALE) return invalid(`Unsupported Piner content locale: ${locale}`);
    return locale;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    return invalid(error instanceof Error ? error.message : "Invalid locale");
  }
}

function safeKey(value: unknown): string {
  try { return assertPinerContentKey(value); }
  catch (error) { return invalid(error instanceof Error ? error.message : "Invalid content key"); }
}

function safeValue(value: unknown): string {
  try { return assertContentValue(value); }
  catch (error) { return invalid(error instanceof Error ? error.message : "Invalid content value"); }
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}

function notFound(message: string): never {
  throw new DomainError({ code: ErrorCode.NotFound, message, category: "not_found", httpStatus: 404 });
}
