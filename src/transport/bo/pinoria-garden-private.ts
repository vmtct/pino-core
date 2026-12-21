// PAP-2904 Sky Garden: private composition only. No HTTP mount.
import { dispatchGardenEnvironment } from "./pinoria-garden-environment";
import { dispatchGardenOperations } from "./pinoria-garden-operations";
import { dispatchGardenWorkshop } from "./pinoria-garden-workshop";

type Operations = Parameters<typeof dispatchGardenOperations>;
type Environment = Parameters<typeof dispatchGardenEnvironment>;
type GardenHost = {
  operations: Operations[4];
  environment: Environment[4];
  encounterCap: number;
  workshop: Parameters<typeof dispatchGardenWorkshop>[4];
};

export async function dispatchPrivateGarden(
  db: Operations[0], ctx: Operations[1], principal: Operations[2],
  request: Operations[3], host: GardenHost, enabled = false
) {
  if (!enabled || ctx.environment !== "staging" || !request.path.startsWith("pinoria/garden/")) return null;
  if (request.path === "pinoria/garden/environment") {
    return dispatchGardenEnvironment(db, ctx, principal, request, host.environment,
      { enabled: true, encounterCap: host.encounterCap });
  }
  if (/\/(journal|create|snapshot|legacy)$/.test(request.path)) {
    return dispatchGardenWorkshop(db, ctx, principal, request, host.workshop, true);
  }
  return dispatchGardenOperations(db, ctx, principal, request, host.operations, true);
}
