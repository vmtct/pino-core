import { currentSubscriptionSql } from "./current-subscription-sql";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { SubscriptionUnitWriteMode } from "./subscription-service";

interface StudentRow {
  id: string; gender?: "MALE" | "FEMALE" | null; display_name: string; birth_year: number | null; birth_month: number | null;
  birth_day: number | null; birth_precision: string; status: string; version: number;
}
interface HouseRow { id: string; student_id: string; joined_at: string; }
interface SubscriptionRow {
  currently_active: number;
  id: string; student_profile_id: string; path_program_id: string; path_display_name: string;
  lifecycle: string; service_starts_on: string | null; contractual_starts_on: string | null; contractual_ends_on: string | null; product_plan_id: string | null; term_weeks: number | null; weekly_session_commitment: number;
  predecessor_subscription_id: string | null; transition_kind: string | null;
  commercial_reference: string | null; completed_at: string | null; version: number;
  historical_balance: number | null;
}
interface EnrollmentRow {
  id: string; subscription_id: string; running_class_id: string; operational_name: string;
  weekday_iso: number; schedule_starts_local: string | null; schedule_ends_local: string | null; created_at: string; updated_at: string;
  effective_from_local_date: string; effective_until_exclusive_local_date: string | null;
  planned_entry_local_time: string | null; planned_duration_minutes: number | null;
  predecessor_enrollment_id: string | null; transition_kind: string | null; version: number;
}
interface GuardianRow {
  relationship_id: string; relationship_type: string; parent_user_id: string;
  parent_display_name: string | null; parent_status: string;
}
interface ContactRow {
  parent_user_id: string; id: string; identifier_type: string; normalized_value: string;
  is_primary: number; verified_at: string | null; retired_at: string | null;
}

interface SubscriptionDirectoryRow {
  purchased_sessions:number|null;consumed_sessions:number;remaining_sessions:number|null;
  id:string;student_profile_id:string;student_display_name:string;path_program_id:string;path_display_name:string;
  lifecycle:string;service_starts_on:string|null;contractual_ends_on:string|null;weekly_session_commitment:number;
  term_weeks:number|null;commercial_reference:string|null;created_at:string;updated_at:string;version:number;
  product_plan_id:string|null;list_price_minor:number|null;item_discount_minor:number|null;bill_discount_minor:number|null;
  unit_balance:number|null;
}
export interface SubscriptionDirectoryItem {
  diaryUsage?:{purchasedSessions:number|null;consumedSessions:number;remainingSessions:number|null};
  id:CanonicalId<"subscription">;studentProfileId:CanonicalId<"student_profile">;studentDisplayName:string;
  pathProgramId:CanonicalId<"path_program">;pathDisplayName:string;lifecycle:string;
  serviceStartsOn:string|null;contractualEndsOn:string|null;weeklyCommitment:number;termWeeks:number|null;
  commercialReference:string|null;productPlanId:CanonicalId<"product_plan">|null;
  listPriceMinor:number|null;itemDiscountMinor:number;billDiscountMinor:number;finalAmountMinor:number|null;
  historicalBalance:number|null;effectiveAvailableUnits:number|null;createdAt:string;updatedAt:string;version:number;
}
export interface SubscriptionDirectoryPage {
  items:SubscriptionDirectoryItem[];limit:number;total:number;
  nextCursor:{createdAt:string;id:CanonicalId<"subscription">}|null;
}

export interface LearnerDirectoryItem {
  id: CanonicalId<"student_profile">; displayName: string; birthYear: number | null;
  birthPrecision: string; status: string; houseMember: boolean;
  activeSubscriptions: number; activePaths: Array<{ id: CanonicalId<"path_program">; displayName: string }>;
}

