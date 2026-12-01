/** PAP-1574: local-only composition of the canonical admission and Guest Visit stores.
 * No transport or registry admission is implied. Persistence rechecks current grants.
 */
import type {GuestHouseRuntimeMode} from "./guest-house-visit-runtime-mode";
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createGuestHouseVisitAdmissionCandidate,type GuestHouseVisitAdmissionCandidate} from "./guest-house-visit-admission-candidate";
import {GuestHouseVisitStoreCandidate,type GuestVisitCommand} from "../infrastructure/guest-house-visit-store-candidate";
import {GuestHouseVisitReadCandidate} from "../infrastructure/guest-house-visit-read-candidate";
export class GuestHouseVisitServiceCandidate{
 constructor(
  private readonly admission:Pick<GuestHouseVisitAdmissionCandidate,"authorize">,
  private readonly reads:Pick<GuestHouseVisitReadCandidate,"search"|"recent">,
  private readonly writes:Pick<GuestHouseVisitStoreCandidate,"transition">,
 ){}
 async search(context:RequestContext,principal:AccessPrincipal,centerId:string,query:string,limit?:number){
  await this.admission.authorize(context,principal,centerId,"READ");
  return this.reads.search(context,principal,centerId,query,limit);
 }
 async recent(context:RequestContext,principal:AccessPrincipal,centerId:string){
  await this.admission.authorize(context,principal,centerId,"READ");
  return this.reads.recent(context,principal,centerId);
 }
 async transition(context:RequestContext,principal:AccessPrincipal,input:GuestVisitCommand){
  await this.admission.authorize(context,principal,input.centerId,"TRANSITION");
  return this.writes.transition(context,principal,input);
 }
}
export function createGuestHouseVisitServiceCandidate(db:D1Database,mode:GuestHouseRuntimeMode="DEVELOPMENT"){
 return new GuestHouseVisitServiceCandidate(createGuestHouseVisitAdmissionCandidate(db,mode),new GuestHouseVisitReadCandidate(db,mode),new GuestHouseVisitStoreCandidate(db,()=>new Date(),mode));
}
