import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

type Row = Record<string, unknown>;
type Slot = "idle" | "garden" | "avatar";
type BondType = "care" | "quest" | "session" | "garden";
type EventAction = "FEED" | "BOND" | "EVOLVE" | "DISPLAY" | "NICKNAME" | "ASSIGN" | "RELEASE";

export interface NutritionPolicy {
  allowAnyCrop: boolean;
  baseCropXp: number;
  favoriteMultiplier: number;
  mutationBonuses: Record<string, number>;
}

export const DEFAULT_NUTRITION_POLICY: NutritionPolicy = Object.freeze({
  allowAnyCrop: true,
  baseCropXp: 10,
  favoriteMultiplier: 1.5,
  mutationBonuses: Object.freeze({ normal: 1, gold: 1.5, prism: 2 }),
});

const STAR_CAPS = [90, 60, 70, 80, 90, 90] as const;

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, category: "validation", httpStatus: 400, message });
}
function conflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, category: "conflict", httpStatus: 409, message });
}
function text(x: unknown, max = 120): string {
  if (typeof x !== "string" || !x.trim() || x.trim() !== x || x.length > max) invalid("Invalid text");
  return x;
}
function integer(x: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < min || x > max) invalid("Invalid number");
  return x;
}
function id(value: unknown): CanonicalId {
  if (typeof value !== "string" || !isCanonicalId(value)) invalid("Canonical ID required");
  return value;
}

type FormSpec = {
  globalId: string;
  genId: string;
  name: string;
  from?: string | null;
  level?: number;
  bond?: number;
  gender?: "F" | "M" | "";
  tradeAlternative?: boolean;
};

type FamilySpec = {
  id: string;
  kind: string;
  stars: number;
  xpPerLevel?: number;
  releasePLS?: number | null;
  food?: Array<{ crop: string; xp: number }>;
  forms: FormSpec[];
};

type GrantMetaRow = {
  id: string;
  species_id: string;
  student_profile_id: string;
  center_id: string;
  kind: "DIRECT" | "EGG";
  hatched_at: string | null;
  family_json: string;
};

type StateRow = {
  grant_id: string;
  student_profile_id: string;
  center_id: string;
  gender: "F" | "M";
  level: number;
  xp: number;
  bond: number;
  bond_tier: number;
  current_form: string;
  display_form: string;
  open_forms_json: string;
  nickname: string;
  slot: Slot;
  traded: number;
  released_at: string | null;
  version: number;
  updated_at: string;
};

export function computeCropXp(
  family: FamilySpec,
  cropKey: string,
  policy: NutritionPolicy = DEFAULT_NUTRITION_POLICY,
): { crop: string; baseCrop: string; mutation: string; isFavorite: boolean; xp: number; source: "species_override" | "policy_az1" } {
  const raw = text(cropKey, 120);
  const [baseCropRaw, mutRaw] = raw.split("@");
  const baseCrop = text(baseCropRaw, 80);
  const mutation = (mutRaw || "normal").toLowerCase();
  const foods = Array.isArray(family.food) ? family.food : [];
  const exact = foods.find(x => x.crop === raw);
  const favBase = foods.find(x => String(x.crop).split("@")[0] === baseCrop);
  const isFavorite = Boolean(exact || favBase);
  if (exact && Number.isSafeInteger(exact.xp) && exact.xp > 0) {
    return { crop: raw, baseCrop, mutation, isFavorite: true, xp: exact.xp, source: "species_override" };
  }
  if (!policy.allowAnyCrop && !isFavorite) invalid("Crop not in species favorite list");
  const favMult = isFavorite ? policy.favoriteMultiplier : 1;
  const mutMult = Object.hasOwn(policy.mutationBonuses, mutation) ? policy.mutationBonuses[mutation]! : 1;
  const xp = Math.max(1, Math.round(policy.baseCropXp * favMult * mutMult));
  return { crop: raw, baseCrop, mutation, isFavorite, xp, source: "policy_az1" };
}

export class CompanionV2Care {
  constructor(
    private readonly db: D1Database,
    private readonly ctx: RequestContext,
    private readonly clock: () => Date = () => new Date(),
  ) {
    if (!ctx.actor || (!("actorId" in ctx.actor) && !("subject" in ctx.actor))) {
      throw new DomainError({ code: ErrorCode.Unauthorized, category: "unauthorized", httpStatus: 401, message: "Authenticated actor required" });
    }
  }

  private actorId(): string {
    const a = this.ctx.actor as { actorId?: string; subject?: string };
    return a.actorId || a.subject || "unknown";
  }

  private async scope(studentRaw: unknown, centerRaw: unknown) {
    const student = id(studentRaw);
    const center = id(centerRaw);
    const ok = await this.db
      .prepare("SELECT 1 FROM pinoria_companion_scope WHERE student_profile_id=? AND center_id=?")
      .bind(student, center)
      .first();
    if (!ok) conflict("Learner not eligible at this Center");
    return { student, center };
  }