export interface LearnerLifecycleProjection {
  student: LearnerDirectoryItem & { birthMonth: number | null; birthDay: number | null; gender?: "MALE" | "FEMALE" | null; version: number };
  houseMembership: null | { id: CanonicalId<"house_membership">; joinedAt: string };
  guardians: Array<{ relationshipId: CanonicalId<"guardian_relationship">; relationshipType: string; parent: { id: CanonicalId<"parent_user">; displayName: string | null; status: string; contacts: Array<{ id: CanonicalId<"parent_contact_identifier">; type: string; value: string; primary: boolean; verifiedAt: string | null }> } }>;
  subscriptions: Array<{ subscription: ReturnType<typeof mapSubscription>; enrollments: ReturnType<typeof mapEnrollment>[] }>;
}
export interface RunningClassEnrollmentDirectoryItem {
  id: CanonicalId<"enrollment">;
  runningClassId: CanonicalId<"running_class">;
  subscriptionId: CanonicalId<"subscription">;
  studentProfileId: CanonicalId<"student_profile">;
  studentDisplayName: string;
  effectiveFromLocalDate: string;
  effectiveUntilExclusiveLocalDate: string | null;
}
export interface RunningClassEnrollmentDirectoryPage {
  items: RunningClassEnrollmentDirectoryItem[];
  limit: number;
  asOfLocalDate: string;
  nextCursor: { statusRank:number; effectiveFromLocalDate: string; id: CanonicalId<"enrollment">; asOfLocalDate:string } | null;
}
interface RunningClassEnrollmentDirectoryRow {
  id:string;running_class_id:string;subscription_id:string;student_profile_id:string;
  student_display_name:string;effective_from_local_date:string;effective_until_exclusive_local_date:string|null;status_rank:number;
}

export class LearnerLifecycleReadService {
  constructor(private readonly db: D1Database, private readonly unitWriteMode: SubscriptionUnitWriteMode = "LEGACY_COMPATIBILITY") {}

  // Operational projections never present a retired ledger as an entitlement.
  // Historical movements remain available through the separate audit summary.
  private unitBalanceSql(): string {
    return this.unitWriteMode === "RETIRED" ? "NULL" :
      "COALESCE((SELECT SUM(m.quantity_delta) FROM service_unit_movements m WHERE m.subscription_id=s.id),0)";
  }

