import type { RequestContext } from "../../../app/request-context";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { PersonIdentityService } from "../../identity/application/person-identity-service";
import type { TimekeepingPresenceBridge } from "../../workforce/application/timekeeping-service";
import { PinoriaPresenceService } from "./pinoria-presence-service";
import { PinoriaSelfService } from "./pinoria-self-service";

export class PinoriaStaffTimekeepingPresenceBridge implements TimekeepingPresenceBridge {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async planCheckIn(context: RequestContext, input: {
    sessionId: CanonicalId<"timekeeping_session">;
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CanonicalId<"center">;
    occurredAt: string;
    committedAt: string;
  }): Promise<D1PreparedStatement[]> {
    const pinoriaSelfId = await this.resolveSelf(context, input.staffMemberId);
    return new PinoriaPresenceService(this.db).staffTransitionStatements({
      eventType: "ARRIVAL",
      centerId: input.centerId,
      sessionId: input.sessionId,
      staffMemberId: input.staffMemberId,
      pinoriaSelfId,
      occurredAt: input.occurredAt,
      createdAt: input.committedAt,
    });
  }

  async planCheckOut(context: RequestContext, input: {
    sessionId: CanonicalId<"timekeeping_session">;
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CanonicalId<"center">;
    occurredAt: string;
    committedAt: string;
    closeMutationId: CanonicalId<"workforce_mutation">;
  }): Promise<D1PreparedStatement[]> {
    const pinoriaSelfId = await this.resolveSelf(context, input.staffMemberId);
    return new PinoriaPresenceService(this.db).staffTransitionStatements({
      eventType: "DEPARTURE",
      centerId: input.centerId,
      sessionId: input.sessionId,
      staffMemberId: input.staffMemberId,
      pinoriaSelfId,
      occurredAt: input.occurredAt,
      createdAt: input.committedAt,
      closeMutationId: input.closeMutationId,
    });
  }

  private async resolveSelf(context: RequestContext, staffMemberId: CanonicalId<"staff_member">) {
    const person = await new PersonIdentityService(this.db, this.clock).createAndLinkStaff(context, staffMemberId);
    return (await new PinoriaSelfService(this.db, this.clock).ensureForPerson(context, person.id)).id;
  }
}
