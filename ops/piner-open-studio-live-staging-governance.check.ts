import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../.github/workflows/piner-open-studio-live-staging-e2e.yml", import.meta.url),
  "utf8",
);
const fixture = readFileSync(
  new URL("../ops/piner-open-studio-live-staging-fixture.ts", import.meta.url),
  "utf8",
);
const authority = readFileSync(
  new URL("../scripts/assert-piner-open-studio-live-staging-authority.sh", import.meta.url),
  "utf8",
);

describe("Piner Open Studio live staging governance", () => {
  it("requires one-shot issue authority and exact current composition", () => {
    expect(workflow).toContain("[GPT] Piner Open Studio live staging E2E");
    expect(workflow).toContain("github.event.issue.user.login == 'vmtct'");
    expect(workflow).toContain('GITHUB_RUN_ATTEMPT" = "1');
    expect(workflow).toContain("Requested CORE_SHA is not current Core main.");
    expect(workflow).toContain("Requested WEB_SHA is not current Web main.");
    expect(workflow).toContain("Newest exact-main Core CI is not terminal success.");
    expect(workflow).toContain("Newest exact-main Web CI is not terminal success.");
  });
  it("binds exact fresh staging receipts before any fixture write", () => {
    expect(workflow).toContain(".github/workflows/open-studio-core-staging-deploy.yml");
    expect(workflow).toContain(".github/workflows/web-staging-deploy.yml");
    expect(workflow).toContain("open-studio-core-staging-deploy.yml/runs?event=issues&status=success");
    expect(workflow).toContain("web-staging-deploy.yml/runs?event=issues&status=success");
    expect(workflow).toContain("assert-piner-open-studio-live-staging-authority.sh");
    expect(workflow).toContain("Live Web staging does not serve exact WEB_SHA.");
    expect(workflow).toContain("core_deployment_id=$core_deployment_id");
    expect(workflow).toContain("core_version_id=$core_version_id");
    expect(workflow).toContain("core_marker=$core_marker");
    expect(authority).toContain("Core staging deploy receipt was superseded");
    expect(authority).toContain("Web staging deploy receipt was superseded");
    expect(authority).toContain("build-info.json");
    expect(authority).toContain("CORE_STAGING_DEPLOYMENT_ID");
    expect(authority).toContain("CORE_STAGING_VERSION_ID");
    expect(authority).toContain("PINO_STAGING_RUNTIME_EVIDENCE");
  });

  it("uses Workers-capable remote-binding authority while keeping PIN material runner-local", () => {
    const materialize = workflow.slice(
      workflow.indexOf("- name: Materialize governed Parent-PIN staging fixture"),
      workflow.indexOf("- name: Checkout exact Web source"),
    );
    expect(materialize).toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(materialize).not.toContain("CLOUDFLARE_D1_STAGING_WRITE_TOKEN");
    expect(fixture).toContain("remoteBindings: true");
    expect(workflow).toContain("PINER_STAGING_AUTH_FILE");
    expect(workflow).toContain('chmod 600 "$PINER_STAGING_AUTH_FILE"');
    expect(workflow).toContain("repository: vmtct/pino-web");
    expect(workflow).toContain("steps.gate.outputs.web_sha");
    expect(workflow).toContain("e2e/piner-open-studio-staging-live.spec.ts");
    expect(workflow).toContain("GJ-PINER-OPEN-STUDIO-01");
    expect(workflow).toContain('rm -f "$RUNNER_TEMP/piner-staging-auth.json"');
  });

  it("uses governed synthetic Parent-PIN authority", () => {
    expect(fixture).toContain("remoteBindings: true");
    expect(fixture).toContain('"identity.parent_pin.manage"');
    expect(fixture).toContain("pin/issue-initial");
    expect(fixture).toContain("mode: 0o600");
    expect(fixture).toContain("Synthetic staging-only Parent PIN authority");
  });
});
