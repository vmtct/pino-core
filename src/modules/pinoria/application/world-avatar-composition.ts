/** PAP-2153: minimal World composition from canonical scoped Set read. */
import type {PinoriaSelfSetService} from "./pinoria-self-set-service";
type State=Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
function member(m:{[key:string]:unknown}){
 return {itemId:m.itemId,slot:m.slot,displayName:m.displayName,positionX:m.positionX,positionY:m.positionY,scale:m.scale,rotationDegrees:m.rotationDegrees};
}
export function projectWorldComposition(s:State){
 const slots=Object.fromEntries(Object.entries(s.base.slots).map(([slot,m])=>[slot,m===null?null:member(m)]));
 return {loadout:{selfId:s.selfId,version:s.base.version,ready:s.base.ready,updatedAt:s.base.updatedAt,slots,renderStack:s.base.renderStack},composition:{selfId:s.selfId,selfVersion:s.selfVersion,setVersion:s.version,ready:s.ready,activeSet:s.setItemId===null?null:{setItemId:s.setItemId,version:s.version,membershipRevision:s.membershipRevision,members:s.members.map(member)}}};
}

/** PAP-2153 management increment: no private composition or media coordinates in the response. */
export function projectWorldManagementLoadout(s:State){
 return {loadout:{selfId:s.selfId,version:s.base.version,ready:s.base.ready}};
}
