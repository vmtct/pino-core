import crypto from 'node:crypto';
import fs from 'node:fs';

export const MIGRATION_EVIDENCE_PATHS = Object.freeze([
  'migrations/',
  '.github/workflows/core-production-migrations-0081-0085.yml',
  '.github/workflows/core-production-migrations-0086-0087.yml',
  '.github/workflows/core-production-migration-0088.yml',
  '.github/workflows/core-production-migration-0089.yml',
  '.github/workflows/core-production-migration-0090.yml',
  'scripts/prod-migration-wave-0081-0085.mjs',
  'scripts/prod-migration-wave-0086-0087.mjs',
  'scripts/prod-migration-0088.mjs',
  'scripts/prod-migration-0089.mjs',
  'scripts/prod-migration-0090.mjs',
  'wrangler.jsonc',
]);

function fail(message) {
  const error = new Error(message);
  error.code = 'MIGRATION_EVIDENCE_FINGERPRINT_HOLD';
  throw error;
}

function included(path) {
  return MIGRATION_EVIDENCE_PATHS.some((entry) => entry.endsWith('/') ? path.startsWith(entry) : path === entry);
}

export function fingerprintGitTree(treeDocument) {
  const entries = (treeDocument?.tree ?? [])
    .filter((entry) => entry?.type === 'blob' && typeof entry?.path === 'string' && included(entry.path))
    .map((entry) => ({ mode: String(entry.mode ?? ''), path: entry.path, sha: String(entry.sha ?? '') }))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (entries.length === 0) fail('Migration dependency tree is empty.');
  for (const entry of entries) {
    if (!/^[0-9a-f]{40}$/.test(entry.sha)) fail(`Migration dependency blob SHA is invalid for ${entry.path}.`);
  }

  const payload = entries.map((entry) => `${entry.mode} ${entry.sha}\t${entry.path}`).join('\n') + '\n';
  return {
    schemaVersion: 1,
    domain: 'DATABASE_MIGRATION',
    fingerprint: crypto.createHash('sha256').update(payload).digest('hex'),
    entryCount: entries.length,
    paths: entries.map((entry) => entry.path),
  };
}

function args(values) {
  const out = {};
  for (let i = 0; i < values.length; i += 1) {
    if (!values[i].startsWith('--')) continue;
    out[values[i].slice(2)] = values[++i];
  }
  return out;
}

if (import.meta.url === 'file://' + process.argv[1]) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    const a = args(rest);
    if (command !== 'fingerprint') fail('Unknown command.');
    if (!a['tree-file']) fail('Missing --tree-file.');
    console.log(JSON.stringify(fingerprintGitTree(JSON.parse(fs.readFileSync(a['tree-file'], 'utf8')))));
  } catch (error) {
    console.error('MIGRATION_EVIDENCE_FINGERPRINT: HOLD ' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
}
