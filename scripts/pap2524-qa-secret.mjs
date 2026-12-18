import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function prepare(env,config,request,save){
  const stage=config.env.staging;
  const {LESSON_M2_ROOT:root,LESSON_M2_NOTION_VERSION:version}=stage.vars;
  const token=env.LESSON_M2_NOTION_TOKEN;
  if(env.GITHUB_REPOSITORY!=='vmtct/pino-core'||env.GITHUB_REF!=='refs/heads/main'||
    stage.name!=='pino-core-staging'||stage.vars.APP_ENV!=='staging'||
    root!=='4398156e-326f-818f-b5fd-ee8985581e43'||version!=='2022-06-28'||
    !token||/\s/.test(token)||!env.RUNNER_TEMP||!/^\d+$/.test(env.GITHUB_RUN_ID)||!/^\d+$/.test(env.GITHUB_RUN_ATTEMPT))
    throw Error('QA lesson activation configuration rejected');
  let admitted=false;
  try {
    const response=await request('https://api.notion.com/v1/blocks/'+root+'/children?page_size=1',{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+token,'Notion-Version':version}
    });
    const data=response.ok?await response.json():null;
    admitted=data?.object==='list'&&data.results?.length===1&&data.results[0]?.object==='block';
  } catch {}
  if(!admitted)throw Error('QA lesson root unreadable or empty');
  save(join(env.RUNNER_TEMP,'pap2524-'+env.GITHUB_RUN_ID+'-'+env.GITHUB_RUN_ATTEMPT+'.json'),
    JSON.stringify({LESSON_M2_NOTION_TOKEN:token}),{flag:'wx',mode:0o600});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  await prepare(process.env,JSON.parse(readFileSync('wrangler.jsonc','utf8')),fetch,writeFileSync);
}
