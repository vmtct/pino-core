import type { CleanCutoverCenterPlan } from "./greenfield-initial-center-bootstrap-plan";

function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}

export interface PrivateCenterWindow {
  readonly instanceId: string;
  readonly plan: CleanCutoverCenterPlan;
  readonly migrationDigest: string;
  readonly migrations: readonly string[];
  readonly publicKey: JsonWebKey;
}

// Only the immutable deployment window, not instance parameters or events,
// identifies the release plan, target, migration set, or verifier key.
export function parsePrivateCenterWindow(raw: string): PrivateCenterWindow {
  need(typeof raw === "string" && raw.length > 0 && raw.length <= 32768, "PRIVATE_CENTER_WINDOW_MISSING");
  const pin = JSON.parse(raw) as PrivateCenterWindow;
  need(pin && typeof pin === "object" && pin.plan && typeof pin.plan === "object" &&
    typeof pin.instanceId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(pin.instanceId) &&
    typeof pin.migrationDigest === "string" && /^[a-f0-9]{64}$/.test(pin.migrationDigest) &&
    Array.isArray(pin.migrations) && pin.migrations.length > 0 &&
    pin.migrations.every(n => typeof n === "string" && /^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n)) &&
    new Set(pin.migrations).size === pin.migrations.length &&
    pin.publicKey?.kty === "EC" && pin.publicKey.crv === "P-256" &&
    typeof pin.publicKey.x === "string" && typeof pin.publicKey.y === "string" &&
    pin.publicKey.d === undefined, "PRIVATE_CENTER_WINDOW_DRIFT");
  return Object.freeze({
    ...pin, plan: Object.freeze({ ...pin.plan }),
    migrations: Object.freeze(pin.migrations.map((name: unknown) => { need(typeof name === "string", "PRIVATE_CENTER_MIGRATION_SHAPE"); return name; })),
    publicKey: Object.freeze({ ...pin.publicKey }),
  });
}
