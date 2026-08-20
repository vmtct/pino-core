import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { Center, CenterId } from "../domain/center";
import type { CenterRepository } from "../domain/center-repository";

export class CenterService {
  constructor(private readonly centers: CenterRepository) {}

  getCenter(centerId: CenterId): Promise<Center | null> {
    return this.centers.findById(centerId);
  }

  async requireActiveCenter(centerId: CenterId): Promise<Center> {
    const center = await this.centers.findById(centerId);
    if (!center) {
      throw new DomainError({
        code: ErrorCode.CenterNotFound,
        message: "Center was not found",
        category: "not_found",
        httpStatus: 404,
      });
    }
    if (center.status !== "active") {
      throw new DomainError({
        code: ErrorCode.CenterInactive,
        message: "Center is inactive",
        category: "conflict",
        httpStatus: 409,
      });
    }
    return center;
  }

  listActiveCenters(): Promise<Center[]> {
    return this.centers.listActive();
  }
}
