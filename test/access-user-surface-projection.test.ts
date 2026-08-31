import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "projection-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "cloudflare_access", externalSubject: "projection-founder", email: bootstrap.normalizedEmail };
});

describe("Access user surface projection", () => {
  it("projects role status and canonical TOS applicability for perimeter reconciliation", async () => {
    const userId = createCanonicalId<"access_user">(); const at = new Date().toISOString();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
    const boRole = await access.createRole(createRequestContext("development"), founder, { roleKey: `bo-${userId.slice(-8)}`, displayName: "BO only", permissionKeys: ["team.bo.access"] });
    const tosRole = await access.createRole(createRequestContext("development"), founder, { roleKey: `tos-${userId.slice(-8)}`, displayName: "TOS role", permissionKeys: ["session.roster.view"] });
    await access.assignRole(createRequestContext("development"), founder, { userId, roleId: boRole, scopeType: "GLOBAL", scopeId: null });
    await access.assignRole(createRequestContext("development"), founder, { userId, roleId: tosRole, scopeType: "GLOBAL", scopeId: null });
    const users = await access.listUsers(founder, {});
    const target = (users as Array<{ id: string; assignments: Array<Record<string, unknown>> }>).find((item) => item.id === userId);
    expect(target).toBeTruthy();
    const byRole = new Map(target!.assignments.map((item) => [item.roleId, item]));
    expect(byRole.get(boRole)).toMatchObject({ roleStatus: "active", tosApplicable: false, roleType: "custom" });
    expect(byRole.get(tosRole)).toMatchObject({ roleStatus: "active", tosApplicable: true, roleType: "custom" });
    await access.archiveRole(createRequestContext("development"), founder, tosRole);
    const refreshed = await access.listUsers(founder, {});
    const archivedTarget = (refreshed as Array<{ id: string; assignments: Array<Record<string, unknown>> }>).find((item) => item.id === userId)!;
    expect(archivedTarget.assignments.find((item) => item.roleId === tosRole)).toMatchObject({ roleStatus: "archived", tosApplicable: true });
  });
});
