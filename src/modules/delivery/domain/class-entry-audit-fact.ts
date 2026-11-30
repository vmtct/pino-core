/** PAP-759 / PAP-2439: confirmed class entry without opening is an audit fact.
 * This pure contract neither authorizes entry nor persists an opening or audit.
 * Caller supplies the server-resolved occurrence, authenticated actor and time.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "./calendar-exclusion";
import {canonicalInstant,type ProjectedOccurrence} from "./occurrence";
type Occurrence=Pick<ProjectedOccurrence,"status"|"centerId"|"runningClassId"|"localDate"|"occurrenceKey"|"runningClassVersion">;
export type ClassEntryAuditFact=Readonly<{
 kind:"CLASS_ENTRY_WITHOUT_OPENING";centerId:string;runningClassId:string;localDate:string;occurrenceKey:string;
 runningClassVersion:number;staffId:string;actorUserId:string;occurredAt:string;requestKey:string;
}>;
function requireFact(condition:unknown):asserts condition{
 if(!condition)throw new Error("INVALID_CLASS_ENTRY_AUDIT_FACT");
}
/** No event on cancel/passive view, or when the occurrence is already opened.
 * The repository must still check actual OPEN and eligibility atomically. */
export function planClassEntryAuditFact(occurrence:Occurrence,actor:Readonly<{staffId:string;userId:string;centerId:string}>,intent:Readonly<{action:"CONFIRMED_ENTRY"|"CANCEL"|"VIEW";requestKey:string}>,serverTime:string,alreadyOpened:boolean):ClassEntryAuditFact|null{
 if(intent.action!=="CONFIRMED_ENTRY"||alreadyOpened)return null;
 requireFact(occurrence.status==="PROJECTED"&&actor.centerId===occurrence.centerId&&[actor.staffId,actor.userId,actor.centerId,occurrence.runningClassId,intent.requestKey].every(isCanonicalId));
 requireFact(Number.isSafeInteger(occurrence.runningClassVersion)&&occurrence.runningClassVersion>0);
 canonicalLocalDate(occurrence.localDate);
 canonicalInstant(serverTime);
 requireFact(occurrence.occurrenceKey===occurrence.runningClassId+":"+occurrence.localDate);
 return Object.freeze({kind:"CLASS_ENTRY_WITHOUT_OPENING",centerId:occurrence.centerId,runningClassId:occurrence.runningClassId,localDate:occurrence.localDate,occurrenceKey:occurrence.occurrenceKey,runningClassVersion:occurrence.runningClassVersion,staffId:actor.staffId,actorUserId:actor.userId,occurredAt:serverTime,requestKey:intent.requestKey});
}
/** Stable replay identity excludes server time; exact retries retain the committed time.
 * Scope + actor + key must all match. A new key is a distinct confirmed entry. */
export function classEntryAuditIdentity(fact:ClassEntryAuditFact):string{
 return JSON.stringify([fact.kind,fact.centerId,fact.runningClassId,fact.localDate,fact.staffId,fact.actorUserId,fact.requestKey]);
}
