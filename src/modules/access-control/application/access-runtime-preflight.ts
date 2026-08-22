import type { RequestContext } from "../../../app/request-context";
import { ensurePermissionRegistry } from "./permission-registry-sync";

export async function preflightAccessRuntime(db: D1Database, context: RequestContext): Promise<void> {
  await ensurePermissionRegistry(db, context);
}
