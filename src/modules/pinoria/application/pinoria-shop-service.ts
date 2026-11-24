import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {PinoriaWardrobeService, type PinoriaWardrobeSlotSelection} from "./pinoria-wardrobe-service";

/** Shop offer reads and ACL-fenced provisional purchase command. */
export class PinoriaShopService {
  constructor(private readonly db: D1Database, private readonly authorizePurchase?: (context: RequestContext, studentProfileId: CanonicalId<"student_profile">) => Promise<boolean>) {}

  async activeOffers(studentProfileId: CanonicalId<"student_profile">) {
    const rows = await this.db.prepare(`
      SELECT o.id offer_id, o.variant_id, o.version, o.price_pls,
             v.variant_key, w.display_name, w.slot
      FROM pinoria_shop_offers o
      JOIN pinoria_wearable_variants v ON v.id=o.variant_id AND v.status='ACTIVE'
      JOIN pinoria_wearable_items w ON w.id=v.wearable_id AND w.status='ACTIVE'
      WHERE o.status='ACTIVE'
        AND EXISTS(SELECT 1 FROM student_profile_identity_view s WHERE s.id=? AND s.status='ACTIVE')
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

  async purchase(context: RequestContext, input: {
    studentProfileId: CanonicalId<"student_profile">;
    offerId: string;
    expectedOfferVersion: number;
    expectedPricePls: number;
    idempotencyKeyHash: string;
    requestFingerprint: string;
    equip?: { expectedVersion: number; slots: PinoriaWardrobeSlotSelection };
  }) {
    if (context.actor?.actorType !== "user" || context.actor.support !== undefined) throw new Error("PINORIA_SHOP_AUTH_REQUIRED");
    // Fail closed until a trusted caller supplies and executes student-scoped ACL.
    if (!this.authorizePurchase || !(await this.authorizePurchase(context, input.studentProfileId))) throw new Error("PINORIA_SHOP_PERMISSION_DENIED");
    if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) throw new Error("PINORIA_SHOP_INVALID_REPLAY_EVIDENCE");
    if (!Number.isSafeInteger(input.expectedOfferVersion) || input.expectedOfferVersion < 1 || !Number.isSafeInteger(input.expectedPricePls) || input.expectedPricePls <= 0) throw new Error("PINORIA_SHOP_INVALID_EXPECTATION");
    const existing = await this.db.prepare(`SELECT p.student_profile_id,p.offer_id,p.variant_id,p.price_pls,p.request_fingerprint,p.actor_user_id,p.id,p.purchased_at,o.version offer_version FROM pinoria_shop_purchases p JOIN pinoria_shop_offers o ON o.id=p.offer_id WHERE p.request_key_hash=?`).bind(input.idempotencyKeyHash).first<{student_profile_id:string;offer_id:string;variant_id:string;price_pls:number;offer_version:number;request_fingerprint:string;actor_user_id:string;id:string;purchased_at:string}>();
    if (existing) {
      if (existing.actor_user_id !== context.actor.actorId || existing.request_fingerprint !== input.requestFingerprint || existing.student_profile_id !== input.studentProfileId || existing.offer_id !== input.offerId || existing.offer_version !== input.expectedOfferVersion || existing.price_pls !== input.expectedPricePls) throw new Error("PINORIA_SHOP_REPLAY_CONFLICT");
      return { purchaseId: existing.id, studentProfileId: existing.student_profile_id, variantId: existing.variant_id, pricePls: existing.price_pls, purchasedAt: existing.purchased_at, replayed: true };
    }
    const offer = await this.db.prepare(`SELECT variant_id,price_pls,version FROM pinoria_shop_offers WHERE id=? AND status='ACTIVE'`).bind(input.offerId).first<{variant_id:string;price_pls:number;version:number}>();
    if (!offer) throw new Error("PINORIA_SHOP_OFFER_UNAVAILABLE");
    if (offer.version !== input.expectedOfferVersion || offer.price_pls !== input.expectedPricePls) throw new Error("PINORIA_SHOP_STALE_OFFER");
    const preparedEquip = input.equip ? await new PinoriaWardrobeService(this.db).prepareApplyForShopPurchase(context,{...input.equip,studentProfileId:input.studentProfileId,appliedByUserId:parseCanonicalId<"access_user">(context.actor.actorId),idempotencyKeyHash:input.idempotencyKeyHash,requestFingerprint:input.requestFingerprint},parseCanonicalId<"pinoria_wearable_variant">(offer.variant_id)) : null;
    const purchaseId = createCanonicalId<"pinoria_shop_purchase">();
    const at = new Date().toISOString();
    const audit = createAuditEvent(context,"PINORIA_SHOP_PURCHASED","student_profile",input.studentProfileId,{purchaseId,offerId:input.offerId,variantId:offer.variant_id,pricePls:offer.price_pls,offerVersion:offer.version},undefined,at);
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO pinoria_shop_purchases(id,student_profile_id,offer_id,variant_id,price_pls,request_key_hash,request_fingerprint,purchased_at,actor_user_id) VALUES(?,?,?,?,?,?,?,?,?)`).bind(purchaseId,input.studentProfileId,input.offerId,offer.variant_id,offer.price_pls,input.idempotencyKeyHash,input.requestFingerprint,at,context.actor.actorId),
        ...(preparedEquip ? [preparedEquip.statements[0]!, this.db.prepare(`INSERT INTO pinoria_shop_equip_guards(purchase_id,character_id,expected_loadout_version,command_key_hash) VALUES(?,?,?,?)`).bind(purchaseId,preparedEquip.result.characterId,preparedEquip.result.version,input.idempotencyKeyHash),...preparedEquip.statements.slice(1)] : []),
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
      if (results.length !== 2 + (preparedEquip ? preparedEquip.statements.length + 1 : 0) || results.some(result => !result.success)) throw new Error("PINORIA_SHOP_BATCH_UNCONFIRMED");
    } catch(error) {
      const raced = await this.db.prepare(`SELECT p.student_profile_id,p.offer_id,p.variant_id,p.price_pls,p.request_fingerprint,p.actor_user_id,p.id,p.purchased_at,o.version offer_version FROM pinoria_shop_purchases p JOIN pinoria_shop_offers o ON o.id=p.offer_id WHERE p.request_key_hash=?`).bind(input.idempotencyKeyHash).first<{student_profile_id:string;offer_id:string;variant_id:string;price_pls:number;offer_version:number;request_fingerprint:string;actor_user_id:string;id:string;purchased_at:string}>();
      if (raced) {
        if (raced.actor_user_id !== context.actor.actorId || raced.request_fingerprint !== input.requestFingerprint || raced.student_profile_id !== input.studentProfileId || raced.offer_id !== input.offerId || raced.offer_version !== input.expectedOfferVersion || raced.price_pls !== input.expectedPricePls) throw new Error("PINORIA_SHOP_REPLAY_CONFLICT", { cause: error });
        return {purchaseId:raced.id,studentProfileId:raced.student_profile_id,variantId:raced.variant_id,pricePls:raced.price_pls,purchasedAt:raced.purchased_at,replayed:true};
      }
      throw error;
    }
    return {purchaseId,studentProfileId:input.studentProfileId,variantId:offer.variant_id,pricePls:offer.price_pls,purchasedAt:at,replayed:false};
  }}