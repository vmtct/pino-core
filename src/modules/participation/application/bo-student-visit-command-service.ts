import type { RequestContext } from "../../../app/request-context";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { StudentVisit } from "../domain/learning-record";
import { receipt, replay } from "./participation-support";
import { StudentVisitService } from "./student-visit-service";

export interface BoVisitCommand {
  idempotencyKeyHash: string;
  requestFingerprint: string;
  expectedVersion: number;
  reason: string;
  checkedInAt?: string;
  checkedOutAt: string | null;
  checkInReason?: string | null;
  checkoutReason?: string | null;
}
export interface BoVisitResult {
  visit: StudentVisit;
  receipt: { requestId: string; action: string; source: "BO" };
}

/** Authorization and stored Center matching are performed by the BO transport. */
export class BoStudentVisitCommandService {
  constructor(private readonly db: D1Database) {}

  async execute(context: RequestContext, actor: CanonicalId<"access_user">, current: StudentVisit,
    action: "check-out" | "correct", input: BoVisitCommand): Promise<BoVisitResult> {
    const scope = `bo.student-visit.${action}:${actor}:${current.centerId}:${current.id}`;
    const prior = await replay<BoVisitResult>(this.db, scope, input);
    if (prior) return prior;
    const visits = new StudentVisitService(this.db);
    let result: BoVisitResult | undefined;
    const finish = (visit: StudentVisit, at: string) => {
      result = { visit, receipt: { requestId: context.requestId, action: `student.visit_${action === "correct" ? "corrected" : "checked_out"}`, source: "BO" } };
      return [receipt(this.db, scope, input, visit.id, { ...result }, at)];
    };
    try {
      if (action === "check-out") {
        await visits.checkOutStudent(context, {
          studentProfileId: current.studentProfileId, centerId: current.centerId,
          expectedVisitId: current.id, expectedVersion: input.expectedVersion,
          checkedOutAt: input.checkedOutAt!, checkedOutByUserId: actor, reason: input.reason, source: "BO",
          additionalStatements: ({ visit, checkedOutAt, committedAt }) => finish({
            ...visit, checkedOutAt, checkedOutByUserId: actor, checkoutReason: input.reason,
            updatedAt: committedAt, version: visit.version + 1,
          }, committedAt),
        });
      } else {
        await visits.correctVisit(context, current.id, {
          expectedVersion: input.expectedVersion, checkedInAt: input.checkedInAt!, checkedOutAt: input.checkedOutAt,
          ...(input.checkInReason === undefined ? {} : { checkInReason: input.checkInReason }),
          ...(input.checkoutReason === undefined ? {} : { checkoutReason: input.checkoutReason }),
          correctedByUserId: actor, reason: input.reason, source: "BO",
          additionalStatements: ({ visit, checkedInAt, checkedOutAt, committedAt }) => finish({
            ...visit, checkedInAt, checkedOutAt, checkInReason: input.checkInReason ?? null,
            checkoutReason: checkedOutAt ? input.checkoutReason! : null,
            correctedAt: committedAt, correctedByUserId: actor, correctionReason: input.reason,
            updatedAt: committedAt, version: visit.version + 1,
          }, committedAt),
        });
      }
    } catch (error) {
      // A competing identical command may have won while this batch rolled back.
      const raced = await replay<BoVisitResult>(this.db, scope, input);
      if (raced) return raced;
      throw error;
    }
    return result!;
  }
}
