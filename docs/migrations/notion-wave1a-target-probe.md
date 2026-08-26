# Notion Wave 1A target probe

The production target snapshot is a Founder-triggered, SELECT-only preflight for Wave 1A. It resolves the existing canonical Path UUIDs and aggregate target counts before any import plan can become releasable.

## Trigger

Create an issue with the exact title:

```text
[GPT] Notion Wave1A target snapshot
```

Only issues created by `vmtct` trigger the operator.

## Credential boundary

The workflow uses the dedicated GitHub Actions secret:

```text
CLOUDFLARE_D1_READ_TOKEN
```

That token must be scoped to the PINO Cloudflare account and grant **D1 Read** only. Do not reuse the Core Worker deploy token and do not grant D1 Write for this probe.

The operator calls Cloudflare's D1 database query endpoint directly against production database ID `2f26900d-ffa0-40aa-9d4e-01b72eb4bd71` (`pino-core-prod`). It does not use Wrangler for the remote query, so the credential contract is exactly the D1 query API permission boundary.

## Read boundary

The workflow permits SELECT statements only and blocks mutation/DDL keywords before transport. It reads:

- presence of required canonical identity/commercial tables;
- canonical UUID/display/status for `little-piner`, `artchitect`, and `pianohouse`;
- aggregate row counts for students, parents, subscriptions, and Service Unit movements;
- aggregate existing Notion mapping count within source scope `pino-crm-wave1a-2026-08-25`.

It does not read learner contact details, the guardian graph, or other row-level PII.

## Fail closed

Missing credential, HTTP/API failure, incomplete target schema, or missing canonical Paths causes `FAIL_SAFE` and no production data mutation. A successful target snapshot is evidence for later reconciliation only; it does not authorize import/cutover writes.
