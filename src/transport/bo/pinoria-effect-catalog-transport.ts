import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaEffectCatalogService } from "../../modules/pinoria/application/pinoria-effect-catalog-service";
import type { BoAccessRequest } from "./bo-transport";

type Result = { status: number; body: { data: unknown } };

export async function dispatchPinoriaEffectCatalogTransport(
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<Result | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "pinoria/effects/catalog") return null;
  if (request.method.toUpperCase() !== "GET") return null;

  await access.authorizeSurfaceEntry(principal, "BO");
  await access.authorize(principal, "pinoria.effect.catalog.view", {});
  return { status: 200, body: { data: new PinoriaEffectCatalogService().catalog() } };
}
