const RISK_ORDER = Object.freeze({ A: 1, B: 2, C: 3 });
const RELEASE_READY_STATES = new Set(["STAGING_READY", "PROD_READY", "LIVE"]);
const STAGING_FLOOR = Object.freeze({ A: "NONE", B: "EPHEMERAL_SMOKE", C: "FULL_E2E" });
const SIGNAL_FLOOR = Object.freeze({
  STATIC_OR_READ_ONLY: "A",
  BOUNDED_RUNTIME_MUTATION: "B",
  MULTI_SURFACE_COMPOSITION: "B",
  DATABASE_OR_DATA_MIGRATION: "C",
  AUTHN_OR_AUTHZ: "C",
  CROSS_RUNTIME: "C",
  EXTERNAL_INTEGRATION: "C",
  COMPLEX_BROWSER_JOURNEY: "C"
});
const EVIDENCE_FLOOR = Object.freeze({
  A: ["EXACT_ARTIFACT", "CI_PASS", "SPEC_CODE_TEST_REVIEW", "PRODUCTION_ROLLBACK_READY", "PRODUCTION_SMOKE"],
  B: ["EXACT_ARTIFACT", "CI_PASS", "SPEC_CODE_TEST_REVIEW", "EPHEMERAL_STAGING_SMOKE", "PRODUCTION_ROLLBACK_READY", "PRODUCTION_SMOKE"],
  C: ["EXACT_ARTIFACT", "CI_PASS", "SPEC_CODE_TEST_REVIEW", "FULL_STAGING_E2E", "PRODUCTION_PREFLIGHT", "CONTROLLED_PROMOTION", "PRODUCTION_ROLLBACK_READY", "PRODUCTION_SMOKE"]
});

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
    else if (definition.stagingRequirement !== STAGING_FLOOR[riskClass]) errors.push(`Class ${riskClass} stagingRequirement must be ${STAGING_FLOOR[riskClass]}`);
    if (!Array.isArray(definition?.requiredEvidence) || definition.requiredEvidence.length === 0) {
      errors.push(`Class ${riskClass} requires non-empty requiredEvidence`);
    } else {
      for (const evidence of EVIDENCE_FLOOR[riskClass]) {
        if (!definition.requiredEvidence.includes(evidence)) errors.push(`Class ${riskClass} missing required evidence ${evidence}`);
      }
    }
  }
  const policySignals = Object.keys(policy?.signals ?? {});
  for (const signal of Object.keys(SIGNAL_FLOOR)) {
    const actual = policy?.signals?.[signal]?.minimumRiskClass;
    if (actual !== SIGNAL_FLOOR[signal]) errors.push(`${signal}: minimumRiskClass must be ${SIGNAL_FLOOR[signal]}`);
  }
  for (const signal of policySignals) {
    if (!(signal in SIGNAL_FLOOR)) errors.push(`${signal}: unsupported release risk signal`);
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
  else if (releasePolicy.riskSignals.length === 0) errors.push("releasePolicy.riskSignals must name at least one canonical signal");
  else if (new Set(releasePolicy.riskSignals).size !== releasePolicy.riskSignals.length) errors.push("releasePolicy.riskSignals must not contain duplicates");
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
