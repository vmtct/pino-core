// PAP-2944 Sky Garden. Server timestamps in milliseconds. First due is explicit per phase.
type Phase = { firstDueAt: number; intervalMs: number; maxCycles: number; nextPhaseKey: string };
export function projectGardenCycles(phase: Phase, settled: number, at: number) {
  const {firstDueAt,intervalMs,maxCycles,nextPhaseKey}=phase;
  if (![firstDueAt,intervalMs,maxCycles,settled,at].every(Number.isSafeInteger) ||
      firstDueAt<0 || at<0 || intervalMs<1 || maxCycles<1 || settled<0 || settled>maxCycles ||
      !nextPhaseKey.trim()) throw new RangeError("Invalid Garden phase");
  const finalAt=firstDueAt+(maxCycles-1)*intervalMs;
  if (!Number.isSafeInteger(finalAt)) throw new RangeError("Invalid Garden cutoff");
  const completed=at<firstDueAt ? 0 : at>=finalAt ? maxCycles : 1+Math.floor((at-firstDueAt)/intervalMs);
  if (settled>completed) throw new RangeError("Stale Garden clock");
  return {
    completed,
    due:completed-settled,
    firstUnpaid:completed>settled ? settled+1 : null,
    nextDueAt:completed===maxCycles ? null : firstDueAt+completed*intervalMs,
    transition:completed===maxCycles ? {phaseKey:nextPhaseKey,effectiveAt:finalAt} : null
  };
}
