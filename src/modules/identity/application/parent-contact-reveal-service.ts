import type { RequestContext } from "../../../app/request-context";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentUserId, ParentContactIdentifierId } from "../domain/parent-user";
import { conditionalIdentityAudit, identityAudit, identityNotFound } from "./identity-support";
import { currentParentCenterSql } from "./parent-contact-atomic-center-guard";

export interface RevealedParentContact {
  id: ParentContactIdentifierId;
  type: "PHONE" | "EMAIL";
  value: string;
}

/**
 * PAP-1549 / SCH-PARENTS-GUARDIANS — explicit single-contact PII reveal.
 *
 * Authorization does NOT happen here: only an authenticated Core BO handler
 * that has already verified identity.parent_contact.reveal, Parent Directory,
 * Student and Subscription Center rights may invoke it.
 *
 * The scoped SELECT and redacted audit append share one atomic D1 batch; a
 * concurrent Guardian unlink cannot create a successful unaudited disclosure.
 * Do not return raw values through default Parent Directory/Detail reads.
 */
export class ParentContactRevealService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async reveal(context: RequestContext, input: {
    parentUserId: ParentUserId;
    contactIdentifierId: ParentContactIdentifierId;
    selectedCenterId: CanonicalId<"center">;
  }): Promise<RevealedParentContact> {
    const now = this.clock();
    const scope = currentParentCenterSql(input.parentUserId, input.selectedCenterId, now);
    const predicate =
      "c.id=? AND c.parent_user_id=? AND c.retired_at IS NULL " +
      "AND p.status='ACTIVE' AND " + scope.sql;
    const binds = [input.contactIdentifierId, input.parentUserId, ...scope.binds];
    const event = identityAudit(
      context, "identity.parent_contact_identifier_revealed",
      "parent_contact_identifier", input.contactIdentifierId,
      { parentUserId: input.parentUserId, selectedCenterId: input.selectedCenterId },
      now.toISOString(),
    );
    const statements = [
      this.db.prepare(
        "SELECT c.id, c.identifier_type, c.normalized_value FROM parent_contact_identifiers c " +
        "JOIN parent_users p ON p.id=c.parent_user_id WHERE " + predicate + " LIMIT 1"
      ).bind(...binds),
      conditionalIdentityAudit(
        this.db, event,
        "EXISTS(SELECT 1 FROM parent_contact_identifiers c " +
        "JOIN parent_users p ON p.id=c.parent_user_id WHERE " + predicate + ")",
        binds,
      ),
    ];
    const results = await this.db.batch(statements);
    const row = results[0]?.results?.[0] as {
      id: ParentContactIdentifierId;
      identifier_type: "PHONE" | "EMAIL";
      normalized_value: string;
    } | undefined;
    // Do not disclose a raw value unless its privacy-safe audit committed too.
    if (!row || Number(results[1]?.meta.changes ?? 0) !== 1) {
      identityNotFound("Parent contact in selected Center");
    }
    return { id: row.id, type: row.identifier_type, value: row.normalized_value };
  }
}
