#!/usr/bin/env node
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {reviewLegacyCoreRecoveryBinding} from './production-authority/legacy-core-recovery-binding-review.mjs';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validId = value => typeof value === 'string' && uuid.test(value);
export function decideProductionRollback(input = {}) {
  const oldDeploymentId = text(input.oldDeploymentId);
  const oldVersion = text(input.oldVersion);
  const candidateDeploymentId = text(input.candidateDeploymentId);
  const candidateVersion = text(input.candidateVersion);
  const candidateMarker = text(input.candidateMarker);
  const currentDeploymentId = text(input.currentDeploymentId);
  const currentVersion = text(input.currentVersion);
  const currentMarker = text(input.currentMarker);
  const previousDeploymentId = text(input.previousDeploymentId);
  if (![oldDeploymentId, oldVersion, candidateVersion, candidateMarker, currentDeploymentId, currentVersion].every(Boolean)) return 'REFUSE';
  if (currentVersion === candidateVersion) {
    if (candidateDeploymentId) return currentDeploymentId === candidateDeploymentId ? 'RESTORE' : 'REFUSE';
    return currentDeploymentId !== oldDeploymentId && previousDeploymentId === oldDeploymentId && currentMarker === candidateMarker ? 'RESTORE' : 'REFUSE';
  }
  if (currentVersion === oldVersion) return currentDeploymentId === oldDeploymentId ? 'NOOP' : 'REFUSE';
  return 'REFUSE';
}
// PAP-1017: the executable legacy boundary requires independent provider
// bindings and stable deployment readbacks; the generic classifier stays pure.
export function decideLegacyCoreRollback(input = {}) {
  try {
    if (!input || input.worker !== 'pino-core' || !validId(input.oldDeploymentId) ||
        typeof input.candidateDeploymentId !== 'string' ||
        (input.candidateDeploymentId !== '' && !validId(input.candidateDeploymentId)) ||
        input.candidateDeploymentId === input.oldDeploymentId || input.oldVersion === input.candidateVersion) return 'REFUSE';
    for (const [versionId, versionDetail] of [
      [input.oldVersion, input.oldVersionDetail],
      [input.candidateVersion, input.candidateVersionDetail]
    ]) {
      const binding = reviewLegacyCoreRecoveryBinding({marker: input.candidateMarker, versionId, versionDetail});
      if (binding.status !== 'REVIEW_LEGACY_D1_BINDING_ONLY') return 'REFUSE';
    }
    const initial = deploymentObservation(input.initialDeploymentReadback);
    const latest = deploymentObservation(input.latestDeploymentReadback);
    // Bracketed observations detect drift; they are not an atomic provider CAS.
    if (!initial || !latest || JSON.stringify(initial) !== JSON.stringify(latest)) return 'REFUSE';
    if (latest.currentVersion === input.candidateVersion &&
        (latest.currentMarker !== input.candidateMarker || latest.previousDeploymentId !== input.oldDeploymentId)) return 'REFUSE';
    return decideProductionRollback({...input, ...latest});
  } catch {
    return 'REFUSE';
  }
}
function deploymentObservation(response) {
  if (response?.success !== true || !Array.isArray(response.errors) || response.errors.length !== 0 ||
      !Array.isArray(response.result?.deployments) || response.result.deployments.length === 0) return null;
  const current = response.result.deployments[0];
  if (!current || !validId(current.id) || !Array.isArray(current.versions) || current.versions.length !== 1) return null;
  const version = current.versions[0];
  if (!version || !validId(version.version_id) || version.percentage !== 100) return null;
  if (current.annotations !== undefined &&
      (!current.annotations || typeof current.annotations !== 'object' || Array.isArray(current.annotations))) return null;
  const marker = current.annotations?.['workers/message'] ?? '';
  if (typeof marker !== 'string') return null;
  const previous = response.result.deployments[1];
  if (previous !== undefined && (!previous || !validId(previous.id) || previous.id === current.id)) return null;
  return {
    currentDeploymentId: current.id,
    currentVersion: version.version_id,
    currentMarker: marker,
    previousDeploymentId: previous?.id ?? ''
  };
}
function text(value) { return typeof value === 'string' ? value.trim() : ''; }
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw Error('ARGUMENTS');
    process.stdout.write(decideLegacyCoreRollback(JSON.parse(process.argv[2])) + '\n');
  } catch {
    process.stdout.write('REFUSE\n');
    process.exitCode = 2;
  }
}
