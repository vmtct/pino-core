import type { CenterId } from "../../center/domain/center";
import { normalizeAcquisitionPhone } from "../domain/acquisition";
import { leadAggregateScopeSql } from "./lead-household-read-service";

type Match = {kind:"new"} | {kind:"ambiguous"} | {kind:"found";masked:string;token:string};

// Server-only dependencies. The transport must bind both callbacks to the
// authenticated actor and current reception assignment. Never send IDs to TOS.
interface ReceptionLookupAuthority {
  requireCurrentCenter(): Promise<CenterId>;
  issueConfirmation(input: {centerId:CenterId;leadId:string;version:number}): Promise<string>;
}

export async function lookupReceptionContact(
  db:D1Database, authority:ReceptionLookupAuthority, input:unknown,
):Promise<Match> {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== 2 || !Object.hasOwn(input,"consent") ||
      !("consent" in input) || input.consent !== true ||
      !Object.hasOwn(input,"phone") || !("phone" in input) ||
      typeof input.phone !== "string" || input.phone.length > 15 ||
      !/^0[35789][0-9]{8}$/.test(input.phone.replace(/[ .-]/g,""))) {
    throw new TypeError("Invalid reception lookup");
  }
  const centerId = await authority.requireCurrentCenter();
  const phone = normalizeAcquisitionPhone(input.phone);
  const scope = leadAggregateScopeSql({global:false,centerIds:[centerId]});
  const {results} = await db.prepare(`
    SELECT l.id, l.version FROM acquisition_leads l
    WHERE l.contact_type='PHONE' AND l.normalized_contact_value=?
      AND l.status='ACTIVE' AND (${scope.sql})
    LIMIT 2
  `).bind(phone,...scope.args).all<{id:string;version:number}>();
  // "new" means no visible match. Intake must recheck canonical duplicates
  // before creating anything and must never reactivate a hidden household.
  if (!results.length) return {kind:"new"};
  const row = results[0];
  if (!row || results.length !== 1) return {kind:"ambiguous"};
  const token = await authority.issueConfirmation({centerId,leadId:row.id,version:row.version});
  return {kind:"found",masked:"••••••"+phone.slice(-4),token};
}
