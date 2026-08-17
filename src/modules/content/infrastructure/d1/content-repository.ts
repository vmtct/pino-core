import { createCanonicalId } from "../../../../platform/ids/canonical-id";
import type { ContentRelease, FounderContentEntry, PinerContentDefault } from "../../domain/content";

interface EntryRow {
  id: string;
  content_key: string;
  surface: string;
  section: string;
  value_type: "label" | "text" | "cta" | "rich_text";
  fallback_value: string;
}

interface ReleaseRow {
  id: string;
  product: string;
  locale: string;
  release_number: number;
  release_key: string;
  published_at: string;
  published_by: string;
}

interface FounderEntryRow extends EntryRow {
  published_value: string | null;
  draft_value: string | null;
}

export class ContentRepository {
  constructor(private readonly db: D1Database) {}

  async ensureDefaults(defaults: readonly PinerContentDefault[], product: string, locale: string): Promise<void> {
    const source = JSON.stringify(defaults.map((entry) => ({
      key: entry.key,
      surface: entry.surface,
      section: entry.section,
      type: entry.type,
      value: entry.value,
    })));
    const sourceHash = await sha256(source);
    const registry = await this.db
      .prepare("SELECT source_hash sourceHash FROM piner_content_registry_state WHERE product=? AND locale=?")
      .bind(product, locale)
      .first<{ sourceHash: string }>();
    if (registry?.sourceHash === sourceHash) return;

    const at = new Date().toISOString();
    const payload = JSON.stringify(defaults.map((entry) => ({
      id: createCanonicalId<"content_entry">(),
      key: entry.key,
      surface: entry.surface,
      section: entry.section,
      type: entry.type,
      value: entry.value,
    })));

    const syncEntries = this.db.prepare(`
      INSERT INTO piner_content_entries (
        id, content_key, product, locale, surface, section, value_type,
        fallback_value, is_active, created_at, updated_at
      )
      SELECT
        json_extract(item.value, '$.id'),
        json_extract(item.value, '$.key'),
        ?, ?,
        json_extract(item.value, '$.surface'),
        json_extract(item.value, '$.section'),
        json_extract(item.value, '$.type'),
        json_extract(item.value, '$.value'),
        1, ?, ?
      FROM json_each(?) AS item
      WHERE 1
      ON CONFLICT(product, locale, content_key) DO UPDATE SET
        surface=excluded.surface,
        section=excluded.section,
        value_type=excluded.value_type,
        fallback_value=excluded.fallback_value,
        is_active=1,
        updated_at=excluded.updated_at
    `).bind(product, locale, at, at, payload);

    const retireMissing = this.db.prepare(`
      UPDATE piner_content_entries
      SET is_active=0, updated_at=?
      WHERE product=? AND locale=?
        AND content_key NOT IN (
          SELECT json_extract(item.value, '$.key') FROM json_each(?) AS item
        )
    `).bind(at, product, locale, payload);

    const syncState = this.db.prepare(`
      INSERT INTO piner_content_registry_state(product, locale, source_hash, synced_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(product, locale) DO UPDATE SET
        source_hash=excluded.source_hash,
        synced_at=excluded.synced_at
    `).bind(product, locale, sourceHash, at);

    await this.db.batch([syncEntries, retireMissing, syncState]);
  }

  async findEntryByKey(key: string, product: string, locale: string): Promise<EntryRow | null> {
    return this.db.prepare(`
      SELECT id, content_key, surface, section, value_type, fallback_value
      FROM piner_content_entries
      WHERE content_key=? AND product=? AND locale=? AND is_active=1
    `).bind(key, product, locale).first<EntryRow>();
  }

  async latestRelease(product: string, locale: string): Promise<ContentRelease | null> {
    const row = await this.db.prepare(`
      SELECT id, product, locale, release_number, release_key, published_at, published_by
      FROM piner_content_releases
      WHERE product=? AND locale=?
      ORDER BY release_number DESC
      LIMIT 1
    `).bind(product, locale).first<ReleaseRow>();
    return row ? mapRelease(row) : null;
  }

  async getRelease(id: string, product: string, locale: string): Promise<ContentRelease | null> {
    const row = await this.db.prepare(`
      SELECT id, product, locale, release_number, release_key, published_at, published_by
      FROM piner_content_releases
      WHERE id=? AND product=? AND locale=?
    `).bind(id, product, locale).first<ReleaseRow>();
    return row ? mapRelease(row) : null;
  }

  async listReleases(product: string, locale: string, limit = 20): Promise<ContentRelease[]> {
    const rows = await this.db.prepare(`
      SELECT id, product, locale, release_number, release_key, published_at, published_by
      FROM piner_content_releases
      WHERE product=? AND locale=?
      ORDER BY release_number DESC
      LIMIT ?
    `).bind(product, locale, limit).all<ReleaseRow>();
    return rows.results.map(mapRelease);
  }

