import type { RequestContext } from "../../../app/request-context";

// PINO_ACCESS_REGISTRY_V2_RUNTIME_MARKER: code owns semantics; request paths never reconcile D1 permission metadata.
/**
 * Access Registry Control Plane v2: request traffic never reconciles or mutates
 * the permission registry. Permission identity provisioning is a release concern.
 */
export function preflightAccessRuntime(db: D1Database, context: RequestContext): void {
  void db;
  void context;
}
