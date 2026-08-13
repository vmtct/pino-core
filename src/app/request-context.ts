import type { CanonicalId } from "../platform/ids/canonical-id";
import { createCanonicalId } from "../platform/ids/canonical-id";
import type { AppEnvironment } from "../platform/audit/audit-event";

export interface RequestContext {
  requestId: CanonicalId<"request">;
  environment: AppEnvironment;
}

export function createRequestContext(environment: string): RequestContext {
  if (!isEnvironment(environment)) throw new Error(`Unsupported APP_ENV: ${environment}`);
  return { requestId: createCanonicalId<"request">(), environment };
}

function isEnvironment(value: string): value is AppEnvironment {
  return value === "development" || value === "staging" || value === "production";
}

