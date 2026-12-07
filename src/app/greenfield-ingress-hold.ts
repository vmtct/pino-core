// PAP-1017 Production Preflight: version-specific ingress HOLD for the clean
// cutover candidate. No public/RPC request can reopen this immutable version.
import { WorkerEntrypoint } from "cloudflare:workers";

export const GREENFIELD_MEMBER_MEDIA_IDENTITY = "pino-member-media-cutover-pap1017";
export const GREENFIELD_INGRESS_HOLD_CODE = "PINO_GREENFIELD_INGRESS_HOLD";
type IngressEnv = { APP_ENV: string; MEMBER_MEDIA_BUCKET_IDENTITY?: string; PINO_GREENFIELD_INGRESS_MODE?: string };

export function greenfieldIngressHeld(env: IngressEnv): boolean {
  const candidate = env.MEMBER_MEDIA_BUCKET_IDENTITY === GREENFIELD_MEMBER_MEDIA_IDENTITY;
  const mode = env.PINO_GREENFIELD_INGRESS_MODE;
  if (!candidate && mode === undefined) return false; // existing environments
  // Missing, unknown, misplaced or HOLD mode fails closed. A separate exact
  // version with OPEN must be authorized and promoted by the reopening gate.
  return !candidate || env.APP_ENV !== "production" || mode !== "OPEN";
}

export function greenfieldIngressHoldResponse(): Response {
  return Response.json({ error: { code: GREENFIELD_INGRESS_HOLD_CODE } }, {
    status: 503,
    headers: { "cache-control": "no-store", "retry-after": "60" },
  });
}

// Every named production WorkerEntrypoint inherits this guard. Throw before
// method dispatch (including fetch, read RPCs, writes and callbacks).
export abstract class GreenfieldGuardedEntrypoint extends WorkerEntrypoint<Env> {
  constructor(ctx: ExecutionContext, env: Env) {
    super(ctx, env);
    if (greenfieldIngressHeld(env)) throw new Error(GREENFIELD_INGRESS_HOLD_CODE);
  }
}
