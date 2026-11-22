// PAP-2271 / PAP-2272 — Core Person Account read model and Create Account command.
import type { RequestContext } from "../../../app/request-context";
import { identityAudit } from "./identity-support";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {
  readPersonAccountPickerPage,
  type PersonAccountRole,
} from "./person-account-picker";

type AccountStatus = "ACTIVE" | "SUSPENDED" | "DISABLED";
type PickerItem = Awaited<ReturnType<typeof readPersonAccountPickerPage>>["items"][number];

interface AccountStateRow {
  personId: string;
  status: AccountStatus | null;
  createdAt: string | null;
  createdByUserId: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  updatedByUserId: string | null;
  updatedBy: string | null;
  version: number | null;
  createdCenterId: string | null;
  mobileVerified: number;
  credentialReady: number;
}

export interface PersonAccountListInput {
  centerId: CanonicalId<"center">;
  readableRoles: ReadonlySet<PersonAccountRole>;
  includeInheritedParentScope: boolean;
  search?: string;
  afterPersonId?: CanonicalId<"person">;
  personId?: CanonicalId<"person">;
  limit: number;
  now?: Date;
}

export type PersonAccountListItem = PickerItem & {
  account: null | {
    status: AccountStatus;
    createdAt: string;
    createdByUserId: CanonicalId<"access_user"> | null;
    createdBy: string | null;
    updatedAt: string;
    updatedByUserId: CanonicalId<"access_user"> | null;
    updatedBy: string | null;
    version: number;
    createdCenterId: CanonicalId<"center">;
  };
  loginReadiness: {
    mobileVerified: boolean;
    credentialReady: boolean;
    ready: boolean;
  };
};

export async function readPersonAccountPage(db: D1Database, input: PersonAccountListInput) {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const page = await readPersonAccountPickerPage(db, { ...input, now, accountOnly: true });
  if (page.items.length === 0) return { ...page, items: [] as PersonAccountListItem[] };
  const ids = page.items.map(item => item.personId);
  const placeholders = ids.map(() => "?").join(",");
  const { results } = await db.prepare(`
    SELECT p.id AS personId,
      account.status,account.created_at AS createdAt,account.created_by_user_id AS createdByUserId,
      account.updated_at AS updatedAt,account.updated_by_user_id AS updatedByUserId,
      (SELECT actor.full_name FROM access_users user
        JOIN person_staff_member_links link ON link.staff_member_id=user.staff_member_id
        JOIN persons actor ON actor.id=link.person_id
        WHERE user.id=account.created_by_user_id ORDER BY actor.id LIMIT 1) AS createdBy,
      (SELECT actor.full_name FROM access_users user
        JOIN person_staff_member_links link ON link.staff_member_id=user.staff_member_id
        JOIN persons actor ON actor.id=link.person_id
        WHERE user.id=account.updated_by_user_id ORDER BY actor.id LIMIT 1) AS updatedBy,
      account.version,account.created_center_id AS createdCenterId,
      EXISTS(
        SELECT 1 FROM person_parent_user_links parent_link
        JOIN parent_contact_identifiers contact ON contact.parent_user_id=parent_link.parent_user_id
        WHERE parent_link.person_id=p.id AND contact.identifier_type='PHONE'
          AND contact.normalized_value=p.mobile AND contact.verified_at IS NOT NULL AND contact.retired_at IS NULL
      ) AS mobileVerified,
      EXISTS(
        SELECT 1 FROM person_parent_user_links parent_link
        JOIN parent_pin_credentials credential ON credential.parent_user_id=parent_link.parent_user_id
        WHERE parent_link.person_id=p.id AND credential.status='ACTIVE'
          AND (credential.expires_at IS NULL OR credential.expires_at>?)
          AND (credential.locked_until IS NULL OR credential.locked_until<=?)
      ) AS credentialReady
    FROM persons p LEFT JOIN person_piner_accounts account ON account.person_id=p.id
    WHERE p.id IN (${placeholders})
  `).bind(nowIso, nowIso, ...ids).all<AccountStateRow>();
  const states = new Map(results.map(row => [row.personId, row]));
  return {
    ...page,
    items: page.items.map(item => mapAccount(item, states.get(item.personId))),
  };
}

export async function readPersonAccount(
  db: D1Database,
  input: Omit<PersonAccountListInput, "personId" | "afterPersonId" | "search" | "limit"> & {
    personId: CanonicalId<"person">;
  },
): Promise<PersonAccountListItem | null> {
  const page = await readPersonAccountPage(db, {
    ...input,
    personId: input.personId,
    limit: 1,
  });
  return page.items[0] ?? null;
}

