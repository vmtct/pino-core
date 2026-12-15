import type { RequestContext } from "../../../app/request-context";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";

export type Pap21Database = ConstructorParameters<typeof D1AtomicWriter>[0];
type Pap21Statement = ReturnType<Pap21Database["prepare"]>;

export const PAP21_BATCH_ID = "PAP-LEGACY-IMPORT-20260923";
export const PAP21_SOURCE_SCOPE = "pino-crm-pap21-2026-09-23";
export const PAP21_SOURCE_DIGEST = "fd0d69c8e6026ddaf2909fc379c435efd19408d09697f29fa6972c0765348220";
export const PAP21_BUNDLE_DIGEST = "7c3dfd563bf1537caf9f6600a0485deda31e8b35a5404f529b8686632f5e3170";
export const PAP21_AS_OF = "2026-09-23";

const PATH_IDS = {
  "artchitect": "01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2",
  "little-piner-art": "01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c",
  "little-piner-piano": "01a03c6e-cc58-7175-bec5-b518313a1584",
  "pianohouse": "01a03c6e-cc59-725c-a74b-efd1712cd555",
} as const;
type PathCode = keyof typeof PATH_IDS;

type ParentInput = { legacyId: string; displayName: string; status: string; normalizedPhone: string | null };
type StudentInput = { legacyId: string; displayName: string; birthYear: number | null; birthPrecision: string; status: string };
type GuardianInput = { legacyKey: string; studentLegacyId: string; parentLegacyId: string; relationshipType: string; isPrimary: number };
type PathInput = { code: PathCode; sourceLegacyIds: string[] };
type SubscriptionInput = {
  legacyKey: string; sourcePageId: string; displayName: string; studentLegacyId: string; pathCode: PathCode;
  weeklySessionCommitment: number; serviceStartsOn: string; sourceStartDate: string; sourceEndDate: string;
  openingServiceUnits: number; cadenceBasis: string; movementProvenance: string;
};
type BlockedInput = { sourceKind: string; legacyId: string; code: string; detail: string };

export type Pap21ImportPayload = {
  schemaVersion: string; issueKey: string; batchId: string; contractVersion: number; sourceScope: string; sourceDigest: string; asOfLocalDate: string;
  parents: ParentInput[]; students: StudentInput[]; guardians: GuardianInput[]; paths: PathInput[]; subscriptions: SubscriptionInput[]; blocked: BlockedInput[];
  sourceEvidence: unknown[]; reconstructionEvidence: unknown;
};
export type Pap21ImportEnvelope = { bundleDigest: string; payload: Pap21ImportPayload };

type ExpectedMapping = { id: string; scope: string; legacyId: string; entityKind: string; canonicalId: string; metadata: Record<string, unknown> };
type Prepared = {
  envelope: Pap21ImportEnvelope;
  parentIds: Map<string,string>; studentIds: Map<string,string>; guardianIds: Map<string,string>; subscriptionIds: Map<string,string>;
  parentPersonIds: Map<string,string>; studentPersonIds: Map<string,string>;
  contactIds: Map<string,string>; movementIds: Map<string,string>; mappings: ExpectedMapping[];
};

type MappingRow = { source_scope: string; legacy_id: string; entity_kind: string; canonical_id: string };

export type Pap21DryRunResult = {
  status: "READY" | "IDEMPOTENT_RETRY";
  batchId: string; sourceDigest: string; bundleDigest: string;
  accepted: { parents: number; students: number; guardians: number; pathRoots: number; subscriptions: number; openingServiceUnits: number; mappings: number };
  blocked: { total: number; byCode: Record<string,number> };
  target: { existingMappings: number; mode: "FRESH" | "REPLAY" };
};

export class Pap21LegacyImportService {
  constructor(private readonly db: Pap21Database, private readonly expectedBundleDigest = PAP21_BUNDLE_DIGEST,
    private readonly unitWriteMode: "LEGACY_COMPATIBILITY" | "RETIRED" = "LEGACY_COMPATIBILITY") {}

  private assertFreshImportAdmitted(): void {
    if (this.unitWriteMode === "RETIRED") conflict("PAP21_LEGACY_SERVICE_UNIT_IMPORT_RETIRED");
  }