  /** PAP-1039: bounded Class directory ordered by stable Center-local membership state. */
  async runningClassEnrollments(input: {
    runningClassId:CanonicalId<"running_class">; pathProgramId:CanonicalId<"path_program">;
    asOfLocalDate:string; limit?:number; beforeRank?:number; beforeFrom?:string; beforeId?:CanonicalId<"enrollment">;
  }):Promise<RunningClassEnrollmentDirectoryPage>{
    const limit=input.limit??50,rank=input.beforeRank??null,from=input.beforeFrom??null,enrollmentId=input.beforeId??null;
    const validDate=(v:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const day=new Date(v+"T12:00:00.000Z");return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===v;};
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Enrollment page limit must be 1–100",category:"validation",httpStatus:400});
    if(!validDate(input.asOfLocalDate)||((rank===null)!==(from===null))||((rank===null)!==(enrollmentId===null))||
        (rank!==null&&(!Number.isSafeInteger(rank)||rank<0||rank>2))||(from!==null&&!validDate(from)))
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Enrollment status cursor",category:"validation",httpStatus:400});
    const rows=(await this.db.prepare(`WITH ranked AS (
        SELECT e.id,e.running_class_id,e.subscription_id,s.student_profile_id,sp.display_name student_display_name,
          e.effective_from_local_date,e.effective_until_exclusive_local_date,
          CASE WHEN e.effective_from_local_date>? THEN 1
               WHEN e.effective_until_exclusive_local_date IS NOT NULL AND e.effective_until_exclusive_local_date<=? THEN 2
               ELSE 0 END status_rank
        FROM enrollments e JOIN subscriptions s ON s.id=e.subscription_id
          JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id
        WHERE e.running_class_id=? AND s.path_program_id=?
      )
      SELECT * FROM ranked
      WHERE (? IS NULL OR status_rank>? OR (status_rank=? AND
        (effective_from_local_date<? OR (effective_from_local_date=? AND id<?))))
      ORDER BY status_rank ASC,effective_from_local_date DESC,id DESC LIMIT ?`)
      .bind(input.asOfLocalDate,input.asOfLocalDate,input.runningClassId,input.pathProgramId,
        rank,rank,rank,from,from,enrollmentId,limit+1)
      .all<RunningClassEnrollmentDirectoryRow>()).results;
    const hasNext=rows.length>limit,selected=rows.slice(0,limit);
    const items=selected.map(row=>({
      id:parseCanonicalId<"enrollment">(row.id),
      runningClassId:parseCanonicalId<"running_class">(row.running_class_id),
      subscriptionId:parseCanonicalId<"subscription">(row.subscription_id),
      studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),
      studentDisplayName:row.student_display_name,
      effectiveFromLocalDate:row.effective_from_local_date,
      effectiveUntilExclusiveLocalDate:row.effective_until_exclusive_local_date,
    }));
    const last=hasNext?selected.at(-1):null;
    return {items,limit,asOfLocalDate:input.asOfLocalDate,nextCursor:last?{
      statusRank:last.status_rank,effectiveFromLocalDate:last.effective_from_local_date,
      id:parseCanonicalId<"enrollment">(last.id),asOfLocalDate:input.asOfLocalDate
    }:null};
  }

  async directory(input: { query?: string; limit?: number; beforeStudentId?: CanonicalId<"student_profile">; centerId?: CanonicalId<"center">; centerIds?: readonly CanonicalId<"center">[] } = {}): Promise<LearnerDirectoryItem[]> {
    const query = (input.query ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(input.limit ?? 100, 1), 200);
    const beforeStudentId = input.beforeStudentId ?? null;
    const centerIds = normalizeCenterIds(input.centerIds ?? (input.centerId ? [input.centerId] : null));
    const centerScope = learnerCenterScope("student_profiles.id",null,centerIds);
    const centerFilter = centerIds === null ? "" : " AND "+centerScope.sql;
    const rows = (await this.db.prepare(`SELECT id,display_name,birth_year,birth_month,birth_day,birth_precision,status,version
      FROM student_profile_identity_view AS student_profiles
      WHERE status='ACTIVE'${centerFilter}
        AND (?='' OR lower(display_name) LIKE '%'||?||'%')
        AND (? IS NULL OR id < ?)
      ORDER BY id DESC LIMIT ?`)
      .bind(...centerScope.bindings, query, query, beforeStudentId, beforeStudentId, limit).all<StudentRow>()).results;
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const houses = await this.houseMap(ids);
    const paths = await this.activePathMap(ids, centerIds);
    return rows.map((row) => this.directoryItem(row, houses.has(row.id), paths.get(row.id) ?? []));
  }

  /** PAP-1858 / SPEC-UNLOCK: authoritative Center-bound by-ID presentation truth.
   * Use the same source-backed Path and service-unit calculation as Directory;
   * never infer these fields from a cached FE row.
   */
  async centerSubscriptionDetailProjection(
    subscriptionId:CanonicalId<"subscription">,centerId:CanonicalId<"center">,
  ):Promise<{pathProgramId:CanonicalId<"path_program">;pathDisplayName:string;effectiveAvailableUnits:number|null}>{
    const row=await this.db.prepare(`SELECT s.path_program_id,p.display_name path_display_name,s.lifecycle,
      ${this.unitBalanceSql()} unit_balance
      FROM subscriptions s JOIN path_programs p ON p.id=s.path_program_id
      WHERE s.id=? AND s.center_id=?`)
      .bind(subscriptionId,centerId)
      .first<{path_program_id:string;path_display_name:string;lifecycle:string;unit_balance:number|null}>();
    if(!row)throw new DomainError({code:ErrorCode.NotFound,
      message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
    const balance=row.unit_balance===null?null:Number(row.unit_balance);
    if(!row.path_display_name.trim()||(balance!==null&&!Number.isSafeInteger(balance)))
      throw new Error("Invalid Center Subscription projection");
    return {pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),
      pathDisplayName:row.path_display_name,
      effectiveAvailableUnits:balance===null?null:row.lifecycle==="ACTIVE"?balance:0};
  }

  async subscriptionsDirectory(input:{
    query?:string;lifecycle?:string;pathProgramId?:CanonicalId<"path_program">;limit?:number;
    beforeCreatedAt?:string;beforeSubscriptionId?:CanonicalId<"subscription">;centerIds?:readonly CanonicalId<"center">[]|null;
    // PAP-1334: strict immutable subscription owner, distinct from legacy
    // student-affiliation/Enrollment Center projection used by old readers.
    owningCenterId?:CanonicalId<"center">;
  }={}):Promise<SubscriptionDirectoryPage>{
    const query=(input.query??"").trim().toLowerCase(),lifecycle=input.lifecycle??"",limit=Math.min(Math.max(input.limit??50,1),100),
      pathProgramId=input.pathProgramId??null,beforeCreatedAt=input.beforeCreatedAt??null,beforeSubscriptionId=input.beforeSubscriptionId??null;
    if((beforeCreatedAt===null)!==(beforeSubscriptionId===null))throw new DomainError({code:ErrorCode.InvalidInput,message:"Both subscription cursor fields are required",category:"validation",httpStatus:400});
    const filters=["(?='' OR lower(sp.display_name||' '||s.id||' '||p.display_name||' '||COALESCE(s.commercial_reference,'')) LIKE '%'||?||'%')",
      "(?='' OR s.lifecycle=?)","(? IS NULL OR s.path_program_id=?)"];
    const filterParams:(string|number|null)[]=[query,query,lifecycle,lifecycle,pathProgramId,pathProgramId];
    const centerIds=input.centerIds??null;
    const centerScope = learnerCenterScope("s.student_profile_id","s.id",centerIds);
    const centerClause=centerScope.sql;
    filters.push(centerClause);
    filterParams.push(...centerScope.bindings);
    // PAP-1334: AND persisted ownership, never infer that a legacy NULL
    // subscription is owned just because its Student is affiliated/placed.
    if(input.owningCenterId){
      filters.push("s.center_id=?");
      filterParams.push(input.owningCenterId);
    }
    const filterWhere=filters.join(" AND "),cursorClause="(? IS NULL OR s.created_at<? OR (s.created_at=? AND s.id<?))";
    const pageParams:(string|number|null)[]=[...filterParams,beforeCreatedAt,beforeCreatedAt,beforeCreatedAt,beforeSubscriptionId,limit+1];
    const [totalRow, rowsResult] = await Promise.all([
      this.db.prepare(`SELECT count(*) total FROM subscriptions s JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id JOIN path_programs p ON p.id=s.path_program_id WHERE ${filterWhere}`)
        .bind(...filterParams).first<{total:number}>(),
      this.db.prepare(`SELECT s.id,s.student_profile_id,sp.display_name student_display_name,s.path_program_id,p.display_name path_display_name,
        s.lifecycle,s.service_starts_on,s.contractual_ends_on,s.weekly_session_commitment,s.term_weeks,s.commercial_reference,
        ${input.owningCenterId?"usage.purchased_sessions,usage.consumed_sessions,usage.remaining_sessions,":""}
        s.product_plan_id,s.created_at,s.updated_at,s.version,
        COALESCE((SELECT bi.unit_price_minor FROM bill_items bi WHERE bi.subscription_id=s.id ORDER BY bi.created_at DESC LIMIT 1),
          (SELECT pp.list_price_minor FROM product_plans pp WHERE pp.id=s.product_plan_id)) list_price_minor,
        COALESCE((SELECT bi.discount_amount_minor FROM bill_items bi WHERE bi.subscription_id=s.id ORDER BY bi.created_at DESC LIMIT 1),0) item_discount_minor,
        COALESCE((SELECT b.bill_discount_minor FROM bill_items bi JOIN bills b ON b.id=bi.bill_id WHERE bi.subscription_id=s.id ORDER BY bi.created_at DESC LIMIT 1),0) bill_discount_minor,
        ${this.unitBalanceSql()} unit_balance
        FROM subscriptions s JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id JOIN path_programs p ON p.id=s.path_program_id
        ${input.owningCenterId?"JOIN subscription_diary_usage usage ON usage.id=s.id AND usage.center_id=s.center_id":""}
        WHERE ${filterWhere} AND ${cursorClause} ORDER BY s.created_at DESC,s.id DESC LIMIT ?`)
        .bind(...pageParams).all<SubscriptionDirectoryRow>(),
    ]);
    const rows = rowsResult.results;
    const hasMore=rows.length>limit,selected=rows.slice(0,limit);
    const items=selected.map(row=>{
      const list=row.list_price_minor===null?null:Number(row.list_price_minor),itemDiscount=Number(row.item_discount_minor??0),billDiscount=Number(row.bill_discount_minor??0),balance=row.unit_balance===null?null:Number(row.unit_balance);
      return{id:parseCanonicalId<"subscription">(row.id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),studentDisplayName:row.student_display_name,
        pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),pathDisplayName:row.path_display_name,lifecycle:row.lifecycle,
        serviceStartsOn:row.service_starts_on,contractualEndsOn:row.contractual_ends_on,weeklyCommitment:row.weekly_session_commitment,termWeeks:row.term_weeks,
        ...(input.owningCenterId?{diaryUsage:{purchasedSessions:row.purchased_sessions,consumedSessions:row.consumed_sessions,remainingSessions:row.remaining_sessions}}:{}),
        commercialReference:row.commercial_reference,productPlanId:row.product_plan_id?parseCanonicalId<"product_plan">(row.product_plan_id):null,
        listPriceMinor:list,itemDiscountMinor:itemDiscount,billDiscountMinor:billDiscount,finalAmountMinor:list===null?null:Math.max(0,list-itemDiscount-billDiscount),
        historicalBalance:balance,effectiveAvailableUnits:balance===null?null:row.lifecycle==="ACTIVE"?balance:0,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};
    });
    const last=hasMore?selected[selected.length-1]:undefined;
    return{items,limit,total:Number(totalRow?.total??0),nextCursor:last?{createdAt:last.created_at,id:parseCanonicalId<"subscription">(last.id)}:null};
  }

  async scheduleForPage(centerId: CanonicalId<"center">, items: SubscriptionDirectoryPage["items"]) {
    const scope = learnerCenterScope("student_profiles.id", null, [centerId]);
    const groups = new Map(items.map(item => [String(item.id), {
      studentId: item.studentProfileId, subscriptionId: item.id, enrollments: [] as ReturnType<typeof mapEnrollment>[],
    }]));
    // Keep each statement below the D1 binding limit. An authorized subscription
    // may have no classes here, but its student must still pass lifecycle scope.
    for (let offset = 0; offset < items.length; offset += 60) {
      const ids = items.slice(offset, offset + 60).map(item => item.id);
      const rows = await this.db.prepare(`SELECT owner.id owner_id, owner.student_profile_id learner_id, local.*
        FROM subscriptions owner JOIN student_profile_identity_view student_profiles ON student_profiles.id=owner.student_profile_id
        LEFT JOIN (
          SELECT e.id,e.subscription_id,e.running_class_id,rc.operational_name,e.effective_from_local_date,e.effective_until_exclusive_local_date,e.planned_entry_local_time,e.planned_duration_minutes,e.predecessor_enrollment_id,e.transition_kind,e.version,rc.weekday_iso,e.created_at,e.updated_at,
          CASE WHEN rc.delivery_topology='FLEXIBLE_STUDIO' THEN e.planned_entry_local_time ELSE rc.window_starts_local END schedule_starts_local,
          CASE WHEN rc.delivery_topology='FLEXIBLE_STUDIO' THEN strftime('%H:%M',e.planned_entry_local_time,'+'||e.planned_duration_minutes||' minutes') ELSE rc.window_ends_local END schedule_ends_local
          FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id
          WHERE rc.center_id=? AND e.subscription_id IN (${ids.map(() => "?").join(",")})
        ) local ON local.subscription_id=owner.id
        WHERE owner.center_id=? AND owner.id IN (SELECT value FROM json_each(?)) AND ${scope.sql}
        ORDER BY local.effective_from_local_date DESC, local.id DESC`)
        .bind(centerId, ...ids, centerId, JSON.stringify(ids), ...scope.bindings)
        .all<EnrollmentRow & {owner_id:string; learner_id:string}>();
      const found = new Set<string>();
      for (const row of rows.results) {
        const group = groups.get(row.owner_id);
        if (!group || group.studentId !== row.learner_id) notFound("Student Profile");
        found.add(row.owner_id);
        if (row.id !== null) group.enrollments.push(mapEnrollment(row));
      }
      if (found.size !== ids.length) notFound("Student Profile");
    }
    return [...groups.values()];
  }

  async lifecycle(studentId: CanonicalId<"student_profile">, effectiveAt = new Date().toISOString(), centerScope: CanonicalId<"center"> | readonly CanonicalId<"center">[] | null = null): Promise<LearnerLifecycleProjection> {
    const centerIds = normalizeCenterIds(Array.isArray(centerScope) ? centerScope : centerScope ? [centerScope] : null);
    const studentScope = learnerCenterScope("student_profiles.id",null,centerIds);
    const studentCenterFilter = centerIds === null ? "" : " AND "+studentScope.sql;
    const student = await this.db.prepare(`SELECT * FROM student_profile_identity_view AS student_profiles WHERE student_profiles.id=?${studentCenterFilter}`)
      .bind(studentId,...studentScope.bindings).first<StudentRow>();
    if (!student) notFound("Student Profile");
    const house = await this.db.prepare(`SELECT id,student_id,joined_at FROM house_memberships WHERE student_id=?`).bind(studentId).first<HouseRow>();
    const subscriptionScope = learnerCenterScope("s.student_profile_id","s.id",centerIds);
    const subscriptions = (await this.db.prepare(`SELECT ${currentSubscriptionSql} currently_active,s.id,s.student_profile_id,s.path_program_id,p.display_name path_display_name,s.lifecycle,s.service_starts_on,s.contractual_starts_on,s.contractual_ends_on,s.product_plan_id,s.term_weeks,s.weekly_session_commitment,s.predecessor_subscription_id,s.transition_kind,s.commercial_reference,s.completed_at,s.version,
      ${this.unitBalanceSql()} historical_balance
      FROM subscriptions s JOIN path_programs p ON p.id=s.path_program_id WHERE s.student_profile_id=? AND ${subscriptionScope.sql} ORDER BY s.created_at DESC,s.id DESC`)
      .bind(effectiveAt,effectiveAt,studentId,...subscriptionScope.bindings).all<SubscriptionRow>()).results;
    const subscriptionIds = subscriptions.map((row) => row.id);
    const enrollments = subscriptionIds.length
      ? (await this.db.prepare(`SELECT e.id,e.subscription_id,e.running_class_id,rc.operational_name,e.effective_from_local_date,e.effective_until_exclusive_local_date,e.planned_entry_local_time,e.planned_duration_minutes,e.predecessor_enrollment_id,e.transition_kind,e.version,rc.weekday_iso,e.created_at,e.updated_at,
          CASE WHEN rc.delivery_topology='FLEXIBLE_STUDIO' THEN e.planned_entry_local_time ELSE rc.window_starts_local END schedule_starts_local,
          CASE WHEN rc.delivery_topology='FLEXIBLE_STUDIO' THEN strftime('%H:%M',e.planned_entry_local_time,'+'||e.planned_duration_minutes||' minutes') ELSE rc.window_ends_local END schedule_ends_local
          FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id
          WHERE e.subscription_id IN (${subscriptionIds.map(() => "?").join(",")})${centerIds ? ` AND rc.center_id IN (${centerIds.map(() => "?").join(",")})` : ""}
          ORDER BY e.effective_from_local_date DESC,e.id DESC`).bind(...subscriptionIds,...(centerIds ?? [])).all<EnrollmentRow>()).results
      : [];
    const enrollmentMap = new Map<string, EnrollmentRow[]>();
    for (const row of enrollments) enrollmentMap.set(row.subscription_id, [...(enrollmentMap.get(row.subscription_id) ?? []), row]);
    const guardians = await this.guardians(studentId, effectiveAt);
    const activePaths = subscriptions.filter((row) => row.currently_active === 1).map((row) => ({ id: parseCanonicalId<"path_program">(row.path_program_id), displayName: row.path_display_name }));
    return {
      student: { ...this.directoryItem(student, Boolean(house), uniquePaths(activePaths)), birthMonth: student.birth_month, birthDay: student.birth_day, gender: student.gender ?? null, version: student.version },
      houseMembership: house ? { id: parseCanonicalId<"house_membership">(house.id), joinedAt: house.joined_at } : null,
      guardians,
      subscriptions: subscriptions.map((row) => ({ subscription: mapSubscription(row), enrollments: (enrollmentMap.get(row.id) ?? []).map(mapEnrollment) })),
    };
  }

  private directoryItem(row: StudentRow, houseMember: boolean, activePaths: LearnerDirectoryItem["activePaths"]): LearnerDirectoryItem {
    return { id: parseCanonicalId<"student_profile">(row.id), displayName: row.display_name, birthYear: row.birth_year, birthPrecision: row.birth_precision, status: row.status, houseMember, activeSubscriptions: activePaths.length, activePaths };
  }
  private async houseMap(studentIds: string[]): Promise<Set<string>> {
    const result = new Set<string>();
    for (let offset = 0; offset < studentIds.length; offset += 80) {
      const batch = studentIds.slice(offset, offset + 80);
      const rows = (await this.db.prepare(`SELECT student_id FROM house_memberships WHERE student_id IN (${batch.map(() => "?").join(",")})`).bind(...batch).all<{ student_id: string }>()).results;
      for (const row of rows) result.add(row.student_id);
    }
    return result;
  }

  private async activePathMap(studentIds: string[], centerIds: readonly CanonicalId<"center">[] | null = null): Promise<Map<string, LearnerDirectoryItem["activePaths"]>> {
    const instant = new Date().toISOString();
    const result = new Map<string, LearnerDirectoryItem["activePaths"]>();
    const centerScope = learnerCenterScope("s.student_profile_id","s.id",centerIds);
    for (let offset = 0; offset < studentIds.length; offset += 80) {
      const batch = studentIds.slice(offset, offset + 80);
      const rows = (await this.db.prepare(`SELECT s.student_profile_id,s.path_program_id,p.display_name
        FROM subscriptions s JOIN path_programs p ON p.id=s.path_program_id
        WHERE ${currentSubscriptionSql} AND s.student_profile_id IN (${batch.map(() => "?").join(",")})
          AND ${centerScope.sql} ORDER BY p.display_name`)
        .bind(instant,instant,...batch,...centerScope.bindings)
        .all<{student_profile_id:string;path_program_id:string;display_name:string}>()).results;
      for (const row of rows) result.set(row.student_profile_id, uniquePaths([...(result.get(row.student_profile_id) ?? []), { id: parseCanonicalId<"path_program">(row.path_program_id), displayName: row.display_name }]));
    }
    return result;
  }

  private async guardians(studentId: CanonicalId<"student_profile">, effectiveAt: string): Promise<LearnerLifecycleProjection["guardians"]> {
    const rows = (await this.db.prepare(`SELECT gr.id relationship_id,gr.relationship_type,gr.parent_user_id,pu.display_name parent_display_name,pu.status parent_status FROM guardian_relationships gr JOIN parent_user_identity_view pu ON pu.id=gr.parent_user_id WHERE gr.student_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) ORDER BY gr.is_primary_guardian DESC,gr.effective_from,gr.id`).bind(studentId,effectiveAt,effectiveAt).all<GuardianRow>()).results;
    const parentIds = [...new Set(rows.map((row) => row.parent_user_id))];
    const contacts = parentIds.length ? (await this.db.prepare(`SELECT parent_user_id,id,identifier_type,normalized_value,is_primary,verified_at,retired_at FROM parent_contact_identifiers WHERE parent_user_id IN (${parentIds.map(() => "?").join(",")}) ORDER BY is_primary DESC,created_at,id`).bind(...parentIds).all<ContactRow>()).results : [];
    return rows.map((row) => ({ relationshipId: parseCanonicalId<"guardian_relationship">(row.relationship_id), relationshipType: row.relationship_type, parent: { id: parseCanonicalId<"parent_user">(row.parent_user_id), displayName: row.parent_display_name, status: row.parent_status, contacts: contacts.filter((contact) => contact.parent_user_id === row.parent_user_id && contact.retired_at === null).map((contact) => ({ id: parseCanonicalId<"parent_contact_identifier">(contact.id), type: contact.identifier_type, value: contact.normalized_value, primary: contact.is_primary === 1, verifiedAt: contact.verified_at })) } }));
  }
}
/** Administrative Center assignment and real classroom Enrollment are independent read paths. */
function learnerCenterScope(studentIdExpr:string,subscriptionIdExpr:string|null,centerIds:readonly CanonicalId<"center">[]|null):{sql:string;bindings:CanonicalId<"center">[]}{
  if(centerIds===null)return{sql:"1=1",bindings:[]};
  if(centerIds.length===0)return{sql:"1=0",bindings:[]};
  const ids=centerIds.map(()=>"?").join(",");
  const home=`EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=${studentIdExpr} AND a.center_id IN (${ids}))`;
  const placement=subscriptionIdExpr
    ? `EXISTS (SELECT 1 FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id WHERE e.subscription_id=${subscriptionIdExpr} AND rc.center_id IN (${ids}))`
    : `EXISTS (SELECT 1 FROM subscriptions s JOIN enrollments e ON e.subscription_id=s.id JOIN running_classes rc ON rc.id=e.running_class_id WHERE s.student_profile_id=${studentIdExpr} AND rc.center_id IN (${ids}))`;
  return{sql:`(${home} OR ${placement})`,bindings:[...centerIds,...centerIds]};
}

