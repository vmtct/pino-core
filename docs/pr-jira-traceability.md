# PR identity — PAP-776

New Core PRs created on or after 2026-10-19 00:00 UTC identify their Jira item through `Jira-Key: PAP-123` in the PR body, or a PAP key in the PR title/branch. Earlier PRs remain grandfathered to avoid invalidating work already in flight.

The PR validator checks a key's syntax, not Jira permission or task status. The current Jira issue, directives, git, exact-head CI and merge safety checks remain authoritative. No additional feature or project registry entry is required for PR identity.

Historical feature and project registries remain in this repository for other current tooling. PAP-776 removes only their old PR validation consumer; a separate audit is required before any full registry retirement. Green CI never grants staging or production authority.
