// PAP-1017 offline config generator. The result is a review artifact.
// Pass the admitted window on stdin and save stdout beside the base config.
import { readFileSync } from 'node:fs';
import { preparePrivateCenterDeployment } from '../../ops/greenfield-private-center-deployment.ts';

try {
  const base = new URL('../../ops/wrangler.greenfield-private-center.json', import.meta.url);
  const config = preparePrivateCenterDeployment(JSON.parse(readFileSync(base, 'utf8')), readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(config, null, 2) + '\n');
} catch (error) {
  const reason = error instanceof Error && /^PRIVATE_CENTER_[A-Z_]+$/.test(error.message)
    ? error.message
    : 'PRIVATE_CENTER_CONFIG_INVALID';
  process.stderr.write(reason + '\n');
  process.exitCode = 1;
}
