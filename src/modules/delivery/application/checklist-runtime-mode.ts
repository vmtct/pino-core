/** PAP-2439: expanded-schema compatibility floor. No deployment config is
 * installed here. Mode is provider-side only, not client input.
 * Missing mode preserves the genuine predecessor write contract. Invalid
 * mode (including activation outside dev/staging) is read-only HOLD.
 * Existing immutable Checklist proofs remain readable in every mode. */
export type ChecklistRuntimeMode="BRIDGE"|"CHECKLIST_V1"|"HOLD";
export function checklistRuntimeMode(env:object):ChecklistRuntimeMode{
 const mode="CLASS_OPENING_CHECKLIST_MODE" in env?env.CLASS_OPENING_CHECKLIST_MODE:undefined;
 if(mode===undefined||mode==="BRIDGE")return "BRIDGE";
 if(mode==="CHECKLIST_V1"&&"APP_ENV" in env&&(env.APP_ENV==="development"||env.APP_ENV==="staging"))return "CHECKLIST_V1";
 return "HOLD";
}
export function permitsNewLegacyOpening(mode:ChecklistRuntimeMode,requirementCount:number):boolean{
 return mode==="BRIDGE"&&requirementCount===0;
}