  private async loadOwned(grantRaw: unknown, student: CanonicalId, center: CanonicalId) {
    const grantId = id(grantRaw);
    const row = await this.db
      .prepare(
        `SELECT g.id,g.species_id,g.student_profile_id,g.center_id,g.kind,h.hatched_at,r.family_json
         FROM pinoria_companion_grants g
         LEFT JOIN pinoria_companion_hatches h ON h.grant_id=g.id
         JOIN pinoria_companion_species p ON p.id=g.species_id
         JOIN pinoria_companion_revisions r ON r.id=json_extract(p.metadata_json,'$.catalogV2.revisionId')
         WHERE g.id=? AND g.student_profile_id=? AND g.center_id=?`,
      )
      .bind(grantId, student, center)
      .first<GrantMetaRow>();
    if (!row) conflict("Companion not found at this Center");
    if (row.kind === "EGG" && !row.hatched_at) conflict("Companion egg has not hatched yet");
    const family = JSON.parse(row.family_json) as FamilySpec;
    if (!Array.isArray(family.forms) || !family.forms.length) invalid("Species forms missing");
    const existing = await this.db
      .prepare("SELECT * FROM pinoria_companion_v2_states WHERE grant_id=?")
      .bind(grantId)
      .first<StateRow>();
    const initialForm = family.forms[0]!.globalId;
    const state: StateRow = existing ?? {
      grant_id: grantId,
      student_profile_id: student,
      center_id: center,
      gender: "F",
      level: 1,
      xp: 0,
      bond: 0,
      bond_tier: 1,
      current_form: initialForm,
      display_form: initialForm,
      open_forms_json: JSON.stringify([initialForm]),
      nickname: "",
      slot: "idle",
      traded: 0,
      released_at: null,
      version: 0,
      updated_at: this.clock().toISOString(),
    };
    return { grantId, family, state, exists: Boolean(existing) };
  }

  private async replay(student: CanonicalId, keyRaw: unknown, action: EventAction, payload: Row) {
    const key = text(keyRaw, 160);
    const prior = await this.db
      .prepare("SELECT action,payload_json,result_json FROM pinoria_companion_v2_events WHERE student_profile_id=? AND idempotency_key=?")
      .bind(student, key)
      .first<{ action: string; payload_json: string; result_json: string }>();
    if (!prior) return { key, hit: null as Row | null };
    if (prior.action !== action || prior.payload_json !== JSON.stringify(payload)) {
      conflict("Idempotency key reused with different request");
    }
    return { key, hit: { ...(JSON.parse(prior.result_json) as Row), replayed: true } };
  }

