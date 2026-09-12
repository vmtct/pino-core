import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const root = new URL("../", import.meta.url);
const at = (path: string) => new URL(path, root);

describe("H6 release governance remediation", () => {
  it("quotes expression run-name scalars so # cannot truncate GitHub expressions", () => {
    for (const name of readdirSync(at(".github/workflows/")).filter((v) => v.endsWith(".yml"))) {
      expect(readFileSync(at(`.github/workflows/${name}`), "utf8")).not.toMatch(/^run-name:\s+\$\{\{/m);
    }
  });
  it("binds recovery ownership to run attempt", () => {
    const helper=readFileSync(at("scripts/assert-no-unresolved-recovery.sh"),"utf8");
    expect(helper).toMatch(/run_attempt/); expect(helper).toMatch(/Workflow attempt:/);
  });
  it("revalidates trusted Web and evaluator serving identity downstream", () => {
    const flow=readFileSync(at(".github/workflows/pre-ga-production-local-auth-verification.yml"),"utf8");
    expect(flow).toMatch(/pino-web-trusted-/); expect(flow).toMatch(/assert-team-evaluator-authority\.sh/);
  });
});