function mapAccount(item: PickerItem, row: AccountStateRow | undefined): PersonAccountListItem {
  const account = row?.status && row.createdAt && row.updatedAt && row.version !== null && row.createdCenterId
    ? {
        status: row.status,
        createdAt: row.createdAt,
        createdByUserId: row.createdByUserId as CanonicalId<"access_user"> | null,
        createdBy: row.createdBy,
        updatedAt: row.updatedAt,
        updatedByUserId: row.updatedByUserId as CanonicalId<"access_user"> | null,
        updatedBy: row.updatedBy,
        version: row.version,
        createdCenterId: row.createdCenterId as CanonicalId<"center">,
      }
    : null;
  const mobileVerified = row?.mobileVerified === 1;
  const credentialReady = row?.credentialReady === 1;
  return {
    ...item,
    account,
    loginReadiness: {
      mobileVerified,
      credentialReady,
      ready: account?.status === "ACTIVE" && mobileVerified && credentialReady,
    },
  };
}

export interface CreatePersonAccountInput {
  context: RequestContext;
  principalUserId: CanonicalId<"access_user">;
  personId: CanonicalId<"person">;
  selectedCenterId: CanonicalId<"center">;
  expectedPersonVersion: number;
  idempotencyKeyHash: string;
  requestFingerprint: string;
  now?: Date;
}

export interface CreatedPersonAccount {
  personId: CanonicalId<"person">;
  status: AccountStatus;
  createdAt: string;
  createdByUserId: CanonicalId<"access_user"> | null;
  updatedAt: string;
  updatedByUserId: CanonicalId<"access_user"> | null;
  createdBy: string | null;
  updatedBy: string | null;
  version: number;
  createdCenterId: CanonicalId<"center">;
}

const CREATE_SCOPE = "identity.person_account.create";

export async function createPersonAccount(db: D1Database, input: CreatePersonAccountInput): Promise<CreatedPersonAccount> {
  if (!Number.isSafeInteger(input.expectedPersonVersion) || input.expectedPersonVersion < 1 ||
      !/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) ||
      !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) invalid();

  const existingReceipt = await readReceipt(db, input.idempotencyKeyHash);
  if (existingReceipt) return replay(existingReceipt, input.requestFingerprint);

  const person = await db.prepare("SELECT version FROM persons WHERE id=?")
    .bind(input.personId).first<{ version: number }>();
  if (!person) notFound();
  if (person.version !== input.expectedPersonVersion) stalePerson();

  const eligibility = await readPersonAccountPickerPage(db, {
    centerId: input.selectedCenterId,
    readableRoles: new Set<PersonAccountRole>(["Student", "Parent", "Guest"]),
    includeInheritedParentScope: true,
    personId: input.personId,
    limit: 1,
    ...(input.now === undefined ? {} : { now: input.now }),
  });
  if (eligibility.items.length === 0) ineligible();

  // PAP-2272 · A second Create Account command for the same eligible Person returns the existing Account.
  const priorAccount = await readCreatedPersonAccount(db, input.personId);
  if (priorAccount) return recordExistingAccountResult(db, input, priorAccount);

  const actor = await db.prepare("SELECT person.full_name AS fullName FROM access_users user JOIN person_staff_member_links link ON link.staff_member_id=user.staff_member_id JOIN persons person ON person.id=link.person_id WHERE user.id=? ORDER BY person.id LIMIT 1")
    .bind(input.principalUserId).first<{ fullName: string | null }>();
  const actorName = actor?.fullName ?? null;
  const at = (input.now ?? new Date()).toISOString();
  const created: CreatedPersonAccount = {
    personId: input.personId,
    status: "ACTIVE",
    createdAt: at,
    createdByUserId: input.principalUserId,
    createdBy: actorName,
    updatedAt: at,
    updatedByUserId: input.principalUserId,
    updatedBy: actorName,
    version: 1,
    createdCenterId: input.selectedCenterId,
  };
  const statements = [
    db.prepare(`INSERT INTO person_piner_accounts(
        person_id,status,created_center_id,person_version_at_creation,
        created_at,created_by_user_id,updated_at,updated_by_user_id,version
      ) VALUES(?,'ACTIVE',?,?,?,?,?,?,1)`)
      .bind(input.personId, input.selectedCenterId, input.expectedPersonVersion, at, input.principalUserId, at, input.principalUserId),
    new AuditRepository(db).prepareAppend(identityAudit(
      input.context,
      "identity.person_account_created",
      "person_piner_account",
      input.personId,
      { personId: input.personId, centerId: input.selectedCenterId, status: "ACTIVE", personVersion: input.expectedPersonVersion },
      at,
    )),
    db.prepare(`INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
      ) VALUES(?,?,?,?,?,?,?)`).bind(
        createCanonicalId<"command_receipt">(), CREATE_SCOPE, input.idempotencyKeyHash,
        input.requestFingerprint, input.personId, JSON.stringify(created), at,
      ),
  ];

  try {
    await new D1AtomicWriter(db).commit(statements);
    return created;
  } catch (cause) {
    const racedReceipt = await readReceipt(db, input.idempotencyKeyHash);
    if (racedReceipt) return replay(racedReceipt, input.requestFingerprint);
    const currentPerson = await db.prepare("SELECT version FROM persons WHERE id=?")
      .bind(input.personId).first<{ version: number }>();
    if (!currentPerson) notFound();
    if (currentPerson.version !== input.expectedPersonVersion) stalePerson();
    const racedAccount = await readCreatedPersonAccount(db, input.personId);
    if (racedAccount) return recordExistingAccountResult(db, input, racedAccount);
    const error = String(cause);
    if (error.includes("PERSON_ACCOUNT_INELIGIBLE")) ineligible();
    if (error.includes("PERSON_ACCOUNT_PERSON_VERSION_MISMATCH")) stalePerson();
    if (error.includes("UNIQUE constraint failed: command_receipts")) replayConflict();
    throw cause;
  }
}

