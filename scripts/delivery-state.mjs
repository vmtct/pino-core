import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluateDeliveryState } from './lib/delivery-state.mjs';

function usage() {
  console.error('Usage: node scripts/delivery-state.mjs <input.json> [output.json]');
  process.exitCode = 2;
}

const [, , inputArg, outputArg] = process.argv;
if (!inputArg) {
  usage();
} else {
  try {
    const inputPath = resolve(inputArg);
    const payload = JSON.parse(await readFile(inputPath, 'utf8'));
    const report = evaluateDeliveryState(payload);
    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    if (outputArg) await writeFile(resolve(outputArg), serialized, 'utf8');
    process.stdout.write(serialized);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
