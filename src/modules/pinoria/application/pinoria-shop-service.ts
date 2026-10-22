import type { CanonicalId } from "../../../platform/ids/canonical-id";

/** Read-only shop projection. Payment writes are intentionally NOT exposed until
 * authorization, atomic purchase, replay and audit are implemented together. */
export class PinoriaShopService {
  constructor(private readonly db: D1Database) {}

  async activeOffers(studentProfileId: CanonicalId<"student_profile">) {
    const rows = await this.db.prepare(`
      SELECT o.id offer_id, o.variant_id, o.version, o.price_pls,
             v.variant_key, w.display_name, w.slot
      FROM pinoria_shop_offers o
      JOIN pinoria_wearable_variants v ON v.id=o.variant_id AND v.status='ACTIVE'
      JOIN pinoria_wearable_items w ON w.id=v.wearable_id AND w.status='ACTIVE'
      WHERE o.status='ACTIVE'
        AND EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=? AND s.status='ACTIVE')
        AND NOT EXISTS(SELECT 1 FROM pinoria_student_wearable_variants x WHERE x.student_profile_id=? AND x.variant_id=o.variant_id)
        AND NOT EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants x WHERE x.student_profile_id=? AND x.variant_id=o.variant_id)
        AND NOT EXISTS(SELECT 1 FROM pinoria_shop_purchases x WHERE x.student_profile_id=? AND x.variant_id=o.variant_id)
        AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations x WHERE x.student_profile_id=? AND x.variant_id=o.variant_id)
      ORDER BY w.display_name, o.id
    `).bind(studentProfileId, studentProfileId, studentProfileId, studentProfileId, studentProfileId)
      .all<{ offer_id: string; variant_id: string; version: number; price_pls: number; variant_key: string; display_name: string; slot: string | null }>();
    return rows.results.map(row => ({
      offerId: row.offer_id, variantId: row.variant_id,
      version: Number(row.version), pricePls: Number(row.price_pls),
      variantKey: row.variant_key, displayName: row.display_name, slot: row.slot,
    }));
  }
}