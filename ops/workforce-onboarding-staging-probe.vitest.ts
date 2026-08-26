import { describe, expect, it } from "vitest";

describe("Workforce onboarding staging private RPC probe", () => {
  it("completes all governed staging assertions", async () => {
    try {
      await import("./workforce-onboarding-staging-probe");
    } catch (error) {
      console.error(JSON.stringify({
        status: "FAIL",
        phase: "probe_import",
        name: error instanceof Error ? error.name : "UnknownError",
        message: safeDiagnosticText(error instanceof Error ? error.message : String(error)),
        code: diagnosticCode(error),
      }));
      throw error;
    }

    expect(true).toBe(true);
  });
});

function diagnosticCode(error: unknown): string | null {
  if (error === null || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number" ? String(code) : null;
}

function safeDiagnosticText(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[REDACTED]")
    .slice(0, 500);
}
