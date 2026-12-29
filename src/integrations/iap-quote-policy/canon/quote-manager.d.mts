export interface CanonicalIapDraft {
 id: null|string; parentName:string; firstDue:string; asOf:string; sameFamily:boolean;
 learners: {id:string;name:string;program:string;pathId:string;position:number;earlyRenewal:boolean;earlyRenewalDeadline:string;start:string;end:string;weekdays:number[]}[];
}
export function validateDraft(input:unknown):CanonicalIapDraft;
export function pathFor(id:string):readonly {id:string}[];
