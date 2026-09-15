import type { StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";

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
  const form = new FormData();
  form.set("legalName", input.displayLabel);
  form.set("email", input.email);
  form.set("password", input.password);
  form.set("confirmPassword", input.password);
  form.set("mobile", input.mobile);
  form.set("dateOfBirth", input.dateOfBirth);
  form.set("currentAddress", input.currentAddress);
  form.set("governmentIdNumber", input.governmentIdNumber);
  form.set("bankName", input.bankName);
  form.set("bankAccountNumber", input.bankAccountNumber);
  form.set("bankAccountHolder", input.bankAccountHolder);
  if (input.bankBranch) form.set("bankBranch", input.bankBranch);
  form.set("confirmAccuracy", "yes");
  form.set(
    "governmentIdFront",
    new Blob([new Uint8Array(input.governmentIdFront.body)], { type: input.governmentIdFront.mimeType }),
    input.governmentIdFront.fileName,
  );
  form.set(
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
