import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { WishEngine } from "../domain/wish-engine";
import { buildWishRevealProjection, type WishRevealSubjectSnapshot } from "../domain/wish-reveal";
import type { WishDrawResult, WishEchoDelta, WishEntropy } from "../domain/wish-types";
import { CryptoWishEntropy } from "../infrastructure/crypto-wish-entropy";
import { WishRevealContextRepository } from "../infrastructure/d1/wish-reveal-context-repository";
import type { WishBannerSnapshot } from "../domain/wish-banner-snapshot";
import { loadWishRules } from "./wish-rules-registry";
import {
  WishRuntimeRepository,
  type LoadedWishRuntime,
  type PersistedWishDrawResult,
} from "../infrastructure/d1/wish-runtime-repository";

const DRAW_SCOPE = "pinoria.wish.draw";
const HASH = /^[0-9a-f]{64}$/;

type DrawCount = 1 | 5;
type EntropyFactory = () => WishEntropy;

export interface DrawPinoriaWishInput {
  studentProfileId: CanonicalId<"student_profile">;
  centerId: CanonicalId<"center">;
  visitId: CanonicalId<"student_visit">;
  bannerId: CanonicalId<"pinoria_wish_banner">;
  count: DrawCount;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

export class PinoriaWishService {
  readonly #runtime: WishRuntimeRepository;
  readonly #revealContext: WishRevealContextRepository;

  constructor(
    private readonly db: D1Database,
    private readonly entropyFactory: EntropyFactory = () => new CryptoWishEntropy(),
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.#runtime = new WishRuntimeRepository(db);
    this.#revealContext = new WishRevealContextRepository(db);
  }

  async replay(input: Pick<DrawPinoriaWishInput,"idempotencyKeyHash"|"requestFingerprint">): Promise<PersistedWishDrawResult|null> {
    validateReplayHashes(input);
    const replayed=await this.#runtime.replay(DRAW_SCOPE,input.idempotencyKeyHash);
    if(!replayed)return null;
    if(replayed.requestFingerprint!==input.requestFingerprint)idempotencyConflict();
    return replayed.result;
  }

  async draw(context: RequestContext, input: DrawPinoriaWishInput): Promise<PersistedWishDrawResult> {
    validateReplay(input);
    const replayed=await this.replay(input);
    if(replayed)return replayed;

    const at = this.clock().toISOString();
    const loadedBanner = await this.#runtime.loadBanner(input.bannerId, at);
    if (!loadedBanner) bannerUnavailable();
    const subject=await this.#revealContext.loadOpen({studentProfileId:input.studentProfileId,centerId:input.centerId,visitId:input.visitId});
    if(!subject)visitContextInvalid();
    const rules = await loadWishRules(this.db,loadedBanner.rulesVersion);
    const runtime = await this.#runtime.loadRuntime(input.studentProfileId, loadedBanner.definition);
    if (!runtime || runtime.walletBalance < input.count) insufficientSeeds();

    const draw = new WishEngine(rules, this.entropyFactory()).draw({
      banner: loadedBanner.definition,
      state: runtime.state,
      count: input.count,
    });

    const drawId = createCanonicalId<"pinoria_wish_draw">();
    const balanceAfter = runtime.walletBalance - input.count;
    const persisted: PersistedWishDrawResult = {
      drawId,
      bannerId: input.bannerId,
      seedSpent: input.count,
      balanceAfter,
      draw,
    };

    const statements = this.prepareCommit(
      context,
      input,
      runtime,
      drawId,
      balanceAfter,
      draw,
      persisted,
      loadedBanner.snapshot,
      subject,
      at,
    );

    try {
      await this.db.batch(statements);
      return persisted;
    } catch (error) {
      const replayAfterRace = await this.#runtime.replay(DRAW_SCOPE, input.idempotencyKeyHash);
      if (replayAfterRace) {
        if (replayAfterRace.requestFingerprint !== input.requestFingerprint) idempotencyConflict();
        return replayAfterRace.result;
      }
      mapCommitError(error);
    }
  }

