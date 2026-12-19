// Staging candidate only. No transport binding until Person cutover and explicit TV balance ACL.
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import type { TvPresenceAvatarScope } from "./pinoria-tv-presence-avatar-frame";

type StaffBalancePort = Readonly<{
  db: D1Database;
  // Dedicated balance admission, never inferred from avatar visibility.
  canDisplayStaffPls: (scope: TvPresenceAvatarScope) => Promise<boolean>;
}>;

const query = `
  SELECT b.balance, ps.person_id, t.staff_member_id, c.epoch
  FROM workforce_timekeeping_sessions t
  JOIN person_staff_member_links pl ON pl.staff_member_id=t.staff_member_id
  JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.status='ACTIVE'
  JOIN candidate_person_pls_balances b ON b.person_id=ps.person_id
  JOIN candidate_person_pls_cutover_control c ON c.id=1 AND c.mode='PERSON'
  WHERE t.id=? AND t.center_id=? AND t.status='OPEN' AND ps.id=?
    AND (SELECT COUNT(*) FROM person_staff_member_links l WHERE l.staff_member_id=t.staff_member_id)=1
  LIMIT 2`;

type Row = { balance: number; person_id: string; staff_member_id: string; epoch: number };

export async function readTvStaffPlsCandidate(input: TvPresenceAvatarScope, port: StaffBalancePort) {
  const scope = Object.freeze({ ...input });
  if (scope.actorType !== "STAFF" || scope.sourceType !== "TIMEKEEPING_SESSION" ||
      !isCanonicalId(scope.centerId) || !isCanonicalId(scope.selfId) || !isCanonicalId(scope.sourceId)) return null;
  const read = async () => {
    const rows = await port.db.prepare(query).bind(scope.sourceId, scope.centerId, scope.selfId).all<Row>();
    return rows.results.length === 1 ? rows.results[0] : undefined;
  };
  if (await port.canDisplayStaffPls(scope) !== true) return null;
  const first = await read();
  if (!first || !Number.isSafeInteger(first.balance) || await port.canDisplayStaffPls(scope) !== true) return null;
  const last = await read();
  if (!last || first.person_id !== last.person_id || first.staff_member_id !== last.staff_member_id ||
      first.epoch !== last.epoch || first.balance !== last.balance) return null;
  return { plsBalance: last.balance };
}
