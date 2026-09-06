import type { CenterService } from "../../center/application/center-service";
import type { CenterId } from "../../center/domain/center";
import type { CenterNetworkCenterContext, CenterNetworkCenterContextProvider } from "../domain/center-network-presence";

export class CenterNetworkCenterAdapter implements CenterNetworkCenterContextProvider {
  constructor(private readonly centers: CenterService) {}

  async getCenterNetworkContext(centerId: CenterId): Promise<CenterNetworkCenterContext | null> {
    const center = await this.centers.getCenter(centerId);
    return center ? { centerId: center.id, centerKey: center.key, active: center.status === "active" } : null;
  }
}
