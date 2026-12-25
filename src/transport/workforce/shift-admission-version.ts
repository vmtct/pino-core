// Private Workforce RPC metadata only. Business reads still require Staff ACL.
export function shiftAdmissionVersion(environment: string, id?: string) {
  if (environment !== "staging" || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error("SHIFT_ADMISSION_VERSION_UNAVAILABLE");
  }
  return { contract: "shift-admission.v1", versionId: id };
}
