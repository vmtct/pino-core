const RISK_ORDER = Object.freeze({ A: 1, B: 2, C: 3 });
const RELEASE_READY_STATES = new Set(["STAGING_READY", "PROD_READY", "LIVE"]);

export function validateReleaseRiskPolicy(policy) {
  const errors = [];
  if (policy?.schemaVersion !== 1) errors.push("release risk policy schemaVersion must be 1");
  if (policy?.authority !== "PLT-RELEASE") errors.push("release risk policy authority must be PLT-RELEASE");
  if (!RISK_ORDER[policy?.defaultRiskClass]) errors.push("release risk policy defaultRiskClass must be A, B, or C");
  if (policy?.defaultRiskClass !== "C") errors.push("release risk policy must fail closed with defaultRiskClass C");

  for (const riskClass of Object.keys(RISK_ORDER)) {
    const definition = policy?.classes?.[riskClass];
    if (!definition) errors.push(`release risk policy missing Class ${riskClass}`);
    if (!definition?.stagingRequirement) errors.push(`Class ${riskClass} missing stagingRequirement`);
    if (!Array.isArray(definition?.requiredEvidence) || definition.requiredEvidence.length === 0) {
      errors.push(`Class ${riskClass} requires non-empty requiredEvidence`);
    }
  }
  for (const [signal, definition] of Object.entries(policy?.signals ?? {})) {
    if (!RISK_ORDER[definition?.minimumRiskClass]) errors.push(`${signal}: invalid minimumRiskClass`);
  }
  return errors;
}
export function resolveReleasePlan(feature, policy) {
  const explicit = feature?.releasePolicy?.riskClass ?? null;
  const riskClass = explicit ?? policy.defaultRiskClass;
  const definition = policy.classes[riskClass];
  return {
    featureCode: feature?.featureCode ?? null,
    featureId: feature?.featureId ?? null,
    readinessStatus: feature?.readinessStatus ?? null,
    riskClass,
    riskLabel: definition.label,
    classificationSource: explicit ? "EXPLICIT" : "DEFAULT_FAIL_CLOSED",
    riskSignals: feature?.releasePolicy?.riskSignals ?? [],
    stagingRequirement: definition.stagingRequirement,
    stagingRequired: definition.stagingRequirement !== "NONE",
    requiredEvidence: [...definition.requiredEvidence],
    productionAuthority: "EXPLICIT_RELEASE_REQUIRED"
  };
}

export function validateFeatureReleasePolicy(feature, policy) {
  const errors = [];
  const releasePolicy = feature?.releasePolicy;
  if (!releasePolicy) {
    if (RELEASE_READY_STATES.has(feature?.readinessStatus)) errors.push("release-ready state requires explicit releasePolicy");
    return errors;
  }
  if (!RISK_ORDER[releasePolicy.riskClass]) errors.push("releasePolicy.riskClass must be A, B, or C");
  if (!Array.isArray(releasePolicy.riskSignals)) errors.push("releasePolicy.riskSignals must be an array");
  if (!String(releasePolicy.rationale ?? "").trim()) errors.push("releasePolicy.rationale is required");

  const effectiveOrder = RISK_ORDER[releasePolicy.riskClass] ?? 0;
  for (const signal of releasePolicy.riskSignals ?? []) {
    const signalPolicy = policy.signals?.[signal];
    if (!signalPolicy) {
      errors.push(`unknown release risk signal ${signal}`);
      continue;
    }
    const minimumOrder = RISK_ORDER[signalPolicy.minimumRiskClass] ?? 99;
    if (effectiveOrder < minimumOrder) {
      errors.push(`${signal} requires at least Class ${signalPolicy.minimumRiskClass}`);
    }
  }
  return errors;
}

export function riskOrder(riskClass) {
  return RISK_ORDER[riskClass] ?? 0;
}