  private prepareCommit(
    context: RequestContext,
    input: DrawPinoriaWishInput,
    runtime: LoadedWishRuntime,
    drawId: CanonicalId<"pinoria_wish_draw">,
    balanceAfter: number,
    draw: WishDrawResult,
    persisted: PersistedWishDrawResult,
    snapshot: WishBannerSnapshot,
    subject: WishRevealSubjectSnapshot,
    at: string,
  ): D1PreparedStatement[] {
    const statements: D1PreparedStatement[] = [];
    statements.push(this.db.prepare(`
      INSERT INTO pinoria_wish_draws(
        id,student_profile_id,banner_id,pull_count,seed_spent,rules_version,
        wallet_version_before,pity_version_before,resonance_version_before,
        wardrobe_version_before,result_json,created_at,center_id,visit_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).bind(
      drawId,input.studentProfileId,input.bannerId,input.count,input.count,draw.rulesVersion,
      runtime.versions.wallet,runtime.versions.pity,runtime.versions.resonance,
      runtime.versions.wardrobe,JSON.stringify(persisted),at,input.centerId,input.visitId,
    ));

    statements.push(this.db.prepare(`
      UPDATE pinoria_resource_wallets SET balance=?,version=version+1,updated_at=?
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND version=? AND balance>=?
    `).bind(balanceAfter,at,input.studentProfileId,runtime.versions.wallet,input.count));

    statements.push(this.db.prepare(`
      INSERT INTO pinoria_resource_ledger(
        id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at
      ) VALUES(?,?,'ENERGY_SEED',?,'WISH_DRAW','PINORIA_WISH_DRAW',?,?,?)
    `).bind(
      createCanonicalId<"pinoria_resource_ledger">(),input.studentProfileId,-input.count,
      drawId,balanceAfter,at,
    ));

    const pity = draw.state.pity;
    if (runtime.versions.pity === 0) {
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_wish_pity(
          student_profile_id,family_key,mythic_since_last_hit,rare_since_last_hit,
          featured_guarantee,version,created_at,updated_at
        ) VALUES(?,?,?,?,?,1,?,?)
      `).bind(
        input.studentProfileId,pity.bannerFamilyId,pity.mythicSinceLastHit,pity.rareSinceLastHit,
        pity.featuredGuarantee?1:0,at,at,
      ));
    } else {
      statements.push(this.db.prepare(`
        UPDATE pinoria_wish_pity SET mythic_since_last_hit=?,rare_since_last_hit=?,
          featured_guarantee=?,version=version+1,updated_at=?
        WHERE student_profile_id=? AND family_key=? AND version=?
      `).bind(
        pity.mythicSinceLastHit,pity.rareSinceLastHit,pity.featuredGuarantee?1:0,at,
        input.studentProfileId,pity.bannerFamilyId,runtime.versions.pity,
      ));
    }

