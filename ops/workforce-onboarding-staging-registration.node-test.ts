import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import { createTeamRegistrationClient, requireTeamStagingUrl } from "./workforce-onboarding-staging-registration";

const TEAM_URL = "https://pino-team-os-staging.minhtri-van42.workers.dev";
const submission: StaffRegistrationSubmissionInput = {
  selectedCenterId:"019d1000-0001-7000-8000-000000000001",
  displayLabel: "Staging Staff",
  email: "staff@pino.invalid",
  password: "not-a-secret-test-value",
  mobile: "0900000000",
  dateOfBirth: "1995-05-15",
  currentAddress: "Can Tho, Viet Nam",
  governmentIdNumber: "079123456789",
  bankName: "Vietcombank",
  bankAccountNumber: "1234567890",
  bankAccountHolder: "STAGING STAFF",
  bankBranch: null,
  governmentIdFront: {
    fileName: "front.jpg",
    mimeType: "image/jpeg",
    byteSize: 4,
    body: new Uint8Array([1, 2, 3, 4]).buffer,
  },
  governmentIdBack: {
    fileName: "back.jpg",
    mimeType: "image/jpeg",
    byteSize: 4,
    body: new Uint8Array([5, 6, 7, 8]).buffer,
  },
};
describe("workforce onboarding staging registration transport", () => {
  it("checks intake through deployed Team staging HTTP", async () => {
    const calls: Array<{ input: string; init: RequestInit | undefined }> = [];
    const client = createTeamRegistrationClient(TEAM_URL, (input, init) => {
      calls.push({ input, init });
      return Promise.resolve(Response.json({ data: { enabled: true } }, { status: 200 }));
    });

    await expect(client.status()).resolves.toEqual({ enabled: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toBe(`${TEAM_URL}/api/staff-registration`);
    expect(calls[0]?.init?.method).toBeUndefined();
  });

  it("submits binary documents as multipart through deployed Team staging HTTP", async () => {
    let observed: { input: string; init: RequestInit | undefined } | undefined;
    const client = createTeamRegistrationClient(TEAM_URL, (input, init) => {
      observed = { input, init };
      return Promise.resolve(Response.json({ data: { status: "PENDING" } }, { status: 202 }));
    });

    await expect(client.submit(submission)).resolves.toEqual({ status: "PENDING" });
    expect(observed?.input).toBe(`${TEAM_URL}/api/staff-registration`);
    expect(observed?.init?.method).toBe("POST");
    expect(observed?.init?.body).toBeInstanceOf(FormData);

    const form = observed?.init?.body as FormData;
    expect(form.getAll("selectedCenterId")).toEqual([submission.selectedCenterId]);
    expect(form.get("legalName")).toBe(submission.displayLabel);
    expect(form.get("confirmAccuracy")).toBe("yes");
    const front = form.get("governmentIdFront");
    const back = form.get("governmentIdBack");
    expect(front).toBeInstanceOf(Blob);
    expect(back).toBeInstanceOf(Blob);
    expect([...new Uint8Array(await (front as Blob).arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect([...new Uint8Array(await (back as Blob).arrayBuffer())]).toEqual([5, 6, 7, 8]);
  });

  it("rejects missing or noncanonical Center before calling transport",async()=>{
    let requests=0;
    const client=createTeamRegistrationClient(TEAM_URL,()=>{requests++;return Promise.resolve(Response.json({data:{status:"PENDING"}},{status:202}))});
    const missing:StaffRegistrationSubmissionInput={...submission};
    delete missing.selectedCenterId;
    await expect(client.submit(missing)).rejects.toThrow("TEAM_REGISTRATION_CENTER_REQUIRED");
    await expect(client.submit({...submission,selectedCenterId:"GLOBAL"})).rejects.toThrow("TEAM_REGISTRATION_CENTER_REQUIRED");
    expect(requests).toBe(0);
  });

  it("fails closed on a non-canonical Team staging origin", () => {
    expect(() => requireTeamStagingUrl("https://example.invalid")).toThrow("TEAM_STAGING_URL_INVALID");
  });

  it("binds every onboarding staging workflow to the canonical Team origin", async () => {
    for (const name of ["open-studio-core-staging-deploy.yml", "workforce-onboarding-staging-verify.yml"]) {
      const raw = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
      expect(raw).toContain(`TEAM_STAGING_URL: ${TEAM_URL}`);
    }
  });

  it("removes the local remote STAFF_REGISTRATION proxy binding", async () => {
    const raw = await readFile(new URL("./wrangler.workforce-onboarding-staging.jsonc", import.meta.url), "utf8");
    const config = JSON.parse(raw) as { services?: Array<{ binding?: string }> };
    expect(config.services?.some((service) => service.binding === "STAFF_REGISTRATION")).toBe(false);
  });
});
