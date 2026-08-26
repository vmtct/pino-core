import { describe, expect, it } from "vitest";

interface ProbeDiagnostic {
  status: "FAIL";
  phase: "probe_import";
  name: string;
  message: string;
  code: string | null;
}

describe("Workforce onboarding staging private RPC probe", () => {
  it("completes all governed staging assertions", async () => {
    try {
      await import("./workforce-onboarding-staging-probe");
    } catch (error) {
      const diagnostic: ProbeDiagnostic = {
        status: "FAIL",
        phase: "probe_import",
        name: error instanceof Error ? error.name : "UnknownError",
        message: safeDiagnosticText(error instanceof Error ? error.message : String(error)),
        code: diagnosticCode(error),
      };
      console.error(JSON.stringify(diagnostic));
      await postDiagnosticToIssue(diagnostic);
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

async function postDiagnosticToIssue(diagnostic: ProbeDiagnostic): Promise<void> {
  const token = process.env.GH_TOKEN?.trim();
  const repository = process.env.GITHUB_REPOSITORY?.trim() ?? "";
  const issueNumber = process.env.ISSUE_NUMBER?.trim() ?? "";
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || !/^[1-9]\d*$/.test(issueNumber)) return;

  try {
    const response = await fetch(`https://api.github.com/repos/${repository}/issues/${issueNumber}/comments`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        body: `WORKFORCE_ONBOARDING_STAGING_DIAGNOSTIC: ${JSON.stringify(diagnostic)}`,
      }),
    });
    if (!response.ok) {
      console.error(JSON.stringify({
        status: "DIAGNOSTIC_POST_FAILED",
        phase: "probe_import",
        httpStatus: response.status,
      }));
    }
  } catch {
    console.error(JSON.stringify({
      status: "DIAGNOSTIC_POST_FAILED",
      phase: "probe_import",
      httpStatus: null,
    }));
  }
}
