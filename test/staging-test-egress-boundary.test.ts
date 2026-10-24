import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createParentOtpDeliveryAdapter } from "../src/integrations/parent-otp/parent-otp-provider-composition";
import { ZaloTemplateOtpDeliveryAdapter } from "../src/integrations/zalo-oa/zalo-template-otp-delivery-adapter";
import type { ParentOtpDelivery } from "../src/modules/identity/domain/parent-auth";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import {
  createIsolatedStagingTestBoundary,
  type IsolatedStagingTestAdmission,
} from "./support/staging-test-egress-boundary";

const SHARED_SOURCE = "0ae3714005ff2a6db1511437c99b1dfe11e053f0";
const ADMISSION: IsolatedStagingTestAdmission = {
  environment: "staging",
  target: "disposable-test",
  worker: "local-vitest",
  database: "memory-only",
  sourceSha: SHARED_SOURCE,
  bindings: [],
};
const delivery: ParentOtpDelivery = {
  identifierType: "PHONE",
  destination: "+84912345678",
  otpCode: "123456",
  challengeId: parseCanonicalId("01a033df-96c6-7000-8000-000000000001"),
  expiresAt: "2026-10-24T15:00:00.000Z",
};

describe("PAP-973 injected disposable staging egress boundary", () => {
  it("exercises actual SpeedSMS Parent OTP composition with no physical network dispatch", async () => {
    const boundary = createIsolatedStagingTestBoundary(ADMISSION);
    const port = createParentOtpDeliveryAdapter({
      db: {} as D1Database,
      context: createRequestContext("staging"),
      config: { provider: "speedsms", speedSmsAccessToken: "synthetic-nonsecret-token" },
      fetcher: boundary.fetcher,
    });
    const consoleWarning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(port.deliver(delivery)).rejects.toMatchObject({code:"SEND_FAILED"});
    } finally { consoleWarning.mockRestore(); }
    const receipt = boundary.receipt();
    expect(receipt.channels).toEqual({HTTP:1,EMAIL:0,PAYMENT:0});
    expect(receipt.externalNetworkDispatches).toBe(0);
    expect(receipt.writeTestAuthorized).toBe(false);
    expect(boundary.blockedAttempts).toEqual([{channel:"HTTP",destinationClass:"external"}]);
    expect(JSON.stringify(receipt)).not.toContain(delivery.otpCode);
    expect(JSON.stringify(receipt)).not.toContain(delivery.destination);
  });

  it("exercises actual Zalo template OTP adapter through injected denied fetcher", async () => {
    const boundary = createIsolatedStagingTestBoundary(ADMISSION);
    const authority = {
      getValidZaloOaAccessToken: () => Promise.resolve("synthetic-zalo-token-1234"),
      refreshAfterProviderTokenRejection: () => Promise.reject(new Error("MUST_NOT_REFRESH")),
    };
    const port = new ZaloTemplateOtpDeliveryAdapter(
      authority, createRequestContext("staging"), {templateId:"627390"},
      boundary.fetcher, () => new Date("2026-10-24T12:00:00Z"), () => "pap973trackingtoken",
    );
    await expect(port.deliver(delivery)).rejects.toMatchObject({code:"SEND_FAILED"});
    expect(boundary.receipt().channels).toEqual({HTTP:1,EMAIL:0,PAYMENT:0});
    expect(boundary.receipt().externalNetworkDispatches).toBe(0);
  });

  it("rejects email and payment ports with zero true external sends", async () => {
    const boundary = createIsolatedStagingTestBoundary(ADMISSION);
    await expect(boundary.emailSender.send({to:"fake@example.invalid",body:"synthetic"}))
      .rejects.toThrow("PAP973_OUTBOUND_BLOCKED");
    await expect(boundary.paymentSender.charge({syntheticOnly:true}))
      .rejects.toThrow("PAP973_OUTBOUND_BLOCKED");
    const r = boundary.receipt();
    expect(r.channels).toEqual({HTTP:0,EMAIL:1,PAYMENT:1});
    expect(r.realEmailDispatches).toBe(0);
    expect(r.realPaymentDispatches).toBe(0);
    expect(r.runtimeScope).toBe("INJECTED_TEST_PORTS_ONLY");
    expect(r.sharedStagingProvenSafe).toBe(false);
  });

  it("fails closed on credentials, sender/service/D1 bindings or wrong environment", () => {
    const invalid = [
      {...ADMISSION,environment:"production"},
      {...ADMISSION,target:"shared-staging"},
      {...ADMISSION,worker:"pino-core-staging"},
      {...ADMISSION,database:"pino-core-staging"},
      {...ADMISSION,sourceSha:"main"},
      {...ADMISSION,bindings:[{name:"PINO_STAFF_PASSWORD_EMAIL",type:"send_email"}]},
      {...ADMISSION,bindings:[{name:"SPEEDSMS_ACCESS_TOKEN",type:"secret_text"}]},
      {...ADMISSION,bindings:[{name:"PINO_CORE",type:"service"}]},
      {...ADMISSION,bindings:[{name:"DB",type:"d1"}]},
      {...ADMISSION,bindings:[{name:"MEDIA",type:"r2_bucket"}]},
    ];
    for (const input of invalid) {
      expect(() => createIsolatedStagingTestBoundary(input as IsolatedStagingTestAdmission))
        .toThrow("PAP973_TEST_OUTBOUND_ADMISSION_REJECTED");
    }
  });

  it("has no apparent bearer, destination, body, or OTP in multi-channel receipt", async () => {
    const boundary = createIsolatedStagingTestBoundary(ADMISSION);
    await expect(boundary.fetcher(new URL("https://api.speedsms.vn/send"),{
      method:"POST",headers:{Authorization:"secret-value"},body:"123456",
    })).rejects.toThrow("PAP973_OUTBOUND_BLOCKED");
    await expect(boundary.emailSender.send({to:"private@example.invalid",token:"secret-value"}))
      .rejects.toThrow("PAP973_OUTBOUND_BLOCKED");
    const report = JSON.stringify(boundary.receipt());
    for(const secret of ["secret-value","123456","private@example.invalid","api.speedsms.vn"])
      expect(report).not.toContain(secret);
  });
});
