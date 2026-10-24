/**
 * PAP-973: test-harness-only outbound denial.
 * Must be injected into provider ports; NOT a global fetch interceptor, staging
 * Worker configuration, or proof that shared staging runtime is isolated.
 */
export type IsolatedStagingTestAdmission = {
  environment: "staging";
  target: "disposable-test";
  worker: "local-vitest";
  database: "memory-only";
  sourceSha: string;
  bindings: ReadonlyArray<{ name: string; type: string }>;
};

export type BlockedOutboundAttempt = {
  channel: "HTTP" | "EMAIL" | "PAYMENT";
  destinationClass: "external" | "invalid";
};

export type IsolatedStagingTestBoundary = {
  fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  emailSender: { send: (message: unknown) => Promise<void> };
  paymentSender: { charge: (payment: unknown) => Promise<void> };
  blockedAttempts: ReadonlyArray<BlockedOutboundAttempt>;
  receipt: () => {
    contract: "PAP973_ISOLATED_TEST_EGRESS_V1";
    blocked: number;
    channels: { HTTP: number; EMAIL: number; PAYMENT: number };
    externalNetworkDispatches: 0;
    realEmailDispatches: 0;
    realPaymentDispatches: 0;
    runtimeScope: "INJECTED_TEST_PORTS_ONLY";
    sharedStagingProvenSafe: false;
    writeTestAuthorized: false;
    productionMutation: false;
  };
};

const UNSAFE_BINDING = /(?:SPEEDSMS|ZALO|SEND_EMAIL|SMTP|MAILGUN|SENDGRID|TWILIO|PAYMENT|STRIPE|PRODUCTION)/i;

export function createIsolatedStagingTestBoundary(
  input: IsolatedStagingTestAdmission,
): IsolatedStagingTestBoundary {
  const bindingInventory: unknown = input?.bindings;
  if (!input ||
      input.environment !== "staging" ||
      input.target !== "disposable-test" ||
      input.worker !== "local-vitest" ||
      input.database !== "memory-only" ||
      !/^[0-9a-f]{40}$/i.test(input.sourceSha) ||
      !Array.isArray(bindingInventory) ||
      input.bindings.some((binding: { name: string; type: string }) =>
        !binding || typeof binding.name !== "string" ||
        typeof binding.type !== "string" ||
        UNSAFE_BINDING.test(binding.name) ||
        binding.type === "send_email" ||
        binding.type === "d1" ||
        binding.type === "r2_bucket" ||
        binding.type === "service" ||
        binding.type === "secret_text")) {
    throw new Error("PAP973_TEST_OUTBOUND_ADMISSION_REJECTED");
  }

  const attempts: BlockedOutboundAttempt[] = [];
  const block = (channel: BlockedOutboundAttempt["channel"],
    destinationClass: BlockedOutboundAttempt["destinationClass"]): Promise<never> => {
    attempts.push({ channel, destinationClass });
    return Promise.reject(new Error("PAP973_OUTBOUND_BLOCKED"));
  };
  return {
    fetcher(input) {
      // Never dispatch; do not inspect/log request headers, body, OTP, phone,
      // provider token, destination email, or personal identifiers.
      let destinationClass: "external" | "invalid" = "invalid";
      try {
        const url = input instanceof URL ? input :
          new URL(typeof input === "string" ? input : input.url);
        destinationClass = url.protocol === "https:" ? "external" : "invalid";
      } catch { /* malformed destination still denied */ }
      return block("HTTP", destinationClass);
    },
    emailSender: { send: () => block("EMAIL", "external") },
    paymentSender: { charge: () => block("PAYMENT", "external") },
    get blockedAttempts() { return [...attempts]; },
    receipt: () => ({
      contract: "PAP973_ISOLATED_TEST_EGRESS_V1" as const,
      blocked: attempts.length,
      channels: {
        HTTP: attempts.filter(x => x.channel === "HTTP").length,
        EMAIL: attempts.filter(x => x.channel === "EMAIL").length,
        PAYMENT: attempts.filter(x => x.channel === "PAYMENT").length,
      },
      externalNetworkDispatches: 0 as const,
      realEmailDispatches: 0 as const,
      realPaymentDispatches: 0 as const,
      runtimeScope: "INJECTED_TEST_PORTS_ONLY" as const,
      sharedStagingProvenSafe: false as const,
      writeTestAuthorized: false as const,
      productionMutation: false as const,
    }),
  };
}