  async listFounderEntries(product: string, locale: string, release: ContentRelease | null): Promise<FounderContentEntry[]> {
    const rows = await this.db.prepare(`
      SELECT
        e.id, e.content_key, e.surface, e.section, e.value_type, e.fallback_value,
        (
          SELECT pv.value FROM piner_content_versions pv
          WHERE pv.entry_id=e.id AND pv.state='published' AND pv.release_id=?
          LIMIT 1
        ) published_value,
        (
          SELECT dv.value FROM piner_content_versions dv
          WHERE dv.entry_id=e.id AND dv.state='draft'
          ORDER BY dv.created_at DESC, dv.id DESC
          LIMIT 1
        ) draft_value
      FROM piner_content_entries e
      WHERE e.product=? AND e.locale=? AND e.is_active=1
      ORDER BY e.surface, e.section, e.content_key
    `).bind(release?.id ?? null, product, locale).all<FounderEntryRow>();

    return rows.results.map((row) => {
      const publishedValue = row.published_value ?? row.fallback_value;
      const draftValue = row.draft_value ?? null;
      return {
        id: row.id,
        key: row.content_key,
        surface: row.surface,
        section: row.section,
        type: row.value_type,
        fallbackValue: row.fallback_value,
        publishedValue,
        draftValue,
        effectiveValue: draftValue ?? publishedValue,
        hasDraft: draftValue !== null && draftValue !== publishedValue,
      };
    });
  }

  async publishedValues(product: string, locale: string, release: ContentRelease | null): Promise<Record<string, string>> {
    const rows = await this.db.prepare(`
      SELECT e.content_key,
        COALESCE(
          (SELECT pv.value FROM piner_content_versions pv
           WHERE pv.entry_id=e.id AND pv.state='published' AND pv.release_id=? LIMIT 1),
          e.fallback_value
        ) value
      FROM piner_content_entries e
      WHERE e.product=? AND e.locale=? AND e.is_active=1
      ORDER BY e.content_key
    `).bind(release?.id ?? null, product, locale).all<{ content_key: string; value: string }>();
    return Object.fromEntries(rows.results.map((row) => [row.content_key, row.value]));
  }

  prepareDraft(entryId: string, value: string, actor: string, at: string): D1PreparedStatement {
    return this.db.prepare(`
      INSERT INTO piner_content_versions (id, entry_id, value, release_id, state, created_at, created_by)
      VALUES (?, ?, ?, NULL, 'draft', ?, ?)
    `).bind(createCanonicalId<"content_version">(), entryId, value, at, actor);
  }

  prepareTouchEntry(entryId: string, at: string): D1PreparedStatement {
    return this.db.prepare("UPDATE piner_content_entries SET updated_at=? WHERE id=?").bind(at, entryId);
  }

  prepareRelease(id: string, product: string, locale: string, releaseKey: string, actor: string, at: string): D1PreparedStatement {
    return this.db.prepare(`
      INSERT INTO piner_content_releases (
        id, product, locale, release_number, release_key, published_at, published_by, created_at
      )
      SELECT ?, ?, ?, COALESCE(MAX(release_number), 0) + 1, ?, ?, ?, ?
      FROM piner_content_releases
      WHERE product=? AND locale=?
    `).bind(id, product, locale, releaseKey, at, actor, at, product, locale);
  }

  prepareSnapshotAll(
    entries: readonly Pick<FounderContentEntry, "id">[],
    releaseId: string,
    priorRelease: ContentRelease | null,
    actor: string,
    at: string,
  ): D1PreparedStatement {
    const payload = JSON.stringify(entries.map((entry) => ({
      entryId: entry.id,
      versionId: createCanonicalId<"content_version">(),
    })));
    return this.db.prepare(`
      INSERT INTO piner_content_versions (id, entry_id, value, release_id, state, created_at, created_by)
      SELECT
        json_extract(item.value, '$.versionId'),
        e.id,
        COALESCE(
          (SELECT dv.value FROM piner_content_versions dv
           WHERE dv.entry_id=e.id AND dv.state='draft'
           ORDER BY dv.created_at DESC, dv.id DESC LIMIT 1),
          (SELECT pv.value FROM piner_content_versions pv
           WHERE pv.entry_id=e.id AND pv.state='published' AND pv.release_id=? LIMIT 1),
          e.fallback_value
        ),
        ?, 'published', ?, ?
      FROM json_each(?) AS item
      JOIN piner_content_entries e ON e.id=json_extract(item.value, '$.entryId')
    `).bind(priorRelease?.id ?? null, releaseId, at, actor, payload);
  }

  prepareRollbackSnapshotAll(
    entries: readonly Pick<FounderContentEntry, "id">[],
    newReleaseId: string,
    sourceReleaseId: string,
    actor: string,
    at: string,
  ): D1PreparedStatement {
    const payload = JSON.stringify(entries.map((entry) => ({
      entryId: entry.id,
      versionId: createCanonicalId<"content_version">(),
    })));
    return this.db.prepare(`
      INSERT INTO piner_content_versions (id, entry_id, value, release_id, state, created_at, created_by)
      SELECT
        json_extract(item.value, '$.versionId'),
        e.id,
        COALESCE(
          (SELECT sv.value FROM piner_content_versions sv
           WHERE sv.entry_id=e.id AND sv.state='published' AND sv.release_id=? LIMIT 1),
          e.fallback_value
        ),
        ?, 'published', ?, ?
      FROM json_each(?) AS item
      JOIN piner_content_entries e ON e.id=json_extract(item.value, '$.entryId')
    `).bind(sourceReleaseId, newReleaseId, at, actor, payload);
  }

  prepareClearDrafts(product: string, locale: string): D1PreparedStatement {
    return this.db.prepare(`
      DELETE FROM piner_content_versions
      WHERE state='draft'
        AND entry_id IN (
          SELECT id FROM piner_content_entries WHERE product=? AND locale=?
        )
    `).bind(product, locale);
  }
}

function mapRelease(row: ReleaseRow): ContentRelease {
  return {
    id: row.id,
    product: row.product,
    locale: row.locale,
    releaseNumber: row.release_number,
    releaseKey: row.release_key,
    publishedAt: row.published_at,
    publishedBy: row.published_by,
  };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
