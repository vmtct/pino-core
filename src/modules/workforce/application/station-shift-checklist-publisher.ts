/** PAP-3177: internal Staging publication for the existing HO ShiftTemplate.
 * No route or fallback config. The D1 batch rechecks Founder, scope and revision.
 */
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { StationShiftRuleError, validateStationChecklist, type StationChecklistItem } from "../domain/station-shift";
import { StationShiftReadGuard } from "./station-shift-read-guard";
import { StationShiftStateReader } from "./station-shift-state-reader";

type Publication = Readonly<{
  shiftTemplateId: string;
  centerId: string | null;
  expectedVersion: number;
  items: readonly StationChecklistItem[];
}>;

export async function publishStationChecklist(
  db: D1Database, context: RequestContext, principal: AccessPrincipal, input: Publication,
) {
  if (context.environment !== "staging" || principal.externalProvider === "support" ||
      context.actor?.actorType !== "user" || context.actor.support || context.actor.actorId !== principal.userId) {
    throw new StationShiftRuleError("FOUNDER_REQUIRED");
  }
  const guard = new StationShiftReadGuard(db);
  await new AccessService(guard).authorizeFounderHo(principal);
  const { shiftTemplateId, centerId, expectedVersion } = input;
  const id = parseCanonicalId<"shift_template">(shiftTemplateId);
  if (centerId !== null) parseCanonicalId<"center">(centerId);
  const template = await guard.prepare(
    "SELECT scope_type,center_id FROM workforce_shift_templates WHERE id=? AND status='ACTIVE'"
  ).bind(id).first<{scope_type:string;center_id:string|null}>();
  if (!template || template.scope_type !== (centerId === null ? "GLOBAL" : "CENTER") ||
      template.center_id !== centerId || (centerId !== null && !await guard.prepare(
        "SELECT id FROM centers WHERE id=? AND status='active'"
      ).bind(centerId).first())) throw new StationShiftRuleError("STATION_CONFIG_SCOPE_INVALID");

  const prior = await new StationShiftStateReader(guard).config(id);
  if (expectedVersion !== (prior?.version ?? 0) || !Number.isSafeInteger(expectedVersion + 1)) {
    throw new StationShiftRuleError("STALE_CONFIG");
  }
  const version = expectedVersion + 1;
  if (!Array.isArray(input.items) || input.items.length > 100) throw new StationShiftRuleError("CONFIG_INVALID");
  const items = input.items.map((item: StationChecklistItem) => {
    if (!item || typeof item.id !== "string" || item.id.length > 200 ||
        Object.keys(item).some(k => !["id","label","phase","kind"].includes(k) &&
          !(item.kind === "FACT" && k === "factKey"))) throw new StationShiftRuleError("CONFIG_ITEM_INVALID");
    return { ...item };
  });
  validateStationChecklist({ id, shiftTemplateId: id, version, items }, id);
  const now = new Date().toISOString();
  const audit = createAuditEvent(context, "WORKFORCE_STATION_CHECKLIST_PUBLISHED", "shift_template", id,
    { centerId, version, itemCount: items.length }, { type:"user", id:principal.userId }, now);
  await guard.commit([
    new AuditRepository(db).prepareAppend(audit),
    db.prepare("INSERT INTO workforce_station_shift_checklist_revisions(shift_template_id,version,items_json,actor_user_id,published_at) VALUES(?,?,?,?,?)")
      .bind(id, version, JSON.stringify(items), principal.userId, now),
  ]);
  return { shiftTemplateId:id, version, publishedAt:now };
}
