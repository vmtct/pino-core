/** PAP-1379: internal, read-only TV Presence -> canonical Self composition.
 * No HTTP admission, media exposure, grants, legacy Character write or Presence write.
 * The trusted caller must authorize the exact logical TV Center/Policy independently.
 */
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { PinoriaPresenceActorType, PinoriaPresenceSnapshot, PinoriaPresenceSourceType } from "../domain/pinoria-presence";
import type { PinoriaSelfId } from "../domain/pinoria-self";
import type { PinoriaSelfSetService } from "./pinoria-self-set-service";
import { readStableWorldFrame, type WorldFrameDescriptor } from "./world-avatar-stable-frame";

export type TvPresenceAvatarScope = Readonly<{
 centerId: CanonicalId<"center">;
 selfId: PinoriaSelfId;
 actorType: PinoriaPresenceActorType;
 sourceType: PinoriaPresenceSourceType;
 sourceId: CanonicalId;
}>;
type SelfState = Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
type Port = Readonly<{
 authorize: (scope: TvPresenceAvatarScope) => Promise<void>;
 snapshot: (centerId: TvPresenceAvatarScope["centerId"]) => Promise<PinoriaPresenceSnapshot>;
 readSelf: (selfId: PinoriaSelfId, centerId: TvPresenceAvatarScope["centerId"]) => Promise<SelfState>;
}>;
function valid(scope: TvPresenceAvatarScope) {
 return isCanonicalId(scope.centerId) && isCanonicalId(scope.selfId) && isCanonicalId(scope.sourceId) &&
  ((scope.actorType === "LEARNER" && scope.sourceType === "STUDENT_VISIT") ||
   (scope.actorType === "STAFF" && scope.sourceType === "TIMEKEEPING_SESSION"));
}
export function hasTvPresenceAvatarSource(snapshot: PinoriaPresenceSnapshot, scope: TvPresenceAvatarScope): boolean {
 if (snapshot.centerId !== scope.centerId) return false;
 const holders = snapshot.actors.filter(actor => actor.sources.some(source =>
  source.sourceType === scope.sourceType && source.sourceId === scope.sourceId));
 return holders.length === 1 && holders[0]!.pinoriaSelfId === scope.selfId &&
  holders[0]!.sources.filter(source => source.actorType === scope.actorType &&
   source.sourceType === scope.sourceType && source.sourceId === scope.sourceId).length === 1;
}
class BindingChanged extends Error {}
/** Reuse canonical stable descriptor including active Set precedence/calibration.
 * A stale or departed source never supplies a render frame. Explicit denial from
 * the trusted caller is propagated, not hidden as successful fallback.
 */
export async function readTvPresenceAvatarFrame(input: TvPresenceAvatarScope, port: Port): Promise<WorldFrameDescriptor | null> {
 const scope = Object.freeze({...input});
 if (!valid(scope)) return null;
 const verify = async () => {
  await port.authorize(scope);
  if (!hasTvPresenceAvatarSource(await port.snapshot(scope.centerId), scope)) throw new BindingChanged();
 };
 try {
  const frame = await readStableWorldFrame(async () => {
   await verify();
   const state = await port.readSelf(scope.selfId, scope.centerId);
   if (state.selfId !== scope.selfId || state.base.selfId !== scope.selfId) throw new BindingChanged();
   return state;
  }, scope.centerId);
  if (!frame || !frame.ready ||
      !["HAIR", "FACE", "OUTFIT"].every(slot => frame.layers.some(layer => layer.target.slot === slot))) return null;
  await verify();
  return frame;
 } catch (error) {
  if (error instanceof BindingChanged) return null;
  throw error;
 }
}
