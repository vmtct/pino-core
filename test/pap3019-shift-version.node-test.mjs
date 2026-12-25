import test from "node:test";
import assert from "node:assert/strict";
import { shiftAdmissionVersion } from "../src/transport/workforce/shift-admission-version.ts";

test("Staging returns the current deployment with the supported admission contract", () => {
  for (const id of ["66cc9f78-e5f6-40e1-9bf0-f6c34356925e", "82b312ad-3e05-4858-b654-dabb31993f12"]) {
    assert.deepEqual(shiftAdmissionVersion("staging", id), { contract: "shift-admission.v1", versionId: id });
    assert.throws(() => shiftAdmissionVersion("production", id));
  }
  for (const id of [undefined, "", "invalid"]) assert.throws(() => shiftAdmissionVersion("staging", id));
});
