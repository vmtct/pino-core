import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluateDeliveryState, resolveCanonicalReleaseContext } from './lib/delivery-state.mjs';

function usage() {
  console.error('Usage: node scripts/delivery-state.mjs <input.json> [output.json]');
  process.exitCode = 2;
}

const root = resolve(import.meta.dirname, '..');
const [, , inputArg, outputArg] = process.argv;
if (!inputArg) {
  usage();
} else {
  try {
    const inputPath = resolve(inputArg);
    const payload = JSON.parse(await readFile(inputPath, 'utf8'));
    const riskPolicy = JSON.parse(await readFile(resolve(root, 'docs/release-risk-policy.json'), 'utf8'));
    const registry = JSON.parse(await readFile(resolve(root, 'docs/features/feature-registry.json'), 'utf8'));
    const canonicalRelease = resolveCanonicalReleaseContext({
      featureCode: payload.release?.featureCode,
      registry,
      riskPolicy
    });
    const report = evaluateDeliveryState({
      ...payload,
      release: {
        ...(payload.release ?? {}),
        ...canonicalRelease
      }
    });
    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    if (outputArg) await writeFile(resolve(outputArg), serialized, 'utf8');
    process.stdout.write(serialized);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
