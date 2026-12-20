import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchReceptionLookup } from "../src/transport/workforce/reception-lookup-transport";
import { lookupStaffedReceptionContact } from "../src/transport/workforce/reception-contact-lookup";

vi.mock("../src/transport/workforce/reception-contact-lookup", () => ({
  lookupStaffedReceptionContact: vi.fn(),
}));

it("PAP-2958 passes only contact and consent to lookup and keeps scope in server context", async () => {
  type Args = Parameters<typeof dispatchReceptionLookup>;
  const scope = {
    centerId:createCanonicalId<"center">(), shiftTemplateId:createCanonicalId<"shift_template">(),
    assignmentId:createCanonicalId<"shift_assignment">(),
    workDate:new Date(Date.now()+7*3600000).toISOString().slice(0,10),
  };
  const contact = {phone:"0903456789", consent:true};
  const principal = {staffMemberId:createCanonicalId<"staff_member">()} as Args[2];
  const access = {} as Args[1];
  const match = {kind:"found" as const, masked:"******6789", token:"opaque"};
  vi.mocked(lookupStaffedReceptionContact).mockResolvedValueOnce(match);
  const response = await dispatchReceptionLookup(
    {...env, DB:env.DB, APP_ENV:"development", RECEPTION_CONFIRMATION_SECRET:"test-only-".repeat(4)},
    access, principal, {} as Args[3], "POST", {...scope,...contact},
  );
  expect(response).toEqual({data:match});
  expect(lookupStaffedReceptionContact).toHaveBeenCalledWith(
    env.DB, access, expect.objectContaining({scope, principal}), contact,
  );
});
