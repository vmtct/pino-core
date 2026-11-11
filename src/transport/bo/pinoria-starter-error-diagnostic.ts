/** PAP-1591 / Epic PAP-1097 PNR-WARD: internal-only Staging Starter failure fingerprint.
 * Never send this diagnostic in a BO API response or enable it on Production.
 * Keep request identifiers for correlation, redact known secret and actor tokens.
 */
export function stagingStarterDiagnostic(
  env: string | undefined, path: string, requestId: string, error: unknown,
): { requestId: string; name: string; detail: string } | null {
  if (env !== "staging" || !/^pinoria\/selfs\/[0-9a-f-]{36}\/set\/starter$/i.test(path)) return null;
  const name = error instanceof Error ? error.name : typeof error;
  const text = error instanceof Error ? error.message : typeof error;
  const detail = text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/(authorization|cookie|bearer|token|password|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=<redacted>")
    .slice(0, 240);
  return { requestId, name: String(name).slice(0, 80), detail };
}
