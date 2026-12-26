import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [file, digest] = process.argv.slice(2);
const raw = fs.readFileSync(file);
assert.equal(createHash('sha256').update(raw).digest('hex'), digest);
const {schema, tags} = JSON.parse(raw);
assert.equal(schema, 'pino.training.tags.v1');
const {modules} = JSON.parse(fs.readFileSync('src/modules/workforce/application/academy-content.json','utf8'));
assert.deepEqual(Object.keys(tags).sort(),modules.map(m=>m.code).sort());
for (const key of Object.values(tags)) assert([null,'tr','se'].includes(key));
fs.writeFileSync('src/modules/global-tags/application/academy-tags.json',JSON.stringify(tags,null,2)+'\n');
