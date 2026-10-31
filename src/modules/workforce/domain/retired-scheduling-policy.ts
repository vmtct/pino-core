/** PAP-1197: Legacy policy streams are immutable history, not active scheduling configuration.
 *  Preserve the registered definitions so authorized audit readers may inspect old versions. */
const retired = new Set(["AVAILABILITY_WINDOW_V1", "PLANNING_WINDOW_V1", "AVAILABILITY_ELIGIBILITY"]);

export function isRetiredSchedulingPolicy(definition: {domain:string;key:string}): boolean {
  return definition.domain === "workforce" && retired.has(definition.key);
}
/** Old Policy Center operations must never mutate the retired scheduling policies. */
export function mayAccessSchedulingPolicyRoute(
  definition: {domain:string;key:string}, method:string,tail:string,
): boolean {
  return !isRetiredSchedulingPolicy(definition) || (method === "GET" && tail === "stream");
}
