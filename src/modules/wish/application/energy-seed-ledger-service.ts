import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export type EnergySeedEarnReason =
  | "ATTENDANCE"
  | "WEEKLY_MISSION"
  | "ARC_COMPLETION"
  | "DISCOVERY"
  | "EVENT"
  | "ADMIN_COMPENSATION";

export interface GrantEnergySeedsInput {
  studentProfileId: CanonicalId<"student_profile">;
  amount: number;
  reason: EnergySeedEarnReason;
  referenceType: string;
  referenceId: string;
}

export interface EnergySeedGrantResult {
  ledgerId: CanonicalId<"pinoria_resource_ledger">;
  amount: number;
  balanceAfter: number;
}

export interface EnergySeedGrantPlan {
  statements: D1PreparedStatement[];
  replayed: boolean;
  replayResult: EnergySeedGrantResult | null;
}

export class EnergySeedLedgerService {
  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async grant(context: RequestContext, input: GrantEnergySeedsInput): Promise<EnergySeedGrantResult> {
    const plan = await this.planGrant(context,input);
    if (plan.replayed && plan.replayResult) return plan.replayResult;
    try {
      await this.db.batch(plan.statements);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: pinoria_resource_ledger")) {
        const replayAfterRace = await this.findGrant(input);
        if (replayAfterRace) return replayAfterRace;
      }
      throw error;
    }
    const committed = await this.findGrant(input);
    if (!committed) throw new Error("PINORIA_ENERGY_SEED_GRANT_MISSING_AFTER_COMMIT");
    return committed;
  }

  async planGrant(context: RequestContext, input: GrantEnergySeedsInput): Promise<EnergySeedGrantPlan> {
    validateGrant(input);
    const replayed = await this.findGrant(input);
    if (replayed) return {statements:[],replayed:true,replayResult:replayed};

    const at = this.clock().toISOString();
    const ledgerId = createCanonicalId<"pinoria_resource_ledger">();
    const audit = createAuditEvent(context,"PINORIA_ENERGY_SEEDS_GRANTED","student_profile",input.studentProfileId,{
      amount:input.amount,reason:input.reason,referenceType:input.referenceType,referenceId:input.referenceId,
    },undefined,at);
    return {
      replayed:false,
      replayResult:null,
      statements:[
        this.db.prepare(`
          INSERT INTO pinoria_resource_wallets(
            student_profile_id,resource_type,balance,version,created_at,updated_at
          ) VALUES(?,'ENERGY_SEED',?,1,?,?)
          ON CONFLICT(student_profile_id,resource_type) DO UPDATE SET
            balance=pinoria_resource_wallets.balance+excluded.balance,
            version=pinoria_resource_wallets.version+1,updated_at=excluded.updated_at
        `).bind(input.studentProfileId,input.amount,at,at),
        this.db.prepare(`
          INSERT INTO pinoria_resource_ledger(
            id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at
          ) SELECT ?,?,'ENERGY_SEED',?,?,?,?,balance,?
            FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='ENERGY_SEED'
        `).bind(
          ledgerId,input.studentProfileId,input.amount,input.reason,input.referenceType,input.referenceId,at,input.studentProfileId,
        ),
        new AuditRepository(this.db).prepareAppend(audit),
      ],
    };
  }

  private async findGrant(input: GrantEnergySeedsInput): Promise<EnergySeedGrantResult | null> {
    const row = await this.db.prepare(`
      SELECT id,delta,balance_after FROM pinoria_resource_ledger
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND reason=?
        AND reference_type=? AND reference_id=?
    `).bind(input.studentProfileId,input.reason,input.referenceType,input.referenceId)
      .first<{id:string;delta:number;balance_after:number}>();
    if (!row) return null;
    if (row.delta !== input.amount) {
      throw new DomainError({
        code:ErrorCode.PinoriaWishIdempotencyConflict,
        message:"Energy Seed source reference was reused with a different amount",
        category:"conflict",
        httpStatus:409,
      });
    }
    return {
      ledgerId:row.id as CanonicalId<"pinoria_resource_ledger">,
      amount:row.delta,
      balanceAfter:row.balance_after,
    };
  }
}

function validateGrant(input: GrantEnergySeedsInput): void {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || input.amount > 1000) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Energy Seed grant amount is invalid",category:"validation",httpStatus:400});
  }
  if (!input.referenceType.trim() || input.referenceType.length > 80 || !input.referenceId.trim() || input.referenceId.length > 120) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Energy Seed grant reference is invalid",category:"validation",httpStatus:400});
  }
}