    const resonance = draw.state.collection.resonanceLevel;
    if (runtime.versions.resonance === 0) {
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_bearer_resonance(
          student_profile_id,bearer_id,resonance_level,version,created_at,updated_at
        ) VALUES(?,?,?,1,?,?)
      `).bind(input.studentProfileId,draw.state.collection.bearerId,resonance,at,at));
    } else {
      statements.push(this.db.prepare(`
        UPDATE pinoria_bearer_resonance SET resonance_level=?,version=version+1,updated_at=?
        WHERE student_profile_id=? AND bearer_id=? AND version=?
      `).bind(
        resonance,at,input.studentProfileId,draw.state.collection.bearerId,runtime.versions.resonance,
      ));
    }

    if (runtime.versions.wardrobe === 0) {
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at)
        VALUES(?,1,?,?)
      `).bind(input.studentProfileId,at,at));
    } else {
      statements.push(this.db.prepare(`
        UPDATE pinoria_wardrobe_state SET version=version+1,updated_at=?
        WHERE student_profile_id=? AND version=?
      `).bind(at,input.studentProfileId,runtime.versions.wardrobe));
    }

    const ownedBefore = new Set(runtime.state.collection.ownedWearableIds);
    for (const wearableId of draw.state.collection.ownedWearableIds) {
      if (ownedBefore.has(wearableId)) continue;
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_student_wearables(student_profile_id,wearable_id,source_draw_id,acquired_at)
        VALUES(?,?,?,?)
      `).bind(input.studentProfileId,wearableId,drawId,at));
    }

    const variantsBefore = new Set(runtime.state.collection.unlockedVariantIds);
    for (const variantId of draw.state.collection.unlockedVariantIds) {
      if (variantsBefore.has(variantId)) continue;
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_student_wearable_variants(student_profile_id,variant_id,source_draw_id,acquired_at)
        VALUES(?,?,?,?)
      `).bind(input.studentProfileId,variantId,drawId,at));
    }

    const entitlementIds = new Set(draw.pulls.flatMap((pull) => pull.grants.entitlementIds));
    for (const entitlementId of entitlementIds) {
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_student_bearer_entitlements(
          student_profile_id,bearer_id,entitlement_key,source_draw_id,unlocked_at
        ) VALUES(?,?,?,?,?)
      `).bind(input.studentProfileId,draw.state.collection.bearerId,entitlementId,drawId,at));
    }

    const echo = totalEcho(draw);
    const echoResources = [
      ["ECHO_COMMON", echo.common],
      ["ECHO_RARE", echo.rare],
      ["ECHO_MYTHIC", echo.mythic],
    ] as const;
    for (const [resourceType, amount] of echoResources) {
      if (amount <= 0) continue;
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_resource_wallets(
          student_profile_id,resource_type,balance,version,created_at,updated_at
        ) VALUES(?,?,?,1,?,?)
        ON CONFLICT(student_profile_id,resource_type) DO UPDATE SET
          balance=pinoria_resource_wallets.balance+excluded.balance,
          version=pinoria_resource_wallets.version+1,updated_at=excluded.updated_at
      `).bind(input.studentProfileId,resourceType,amount,at,at));
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_resource_ledger(
          id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at
        ) SELECT ?,?,?,?,'WISH_DUPLICATE','PINORIA_WISH_DRAW',?,balance,?
          FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type=?
      `).bind(
        createCanonicalId<"pinoria_resource_ledger">(),input.studentProfileId,resourceType,amount,
        drawId,at,input.studentProfileId,resourceType,
      ));
    }

    for (const pull of draw.pulls) {
      statements.push(this.db.prepare(`
        INSERT INTO pinoria_wish_pull_results(
          draw_id,pull_index,rarity,source,featured,perfect_memory,result_json,audit_json
        ) VALUES(?,?,?,?,?,?,?,?)
      `).bind(
        drawId,pull.pullIndex,pull.rarity,pull.source,pull.featured?1:0,pull.perfectMemory?1:0,
        JSON.stringify({...pull,audit:undefined}),JSON.stringify(pull.audit),
      ));
    }

    const revealId=createCanonicalId<"pinoria_wish_outbox_event">();
    const reveal=buildWishRevealProjection({revealId,drawId,centerId:input.centerId,visitId:input.visitId,subject,snapshot,draw});
    statements.push(this.db.prepare(`
      INSERT INTO pinoria_wish_outbox_events(
        id,draw_id,event_type,payload_json,created_at,center_id,student_profile_id,visit_id
      ) VALUES(?,?,'WISH_REVEAL_READY',?,?,?,?,?)
    `).bind(revealId,drawId,JSON.stringify(reveal),at,input.centerId,input.studentProfileId,input.visitId));

    const audit = createAuditEvent(context,"PINORIA_WISH_DRAW_COMMITTED","pinoria_wish_draw",drawId,{
      studentProfileId:input.studentProfileId,centerId:input.centerId,visitId:input.visitId,bannerId:input.bannerId,pullCount:input.count,
      seedSpent:input.count,rulesVersion:draw.rulesVersion,
      mythicCount:draw.pulls.filter((pull)=>pull.rarity==="MYTHIC").length,
      featuredCount:draw.pulls.filter((pull)=>pull.featured).length,
    },undefined,at);
    statements.push(new AuditRepository(this.db).prepareAppend(audit));

    statements.push(this.db.prepare(`
      INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
      ) VALUES(?,?,?,?,?,?,?)
    `).bind(
      createCanonicalId<"command_receipt">(),DRAW_SCOPE,input.idempotencyKeyHash,input.requestFingerprint,
      drawId,JSON.stringify(persisted),at,
    ));
    return statements;
  }
}

function validateReplayHashes(input: Pick<DrawPinoriaWishInput,"idempotencyKeyHash"|"requestFingerprint">):void{
  if (!HASH.test(input.idempotencyKeyHash) || !HASH.test(input.requestFingerprint)) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Wish idempotency values must be lowercase SHA-256 hashes",category:"validation",httpStatus:400});
  }
}
function validateReplay(input:DrawPinoriaWishInput):void{
  validateReplayHashes(input);
  if(input.count!==1&&input.count!==5)throw new DomainError({code:ErrorCode.InvalidInput,message:"Wish draw count must be 1 or 5",category:"validation",httpStatus:400});
}

function totalEcho(draw: WishDrawResult): WishEchoDelta {
  return draw.pulls.reduce<WishEchoDelta>((total,pull)=>({
    common:total.common+pull.grants.echo.common,
    rare:total.rare+pull.grants.echo.rare,
    mythic:total.mythic+pull.grants.echo.mythic,
  }),{common:0,rare:0,mythic:0});
}
function bannerUnavailable(): never {
  throw new DomainError({code:ErrorCode.PinoriaWishBannerUnavailable,message:"Wish banner is not active",category:"not_found",httpStatus:404});
}

function visitContextInvalid():never{
  throw new DomainError({code:ErrorCode.PinoriaWishVisitContextInvalid,message:"Wish draw requires the learner's open Center Visit and canonical character",category:"conflict",httpStatus:409});
}

function insufficientSeeds(): never {
  throw new DomainError({
    code:ErrorCode.PinoriaWishInsufficientEnergySeeds,
    message:"Learner does not have enough Energy Seeds",
    category:"conflict",
    httpStatus:409,
  });
}

function idempotencyConflict(): never {
  throw new DomainError({
    code:ErrorCode.PinoriaWishIdempotencyConflict,
    message:"Wish idempotency key was reused with a different request",
    category:"conflict",
    httpStatus:409,
  });
}

function stateConflict(message = "Wish state changed before the draw could commit"): never {
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message,category:"conflict",httpStatus:409});
}

function mapCommitError(error: unknown): never {
  const text = String(error);
  if (text.includes("PINORIA_WISH_VISIT_CONTEXT_INVALID")) visitContextInvalid();
  if (text.includes("PINORIA_WISH_WALLET_CONFLICT") || text.includes("PINORIA_WISH_PITY_CONFLICT")
    || text.includes("PINORIA_WISH_RESONANCE_CONFLICT") || text.includes("PINORIA_WISH_WARDROBE_CONFLICT")
    || text.includes("PINORIA_WARDROBE_VARIANT_ALREADY_OWNED")
    || text.includes("UNIQUE constraint failed: pinoria_student_wearables")
    || text.includes("UNIQUE constraint failed: pinoria_student_wearable_variants")
    || text.includes("UNIQUE constraint failed: pinoria_student_bearer_entitlements")) stateConflict();
  if (text.includes("PINORIA_WISH_BANNER_UNAVAILABLE")) bannerUnavailable();
  if (text.includes("UNIQUE constraint failed: command_receipts")) stateConflict("Wish replay receipt raced with another command");
  throw error;
}
