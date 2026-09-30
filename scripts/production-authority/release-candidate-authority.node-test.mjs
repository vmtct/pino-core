import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {isReleaseCompatibilityPath,proveReleaseCandidateAuthority} from './release-candidate-authority.mjs';

function g(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8'}).trim();}
function fixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pino-release-lineage-'));
  g(dir,'init','-q'); g(dir,'config','user.email','test@example.com'); g(dir,'config','user.name','PINO Test');
  fs.mkdirSync(path.join(dir,'src'),{recursive:true});
  fs.mkdirSync(path.join(dir,'migrations'),{recursive:true});
  fs.mkdirSync(path.join(dir,'.github/workflows'),{recursive:true});
  fs.mkdirSync(path.join(dir,'scripts/production-authority'),{recursive:true});
  fs.writeFileSync(path.join(dir,'src/app.js'),'export const app=1;\n');
  fs.writeFileSync(path.join(dir,'wrangler.jsonc'),'{}\n');
  fs.writeFileSync(path.join(dir,'migrations/0094_base.sql'),'SELECT 1;\n');
  fs.writeFileSync(path.join(dir,'.github/workflows/core-production-migration-0094.yml'),'name: 0094\n');
  fs.writeFileSync(path.join(dir,'scripts/production-authority/migration-authority.mjs'),'export const v=1;\n');
  g(dir,'add','.'); g(dir,'commit','-qm','candidate');
  return{dir,candidate:g(dir,'rev-parse','HEAD')};
}
test('exact current main remains releasable',()=>{const f=fixture();try{
  const r=proveReleaseCandidateAuthority({repoRoot:f.dir,candidate:f.candidate,currentMain:f.candidate});
  assert.equal(r.authorityKind,'CURRENT_MAIN_EXACT');
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('app-only main advancement preserves frozen candidate authority',()=>{const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'src/app.js'),'export const app=2;\n');g(f.dir,'add','.');g(f.dir,'commit','-qm','app only');
  const r=proveReleaseCandidateAuthority({repoRoot:f.dir,candidate:f.candidate,currentMain:g(f.dir,'rev-parse','HEAD')});
  assert.equal(r.authorityKind,'FROZEN_MAIN_ANCESTOR_COMPATIBLE');assert.deepEqual(r.incompatiblePaths,[]);
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
for(const [name,file,content] of [
  ['new migration','migrations/0098_new.sql','SELECT 2;\n'],
  ['wrangler drift','wrangler.jsonc','{"name":"changed"}\n'],
  ['migration workflow drift','.github/workflows/core-production-migration-0094.yml','name: changed\n'],
  ['migration authority drift','scripts/production-authority/migration-authority.mjs','export const v=2;\n'],
])test(name+' blocks frozen ancestor release',()=>{const f=fixture();try{
  const p=path.join(f.dir,file);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,content);g(f.dir,'add','.');g(f.dir,'commit','-qm',name);
  assert.throws(()=>proveReleaseCandidateAuthority({repoRoot:f.dir,candidate:f.candidate,currentMain:g(f.dir,'rev-parse','HEAD')}),/production-compatibility drift/i);
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('sibling/non-ancestor candidate is rejected',()=>{const f=fixture();try{
  g(f.dir,'checkout','-qb','sibling',f.candidate);fs.writeFileSync(path.join(f.dir,'src/sibling.js'),'x\n');g(f.dir,'add','.');g(f.dir,'commit','-qm','sibling');const sibling=g(f.dir,'rev-parse','HEAD');
  g(f.dir,'checkout','-q','master');fs.writeFileSync(path.join(f.dir,'src/main.js'),'y\n');g(f.dir,'add','.');g(f.dir,'commit','-qm','main');
  assert.throws(()=>proveReleaseCandidateAuthority({repoRoot:f.dir,candidate:sibling,currentMain:g(f.dir,'rev-parse','HEAD')}),/not an ancestor/i);
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('compatibility path classifier is narrow and fail-closed on production schema/config',()=>{
  assert.equal(isReleaseCompatibilityPath('src/index.ts'),false);
  assert.equal(isReleaseCompatibilityPath('migrations/0098_x.sql'),true);
  assert.equal(isReleaseCompatibilityPath('wrangler.jsonc'),true);
  assert.equal(isReleaseCompatibilityPath('.github/workflows/core-production-migration-0094.yml'),true);
  assert.equal(isReleaseCompatibilityPath('scripts/production-authority/migration-authority.mjs'),true);
});
test('release workflow delegates main drift decision to frozen-candidate authority helper',()=>{
  const source=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  assert.match(source,/release-candidate-authority\.mjs verify/);
  assert.doesNotMatch(source,/\[ "\$core_sha" = "\$main_sha" \]/);
});
