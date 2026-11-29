// PAP-1017 / PAP-184 GOV. Read-only preflight evidence validation; never authorizes deployment.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function sourceManifest(cwd, ref='HEAD') {
  const git=(...args)=>execFileSync('git',args,{cwd,maxBuffer:32*1024*1024});
  const sha=git('rev-parse',ref).toString().trim();
  if(!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid source SHA');
  const names=git('ls-tree','--name-only',sha+':migrations').toString().trim().split(/\r?\n/).filter(n=>n.endsWith('.sql')).sort();
  if(!names.length || new Set(names).size!==names.length) throw Error('Invalid migration source');
  const h=createHash('sha256');
  for(const name of names){h.update(name+'\n');h.update(git('show',sha+':migrations/'+name));}
  return {sha,names,digest:h.digest('hex')};
}

export function verifyFreshSchema(source, expected, observed) {
  const reasons=[];
  const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if(!uuid.test(expected.candidateDbId??'') || !uuid.test(expected.liveDbId??'') || expected.candidateDbId===expected.liveDbId) reasons.push('INVALID_ISOLATION');
  if(observed.candidateDbId!==expected.candidateDbId || observed.liveDbId!==expected.liveDbId) reasons.push('BINDING_DRIFT');
  if(source.sha!==expected.sha || source.digest!==expected.digest) reasons.push('SOURCE_DRIFT');
  if(!Array.isArray(observed.ledger) || !eq([...observed.ledger].sort(),source.names)) reasons.push('LEDGER_MISMATCH');
  if(observed.foreignKeyViolations!==0) reasons.push('FK_VIOLATIONS_OR_MISSING');
  for(const table of ['access_users','access_staff_password_credentials','parent_users','persons','workforce_staff_members','centers','access_roles','access_role_assignments','student_profiles','subscriptions','running_classes']) {
    if(observed.counts?.[table]!==0) reasons.push('NOT_BLANK:'+table);
  }
  return {status:reasons.length?'FAIL':'PASS_SCHEMA_ONLY',reasons,sha:source.sha,digest:source.digest,migrations:source.names.length,releaseAuthorized:false};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [expectedPath, observedPath]=process.argv.slice(2);
  if(!expectedPath||!observedPath) throw Error('Usage: node fresh-d1-preflight.mjs expected.json observed.json');
  const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const result=verifyFreshSchema(sourceManifest(process.cwd()),read(expectedPath),read(observedPath));
  console.log(JSON.stringify(result));
  if(result.status!=='PASS_SCHEMA_ONLY') process.exitCode=1;
}