  private async commit(
    action: EventAction,
    grantId: CanonicalId,
    student: CanonicalId,
    center: CanonicalId,
    key: string,
    payload: Row,
    exists: boolean,
    prevVersion: number,
    next: StateRow,
    result: Row,
    extra: D1PreparedStatement[] = [],
  ) {
    const eventId = createCanonicalId();
    const nowIso = this.clock().toISOString();
    const nextVersion = prevVersion + 1;
    const stateSql = exists
      ? this.db
          .prepare(
            `UPDATE pinoria_companion_v2_states
             SET level=?,xp=?,bond=?,bond_tier=?,current_form=?,display_form=?,open_forms_json=?,nickname=?,slot=?,traded=?,released_at=?,version=?,updated_at=?
             WHERE grant_id=? AND version=?`,
          )
          .bind(
            next.level, next.xp, next.bond, next.bond_tier, next.current_form, next.display_form,
            next.open_forms_json, next.nickname, next.slot, next.traded, next.released_at,
            nextVersion, nowIso, grantId, prevVersion,
          )
      : this.db
          .prepare(
            `INSERT INTO pinoria_companion_v2_states
             (grant_id,student_profile_id,center_id,gender,level,xp,bond,bond_tier,current_form,display_form,open_forms_json,nickname,slot,traded,released_at,version,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            grantId, student, center, next.gender, next.level, next.xp, next.bond, next.bond_tier,
            next.current_form, next.display_form, next.open_forms_json, next.nickname, next.slot,
            next.traded, next.released_at, nextVersion, nowIso,
          );
    const out = { ...result, version: nextVersion, replayed: false };
    const eventSql = this.db
      .prepare(
        `INSERT INTO pinoria_companion_v2_events
         (id,grant_id,student_profile_id,center_id,idempotency_key,action,payload_json,result_json,actor_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(eventId, grantId, student, center, key, action, JSON.stringify(payload), JSON.stringify(out), this.actorId(), nowIso);
    const audit = new AuditRepository(this.db).prepareAppend(
      createAuditEvent(this.ctx, "PINORIA_COMPANION_" + action, "pinoria_companion", grantId, { student, center, version: nextVersion, ...result }),
    );
    try {
      const results = await this.db.batch([...extra, stateSql, eventSql, audit]);
      const stateWrite = results[extra.length];
      if (exists && stateWrite && typeof stateWrite.meta?.changes === "number" && stateWrite.meta.changes === 0) {
        conflict("Companion state changed, reload before retrying");
      }
    } catch (e) {
      if (e instanceof DomainError) throw e;
      if (/UNIQUE constraint|COMPANION_|GARDEN_|FOREIGN KEY/.test(String(e))) conflict("Companion state changed or ineligible");
      throw e;
    }
    return out;
  }

  async state(studentRaw: unknown, centerRaw: unknown) {
    const { student, center } = await this.scope(studentRaw, centerRaw);
    const rows = await this.db
      .prepare(
        `SELECT g.id grant_id,g.species_id,r.family_json,s.gender,s.level,s.xp,s.bond,s.bond_tier,
                s.current_form,s.display_form,s.open_forms_json,s.nickname,s.slot,s.traded,s.released_at,s.version
         FROM pinoria_companion_grants g
         LEFT JOIN pinoria_companion_hatches h ON h.grant_id=g.id
         JOIN pinoria_companion_species p ON p.id=g.species_id
         JOIN pinoria_companion_revisions r ON r.id=json_extract(p.metadata_json,'$.catalogV2.revisionId')
         LEFT JOIN pinoria_companion_v2_states s ON s.grant_id=g.id
         WHERE g.student_profile_id=? AND g.center_id=? AND (g.kind='DIRECT' OR h.grant_id IS NOT NULL)
         ORDER BY g.granted_at,g.id`,
      )
      .bind(student, center)
      .all<Row>();
    return rows.results.map(row => {
      const family = JSON.parse(String(row.family_json)) as FamilySpec;
      const initialForm = family.forms[0]!.globalId;
      return {
        grantId: row.grant_id,
        speciesId: row.species_id,
        familyId: family.id,
        stars: family.stars,
        cap: STAR_CAPS[family.stars] ?? 90,
        gender: (row.gender as string | null) ?? "F",
        level: (row.level as number | null) ?? 1,
        xp: (row.xp as number | null) ?? 0,
        bond: (row.bond as number | null) ?? 0,
        bondTier: (row.bond_tier as number | null) ?? 1,
        currentForm: (row.current_form as string | null) ?? initialForm,
        displayForm: (row.display_form as string | null) ?? initialForm,
        openForms: typeof row.open_forms_json === "string" ? (JSON.parse(row.open_forms_json) as string[]) : [initialForm],
        nickname: (row.nickname as string | null) ?? "",
        slot: (row.slot as string | null) ?? "idle",
        traded: Boolean(row.traded),
        releasedAt: (row.released_at as string | null) ?? null,
        version: (row.version as number | null) ?? 0,
      };
    });
  }

  async feed(body: Row, keyRaw: unknown, policy: NutritionPolicy = DEFAULT_NUTRITION_POLICY) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const cropKey = text(body.cropKey, 120);
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), cropKey, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "FEED", payload);
    if (hit) return hit;

    const { grantId, family, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    const cap = STAR_CAPS[family.stars] ?? 90;
    if (state.level >= cap) conflict("Companion already reached level cap");
    const xpPerLevel = integer(family.xpPerLevel ?? 10, 1);

    const extra: D1PreparedStatement[] = [];
    if (body.itemId !== undefined) {
      const itemId = id(body.itemId);
      const self = await this.db.prepare("SELECT id FROM pinoria_selfs WHERE student_profile_id=?").bind(student).first<{ id: string }>();
      if (!self) conflict("Learner Pinoria Self required to consume Sky Garden crop");
      const inv = await this.db
        .prepare("SELECT quantity,version FROM pinoria_garden_inventory WHERE self_id=? AND item_id=?")
        .bind(self.id, itemId)
        .first<{ quantity: number; version: number }>();
      if (!inv || inv.quantity < 1) conflict("Insufficient Sky Garden crop");
      extra.push(
        this.db
          .prepare("UPDATE pinoria_garden_inventory SET quantity=quantity-1,version=version+1,updated_at=? WHERE self_id=? AND item_id=? AND version=? AND quantity>=1")
          .bind(this.clock().toISOString(), self.id, itemId, inv.version),
      );
    }

    const info = computeCropXp(family, cropKey, policy);
    const nextXp = state.xp + info.xp;
    const nextLevel = Math.min(cap, 1 + Math.floor(nextXp / xpPerLevel));
    const next: StateRow = { ...state, xp: nextXp, level: nextLevel };
    return this.commit("FEED", grantId, student, center, key, payload, exists, state.version, next, {
      grantId, crop: info.crop, isFavorite: info.isFavorite, mutation: info.mutation, source: info.source,
      xpGained: info.xp, xp: nextXp, level: nextLevel, cap,
    }, extra);
  }

