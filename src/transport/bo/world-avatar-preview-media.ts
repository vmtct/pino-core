/** PAP-2186 L3: bounded adapter around existing PAP-1428/PAP-1484 private
 * readers. Unmounted until exact scoped World transport and facade admission.
 * The read and authorize closures are supplied by the canonical World dispatcher:
 * validate the current password principal, BO/Center, World/directory/loadout
 * view, active learner Person/Self binding on every read, not just at entry.
 */
import type {PinoriaSelfSetService} from "../../modules/pinoria/application/pinoria-self-set-service";
import {describeWorldFrameSnapshot} from "../../modules/pinoria/application/world-avatar-stable-frame";
import {matchesWorldFrameMedia,type WorldFrameMediaTarget,type WorldFrameRevision} from "../../modules/pinoria/application/world-avatar-frame-binding";
import {readAuthorizedSelfLoadoutMedia,readAuthorizedSelfSetMemberMedia} from "./pinoria-self-loadout-media";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
type State=Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
export type WorldMediaBinding=Readonly<{revision:WorldFrameRevision;fingerprint:string;target:WorldFrameMediaTarget}>;
function unavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"World Avatar frame unavailable; refresh",category:"not_found",httpStatus:404});}
export async function readAuthorizedWorldFrameMedia(binding:WorldMediaBinding,centerId:string,
 readAuthorized:()=>Promise<State>,authorize:()=>Promise<void>,bucket:Pick<R2Bucket,"get">){
 if(typeof binding.fingerprint!=="string"||!/^[0-9a-f]{64}$/.test(binding.fingerprint))unavailable();
 const read=async()=>{
  await authorize();
  const state=await readAuthorized();
  const descriptor=await describeWorldFrameSnapshot(state,centerId);
  if(!descriptor||!descriptor.ready||descriptor.fingerprint!==binding.fingerprint||
    !matchesWorldFrameMedia(state,centerId,binding.revision,binding.target))unavailable();
  return state;
 };
 // Both existing readers call our checked read before bucket.get and after hashing bytes.
 // Preserve their metadata, size, digest and final authorization checks verbatim.
 if(binding.target.kind==="slot")return readAuthorizedSelfLoadoutMedia(binding.target.slot,
  async()=>(await read()).base,authorize,bucket);
 if(binding.target.kind==="setMember")return readAuthorizedSelfSetMemberMedia(binding.target.index,
  read,authorize,bucket);
 unavailable();
}
