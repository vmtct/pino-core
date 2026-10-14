import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

it("keeps closed-window Staff availability draft transport successful and idempotent", async () => {
  const db = env.DB;
  const context = createRequestContext("development");
  const bootstrap = await ensureFounderBootstrap(db, context, "availability-draft-transport-founder@pino.invalid");
  const access = new AccessService(db);
  const founder: AccessPrincipal = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };

  const centers = new CenterService(new D1CenterRepository(db));
  const centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(db), centers);
  const suffix = createCanonicalId().slice(-8);
  const term = await cycles.createTerm({
    centerId,
    code: `DRAFT-${suffix}`,
    displayName: "Availability Draft Transport",
    startDate: "2026-10-01",
    endDate: "2026-10-31",
  });
  const termWeekId = (await cycles.createTermWeek({
    termId: term.id,
    code: `W-${suffix}`,
    ordinal: 1,
    startDate: "2026-10-12",
    endDate: "2026-10-18",
    rhythmKey: "BUILD",
  })).id;

  const staffMemberId = createCanonicalId<"staff_member">();
  const userId = createCanonicalId<"access_user">();
  const activeTemplateId = createCanonicalId<"shift_template">();
  const inactiveTemplateId = createCanonicalId<"shift_template">();
  const foreignCenterId = createCanonicalId<"center">();
  const foreignTemplateId = createCanonicalId<"shift_template">();
  const at = "2026-10-01T00:00:00.000Z";
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(staffMemberId, "Availability Draft Staff", at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(userId, staffMemberId, at, at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`)
      .bind(foreignCenterId, `draft-foreign-${suffix}`, "Draft Foreign Center", at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Active','17:30','21:00','ACTIVE',?,?)`)
      .bind(activeTemplateId, centerId, `ACTIVE-${suffix}`, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Inactive','08:00','09:00','INACTIVE',?,?)`)
      .bind(inactiveTemplateId, centerId, `INACTIVE-${suffix}`, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Foreign','10:00','11:00','ACTIVE',?,?)`)
      .bind(foreignTemplateId, foreignCenterId, `FOREIGN-${suffix}`, at, at),
  ]);

  const roleId = await access.createRole(context, founder, {
    roleKey: `availability-draft-${suffix}`,
    displayName: "Availability draft self service",
    permissionKeys: ["workforce.availability.submit"],
  });
  await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  const principal: AccessPrincipal = {
    userId,
    staffMemberId,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email: `availability-draft-${suffix}@pino.invalid`,
  };

  const request = { method: "POST", path: "availability/draft", body: { termWeekId } };
  const first = await executeWorkforceAsPrincipal(env, request, principal);
  expect(first.status).toBe(201);
  expect(first.body).toMatchObject({
    data: {
      submission: { staffMemberId, termWeekId, status: "DRAFT" },
      templates: [{ id: activeTemplateId, centerId, status: "ACTIVE" }],
      window: { state: "LOCKED", reason: "REGISTRATION_CLOSED", availabilityRegistrationOpen: false },
    },
  });
  const firstSubmissionId = (first.body as { data: { submission: { id: string } } }).data.submission.id;

  const retry = await executeWorkforceAsPrincipal(env, request, principal);
  expect(retry.status).toBe(201);
  expect(retry.body).toMatchObject({
    data: {
      submission: { id: firstSubmissionId, staffMemberId, termWeekId, status: "DRAFT" },
      templates: [{ id: activeTemplateId, centerId, status: "ACTIVE" }],
      window: { state: "LOCKED", reason: "REGISTRATION_CLOSED", availabilityRegistrationOpen: false },
    },
  });

  const count = await db.prepare(`SELECT count(*) count FROM workforce_availability_submissions WHERE staff_member_id=? AND term_week_id=?`)
    .bind(staffMemberId, termWeekId).first<{ count: number }>();
  expect(count?.count).toBe(1);
});
