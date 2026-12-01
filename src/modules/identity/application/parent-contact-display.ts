/** PAP-2476: explicit read projection for an already-authorized Parent record.
 * Never use for authentication, contact search, verification or a write receipt. */
import {normalizeParentContact} from "../domain/parent-user";
export type ParentContactDisplay={state:"AVAILABLE";type:"PHONE"|"EMAIL";value:string};
export function parentContactDisplay(value:string|null,kind:string|null):ParentContactDisplay|undefined{
 if(!value||(kind!=="PHONE"&&kind!=="EMAIL")||value!==value.trim()||
    [...value].some(c=>{const n=c.charCodeAt(0);return n<32||n===127||c==="•"||c==="*";}))return undefined;
 try{
  if(normalizeParentContact(kind,value)!==value)return undefined;
  return {state:"AVAILABLE",type:kind,value};
 }catch{return undefined;}
}
