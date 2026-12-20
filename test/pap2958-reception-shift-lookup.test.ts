import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { receptionConfirmation } from "../src/modules/acquisition/application/reception-confirmation";
import { lookupOnReceptionShift } from "../src/modules/acquisition/application/reception-shift-lookup";

type Context = Parameters<typeof lookupOnReceptionShift>[1];

it("PAP-2958 confirms a consented match during the staff member's effective shift", async () => {
  const centerId = createCanonicalId<"center">();
  const leadId = createCanonicalId();
  const at = "2026-12-21T02:00:00.000Z";
  const normalizedPhone = "0903456789";
  await env.DB.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)")
    .bind(leadId, normalizedPhone, at, at).run();
  await env.DB.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)")
    .bind(createCanonicalId(), leadId, JSON.stringify({centerId}), at, at).run();

  const scope = {centerId, workDate:"2026-12-21", shiftTemplateId:"day", assignmentId:"shift"} as Context["scope"];
  const principal = {staffMemberId:"staff"} as Context["principal"];
  const proof = receptionConfirmation("test-only-".repeat(4));
  const canLookupReceptionContact = vi.fn(() => Promise.resolve(true));
  const result = await lookupOnReceptionShift(env.DB, {
    principal, scope, proof, canLookupReceptionContact,
    centerLocalMinute: () => "2026-12-21T09:00",
    slots: {resolveOwnFrontDeskAssignment: () => Promise.resolve({
      assignmentId: scope.assignmentId, slot:{key:scope},
    })} as unknown as Context["slots"],
    work: {resolve: assignmentId => Promise.resolve<Awaited<ReturnType<Context["work"]["resolve"]>>>({
      assignmentId, reconciliationRequired:false, timeBasis:"SHIFT_TEMPLATE", coverageMode:"CUSTOM_RANGE",
      windows:[{startsLocal:"2026-12-21T08:00", endsLocal:"2026-12-21T10:00", sourceType:"CUSTOM_RANGE", sourceIds:[]}],
    })},
  }, {phone:"0903 456 789", consent:true});
  expect(canLookupReceptionContact).toHaveBeenCalledWith(principal, centerId);
  if (result.kind !== "found") throw new Error("Expected exact match");
  expect(result.masked.endsWith("6789")).toBe(true);
  expect(await proof.verify({actorId:"staff", assignmentId:"shift", centerId, leadId,
    version:1, normalizedPhone}, result.token)).toBe(true);
});
