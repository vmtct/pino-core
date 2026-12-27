// PAP-1438: server-side selection. Only the verified House policy supplies the target.
export type AdTarget = Readonly<{selectedCenterId: string; policyRef: string; type: "Ambient Welcome"}>;
export type AdCreative = Readonly<{
  id: string; mime: string; bytes: number; seconds: number; approved: boolean;
}>;
export type AdCampaign = Readonly<{
  id: string; revision: number; centerId: string; policyRef: string;
  active: boolean; startMs: number; endMs: number; priority: number;
  gapMinutes: number; hourlyLimit: number; dailyLimit: number;
  weekdays: readonly number[]; windows: readonly (readonly [number, number])[];
  exclusions: readonly string[]; media: readonly AdCreative[];
}>;
export type AdReceipt = Readonly<{
  playId: string; centerId: string; policyRef: string; campaignId: string;
  creativeId: string; startedMs: number; outcome: "started" | "completed" | "interrupted" | "skipped";
}>;
const minute = 60000;
const day = 1440 * minute;
const bounded = (n: number, max: number, min = 1) => Number.isSafeInteger(n) && n >= min && n <= max;
const validId = (id: string) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
function safeMedia(m: AdCreative): boolean {
  return m.approved === true && validId(m.id) && bounded(m.bytes, 20000000)
    && bounded(m.seconds, 60) && ["image/jpeg","image/png","image/webp","video/mp4"].includes(m.mime);
}

// Vietnam uses UTC+7 year-round. Half-open intervals keep adjacent windows disjoint.
export function selectHouseAd(target: AdTarget, at: number, campaigns: readonly AdCampaign[],
  history: readonly AdReceipt[]) {
  if (target.type !== "Ambient Welcome" || !target.selectedCenterId ||
      target.policyRef !== "tvp2-house-ambient-" + target.selectedCenterId ||
      !bounded(at, 8640000000000000 - day)) return null;
  const local = new Date(at + 420 * minute);
  const date = local.toISOString().slice(0,10);
  const clock = local.getUTCHours() * 60 + local.getUTCMinutes();
  const midnight = Math.floor(local.getTime() / day) * day - 420 * minute;
  const unique = new Map<string, AdReceipt>();
  for (const r of history) {
    if (r.centerId !== target.selectedCenterId || r.policyRef !== target.policyRef) continue;
    if (!validId(r.playId) || !bounded(r.startedMs, at)) return null;
    const old = unique.get(r.playId);
    if (old && (old.startedMs !== r.startedMs || old.campaignId !== r.campaignId ||
        old.creativeId !== r.creativeId)) return null;
    unique.set(r.playId, r);
  }
  // Interrupted starts also consume a slot, so reconnect cannot immediately replay them.
  const plays = [...unique.values()].sort((a,b) => b.startedMs - a.startedMs);
  const last = plays[0];
  const pool = [];
  for (const c of campaigns) {
    if (c.active !== true || c.centerId !== target.selectedCenterId || c.policyRef !== target.policyRef ||
        !validId(c.id) || !bounded(c.revision, Number.MAX_SAFE_INTEGER) || !bounded(c.priority,10) ||
        !bounded(c.startMs,at) || !bounded(c.endMs,Number.MAX_SAFE_INTEGER) || at >= c.endMs ||
        !bounded(c.gapMinutes,1440) || !bounded(c.hourlyLimit,60) || !bounded(c.dailyLimit,1440) ||
        !c.weekdays.every(d => bounded(d,6,0)) || !c.weekdays.includes(local.getUTCDay()) ||
        c.exclusions.includes(date) || !c.windows.every(([a,b]) => bounded(a,1439,0) && bounded(b,1440) && a < b) ||
        (c.windows.length && !c.windows.some(([a,b]) => a <= clock && clock < b))) continue;
    const prior = plays.filter(p => p.campaignId === c.id);
    const recent = prior[0];
    if ((recent && at - recent.startedMs < c.gapMinutes * minute) ||
        prior.filter(p => p.startedMs > at - 60 * minute).length >= c.hourlyLimit ||
        prior.filter(p => p.startedMs >= midnight).length >= c.dailyLimit) continue;
    const media = c.media.filter(m => safeMedia(m) && at + m.seconds * 1000 <= c.endMs);
    const index = media.findIndex(m => m.id === recent?.creativeId);
    const ordered = [...media.slice(index+1),...media.slice(0,index+1)];
    const item = ordered.find(m => m.id !== last?.creativeId) ?? ordered[0];
    if (item) pool.push({c,item,repeat:Number(item.id === last?.creativeId),previous:recent?.startedMs ?? 0});
  }
  const winner = pool.sort((a,b) => a.repeat-b.repeat || b.c.priority-a.c.priority ||
    a.previous-b.previous || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0))[0];
  if (!winner) return null;
  const {c,item} = winner;
  return {campaignId:c.id, revision:c.revision, creativeId:item.id, mime:item.mime,
    seconds:item.seconds, expiresAtMs:Math.min(c.endMs,at+minute)};
}
