/** PAP-2931: validate the one admitted Team Staging Staff recovery mail binding.
 * This is metadata-only; callers retain all serving provenance/other fences.
 */
import assert from "node:assert/strict";
export function assertTeamStaffRecoveryMail(bindings) {
  const name = "PINO_STAFF_PASSWORD_EMAIL", senderKey = "STAFF_PASSWORD_RESET_FROM_EMAIL";
  const sender = "no-reply@pinohouse.art";
  const mail = [...bindings.values()].filter(b => b.type === "send_email" || b.name === name);
  const from = bindings.get(senderKey);
  if (!mail.length && !from) return;
  assert.ok(bindings.get("APP_ENV")?.type === "plain_text" && bindings.get("APP_ENV").text === "staging", "Staff recovery is Staging only");
  assert.equal(mail.length, 1, "Exactly one Staff recovery email binding required");
  assert.equal(mail[0].name, name, "Foreign outbound mail binding");
  assert.equal(mail[0].type, "send_email", "Invalid Staff recovery binding type");
  assert.deepEqual(mail[0].allowed_sender_addresses, [sender], "Unrestricted or foreign Staff recovery sender");
  assert.ok(from?.type === "plain_text" && from.text === sender, "Staff recovery sender mismatch");
  const core = bindings.get("PINO_STAFF_PASSWORD_CORE");
  assert.ok(core?.type === "service" && core.service === "pino-core-staging" && core.entrypoint === "StaffPasswordControlPlane", "Staff recovery private supplier mismatch");
}
