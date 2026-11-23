/**
 * PAP-2273 · Core migration verification and M3 handoff packet.
 *
 * Import only from legacy-only fixture suites that insert actor demographics.
 * This renames the actor tables in the current test DB and installs test-only
 * compatibility views/triggers. Do not import from migration rehearsals,
 * canonical actor-write/CAS/audit suites, or tests for unlinked/cross-Center
 * actor behavior.
 */
import { env } from "cloudflare:test";
import { installPersonActorFixtureViews } from "./person-actor-fixture-views";

await installPersonActorFixtureViews(env.DB);
