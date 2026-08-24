import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import { SyllabusService } from "../src/modules/catalog/application/syllabus-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-09-10T10:00:00.000Z";

describe("0036 protected member media persistence", () => {
  it("adds the exact delivery class and nullable right-hand-safe representation", async () => {
    const mediaColumns = await columns("media_assets");
    const pageColumns = await columns("syllabus_practice_pages");
    expect(mediaColumns).toContain("delivery_class");
    expect(pageColumns).toContain("right_hand_worksheet_media_asset_id");

    const legacy = await media("legacy-default", "PUBLIC", "ready", true);
    expect(await db.prepare("SELECT delivery_class FROM media_assets WHERE id=?").bind(legacy).first()).toEqual({ delivery_class: "PUBLIC" });
    await expect(db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','pino-media',?,'image/webp','ready','PRIVATE',?,?)`).bind(createCanonicalId(), `invalid/${createCanonicalId()}.webp`, at, at).run()).rejects.toThrow(/CHECK/);
  });

  it("enforces protected Practice Page and public artwork assignments in application and D1", async () => {
    const context = createRequestContext("development");
    const paths = new PathProgramService(db);
    const piano = new PianoCatalogService(db, () => new Date(at));
    const syllabi = new SyllabusService(db, () => new Date(at));
    const path = await paths.create(context, { code: unique("protected-path"), displayName: "Protected media path" });
    const profile = (await piano.profiles()).find((value) => value.code === "KHOI_HANH_V1")!;
    const publicAsset = await media("public-practice", "PUBLIC");
    const protectedAsset = await media("protected-sheet", "PROTECTED_MEMBER");
    const safeRightHand = await media("protected-rh", "PROTECTED_MEMBER");
    const archivedProtected = await media("protected-archived", "PROTECTED_MEMBER", "archived");

    await expect(piano.createItem(context, {
      pathProgramId: path.id,
      code: unique("bad-public-art"),
      title: "Bad public artwork",
      repertoireClass: "KHOI_HANH",
      progressionProfileId: profile.id,
      thumbnailMediaAssetId: protectedAsset,
    })).rejects.toMatchObject({ code: "CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH" });

    const item = await piano.createItem(context, {
      pathProgramId: path.id,
      code: unique("protected-item"),
      title: "Protected item",
      repertoireClass: "KHOI_HANH",
      progressionProfileId: profile.id,
      thumbnailMediaAssetId: publicAsset,
      status: "PUBLISHED",
    });
    const syllabus = await syllabi.create(context, { pathProgramId: path.id, title: "Protected syllabus", pianoRepertoireItemId: item.id, publicationStatus: "PUBLISHED" });

    await expect(piano.upsertPracticePage(context, { syllabusId: syllabus.id, pageNumber: 1, sheetMediaAssetId: publicAsset, layoutProfile: "PIANO_176_250_8_ROWS" })).rejects.toMatchObject({ code: "CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH" });
    await expect(piano.upsertPracticePage(context, { syllabusId: syllabus.id, pageNumber: 1, sheetMediaAssetId: archivedProtected, layoutProfile: "PIANO_176_250_8_ROWS" })).rejects.toMatchObject({ code: "CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH" });

    const page = await piano.upsertPracticePage(context, {
      syllabusId: syllabus.id,
      pageNumber: 1,
      sheetMediaAssetId: protectedAsset,
      rightHandWorksheetMediaAssetId: safeRightHand,
      layoutProfile: "PIANO_176_250_8_ROWS",
    });
    expect(page).toMatchObject({ sheetMediaAssetId: protectedAsset, worksheetMediaAssetId: null, rightHandWorksheetMediaAssetId: safeRightHand });
    await expect(db.prepare("UPDATE media_assets SET status='archived',archived_at=?,updated_at=? WHERE id=?").bind(at, at, protectedAsset).run()).rejects.toThrow(/CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH/);
    await expect(db.prepare("UPDATE media_assets SET delivery_class='PUBLIC' WHERE id=?").bind(safeRightHand).run()).rejects.toThrow(/CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH/);
  });
});

async function columns(table: string): Promise<string[]> {
  return (await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results.map((row) => row.name);
}

async function media(prefix: string, deliveryClass: "PUBLIC" | "PROTECTED_MEMBER", status: "ready" | "archived" = "ready", omitClass = false): Promise<CanonicalId<"media_asset">> {
  const id = createCanonicalId<"media_asset">();
  const archivedAt = status === "archived" ? at : null;
  if (omitClass) {
    await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,created_at,updated_at,archived_at) VALUES(?,'r2','pino-media',?,'image/webp',?,?,?,?)`).bind(id, `${prefix}/${id}.webp`, status, at, at, archivedAt).run();
  } else {
    await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at,archived_at) VALUES(?,'r2',?,?, 'image/webp',?,?,?,?,?)`).bind(id, deliveryClass === "PUBLIC" ? "pino-media" : "pino-member-media-test", `${prefix}/${id}.webp`, status, deliveryClass, at, at, archivedAt).run();
  }
  return id;
}

function unique(prefix: string): string {
  return `${prefix}-${createCanonicalId().slice(-8)}`;
}
