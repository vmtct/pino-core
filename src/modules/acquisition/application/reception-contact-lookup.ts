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
  db:D1Database, authority:ReceptionLookupAuthority, raw:string,
):Promise<Match> {
  const centerId = await authority.requireCurrentCenter();
  if (typeof raw !== "string" || raw.length > 15 || !/^0[0-9 .-]+$/.test(raw)) {
    throw new TypeError("Invalid reception contact");
  }
  const phone = normalizeAcquisitionPhone(raw);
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
