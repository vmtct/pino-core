import type { StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import { isCanonicalId } from "../src/platform/ids/canonical-id";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TeamRegistrationClient {
  status(): Promise<{ enabled: boolean }>;
  submit(input: StaffRegistrationSubmissionInput): Promise<{ status: "PENDING" }>;
}

const TEAM_STAGING_ORIGIN = "https://pino-team-os-staging.minhtri-van42.workers.dev";

export function requireTeamStagingUrl(value: string | undefined): string {
  const normalized = value?.trim().replace(/\/+$/, "") ?? "";
  assert(normalized === TEAM_STAGING_ORIGIN, "TEAM_STAGING_URL_INVALID");
  return normalized;
}

export function createTeamRegistrationClient(
  teamStagingUrl: string,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): TeamRegistrationClient {
  const origin = requireTeamStagingUrl(teamStagingUrl);
  return {
    async status() {
      const response = await fetchImpl(`${origin}/api/staff-registration`, {
        headers: { accept: "application/json" },
      });
      assert(response.status === 200, `TEAM_REGISTRATION_STATUS_FAILED_${response.status}`);
      const data = record(record(await response.json()).data);
      assert(typeof data.enabled === "boolean", "TEAM_REGISTRATION_STATUS_INVALID");
      return { enabled: data.enabled };
    },
    async submit(input) {
      const response = await fetchImpl(`${origin}/api/staff-registration`, {
        method: "POST",
        body: registrationForm(input),
      });
      assert(response.status === 202, `TEAM_REGISTRATION_SUBMIT_FAILED_${response.status}`);
      const data = record(record(await response.json()).data);
      assert(data.status === "PENDING", "TEAM_REGISTRATION_SUBMIT_INVALID");
      return { status: "PENDING" };
    },
  };
}

function registrationForm(input: StaffRegistrationSubmissionInput): FormData {
  assert(typeof input.selectedCenterId==="string" && isCanonicalId(input.selectedCenterId),"TEAM_REGISTRATION_CENTER_REQUIRED");
  const form = new FormData();
  form.set("selectedCenterId",input.selectedCenterId);
  form.set("legalName", input.displayLabel);
  form.set("email", input.email);
  form.set("password", input.password);
  form.set("confirmPassword", input.password);
  if (input.mobile) form.set("mobile", input.mobile);
  if (input.dateOfBirth) form.set("dateOfBirth", input.dateOfBirth);
  if (input.currentAddress) form.set("currentAddress", input.currentAddress);
  if (input.governmentIdNumber) form.set("governmentIdNumber", input.governmentIdNumber);
  if (input.bankName) form.set("bankName", input.bankName);
  if (input.bankAccountNumber) form.set("bankAccountNumber", input.bankAccountNumber);
  if (input.bankAccountHolder) form.set("bankAccountHolder", input.bankAccountHolder);
  if (input.bankBranch) form.set("bankBranch", input.bankBranch);
  form.set("confirmAccuracy", "yes");
  if (input.governmentIdFront) form.set(
    "governmentIdFront",
    new Blob([new Uint8Array(input.governmentIdFront.body)], { type: input.governmentIdFront.mimeType }),
    input.governmentIdFront.fileName,
  );
  if (input.governmentIdBack) form.set(
    "governmentIdBack",
    new Blob([new Uint8Array(input.governmentIdBack.body)], { type: input.governmentIdBack.mimeType }),
    input.governmentIdBack.fileName,
  );
  return form;
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "EXPECTED_OBJECT");
  return value as Record<string, unknown>;
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
