/** PAP-3177. Exact role defaults for controlled Center rollout. These keys
 * alone confer no leadership and never replace the active assignment proof. */
/** Workspace permission must be granted explicitly to a custom Center role; no implicit default. */
export const STATION_SHIFT_WORKSPACE_KEY = "workforce.station_shift.workspace_access" as const;
export const STATION_SHIFT_KEYS = ["workforce.station_shift.view_self", "workforce.station_shift.confirm_self"] as const;
export const STATION_SHIFT_DEFAULTS = {
  manager: STATION_SHIFT_KEYS,
  "pa-staff": STATION_SHIFT_KEYS,
} as const;

export function stationShiftRolePlan(roleKey:string, current:readonly string[]){
  if(roleKey!=="manager"&&roleKey!=="pa-staff")throw new Error("STATION_ROLE_DENIED");
  if(new Set(current).size!==current.length)throw new Error("STATION_ROLE_DUPLICATE");
  return [...new Set([...current,...STATION_SHIFT_DEFAULTS[roleKey]])].sort();
}
