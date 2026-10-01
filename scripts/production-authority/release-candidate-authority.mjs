import {spawnSync} from 'node:child_process';

const SHA=/^[0-9a-f]{40}$/;
function hold(message){const e=new Error(message);e.code='RELEASE_CANDIDATE_AUTHORITY_HOLD';throw e;}
function git(repoRoot,args,{allowStatus1=false}={}){
  const cp=spawnSync('git',['-C',repoRoot,...args],{encoding:'utf8'});
  if(cp.error||cp.status==null)hold('Git release lineage proof did not complete.');
  if(cp.status===1&&allowStatus1)return{status:1,stdout:String(cp.stdout||''),stderr:String(cp.stderr||'')};
  if(cp.status!==0)hold('Git release lineage proof failed: '+String(cp.stderr||cp.stdout||args.join(' ')).trim());
  return{status:cp.status,stdout:String(cp.stdout||''),stderr:String(cp.stderr||'')};
}
export function isReleaseCompatibilityPath(path){
  return path==='wrangler.jsonc' ||
    path.startsWith('migrations/') ||
    path.startsWith('.github/workflows/core-production-migration') ||
    path.startsWith('scripts/prod-migration') ||
    path==='scripts/production-authority/migration-authority.mjs';
}
export function proveReleaseCandidateAuthority({repoRoot,candidate,currentMain}){
  if(!SHA.test(candidate)||!SHA.test(currentMain))hold('Candidate/current main SHA is invalid.');
  if(candidate===currentMain)return{
    status:'PASS',authorityKind:'CURRENT_MAIN_EXACT',candidateSha:candidate,currentMainSha:currentMain,
    changedPaths:[],incompatiblePaths:[]
  };
  const ancestry=git(repoRoot,['merge-base','--is-ancestor',candidate,currentMain],{allowStatus1:true});
  if(ancestry.status===1)hold('Requested release SHA is not an ancestor of current main.');
  const changed=git(repoRoot,['diff','--name-only','--no-renames',candidate,currentMain,'--']).stdout
    .split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const incompatible=changed.filter(isReleaseCompatibilityPath);
  if(incompatible.length)hold('Frozen release candidate has production-compatibility drift: '+incompatible.join(', '));
  return{
    status:'PASS',authorityKind:'FROZEN_MAIN_ANCESTOR_COMPATIBLE',candidateSha:candidate,currentMainSha:currentMain,
    changedPaths:changed,incompatiblePaths:[]
  };
}
function args(values){const out={};for(let i=0;i<values.length;i+=1){if(values[i].startsWith('--'))out[values[i].slice(2)]=values[++i];}return out;}
if(import.meta.url==='file://'+process.argv[1]){
  try{
    const[command,...rest]=process.argv.slice(2),a=args(rest);
    if(command!=='verify')hold('Unknown command.');
    for(const key of['candidate','current-main'])if(!a[key])hold('Missing --'+key+'.');
    console.log(JSON.stringify(proveReleaseCandidateAuthority({
      repoRoot:a['repo-root']??process.cwd(),candidate:a.candidate,currentMain:a['current-main']
    })));
  }catch(error){
    console.error('RELEASE_CANDIDATE_AUTHORITY: HOLD '+(error instanceof Error?error.message:String(error)));
    process.exit(1);
  }
}