  async bond(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const points = integer(body.points, 1, 100);
    const type = text(body.type, 20) as BondType;
    if (!["care", "quest", "session", "garden"].includes(type)) invalid("Invalid bond source");
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), points, type, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "BOND", payload);
    if (hit) return hit;

    const { grantId, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    const cap = type === "care" || type === "quest" ? 100 : 60;
    const nextBond = Math.max(state.bond, Math.min(cap, state.bond + points));
    const nextTier = Math.min(5, 1 + Math.floor(nextBond / 20));
    const next: StateRow = { ...state, bond: nextBond, bond_tier: nextTier };
    return this.commit("BOND", grantId, student, center, key, payload, exists, state.version, next, {
      grantId, bond: nextBond, bondTier: nextTier, sourceCap: cap,
    });
  }

  async evolve(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const targetForm = text(body.targetForm, 120);
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), targetForm, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "EVOLVE", payload);
    if (hit) return hit;

    const { grantId, family, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    const form = family.forms.find(x => x.from === state.current_form && x.globalId === targetForm);
    if (!form) conflict("Invalid evolution branch");
    if (form.gender && form.gender !== state.gender) conflict("Gender requirement not met");
    if (!(form.tradeAlternative && state.traded === 1)) {
      if (state.level < (form.level ?? 1) || state.bond < (form.bond ?? 0)) {
        conflict("Level or bond requirement not met");
      }
    }
    const open = new Set<string>(JSON.parse(state.open_forms_json) as string[]);
    open.add(form.globalId);
    const next: StateRow = {
      ...state,
      current_form: form.globalId,
      display_form: form.globalId,
      open_forms_json: JSON.stringify([...open]),
    };
    return this.commit("EVOLVE", grantId, student, center, key, payload, exists, state.version, next, {
      grantId, currentForm: form.globalId, displayForm: form.globalId, openForms: [...open],
    });
  }

  async display(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const form = text(body.form, 120);
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), form, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "DISPLAY", payload);
    if (hit) return hit;

    const { grantId, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    const open = JSON.parse(state.open_forms_json) as string[];
    if (!open.includes(form)) conflict("Form has not been unlocked");
    return this.commit("DISPLAY", grantId, student, center, key, payload, exists, state.version, { ...state, display_form: form }, {
      grantId, displayForm: form,
    });
  }

  async nickname(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    if (typeof body.nickname !== "string" || body.nickname.length > 36) invalid("Nickname max 36 characters");
    const nickname = body.nickname.trim();
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), nickname, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "NICKNAME", payload);
    if (hit) return hit;

    const { grantId, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    return this.commit("NICKNAME", grantId, student, center, key, payload, exists, state.version, { ...state, nickname }, {
      grantId, nickname,
    });
  }

  async assign(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const slot = text(body.slot, 20) as Slot;
    if (!["idle", "garden", "avatar"].includes(slot)) invalid("Invalid slot");
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), slot, expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "ASSIGN", payload);
    if (hit) return hit;

    const { grantId, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion has been released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    if (slot !== "idle") {
      const cnt = await this.db
        .prepare("SELECT COUNT(*) AS n FROM pinoria_companion_v2_states WHERE student_profile_id=? AND slot=? AND released_at IS NULL AND grant_id<>?")
        .bind(student, slot, grantId)
        .first<{ n: number }>();
      const limit = slot === "garden" ? 4 : 1;
      if ((cnt?.n ?? 0) >= limit) conflict(slot === "garden" ? "Garden slots full (max 4)" : "Avatar slot already occupied");
    }
    return this.commit("ASSIGN", grantId, student, center, key, payload, exists, state.version, { ...state, slot }, {
      grantId, slot,
    });
  }

  async release(body: Row, keyRaw: unknown) {
    const { student, center } = await this.scope(body.studentProfileId, body.centerId);
    const expectedVersion = integer(body.expectedVersion, 0);
    const payload = { grantId: id(body.grantId), expectedVersion };
    const { key, hit } = await this.replay(student, keyRaw, "RELEASE", payload);
    if (hit) return hit;

    const { grantId, family, state, exists } = await this.loadOwned(body.grantId, student, center);
    if (state.released_at) conflict("Companion already released");
    if (state.version !== expectedVersion) conflict("Stale companion version");
    if (family.stars < 1 || family.stars > 3) conflict("Only 1-3 star companions can be released");
    const plsCredited = integer(family.releasePLS, 1);
    const releasedAt = this.clock().toISOString();
    return this.commit("RELEASE", grantId, student, center, key, payload, exists, state.version, {
      ...state, slot: "idle", released_at: releasedAt,
    }, { grantId, releasedAt, plsCredited });
  }
}