  async dryRun(envelope: Pap21ImportEnvelope): Promise<Pap21DryRunResult> {
    const prepared = await prepare(envelope, this.expectedBundleDigest);
    const existing = await this.existingMappings();
    if (existing.length === 0) {
      this.assertFreshImportAdmitted();
      await this.assertFreshTargetSafe(prepared);
      return result(prepared, 0, "READY");
    }
    await this.assertReplayExact(prepared, existing);
    return result(prepared, existing.length, "IDEMPOTENT_RETRY");
  }

  async execute(context: RequestContext, principal: AccessPrincipal, envelope: Pap21ImportEnvelope): Promise<Pap21DryRunResult & { receipt: string; imported: boolean }> {
    const prepared = await prepare(envelope, this.expectedBundleDigest);
    const existing = await this.existingMappings();
    if (existing.length > 0) {
      await this.assertReplayExact(prepared, existing);
      return { ...result(prepared, existing.length, "IDEMPOTENT_RETRY"), receipt: `audit:PAP21:${envelope.bundleDigest}:replay`, imported: false };
    }
    this.assertFreshImportAdmitted();
    await this.assertFreshTargetSafe(prepared);
    const at = new Date().toISOString();
    const statements: Pap21Statement[] = [];
    const parents = envelope.payload.parents;
    const students = envelope.payload.students;
    const guardians = envelope.payload.guardians;
    const subscriptions = envelope.payload.subscriptions;
    const contacts = parents.filter((row) => row.normalizedPhone);

    // PAP-2291 · PAP-21 canonical Person importer compatibility: deterministic Person rows and immutable role links share this atomic import batch.
    statements.push(...multi(this.db, "persons", ["id","full_name","gender","birth_year","birth_month","birth_day","birth_precision","mobile","created_at","updated_at","version"], parents.map((row) => [prepared.parentPersonIds.get(row.legacyId)!,row.displayName,null,null,null,null,"UNKNOWN",row.normalizedPhone,at,at,1])));
    statements.push(...multi(this.db, "parent_users", ["id","status","created_at","updated_at","version"], parents.map((row) => [prepared.parentIds.get(row.legacyId)!,row.status,at,at,1])));
    if (contacts.length) statements.push(...multi(this.db, "parent_contact_identifiers", ["id","parent_user_id","identifier_type","normalized_value","is_primary","verified_at","created_at","retired_at"], contacts.map((row) => [prepared.contactIds.get(row.legacyId)!,prepared.parentIds.get(row.legacyId)!,"PHONE",row.normalizedPhone,1,null,at,null])));
    statements.push(...multi(this.db, "person_parent_user_links", ["parent_user_id","person_id","link_source","created_at"], parents.map((row) => [prepared.parentIds.get(row.legacyId)!,prepared.parentPersonIds.get(row.legacyId)!,"PARENT_PINORIA_PROVISIONING",at])));
    statements.push(...multi(this.db, "persons", ["id","full_name","gender","birth_year","birth_month","birth_day","birth_precision","mobile","created_at","updated_at","version"], students.map((row) => [prepared.studentPersonIds.get(row.legacyId)!,row.displayName,null,row.birthYear,null,null,row.birthPrecision,null,at,at,1])));
    statements.push(...multi(this.db, "student_profiles", ["id","status","source_registration_id","created_at","updated_at","version"], students.map((row) => [prepared.studentIds.get(row.legacyId)!,row.status,null,at,at,1])));
    statements.push(...multi(this.db, "person_student_profile_links", ["student_profile_id","person_id","link_source","created_at"], students.map((row) => [prepared.studentIds.get(row.legacyId)!,prepared.studentPersonIds.get(row.legacyId)!,"STUDENT_PINORIA_PROVISIONING",at])));
    statements.push(...multi(this.db, "guardian_relationships", ["id","student_id","parent_user_id","relationship_type","is_primary_guardian","status","effective_from","effective_until_exclusive","source_registration_id","created_at","updated_at","version"], guardians.map((row) => [prepared.guardianIds.get(row.legacyKey)!,prepared.studentIds.get(row.studentLegacyId)!,prepared.parentIds.get(row.parentLegacyId)!,row.relationshipType,row.isPrimary,"ACTIVE",`${PAP21_AS_OF}T00:00:00.000Z`,null,null,at,at,1])));
    statements.push(...multi(this.db, "subscriptions", ["id","student_profile_id","path_program_id","lifecycle","service_starts_on","weekly_session_commitment","predecessor_subscription_id","transition_kind","commercial_reference","activated_at","completed_at","superseded_at","cancelled_by_user_id","cancelled_at","cancellation_reason","created_at","updated_at","version"], subscriptions.map((row) => [prepared.subscriptionIds.get(row.legacyKey)!,prepared.studentIds.get(row.studentLegacyId)!,PATH_IDS[row.pathCode],"DRAFT",row.serviceStartsOn,row.weeklySessionCommitment,null,null,`PAP21:${row.sourcePageId}`,null,null,null,null,null,null,at,at,1])));
    statements.push(...multi(this.db, "service_unit_movements", ["id","subscription_id","movement_type","quantity_delta","source_subscription_id","session_id","reason_code","reason_detail","actor_user_id","created_at"], subscriptions.map((row) => [prepared.movementIds.get(row.legacyKey)!,prepared.subscriptionIds.get(row.legacyKey)!,"PURCHASED",row.openingServiceUnits,null,null,null,null,principal.userId,at])));
    statements.push(this.db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id IN (${subscriptions.map(() => "?").join(",")})`).bind(at,at,...subscriptions.map((row) => prepared.subscriptionIds.get(row.legacyKey)!)));
    statements.push(...multi(this.db, "legacy_id_mappings", ["id","source_system","source_scope","legacy_id","entity_kind","canonical_id","metadata_json","created_at"], prepared.mappings.map((row) => [row.id,"notion",row.scope,row.legacyId,row.entityKind,row.canonicalId,JSON.stringify(row.metadata),at])));

    const receiptId = await deterministicId("receipt", PAP21_BATCH_ID);
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,
      "PAP21_LEGACY_IMPORT_APPLIED",
      "legacy_import_batch",
      parseCanonicalId(receiptId),
      {
        issueKey: "PAP-21", batchId: PAP21_BATCH_ID, sourceScope: PAP21_SOURCE_SCOPE, sourceDigest: PAP21_SOURCE_DIGEST,
        bundleDigest: envelope.bundleDigest, accepted: acceptedCounts(envelope.payload, prepared.mappings.length), blocked: blockedSummary(envelope.payload.blocked),
        blockedRows: envelope.payload.blocked, productionPath: "AUTHENTICATED_FOUNDER_BO", directDatabaseShortcut: false,
      },
      { type: "user", id: principal.userId },
      at,
    )));
    await new D1AtomicWriter(this.db).commit(statements);
    await this.assertReplayExact(prepared, await this.existingMappings());
    return { ...result(prepared, prepared.mappings.length, "IDEMPOTENT_RETRY"), receipt: `audit:PAP21:${receiptId}:${envelope.bundleDigest}`, imported: true };
  }

  private async existingMappings(): Promise<MappingRow[]> {
    const rows = await this.db.prepare(`SELECT source_scope,legacy_id,entity_kind,canonical_id FROM legacy_id_mappings WHERE source_system='notion' AND (source_scope=? OR source_scope LIKE ?) ORDER BY source_scope,legacy_id`).bind(PAP21_SOURCE_SCOPE,`${PAP21_SOURCE_SCOPE}/%`).all<MappingRow>();
    return rows.results;
  }

  private async assertFreshTargetSafe(prepared: Prepared): Promise<void> {
    const collisions: string[] = [];
    const checks: Array<[string,string[]]> = [
      ["persons", [...prepared.parentPersonIds.values(), ...prepared.studentPersonIds.values()]],
      ["parent_users", [...prepared.parentIds.values()]], ["student_profiles", [...prepared.studentIds.values()]], ["guardian_relationships", [...prepared.guardianIds.values()]], ["subscriptions", [...prepared.subscriptionIds.values()]], ["service_unit_movements", [...prepared.movementIds.values()]], ["parent_contact_identifiers", [...prepared.contactIds.values()]],
    ];
    for (const [table, ids] of checks) if (ids.length && await countIds(this.db, table, ids) !== 0) collisions.push(`CANONICAL_ID_COLLISION:${table}`);
    const phones = prepared.envelope.payload.parents.map((row) => row.normalizedPhone).filter((value): value is string => Boolean(value));
    if (new Set(phones).size !== phones.length) collisions.push("DUPLICATE_PHONE_IN_BUNDLE");
    if (phones.length) {
      const contact = await this.db.prepare(`SELECT normalized_value FROM parent_contact_identifiers WHERE identifier_type='PHONE' AND retired_at IS NULL AND normalized_value IN (${phones.map(() => "?").join(",")}) LIMIT 1`).bind(...phones).first<{normalized_value:string}>();
      if (contact) collisions.push("ACTIVE_PHONE_OWNERSHIP_CONFLICT");
      const person = await this.db.prepare(`SELECT mobile FROM persons WHERE mobile IN (${phones.map(() => "?").join(",")}) LIMIT 1`).bind(...phones).first<{mobile:string}>();
      if (person) collisions.push("PERSON_MOBILE_OWNERSHIP_CONFLICT");
    }
    const paths = await this.db.prepare(`SELECT code,id,status FROM path_programs WHERE code IN ('artchitect','little-piner-art','little-piner-piano','pianohouse') ORDER BY code`).all<{code:string;id:string;status:string}>();
    if (paths.results.length !== 4 || paths.results.some((row: {code:string;id:string;status:string}) => PATH_IDS[row.code as PathCode] !== row.id || row.status !== "ACTIVE")) collisions.push("CANONICAL_PATH_TARGET_DRIFT");
    if (collisions.length) conflict(`PAP21_TARGET_CONFLICT:${collisions.join(",")}`);
  }

  private async assertReplayExact(prepared: Prepared, existing: MappingRow[]): Promise<void> {
    if (existing.length !== prepared.mappings.length) conflict(`PAP21_PARTIAL_MAPPING_STATE:${existing.length}/${prepared.mappings.length}`);
    const actual = new Map(existing.map((row) => [`${row.source_scope}\u0000${row.legacy_id}`, row]));
    for (const expected of prepared.mappings) {
      const row = actual.get(`${expected.scope}\u0000${expected.legacyId}`);
      if (!row || row.entity_kind !== expected.entityKind || row.canonical_id !== expected.canonicalId) conflict(`PAP21_MAPPING_DRIFT:${expected.scope}:${expected.legacyId}`);
    }
    const counts: Array<[string,string[],number]> = [
      ["parent_users", [...prepared.parentIds.values()], prepared.parentIds.size], ["student_profiles", [...prepared.studentIds.values()], prepared.studentIds.size], ["guardian_relationships", [...prepared.guardianIds.values()], prepared.guardianIds.size], ["subscriptions", [...prepared.subscriptionIds.values()], prepared.subscriptionIds.size], ["parent_contact_identifiers", [...prepared.contactIds.values()], prepared.contactIds.size],
    ];
    for (const [table, ids, expected] of counts) if (await countIds(this.db, table, ids) !== expected) conflict(`PAP21_REPLAY_TARGET_DRIFT:${table}`);
    const subscriptionIds = [...prepared.subscriptionIds.values()];
    const movement = await this.db.prepare(`SELECT COUNT(*) count,COALESCE(SUM(quantity_delta),0) units FROM service_unit_movements WHERE movement_type='PURCHASED' AND subscription_id IN (${subscriptionIds.map(() => "?").join(",")})`).bind(...subscriptionIds).first<{count:number;units:number}>();
    if (Number(movement?.count) !== 20 || Number(movement?.units) !== 111) conflict("PAP21_REPLAY_TARGET_DRIFT:service_unit_movements");
    await assertImportedIdentityExact(this.db, prepared);
  }
}

type ImportedPersonFact = {
  id: string; full_name: string; gender: string | null; birth_year: number | null; birth_month: number | null;
  birth_day: number | null; birth_precision: string; mobile: string | null;
};

async function assertImportedIdentityExact(db: Pap21Database, prepared: Prepared): Promise<void> {
  const payload = prepared.envelope.payload;
  const personFacts: ImportedPersonFact[] = [
    ...payload.parents.map((row) => ({
      id: prepared.parentPersonIds.get(row.legacyId)!, full_name: row.displayName, gender: null,
      birth_year: null, birth_month: null, birth_day: null, birth_precision: "UNKNOWN", mobile: row.normalizedPhone,
    })),
    ...payload.students.map((row) => ({
      id: prepared.studentPersonIds.get(row.legacyId)!, full_name: row.displayName, gender: null,
      birth_year: row.birthYear, birth_month: null, birth_day: null, birth_precision: row.birthPrecision, mobile: null,
    })),
  ];
  for (let i = 0; i < personFacts.length; i += 48) {
    const expected = personFacts.slice(i, i + 48);
    const rows = await db.prepare(
      `SELECT id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile FROM persons WHERE id IN (${expected.map(() => "?").join(",")})`,
    ).bind(...expected.map((row) => row.id)).all<ImportedPersonFact>();
    const actual = new Map(rows.results.map((row) => [row.id, row]));
    if (rows.results.length !== expected.length) conflict("PAP21_REPLAY_TARGET_DRIFT:persons");
    for (const row of expected) {
      const found = actual.get(row.id);
      if (!found || found.full_name !== row.full_name || found.gender !== row.gender || found.birth_year !== row.birth_year
        || found.birth_month !== row.birth_month || found.birth_day !== row.birth_day
        || found.birth_precision !== row.birth_precision || found.mobile !== row.mobile) {
        conflict(`PAP21_REPLAY_PERSON_DRIFT:${row.id}`);
      }
    }
  }

  const roleLinks = [
    { table: "person_parent_user_links", actorColumn: "parent_user_id", actorIds: prepared.parentIds, personIds: prepared.parentPersonIds, source: "PARENT_PINORIA_PROVISIONING" },
    { table: "person_student_profile_links", actorColumn: "student_profile_id", actorIds: prepared.studentIds, personIds: prepared.studentPersonIds, source: "STUDENT_PINORIA_PROVISIONING" },
  ];
  for (const role of roleLinks) {
    const expected = [...role.actorIds.entries()].map(([legacyId, actorId]) => ({
      actorId, personId: role.personIds.get(legacyId)!,
    }));
    for (let i = 0; i < expected.length; i += 48) {
      const group = expected.slice(i, i + 48);
      const rows = await db.prepare(
        `SELECT ${role.actorColumn} AS actor_id,person_id,link_source FROM ${role.table} WHERE ${role.actorColumn} IN (${group.map(() => "?").join(",")})`,
      ).bind(...group.map((row) => row.actorId)).all<{actor_id:string;person_id:string;link_source:string}>();
      const actual = new Map(rows.results.map((row) => [row.actor_id, row]));
      if (rows.results.length !== group.length) conflict(`PAP21_REPLAY_TARGET_DRIFT:${role.table}`);
      for (const row of group) {
        const found = actual.get(row.actorId);
        if (!found || found.person_id !== row.personId || found.link_source !== role.source) {
          conflict(`PAP21_REPLAY_ROLE_LINK_DRIFT:${role.table}:${row.actorId}`);
        }
      }
    }
  }
}

async function prepare(envelope: Pap21ImportEnvelope, expectedDigest: string): Promise<Prepared> {
  if (!envelope || typeof envelope !== "object" || !envelope.payload) invalid("PAP21 envelope is required");
  const payload = envelope.payload;
  const computed = await sha256(stable(payload));
  if (envelope.bundleDigest !== expectedDigest || computed !== expectedDigest) invalid(`PAP21_BUNDLE_DIGEST_MISMATCH:${computed}`);
  if (payload.schemaVersion !== "pap21-legacy-import/v1" || payload.issueKey !== "PAP-21" || payload.batchId !== PAP21_BATCH_ID || payload.contractVersion !== 1 || payload.sourceScope !== PAP21_SOURCE_SCOPE || payload.sourceDigest !== PAP21_SOURCE_DIGEST || payload.asOfLocalDate !== PAP21_AS_OF) invalid("PAP21_CONTRACT_IDENTITY_MISMATCH");
  if (!Array.isArray(payload.parents) || payload.parents.length !== 92 || !Array.isArray(payload.students) || payload.students.length !== 118 || !Array.isArray(payload.guardians) || payload.guardians.length !== 117 || !Array.isArray(payload.paths) || payload.paths.length !== 4 || !Array.isArray(payload.subscriptions) || payload.subscriptions.length !== 20 || !Array.isArray(payload.blocked) || payload.blocked.length !== 137) invalid("PAP21_CONTRACT_COUNT_DRIFT");
  const parentLegacy = unique(payload.parents.map((row) => cleanId(row.legacyId,"parent")), "parent");
  const studentLegacy = unique(payload.students.map((row) => cleanId(row.legacyId,"student")), "student");
  unique(payload.guardians.map((row) => cleanKey(row.legacyKey,"guardian")), "guardian");
  unique(payload.subscriptions.map((row) => cleanKey(row.legacyKey,"subscription")), "subscription");
  const pathCodes = unique(payload.paths.map((row) => row.code), "path");
  if (pathCodes.size !== 4 || [...pathCodes].some((code) => !(code in PATH_IDS))) invalid("PAP21_PATH_SET_INVALID");
  for (const row of payload.parents) {
    if (!row.displayName?.trim() || !["ACTIVE","INACTIVE","ARCHIVED"].includes(row.status)) invalid(`PAP21_PARENT_INVALID:${row.legacyId}`);
    if (row.normalizedPhone !== null && !/^\+[0-9]{8,15}$/.test(row.normalizedPhone)) invalid(`PAP21_PARENT_PHONE_INVALID:${row.legacyId}`);
  }
  for (const row of payload.students) {
    if (!row.displayName?.trim() || !["ACTIVE","INACTIVE","ARCHIVED"].includes(row.status)) invalid(`PAP21_STUDENT_INVALID:${row.legacyId}`);
    if (row.birthPrecision === "UNKNOWN" ? row.birthYear !== null : row.birthPrecision === "YEAR_ONLY" ? !(Number.isInteger(row.birthYear) && row.birthYear! >= 1900 && row.birthYear! <= 2100) : true) invalid(`PAP21_STUDENT_BIRTH_INVALID:${row.legacyId}`);
    if (!["UNKNOWN","YEAR_ONLY"].includes(row.birthPrecision)) invalid(`PAP21_STUDENT_PRECISION_UNSUPPORTED:${row.legacyId}`);
  }
  for (const row of payload.guardians) if (!studentLegacy.has(row.studentLegacyId) || !parentLegacy.has(row.parentLegacyId) || !["PARENT","GUARDIAN","OTHER"].includes(row.relationshipType) || ![0,1].includes(row.isPrimary)) invalid(`PAP21_GUARDIAN_INVALID:${row.legacyKey}`);
  const allowedCadenceBasis = new Set(["FOUNDER_LEGACY_12_WEEK_POLICY","FOUNDER_REVIEW_XUAN_THAO_3_PER_WEEK","FOUNDER_REVIEW_BAO_TRAN_ART_2_PER_WEEK","FOUNDER_REVIEW_BAO_TRAN_PIANO_1_PER_WEEK"]);
  for (const row of payload.subscriptions) {
    if (!studentLegacy.has(row.studentLegacyId) || !(row.pathCode in PATH_IDS) || !Number.isInteger(row.weeklySessionCommitment) || row.weeklySessionCommitment < 1 || row.weeklySessionCommitment > 6 || !Number.isInteger(row.openingServiceUnits) || row.openingServiceUnits <= 0 || !allowedCadenceBasis.has(row.cadenceBasis) || !/^\d{4}-\d{2}-\d{2}$/.test(row.serviceStartsOn)) invalid(`PAP21_SUBSCRIPTION_INVALID:${row.legacyKey}`);
  }
  if (payload.subscriptions.reduce((sum,row) => sum + row.openingServiceUnits,0) !== 111) invalid("PAP21_OPENING_UNITS_DRIFT");
  const blocked = blockedSummary(payload.blocked);
  const expectedBlocked = { AMBIGUOUS_CADENCE:11, COMMERCIAL_SNAPSHOT_DEFERRED:10, PATH_VARIANT_DEFERRED:6, PAYMENT_HISTORY_DEFERRED:90, RUNNING_CLASS_PLACEMENT_DEFERRED:20 };
  for (const [code,count] of Object.entries(expectedBlocked)) if (blocked.byCode[code] !== count) invalid(`PAP21_BLOCKED_MANIFEST_DRIFT:${code}`);

  const parentIds = new Map(await Promise.all(payload.parents.map(async (row) => [row.legacyId, await deterministicId("parent",row.legacyId)] as const)));
  const studentIds = new Map(await Promise.all(payload.students.map(async (row) => [row.legacyId, await deterministicId("student",row.legacyId)] as const)));
  const parentPersonIds = new Map(await Promise.all(payload.parents.map(async (row) => [row.legacyId, await deterministicId("person-parent",row.legacyId)] as const)));
  const studentPersonIds = new Map(await Promise.all(payload.students.map(async (row) => [row.legacyId, await deterministicId("person-student",row.legacyId)] as const)));
  const guardianIds = new Map(await Promise.all(payload.guardians.map(async (row) => [row.legacyKey, await deterministicId("guardian",row.legacyKey)] as const)));
  const subscriptionIds = new Map(await Promise.all(payload.subscriptions.map(async (row) => [row.legacyKey, await deterministicId("subscription",row.legacyKey)] as const)));
  const contactIds = new Map(await Promise.all(payload.parents.filter((row) => row.normalizedPhone).map(async (row) => [row.legacyId, await deterministicId("parent-contact",row.legacyId)] as const)));
  const movementIds = new Map(await Promise.all(payload.subscriptions.map(async (row) => [row.legacyKey, await deterministicId("opening-movement",row.legacyKey)] as const)));
  const mappingSpecs: Array<Omit<ExpectedMapping,"id">> = [
    ...payload.parents.map((row) => ({ scope:PAP21_SOURCE_SCOPE,legacyId:row.legacyId,entityKind:"parent_user",canonicalId:parentIds.get(row.legacyId)!,metadata:{batchId:PAP21_BATCH_ID,displayName:row.displayName} })),
    ...payload.students.map((row) => ({ scope:PAP21_SOURCE_SCOPE,legacyId:row.legacyId,entityKind:"student_profile",canonicalId:studentIds.get(row.legacyId)!,metadata:{batchId:PAP21_BATCH_ID,displayName:row.displayName,birthPrecision:row.birthPrecision} })),
    ...payload.guardians.map((row) => ({ scope:`${PAP21_SOURCE_SCOPE}/guardian`,legacyId:row.legacyKey,entityKind:"guardian_relationship",canonicalId:guardianIds.get(row.legacyKey)!,metadata:{batchId:PAP21_BATCH_ID,studentLegacyId:row.studentLegacyId,parentLegacyId:row.parentLegacyId} })),
    ...payload.paths.map((row) => ({ scope:PAP21_SOURCE_SCOPE,legacyId:`path-root:${row.code}`,entityKind:"path_program",canonicalId:PATH_IDS[row.code],metadata:{batchId:PAP21_BATCH_ID,sourceLegacyIds:row.sourceLegacyIds} })),
    ...payload.subscriptions.map((row) => ({ scope:PAP21_SOURCE_SCOPE,legacyId:row.legacyKey,entityKind:"subscription",canonicalId:subscriptionIds.get(row.legacyKey)!,metadata:{batchId:PAP21_BATCH_ID,sourcePageId:row.sourcePageId,pathCode:row.pathCode,cadenceBasis:row.cadenceBasis,openingServiceUnits:row.openingServiceUnits,movementProvenance:row.movementProvenance} })),
  ];
  const mappings = await Promise.all(mappingSpecs.map(async (row) => ({ ...row, id: await deterministicId("legacy-mapping",`${row.scope}|${row.legacyId}`) })));
  if (mappings.length !== 351) invalid("PAP21_MAPPING_COUNT_DRIFT");
  return { envelope,parentIds,studentIds,guardianIds,subscriptionIds,parentPersonIds,studentPersonIds,contactIds,movementIds,mappings };
}

function result(prepared: Prepared, existingMappings: number, status: Pap21DryRunResult["status"]): Pap21DryRunResult {
  const payload=prepared.envelope.payload;
  return { status,batchId:PAP21_BATCH_ID,sourceDigest:PAP21_SOURCE_DIGEST,bundleDigest:prepared.envelope.bundleDigest,accepted:acceptedCounts(payload,prepared.mappings.length),blocked:blockedSummary(payload.blocked),target:{existingMappings,mode:status==="READY"?"FRESH":"REPLAY"} };
}
function acceptedCounts(payload: Pap21ImportPayload, mappings: number) { return { parents:payload.parents.length,students:payload.students.length,guardians:payload.guardians.length,pathRoots:payload.paths.length,subscriptions:payload.subscriptions.length,openingServiceUnits:payload.subscriptions.reduce((sum,row)=>sum+row.openingServiceUnits,0),mappings }; }
function blockedSummary(rows: BlockedInput[]) { const byCode:Record<string,number>={}; for(const row of rows) byCode[row.code]=(byCode[row.code]??0)+1; return {total:rows.length,byCode}; }
function multi(db:Pap21Database,table:string,columns:string[],rows:unknown[][]):Pap21Statement[] { if(!rows.length) throw new Error(`PAP21_EMPTY_MULTI_INSERT:${table}`); const size=Math.max(1,Math.floor(96/columns.length)),out:Pap21Statement[]=[]; for(let i=0;i<rows.length;i+=size){const group=rows.slice(i,i+size); out.push(db.prepare(`INSERT INTO ${table}(${columns.join(",")}) VALUES ${group.map(()=>`(${columns.map(()=>"?").join(",")})`).join(",")}`).bind(...group.flat()));} return out; }
async function countIds(db:Pap21Database,table:string,ids:string[]):Promise<number>{ let total=0; for(let i=0;i<ids.length;i+=96){const group=ids.slice(i,i+96); const row=await db.prepare(`SELECT COUNT(*) count FROM ${table} WHERE id IN (${group.map(()=>"?").join(",")})`).bind(...group).first<{count:number}>(); total+=Number(row?.count??0);} return total; }
function cleanId(value:string,label:string):string { const v=String(value??"").trim().toLowerCase(); if(!/^[0-9a-f]{32}$/.test(v)) invalid(`PAP21_${label.toUpperCase()}_LEGACY_ID_INVALID:${value}`); return v; }
function cleanKey(value:string,label:string):string { const v=String(value??"").trim().toLowerCase(); if(!/^[0-9a-f]{32}(#[a-z0-9-]+|#[0-9a-f]{32})?$/.test(v)) invalid(`PAP21_${label.toUpperCase()}_KEY_INVALID:${value}`); return v; }
function unique(values:string[],label:string):Set<string>{ const set=new Set(values); if(set.size!==values.length) invalid(`PAP21_${label.toUpperCase()}_DUPLICATE`); return set; }
function stable(value:unknown):string { if(value===null||typeof value!=="object")return JSON.stringify(value); if(Array.isArray(value))return `[${value.map(stable).join(",")}]`; const row=value as Record<string,unknown>; return `{${Object.keys(row).sort().map((key)=>`${JSON.stringify(key)}:${stable(row[key])}`).join(",")}}`; }
async function sha256(text:string):Promise<string>{ const bytes=new TextEncoder().encode(text),hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)); return [...hash].map((byte)=>byte.toString(16).padStart(2,"0")).join(""); }
export async function deterministicId(kind:string,key:string):Promise<string>{ const hex=await sha256(`${PAP21_SOURCE_DIGEST}|${kind}|${key}`); const millis=BigInt(Date.parse(`${PAP21_AS_OF}T00:00:00.000Z`)); const bytes=new Uint8Array(16); let time=millis; for(let i=5;i>=0;i--){bytes[i]=Number(time&255n);time>>=8n;} for(let i=6;i<16;i++)bytes[i]=parseInt(hex.slice((i-6)*2,(i-5)*2),16); bytes[6]=(bytes[6]!&0x0f)|0x70; bytes[8]=(bytes[8]!&0x3f)|0x80; const out=[...bytes].map((byte)=>byte.toString(16).padStart(2,"0")).join(""); return `${out.slice(0,8)}-${out.slice(8,12)}-${out.slice(12,16)}-${out.slice(16,20)}-${out.slice(20)}`; }
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