// PAP-2272 · A duplicate command records its stable response without creating a second account or audit event.
async function recordExistingAccountResult(
  db: D1Database,
  input: CreatePersonAccountInput,
  account: CreatedPersonAccount,
): Promise<CreatedPersonAccount> {
  const at = (input.now ?? new Date()).toISOString();
  const result = account;
  try {
    await new D1AtomicWriter(db).commit([
      db.prepare(`INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
      ) VALUES(?,?,?,?,?,?,?)`).bind(
        createCanonicalId<"command_receipt">(), CREATE_SCOPE, input.idempotencyKeyHash,
        input.requestFingerprint, input.personId, JSON.stringify(result), at,
      ),
    ]);
    return result;
  } catch (cause) {
    const racedReceipt = await readReceipt(db, input.idempotencyKeyHash);
    if (racedReceipt) return replay(racedReceipt, input.requestFingerprint);
    throw cause;
  }
}

interface CreatedPersonAccountRow {
  personId: string;
  status: AccountStatus;
  createdAt: string;
  createdByUserId: string | null;
  updatedAt: string;
  updatedByUserId: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  version: number;
  createdCenterId: string;
}

async function readCreatedPersonAccount(db: D1Database, personId: CanonicalId<"person">): Promise<CreatedPersonAccount | null> {
  const row = await db.prepare(`
    SELECT account.person_id AS personId,account.status,account.created_at AS createdAt,
      account.created_by_user_id AS createdByUserId,account.updated_at AS updatedAt,
      account.updated_by_user_id AS updatedByUserId,account.version,account.created_center_id AS createdCenterId,
      (SELECT actor.full_name FROM access_users user
        JOIN person_staff_member_links link ON link.staff_member_id=user.staff_member_id
        JOIN persons actor ON actor.id=link.person_id
        WHERE user.id=account.created_by_user_id ORDER BY actor.id LIMIT 1) AS createdBy,
      (SELECT actor.full_name FROM access_users user
        JOIN person_staff_member_links link ON link.staff_member_id=user.staff_member_id
        JOIN persons actor ON actor.id=link.person_id
        WHERE user.id=account.updated_by_user_id ORDER BY actor.id LIMIT 1) AS updatedBy
    FROM person_piner_accounts account WHERE account.person_id=?
  `).bind(personId).first<CreatedPersonAccountRow>();
  if (!row) return null;
  return {
    personId: row.personId as CanonicalId<"person">,
    status: row.status,
    createdAt: row.createdAt,
    createdByUserId: row.createdByUserId as CanonicalId<"access_user"> | null,
    updatedAt: row.updatedAt,
    updatedByUserId: row.updatedByUserId as CanonicalId<"access_user"> | null,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    version: row.version,
    createdCenterId: row.createdCenterId as CanonicalId<"center">,
  };
}

function readReceipt(db: D1Database, keyHash: string) {
  return db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
    .bind(CREATE_SCOPE, keyHash).first<{ request_fingerprint: string; result_json: string }>();
}
function replay(row: { request_fingerprint: string; result_json: string }, fingerprint: string): CreatedPersonAccount {
  if (row.request_fingerprint !== fingerprint) replayConflict();
  return JSON.parse(row.result_json) as CreatedPersonAccount;
}
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Create Account input is invalid", category: "validation", httpStatus: 400 });
}
function notFound(): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: "Person account target was not found", category: "not_found", httpStatus: 404 });
}
function ineligible(): never {
  throw new DomainError({ code: ErrorCode.IdentityPersonAccountIneligible, message: "Person is not eligible for an account in the selected Center", category: "validation", httpStatus: 422 });
}
function stalePerson(): never {
  throw new DomainError({ code: ErrorCode.IdentityPersonAccountStale, message: "Person changed; refresh before creating the account", category: "conflict", httpStatus: 409 });
}
function replayConflict(): never {
  throw new DomainError({ code: ErrorCode.IdentityPersonAccountIdempotencyConflict, message: "Idempotency key was reused with different Create Account input", category: "conflict", httpStatus: 409 });
}
