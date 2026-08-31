import { readFileSync } from "node:fs";
import { join } from "node:path";

export function loadDriftProtocol(root) {
  const policy = readJson(join(root, ".pino/agent-policy.json"));
  const ownership = readJson(join(root, policy.ownershipPath));
  const epochs = readJson(join(root, policy.contractEpochPath));
  return { policy, ownership, epochs };
}

export function normalizeRepoPath(value) {
  return String(value ?? "")
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .trim();
}

export function pathMatchesPrefix(file, prefix) {
  const path = normalizeRepoPath(file);
  const rule = normalizeRepoPath(prefix);
  if (!rule) return false;
  if (rule.endsWith("/")) return path.startsWith(rule);
  return path === rule || path.startsWith(rule);
}

export function ownerForPath(repoName, file, ownership) {
  const matches = (ownership.rules ?? [])
    .filter((rule) => rule.repo === repoName && pathMatchesPrefix(file, rule.prefix))
    .sort((left, right) => normalizeRepoPath(right.prefix).length - normalizeRepoPath(left.prefix).length);
  return matches[0]?.owner ?? null;
}

export function contractsForPath(repoName, file, epochs) {
  return (epochs.contracts ?? [])
    .filter((contract) => (contract.paths ?? []).some((rule) => rule.repo === repoName && pathMatchesPrefix(file, rule.prefix)))
    .map((contract) => contract.id);
}

export function contractEpochSnapshot(epochs) {
  return Object.fromEntries((epochs.contracts ?? []).map((contract) => [contract.id, contract.epoch]));
}

export function compareContractEpochSnapshot(recorded, epochs, relevantDomains = []) {
  if (!recorded || typeof recorded !== "object") return [];
  const domains = new Set([...relevantDomains].filter(Boolean));
  const result = [];
  for (const contract of epochs.contracts ?? []) {
    if (!(contract.domains ?? []).some((domain) => domains.has(domain))) continue;
    const before = recorded[contract.id];
    if (Number.isInteger(before) && before !== contract.epoch) {
      result.push({ contractId: contract.id, recorded: before, current: contract.epoch });
    }
  }
  return result;
}

export function classifyDrift({
  repoName,
  incomingPaths,
  localPaths,
  featureDomain,
  dependencyDomains = [],
  protocol,
}) {
  const incoming = uniquePaths(incomingPaths);
  const local = uniquePaths(localPaths);
  if (incoming.length === 0) return emptyClassification();

  const relevantDomains = new Set([featureDomain, ...dependencyDomains].filter(Boolean));
  const incomingContracts = collectContracts(repoName, incoming, protocol.epochs);
  const localContracts = collectContracts(repoName, local, protocol.epochs);
  const relevantIncomingContracts = [...incomingContracts].filter((id) => contractTouchesDomains(id, relevantDomains, protocol.epochs));
  const contractCollisions = [...incomingContracts].filter((id) => localContracts.has(id));
  const incomingOwnerByPath = new Map(
    incoming.map((file) => [file, ownerForPath(repoName, file, protocol.ownership)]),
  );
  const incomingOwned = incoming
    .map((file) => ({ file, owner: incomingOwnerByPath.get(file) }))
    .filter((item) => item.owner);
  const relevantOwnedPaths = incomingOwned.filter((item) => relevantDomains.has(item.owner));
  const sharedPrefixes = protocol.policy.sharedPrefixesByRepository?.[repoName] ?? [];
  const sharedIncomingPaths = incoming.filter((file) => {
    const owner = incomingOwnerByPath.get(file);
    return (!owner || owner === "PLATFORM") && sharedPrefixes.some((prefix) => pathMatchesPrefix(file, prefix));
  });
  const exactFileOverlaps = incoming.filter((file) => local.includes(file));
  const destructivePrefixes = protocol.policy.destructiveCollisionPrefixesByRepository?.[repoName] ?? [];
  const destructiveCollisions = [];

  for (const prefix of destructivePrefixes) {
    const incomingUnderPrefix = incoming.filter((file) => pathMatchesPrefix(file, prefix));
    const localUnderPrefix = local.filter((file) => pathMatchesPrefix(file, prefix));
    if (incomingUnderPrefix.length && localUnderPrefix.length) {
      destructiveCollisions.push({ prefix, incoming: incomingUnderPrefix, local: localUnderPrefix });
    }
  }

  let level = "SAFE";
  const reasons = [];
  if (destructiveCollisions.length) {
    level = "DESTRUCTIVE";
    reasons.push("protected path collision between current slice and canonical main");
  } else if (
    exactFileOverlaps.length ||
    contractCollisions.length ||
    relevantIncomingContracts.length ||
    relevantOwnedPaths.length ||
    sharedIncomingPaths.length
  ) {
    level = "CONTRACT";
    if (exactFileOverlaps.length) reasons.push("same files changed on slice and canonical main");
    if (contractCollisions.length) reasons.push("same contract bundles changed on slice and canonical main");
    if (relevantIncomingContracts.length) reasons.push("canonical main changed contracts relevant to this feature");
    if (relevantOwnedPaths.length) reasons.push("canonical main changed code owned by this feature or a platform dependency");
    if (sharedIncomingPaths.length) reasons.push("canonical main changed shared repository paths");
  } else {
    reasons.push("canonical main changes are outside relevant ownership and shared contract boundaries");
  }

  return {
    level,
    action: actionForLevel(level),
    reasons,
    incomingPathCount: incoming.length,
    localPathCount: local.length,
    incomingContracts: [...incomingContracts].sort(),
    localContracts: [...localContracts].sort(),
    relevantIncomingContracts: relevantIncomingContracts.sort(),
    contractCollisions: contractCollisions.sort(),
    relevantOwnedPaths,
    sharedIncomingPaths,
    exactFileOverlaps,
    destructiveCollisions,
  };
}

