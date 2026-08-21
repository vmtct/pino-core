import type { CenterService } from "../../center/application/center-service";
import type { CenterId } from "../../center/domain/center";
import type { CenterTimeContext, CenterTimeContextProvider } from "../domain/timekeeping";

export class CenterTimeContextAdapter implements CenterTimeContextProvider {
  constructor(private readonly centers: CenterService) {}

  async getCenterTimeContext(centerId: CenterId): Promise<CenterTimeContext | null> {
    const center = await this.centers.getCenter(centerId);
    return center ? { centerId: center.id, timeZone: center.timeZone, active: center.status === "active" } : null;
  }
}
