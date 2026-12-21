import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { leadReceiptKeyHash } from "./lead-household-command-service";

type Scope = {
  environment: "development" | "staging";
  actorId: string;
  centerId: string;
  assignmentId: string;
};
type Intake = {
  requestId: string;
  consent: true;
  phone: string;
  interest: "TRIAL" | "ADVICE" | "GENERAL";
  name?: string;
  token?: string;
};

const command = "acquisition.intent.reception-submit";

// Call only after reauthorizing the current staff assignment. A replay returns
// a generic acknowledgement, never the original Lead or Intent identifiers.
export async function receptionIntakeReceipt(db: D1Database, scope: Scope, input: Intake, secret: string) {
  const {environment, actorId, centerId, assignmentId} = scope;
  if (!actorId || !centerId || !assignmentId || secret.trim().length < 32 ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.requestId) ||
      input.consent !== true || !/^0[35789][0-9]{8}$/.test(input.phone) ||
      !["TRIAL","ADVICE","GENERAL"].includes(input.interest)) throw new TypeError("Invalid intake");
  const name = input.name?.trim();
  if (input.token === undefined ? !name || name.length > 80 :
      input.name !== undefined || !/^[0-9]{1,16}\.[a-f0-9]{64}$/.test(input.token)) {
    throw new TypeError("Invalid intake identity");
  }
  const hash = await leadReceiptKeyHash(environment, actorId, command, input.requestId);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const message = JSON.stringify(["reception.intake.v1",hash,centerId,assignmentId,input.phone,
    input.interest,name ?? null,input.token ?? null,input.consent]);
  const bytes = await crypto.subtle.sign("HMAC",key,encoder.encode(message));
  const fingerprint = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  return {
    async status() {
      const row = await db.prepare("SELECT request_fingerprint FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
        .bind(command,hash).first<{request_fingerprint:string}>();
      if (!row) return "pending";
      return row.request_fingerprint === fingerprint ? "received" : "conflict";
    },
    // Append last in the same atomic batch as the new Intent and audit.
    // Missing scoped Intent or concurrent duplicate must roll back the entire batch.
    prepare(intentId:string, at:string) {
      return db.prepare(`INSERT INTO command_receipts
        (id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
        VALUES(?,?,?,?,(SELECT id FROM acquisition_intents WHERE id=? AND source_surface='STAFF'
          AND status='SUBMITTED' AND json_extract(provenance_json,'$.centerId')=?),
          '{"received":true}',?)`)
        .bind(createCanonicalId<"command_receipt">(),command,hash,fingerprint,intentId,centerId,at);
    },
  };
}