function normalizeCenterIds(centerIds: readonly CanonicalId<"center">[] | null): CanonicalId<"center">[] | null {
  if (centerIds === null) return null;
  return [...new Set(centerIds)];
}

function mapSubscription(row: SubscriptionRow) {
  return {
    id: parseCanonicalId<"subscription">(row.id),
    studentProfileId: parseCanonicalId<"student_profile">(row.student_profile_id),
    pathProgramId: parseCanonicalId<"path_program">(row.path_program_id), pathDisplayName: row.path_display_name,
    lifecycle: row.lifecycle, serviceStartsOn: row.service_starts_on, contractualStartsOn: row.contractual_starts_on, contractualEndsOn: row.contractual_ends_on,
    productPlanId: row.product_plan_id ? parseCanonicalId<"product_plan">(row.product_plan_id) : null, termWeeks: row.term_weeks as 12 | 24 | 48 | null, weeklyCommitment: row.weekly_session_commitment,
    predecessorSubscriptionId: row.predecessor_subscription_id ? parseCanonicalId<"subscription">(row.predecessor_subscription_id) : null,
    transitionType: row.transition_kind, commercialReference: row.commercial_reference,
    completedAt: row.completed_at, version: row.version,
    historicalBalance: row.historical_balance === null ? null : Number(row.historical_balance), effectiveAvailableUnits: row.historical_balance === null ? null : row.lifecycle === "ACTIVE" ? Number(row.historical_balance) : 0,
  };
}

function mapEnrollment(row: EnrollmentRow) {
  return {
    id: parseCanonicalId<"enrollment">(row.id), subscriptionId: parseCanonicalId<"subscription">(row.subscription_id),
    runningClassId: parseCanonicalId<"running_class">(row.running_class_id), runningClassName: row.operational_name,
    effectiveFromLocalDate: row.effective_from_local_date, effectiveUntilExclusiveLocalDate: row.effective_until_exclusive_local_date,
    plannedEntryLocalTime: row.planned_entry_local_time, plannedDurationMinutes: row.planned_duration_minutes,
    predecessorEnrollmentId: row.predecessor_enrollment_id ? parseCanonicalId<"enrollment">(row.predecessor_enrollment_id) : null,
    transitionType: row.transition_kind, version: row.version,
    weekdayIso: row.weekday_iso, scheduleStartsLocal: row.schedule_starts_local, scheduleEndsLocal: row.schedule_ends_local,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function uniquePaths(paths: LearnerDirectoryItem["activePaths"]): LearnerDirectoryItem["activePaths"] {
  return [...new Map(paths.map((item) => [item.id, item] as const)).values()];
}
function notFound(subject: string): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: `${subject} was not found`, category: "not_found", httpStatus: 404 });
}
