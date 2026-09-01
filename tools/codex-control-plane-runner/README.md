# RETIRED — Codex Control Plane Runner

This executor is intentionally retired. The independent PRE-MAIN protocol is provider-neutral; this directory is only historical Codex-adapter tooling.

Current Codex adapter usage in PINO delivery is restricted to the canonical independent PRE-MAIN audit runner:

```text
npm run audit:pre-main -- --feature <Feature-Code> --project <Project-Code> --worktree <path>
```

Do not use Codex for implementation, fixing, planning, Control Tower dispatch, release execution, or production work. The active GPT development session remains the builder; Codex is reserved as a fresh read-only reviewer. When Codex quota is exhausted, use the manual independent-audit handoff defined in `docs/independent-pre-main-audit.md`.

The uninstall script remains only to remove historical local startup state. Existing state/logs may be preserved for forensic history.