export function escalateForEpochDrift(classification, epochDrift) {
  if (!epochDrift?.length || classification.level === "DESTRUCTIVE") return classification;
  if (classification.level === "NONE" || classification.level === "SAFE") {
    return {
      ...classification,
      level: "CONTRACT",
      action: actionForLevel("CONTRACT"),
      reasons: [...classification.reasons, "recorded contract epoch is stale"],
      epochDrift,
    };
  }
  return { ...classification, epochDrift };
}

export function validateDriftProtocol(protocol, registryDomains = []) {
  const errors = [];
  const allowedDomains = new Set(registryDomains);
  if (protocol.policy?.schemaVersion !== 1) errors.push("agent-policy schemaVersion must be 1");
  if (protocol.ownership?.schemaVersion !== 1) errors.push("domain-ownership schemaVersion must be 1");
  if (protocol.epochs?.schemaVersion !== 1) errors.push("contract-epochs schemaVersion must be 1");
  if (protocol.policy?.canonicalBranch !== "main") errors.push("canonicalBranch must remain main");
  const seenContracts = new Set();
  for (const contract of protocol.epochs?.contracts ?? []) {
    if (!contract.id || seenContracts.has(contract.id)) errors.push(`duplicate or missing contract id: ${contract.id ?? "<missing>"}`);
    seenContracts.add(contract.id);
    if (!Number.isInteger(contract.epoch) || contract.epoch < 1) errors.push(`${contract.id}: epoch must be a positive integer`);
    if (!Array.isArray(contract.paths) || contract.paths.length === 0) errors.push(`${contract.id}: paths are required`);
    for (const domain of contract.domains ?? []) {
      if (!allowedDomains.has(domain)) errors.push(`${contract.id}: unknown domain ${domain}`);
    }
  }

  for (const rule of protocol.ownership?.rules ?? []) {
    if (!rule.repo || !rule.prefix || !rule.owner) errors.push("ownership rules require repo + prefix + owner");
    if (rule.owner && !allowedDomains.has(rule.owner)) errors.push(`ownership rule ${rule.repo}:${rule.prefix} has unknown owner ${rule.owner}`);
  }
  return errors;
}

function collectContracts(repoName, paths, epochs) {
  const result = new Set();
  for (const file of paths) {
    for (const contract of contractsForPath(repoName, file, epochs)) result.add(contract);
  }
  return result;
}

function contractTouchesDomains(contractId, domains, epochs) {
  const contract = (epochs.contracts ?? []).find((item) => item.id === contractId);
  return Boolean(contract?.domains?.some((domain) => domains.has(domain)));
}

function uniquePaths(values) {
  return [...new Set((values ?? []).map(normalizeRepoPath).filter(Boolean))].sort();
}

function actionForLevel(level) {
  if (level === "NONE") return "CONTINUE";
  if (level === "SAFE") return "CONTINUE_WITHOUT_SYNC";
  if (level === "CONTRACT") return "AGENT_RECONCILE";
  return "HUMAN_REVIEW";
}

function emptyClassification() {
  return {
    level: "NONE",
    action: "CONTINUE",
    reasons: ["canonical main has no incoming changes relative to this slice"],
    incomingPathCount: 0,
    localPathCount: 0,
    incomingContracts: [],
    localContracts: [],
    relevantIncomingContracts: [],
    contractCollisions: [],
    relevantOwnedPaths: [],
    sharedIncomingPaths: [],
    exactFileOverlaps: [],
    destructiveCollisions: [],
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}
