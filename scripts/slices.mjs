import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCare } from './slice-care-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));
const registry = JSON.parse(readFileSync(join(root, 'docs/features/feature-registry.json'), 'utf8'));
const careRecords = listCare({ root, offline: args.offline });
const careByFeature = new Map(careRecords.filter((item) => item.state === 'ACTIVE').map((item) => [item.featureCode, item]));
const byId = new Map(registry.features.map((item) => [item.featureId, item.featureCode]));

let rows = registry.features.map((feature) => {
  const care = careByFeature.get(feature.featureCode) ?? null;
  return { featureCode:feature.featureCode, domain:feature.domain, featureKind:feature.featureKind, title:feature.title,
    implementationStatus:feature.implementationStatus, readinessStatus:feature.readinessStatus,
    care, attention:attention(feature, care), relations:relations(feature) };
});
if (args.domain) rows = rows.filter((row) => row.domain === args.domain);
if (args.activeOnly) rows = rows.filter((row) => row.care);
rows.sort((a,b) => a.domain.localeCompare(b.domain) || a.featureCode.localeCompare(b.featureCode));
if (args.json) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log('PINO CANONICAL SLICES\n');
  console.log('Code'.padEnd(28), 'Domain'.padEnd(12), 'Kind'.padEnd(20), 'Implementation'.padEnd(15), 'Readiness'.padEnd(34), 'Care'.padEnd(10), 'Attention'.padEnd(22), 'Relations');
  for (const row of rows) {
    const care = row.care?.projectCode ?? '—';
    console.log(row.featureCode.padEnd(28), row.domain.padEnd(12), row.featureKind.padEnd(20), row.implementationStatus.padEnd(15), row.readinessStatus.padEnd(34), care.padEnd(10), (row.attention || '—').padEnd(22), row.relations || '—');
    if (row.care?.branch || row.care?.prNumber) {
      console.log(' '.repeat(30), `↳ ${row.care.branch ?? 'no branch'}${row.care.prNumber ? ` / PR #${row.care.prNumber}` : ''}`);
    }
  }
  console.log(`\n${rows.length} slice(s). Use --active-only for current care leases, --domain <DOMAIN>, or --json.`);
}

function attention(feature, care) {
  if (!care) return null;
  if (feature.featureKind === 'LEGACY_SNAPSHOT') return 'CARE_ON_LEGACY';
  if (['RECONSTRUCTED_ONLY','PROPOSAL_ONLY','FOUNDER_REVIEW','APPROVED_NOT_IMPLEMENTATION_READY','READY_WITH_PREREQUISITES'].includes(feature.readinessStatus)) return 'CARE_NOT_IMPLEMENTABLE';
  return null;
}
function relations(feature) {
  const parts=[];
  if (feature.scopeParentFeatureId) parts.push(`child:${byId.get(feature.scopeParentFeatureId) ?? feature.scopeParentFeatureId}`);
  if (feature.supersededByFeatureIds?.length) parts.push(`superseded→${feature.supersededByFeatureIds.map(id => byId.get(id) ?? id).join(',')}`);
  if (feature.overlapsWithFeatureIds?.length) parts.push(`overlap:${feature.overlapsWithFeatureIds.map(id => byId.get(id) ?? id).join(',')}`);
  return parts.join('; ');
}
function parseArgs(values) {
  const parsed={ offline:false, activeOnly:false, json:false, domain:null };
  for (let i=0;i<values.length;i+=1) {
    const value=values[i];
    if (value === '--offline') parsed.offline=true;
    else if (value === '--active-only') parsed.activeOnly=true;
    else if (value === '--json') parsed.json=true;
    else if (value === '--domain') parsed.domain=(values[++i] ?? '').toUpperCase();
    else {
      console.error(`PINO slices blocked: unknown argument ${value}`);
      process.exit(2);
    }
  }
  return parsed;
}
