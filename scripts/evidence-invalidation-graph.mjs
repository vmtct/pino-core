import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluateEvidenceGraph } from './lib/evidence-invalidation-graph.mjs';

function usage() {
  console.error('Usage: node scripts/evidence-invalidation-graph.mjs <input.json> [output.json]');
  process.exitCode = 2;
}

const [, , inputArg, outputArg] = process.argv;
if (!inputArg) {
  usage();
} else {
  try {
    const inputPath = resolve(inputArg);
    const payload = JSON.parse(await readFile(inputPath, 'utf8'));
    const report = evaluateEvidenceGraph(payload);
    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    if (outputArg) await writeFile(resolve(outputArg), serialized, 'utf8');
    process.stdout.write(serialized);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
