import { giftOrder } from "./pinoria-gift-order";
/** PAP-2041 / PAP-650: unmounted, read-only learner Visit dressing projection.
 * Integration must supply an actual Center-bound TV audience authorization;
 * this service is not an authorization grant or a public media endpoint.
 */
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { PINORIA_SELF_LOADOUT_SLOTS, type PinoriaSelfLoadoutSlot } from "./pinoria-self-loadout-service";
import type { GiftOfferStamp, VerifiedGiftOffers } from "./pinoria-student-house-gift-store";

type Scope = Readonly<{ centerId: CanonicalId<"center">; visitId: CanonicalId<"student_visit"> }>;
type Candidate = { self_id: string; item_id: string; display_name: string; revision: number;
  slot: string; asset_key: string; asset_mime_type: "image/png" | "image/webp"; asset_byte_size: number; asset_sha256: string };
export type DressingDisplayItem = Readonly<{ itemId: string; displayName: string;
  image: { mimeType: "image/png" | "image/webp"; bytesBase64: string } }>;
const MAX_BYTES = 10 * 1024 * 1024;
const SQL = `WITH eligible AS (
 SELECT DISTINCT ps.id self_id FROM student_visits v
 JOIN centers c ON c.id=v.center_id AND c.status='active'
 JOIN student_profile_identity_view sp ON sp.id=v.student_profile_id AND sp.status='ACTIVE'
 JOIN person_student_profile_links pl ON pl.student_profile_id=v.student_profile_id
 JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.status='ACTIVE'
 WHERE v.id=? AND v.center_id=? AND v.checked_out_at IS NULL
 AND EXISTS (SELECT 1 FROM student_center_affiliations a
  WHERE a.student_profile_id=v.student_profile_id AND a.center_id=v.center_id)
), gift_seed(seed) AS (VALUES (?))
SELECT e.self_id,i.id item_id,i.display_name,i.revision,i.slot,i.asset_key,i.asset_mime_type,i.asset_byte_size,i.asset_sha256
FROM eligible e CROSS JOIN pinoria_items i
WHERE (SELECT count(*) FROM eligible)=1 AND i.status='PUBLISHED'
 AND i.item_type IN ('WEARABLE','ACCESSORY') AND i.check_in_item=1
 AND length(trim(i.display_name))>0 AND length(trim(i.asset_key))>0
 AND i.asset_mime_type IN ('image/png','image/webp') AND i.asset_byte_size BETWEEN 1 AND 10485760
 AND length(i.asset_sha256)=64 AND i.asset_sha256 NOT GLOB '*[^0-9a-f]*'
 AND NOT EXISTS (SELECT 1 FROM pinoria_self_item_ownership o
  WHERE o.self_id=e.self_id AND o.item_id=i.id AND (o.status IS NULL OR o.status<>'REVOKED'))
ORDER BY ${giftOrder("i.id", "(SELECT seed FROM gift_seed)")} LIMIT 3`;
function valid(row: Candidate): boolean {
  return isCanonicalId(row.self_id) && isCanonicalId(row.item_id) &&
    typeof row.display_name === "string" && row.display_name.trim().length > 0 &&
    Number.isSafeInteger(row.revision) && row.revision > 0 &&
    typeof row.asset_key === "string" && row.asset_key.trim().length > 0 &&
    (row.asset_mime_type === "image/png" || row.asset_mime_type === "image/webp") &&
    Number.isSafeInteger(row.asset_byte_size) && row.asset_byte_size > 0 && row.asset_byte_size <= MAX_BYTES &&
    /^[0-9a-f]{64}$/.test(row.asset_sha256);
}
function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
}
function encode(bytes: Uint8Array): string {
  let binary = "";
  for (let i=0;i<bytes.length;i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}
export type VerifiedDressingGift = Readonly<{ offers: VerifiedGiftOffers; items: readonly DressingDisplayItem[] }>;
export class PinoriaDressingAvatarReadService {
  constructor(private readonly db: Pick<D1Database,"prepare">, private readonly bucket: Pick<R2Bucket,"get">) {}
  /** The caller must bind authorize to the actual trusted actor and this exact scope. */
  async read(scope: Scope, authorize: (scope: Scope) => Promise<void>): Promise<readonly DressingDisplayItem[]> {
    const bound = Object.freeze({centerId:scope.centerId,visitId:scope.visitId});
    if (!isCanonicalId(bound.centerId) || !isCanonicalId(bound.visitId)) return [];
    await authorize(bound);
    const candidates = await this.candidates(bound);
    const rendered: { row: Candidate; item: DressingDisplayItem }[] = [];
    for (const row of candidates) {
      if (!valid(row)) continue;
      const bytes = await this.verifiedBytes(row);
      if (!bytes) continue;
      rendered.push({row,item:{itemId:row.item_id,displayName:row.display_name,
        image:{mimeType:row.asset_mime_type,bytesBase64:encode(new Uint8Array(bytes))}}});
    }
    // Re-read after media IO to avoid returning candidates revoked/published/owned/closed during the read.
    const latest = await this.candidates(bound);
    await authorize(bound);
    const same = (a:Candidate,b:Candidate) => a.self_id === b.self_id && a.item_id === b.item_id &&
      a.display_name === b.display_name && a.revision === b.revision &&
      a.asset_key === b.asset_key && a.asset_mime_type === b.asset_mime_type &&
      a.asset_byte_size === b.asset_byte_size && a.asset_sha256 === b.asset_sha256;
    return rendered.filter(x=>latest.some(row=>same(x.row,row))).map(x=>x.item);
  }
  /** Internal Gift supplier. No raw media keys leave this boundary. The exact
   * ordered DB candidates must remain unchanged across verified media I/O.
   * Worker calls with includeImages=false avoid re-encoding large payloads. */
  async verifyGiftOffers(scope: Scope, authorize: (scope: Scope) => Promise<void>, includeImages = false): Promise<VerifiedDressingGift | null> {
    const bound = Object.freeze({centerId:scope.centerId,visitId:scope.visitId});
    if (!isCanonicalId(bound.centerId) || !isCanonicalId(bound.visitId)) return null;
    await authorize(bound);
    const candidates = await this.candidates(bound);
    const stamps: GiftOfferStamp[] = [], rendered: GiftOfferStamp[] = [], items: DressingDisplayItem[] = [];
    for (const row of candidates) {
      if (!valid(row) || !PINORIA_SELF_LOADOUT_SLOTS.some(slot=>slot===row.slot)) return null;
      const stamp: GiftOfferStamp = {itemId:parseCanonicalId<"pinoria_item">(row.item_id),revision:row.revision,slot:row.slot as PinoriaSelfLoadoutSlot,sha:row.asset_sha256};
      stamps.push(stamp);
      const bytes=await this.verifiedBytes(row);
      if (!bytes) continue;
      rendered.push(stamp);
      if (includeImages) items.push({itemId:row.item_id,displayName:row.display_name,image:{mimeType:row.asset_mime_type,bytesBase64:encode(new Uint8Array(bytes))}});
    }
    const latest=await this.candidates(bound);
    await authorize(bound);
    if (JSON.stringify(latest)!==JSON.stringify(candidates)) return null;
    return {offers:{candidates:stamps,rendered},items};
  }
  private async verifiedBytes(row: Candidate): Promise<ArrayBuffer|null> {
    const object = await this.bucket.get(row.asset_key);
    if (!object || object.size !== row.asset_byte_size || object.httpMetadata?.contentType !== row.asset_mime_type ||
        object.customMetadata?.source !== "PNR-ITEM/V1" || object.customMetadata?.contentSha256 !== row.asset_sha256) return null;
    const bytes = await object.arrayBuffer();
    if (bytes.byteLength !== row.asset_byte_size || hex(await crypto.subtle.digest("SHA-256",bytes)) !== row.asset_sha256) return null;
    return bytes;
  }
  private async candidates(scope: Scope): Promise<Candidate[]> {
    const result = await this.db.prepare(SQL).bind(scope.visitId,scope.centerId,scope.visitId).all<Candidate>();
    return result.results;
  }
}
