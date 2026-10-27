import type { AccessService } from "../../access-control/application/access-service";
import { StaffCenterAssignmentReader } from "../../access-control/application/staff-center-assignment";
import { PinoriaTvPresentationService } from "../../pinoria/application/pinoria-tv-presentation-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { WorkforceTimekeepingManagerReadService } from "./timekeeping-manager-read-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

const PAGE_SIZE = 50;

function requiredDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid workDate", category: "validation", httpStatus: 400 });
  }
  return value;
}

export class FounderCenterOperationalReadService {
  constructor(private readonly db: D1Database, private readonly access: AccessService) {}

  async timekeeping(principal: AccessPrincipal, centerId: CenterId, workDate: string) {
    const date = requiredDate(workDate);
    const result = await new WorkforceTimekeepingManagerReadService(this.db, this.access).list(principal, {
      centerId, workDate: date, limit: PAGE_SIZE,
    });
    return {
      centerId, workDate: date, summary: result.summary, hasNext: result.nextCursor !== null,
      sessions: result.data.map(item => ({
        id: item.id, staffLabel: item.staff.displayLabel, workDate: item.workDate,
        status: item.status, checkInAt: item.effective.checkInAt,
        checkOutAt: item.effective.checkOutAt, durationSeconds: item.effective.durationSeconds,
      })),
    };
  }

  async duty(principal: AccessPrincipal, centerId: CenterId, workDate: string) {
    const date = requiredDate(workDate);
    await this.access.authorize(principal, "workforce.duty_exception.view", { centerId });
    const rows = await this.db.prepare(`SELECT i.id, i.definition_ref, i.work_date, s.display_label staff_label
      FROM workforce_staff_duty_instances i
      JOIN workforce_staff_members s ON s.id=i.staff_member_id
      WHERE i.center_id=? AND i.work_date=?
      ORDER BY i.created_at DESC,i.id DESC LIMIT 51`)
      .bind(centerId, date).all<{ id: string; definition_ref: string; work_date: string; staff_label: string }>();
    return {
      centerId, workDate: date, truncated: rows.results.length > PAGE_SIZE,
      instances: rows.results.slice(0, PAGE_SIZE).map(item => ({
        id: item.id, definitionRef: item.definition_ref, staffLabel: item.staff_label, workDate: item.work_date,
      })),
    };
  }

  async training(principal: AccessPrincipal, centerId: CenterId) {
    await this.access.authorizeSurface(principal, "BO", { centerId });
    await this.access.authorize(principal, "workforce.training.view", { centerId });
    const membership = await new StaffCenterAssignmentReader(this.db).listStaffIdsBounded(centerId, new Date().toISOString(), 100);
    type TrainingRow = {id:string;staff_label:string;module_title:string;status:string;assigned_at:string;completed_at:string|null};
    const assignments = membership.ids.length
      ? await this.db.prepare(`SELECT a.id, s.display_label staff_label, v.title module_title,
          a.status, a.assigned_at, a.completed_at
          FROM workforce_training_assignments a
          JOIN workforce_staff_members s ON s.id=a.staff_member_id
          JOIN workforce_training_module_versions v ON v.id=a.module_version_id
          WHERE a.staff_member_id IN (${membership.ids.map(() => "?").join(",")})
          ORDER BY a.updated_at DESC,a.id DESC LIMIT 51`)
        .bind(...membership.ids).all<TrainingRow>()
      : {results: [] as TrainingRow[]};    const catalog = await this.db.prepare(`SELECT m.module_key, v.title, v.track
       FROM workforce_training_modules m
       JOIN workforce_training_module_versions v ON v.module_id=m.id
       WHERE m.status='PUBLISHED' AND v.status='PUBLISHED'
       ORDER BY v.published_at DESC,v.id DESC LIMIT 51`)
      .all<{ module_key: string; title: string; track: string | null }>();
    return {
      centerId, scope: "ACTIVE_CENTER_ROLE_ASSIGNMENT", memberScopeTruncated: membership.truncated,
      assignments: assignments.results.slice(0, PAGE_SIZE).map(a => ({
        id: a.id, staffLabel: a.staff_label, moduleTitle: a.module_title,
        status: a.status, assignedAt: a.assigned_at, completedAt: a.completed_at,
      })),
      assignmentsTruncated: assignments.results.length > PAGE_SIZE,
      catalog: catalog.results.slice(0, PAGE_SIZE).map(m => ({
        moduleKey: m.module_key, title: m.title, track: m.track,
      })),
      catalogTruncated: catalog.results.length > PAGE_SIZE,
    };
  }

  async station(principal: AccessPrincipal, centerId: CenterId) {
    await this.access.authorize(principal, "pinoria.presentation.view", { centerId });
    const result = await this.db.prepare(`SELECT d.id,d.display_name,d.status,d.last_seen_at
       FROM display_devices d WHERE d.center_id=?
       ORDER BY d.display_name,d.id LIMIT 51`)
      .bind(centerId).all<{ id: string; display_name: string; status: string; last_seen_at: string | null }>();
    // Never expose TV event payloads, command tokens or any queue mutation surface.
    const tv = await new PinoriaTvPresentationService(this.db).inspect(centerId);
    return {
      centerId,
      tv: {
        active: tv.current ? { id: tv.current.id, kind: tv.current.kind, claimedAt: tv.current.claimedAt } : null,
        queued: tv.queued.map(item => ({kind: item.kind})),
        hasMore: tv.hasMore, revision: tv.revision,
      },
      devices: result.results.slice(0, PAGE_SIZE).map(d => ({
        id: d.id, displayName: d.display_name, status: d.status, lastSeenAt: d.last_seen_at,
      })),
      truncated: result.results.length > PAGE_SIZE,
    };
  }
}
