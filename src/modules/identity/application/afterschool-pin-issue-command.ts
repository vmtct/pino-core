// PAP-1885 — Parent-linked Afterschool User & PIN, Epic PAP-1832 PNR-IDENTITY.
// Security-integral F2 command. Callable only from authenticated BO transport.
// A future BO route must supply a server-authenticated principal and selected
// Center. Preflight checks effective permissions; the D1 INSERT separately
// checks current Center/Parent/confirmed PHONE state and uniqueness atomically.
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { AfterschoolPinIssueAuthorizer } from "./afterschool-pin-issue-authorizer";
import { ParentPinService } from "./parent-pin-service";

export class AfterschoolPinIssueCommand {
  constructor(
    private readonly db: D1Database,
    private readonly access: AccessService,
    private readonly pinPepper: string,
  ) {}

  async issue(input: {
    context: RequestContext;
    principal: AccessPrincipal;
    parentId: CanonicalId<"parent_user">;
    selectedCenterId: CanonicalId<"center">;
    confirmedPhone: string;
    effectiveAt?: string;
  }): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    // Use one effective time in the read authorization and atomic write.
    const at = input.effectiveAt ?? new Date().toISOString();
    const authorized = await new AfterschoolPinIssueAuthorizer(this.db, this.access).preflight({
      ...input,
      effectiveAt: at,
    });
    return new ParentPinService(this.db, this.pinPepper).issueAfterschoolInitialParentPinForCenter(
      input.context, authorized.parentId, authorized.selectedCenterId, input.confirmedPhone, at,
    );
  }

  /**
   * PAP-2211 · Person-linked Piner User. The request subject is Person ID;
   * Parent compatibility resolution and verified mobile checks stay server-side.
   */
  async issueForPerson(input: {
    context: RequestContext;
    principal: AccessPrincipal;
    personId: CanonicalId<"person">;
    selectedCenterId: CanonicalId<"center">;
    effectiveAt?: string;
  }): Promise<{ temporaryPin: string; expiresAt: string; credentialVersion: number }> {
    const at = input.effectiveAt ?? new Date().toISOString();
    const authorized = await new AfterschoolPinIssueAuthorizer(this.db, this.access).preflightPerson({
      ...input, effectiveAt: at,
    });
    return new ParentPinService(this.db, this.pinPepper).issueAfterschoolInitialParentPinForPerson(
      input.context, authorized.parentId, authorized.personId, authorized.selectedCenterId,
      authorized.confirmedPhone, at,
    );
  }

  async reset(input: Parameters<AfterschoolPinIssueAuthorizer["preflight"]>[0]) {
    const at = input.effectiveAt ?? new Date().toISOString();
    const authorized = await new AfterschoolPinIssueAuthorizer(this.db, this.access).preflight({
      ...input, effectiveAt: at,
    }, "reset");
    return new ParentPinService(this.db, this.pinPepper).resetAfterschoolParentPinForCenter(
      input.context, authorized.parentId, authorized.selectedCenterId, input.confirmedPhone, at,
    );
  }
}
