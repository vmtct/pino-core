import { describe, expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { formatHouseAmbientInstanceRef } from "../src/modules/pinoria/domain/house-ambient-instance-ref";
import { readHouseAmbientInstance } from "../src/modules/pinoria/application/pinoria-tv-published-policy-read";

describe("House Ambient Center instance reads", () => {
  it("uses the same definition for assigned Centers and rechecks assignment on every read", async () => {
    const a = createCanonicalId<"center">();
    const b = createCanonicalId<"center">();
    const refA = formatHouseAmbientInstanceRef(a);
    const refB = formatHouseAmbientInstanceRef(b);
    const reader = { active: vi.fn(), head: vi.fn().mockResolvedValue(null), version: vi.fn() };
    const assignment = {
      id: "tvp1-default", originCenterId: null, name: "House Ambient", scope: "CENTER" as const,
      assignedCenterIds: [a, b], revision: 1, createdAt: null, createdByUserId: null,
      updatedAt: null, updatedByUserId: null,
    };
    const visibility = { get: vi.fn().mockResolvedValue(assignment) };

    await expect(readHouseAmbientInstance(reader, visibility, refA, b)).rejects.toMatchObject({ httpStatus: 403 });
    expect(visibility.get).not.toHaveBeenCalled();
    const first = await readHouseAmbientInstance(reader, visibility, refA, a);
    const second = await readHouseAmbientInstance(reader, visibility, refB, b);
    expect(first).toMatchObject({ policyRef: refA, selectedCenterId: a, appliedRevision: null });
    expect(second).toMatchObject({ policyRef: refB, selectedCenterId: b, configuration: first.configuration });
    expect(visibility.get).toHaveBeenCalledWith("tvp1-default");

    visibility.get.mockResolvedValue({ ...assignment, assignedCenterIds: [b] });
    await expect(readHouseAmbientInstance(reader, visibility, refA, a)).rejects.toMatchObject({ httpStatus: 404 });
    expect(reader.head).toHaveBeenCalledTimes(2);
  });
});
