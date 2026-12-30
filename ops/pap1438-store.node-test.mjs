import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync,crc32} from 'node:zlib';
import {HouseAdStore} from '../src/modules/pinoria/application/house-ad-store.ts';
import {dispatchHouseAds} from '../src/transport/tos/house-ads.ts';
const centerId='019b56ca-b59a-7000-8000-000000000001',policyRef='tvp2-house-ambient-'+centerId;
const target={selectedCenterId:centerId,policyRef,type:'Ambient Welcome'};
const query={centerId,policyRef}, user={userId:'founder',staffMemberId:'staff'}, actor={surface:'HO'};
const env={APP_ENV:'staging',TV_ADS_PILOT_CENTERS:centerId};
const tos={surface:'TOS',support:false,proof:{active:true,staffMemberId:'staff'}};
function chunk(type,data){
 const buf=Buffer.alloc(12+data.length);
 buf.writeUInt32BE(data.length);buf.write(type,4);data.copy(buf,8);
 buf.writeUInt32BE(crc32(buf.subarray(4,-4)),buf.length-4);return buf;
}
const pngBase64=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('00000010000000090802000000','hex')),
 chunk('IDAT',deflateSync(Buffer.alloc(49*9))),chunk('IEND',Buffer.alloc(0))]).toString('base64');
const now=Date.now(),draft={...query,pngBase64,approved:true,startMs:now-1000,endMs:now+3600000,expectedRevision:0};
class Bucket {
 objects=new Map(); version=0;
 async get(k){return this.objects.get(k)??null}
 async put(k,v,opt){
 const old=this.objects.get(k),cond=opt?.onlyIf;
 if(cond&&(cond.etagMatches?old?.etag!==cond.etagMatches:!!old))return null;
 const obj={etag:String(++this.version),size:v.length,json:async()=>JSON.parse(v),arrayBuffer:async()=>v.buffer};
 this.objects.set(k,obj);return obj
 }}
const store=()=>new HouseAdStore(new Bucket(),target);
test('publish, read, stale revision, withdraw and rollback',async()=>{
 const st=store();assert.equal((await st.playback('next',query)).ad,null);
 await st.manage('publish',draft,'founder');
 assert.equal((await st.playback('next',query)).ad.pngBase64,pngBase64);
 await assert.rejects(st.manage('publish',draft,'founder'),{httpStatus:409});
 await st.manage('withdraw',{...query,expectedRevision:1},'founder');
 assert.equal((await st.playback('next',query)).ad,null);
 await st.manage('rollback',{...query,expectedRevision:2,restoreRevision:1},'founder');
 assert.equal((await st.playback('next',query)).ad.revision,3);
});
test('racing publishes have one winner',async()=>{
 const st=store(),results=await Promise.allSettled([1,2].map(()=>st.manage('publish',draft,'founder')));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
});
test('interrupt is terminal; replay does not increment caps',async()=>{
 const st=store();await st.manage('publish',draft,'founder');
 const playId='pilot-playback-0001',start={...query,revision:1,playId};
 assert.equal((await st.playback('start',start)).duplicate,false);
 assert.equal((await st.playback('start',start)).duplicate,true);
 await st.playback('finish',{...query,playId,outcome:'interrupted'});
 await assert.rejects(st.playback('finish',{...query,playId,outcome:'completed'}),{httpStatus:409});
 assert.equal((await st.manage('head',query,'founder')).receipts.length,1);
 assert.equal((await st.playback('next',query)).ad,null);
});
for(const bad of [{pngBase64:'bad'},{approved:false},{endMs:1},{studentId:'no'}]){
 test('invalid publish '+Object.keys(bad)[0],()=>assert.rejects(store().manage('publish',{...draft,...bad},'founder'),{httpStatus:400}));
}
const req=(action,method='POST')=>({path:'/pinoria/tv-ads/house/'+action,method,body:query});
for(const [name,config,request,caller] of [
 ['production',{...env,APP_ENV:'production'},req('publish'),actor],
 ['flag off',{APP_ENV:'staging'},req('publish'),actor],
 ['other center',{...env,TV_ADS_PILOT_CENTERS:'elsewhere'},req('publish'),actor],
 ['staff publish',env,req('publish'),tos],['support',env,req('next','GET'),{...tos,support:true}],
 ['missing staff',env,req('next','GET'),{...tos,proof:null}],
 ['wrong instance',env,{...req('publish'),body:{...query,policyRef:'simulated'}},actor]
])test('deny '+name,()=>assert.rejects(dispatchHouseAds(config,request,user,{},caller),{httpStatus:403}));
test('view cannot write',async()=>{
 const auth={authorizeSurface:async()=>{},authorize:async(_,key)=>{if(key==='pinoria.tv.ads.receipt')throw Error('no write')}};
 await assert.rejects(dispatchHouseAds(env,req('start'),user,auth,tos),/no write/);
});
test('founder needs center scope',async()=>{
 const auth={authorizeFounderHo:async()=>{},authorize:async()=>{},hasFounderCenterAuthority:async()=>false};
 await assert.rejects(dispatchHouseAds(env,req('publish'),user,auth,actor),{httpStatus:403});
});

test('authenticated route: publish, deliver only assigned House, interrupt, withdraw',async()=>{
 const seen=[];
 const access={authorizeFounderHo:async()=>{},hasFounderCenterAuthority:async()=>true,authorizeSurface:async()=>{},
 authorize:async(_,key,scope)=>{assert.equal(scope.centerId,centerId);seen.push(key)}};
 let assigned=true;
 const runtime={...env,MEDIA:new Bucket(),DB:{prepare(sql){return {bind(){return {async first(){
 if(sql.includes('FROM centers'))return {id:centerId};
 if(sql.includes('FROM pinoria_tv_logical_visibility'))return {policy_ref:'tvp1-default',origin_center_id:null,display_name:'House',visibility_scope:'CENTER',assigned_center_ids_json:JSON.stringify(assigned?[centerId]:[]),revision:1};
 if(sql.includes('FROM pinoria_tv_config_heads'))return null;
 throw Error(sql)
 }}}}}}};
 async function call(caller,action,body=query){
 const response=await dispatchHouseAds(runtime,{...req(action,['head','next'].includes(action)?'GET':'POST'),body},user,access,caller);
 return response.body.data
 }
 assert.equal((await call(actor,'publish',draft)).revision,1);
 assert.equal((await call(tos,'next')).ad.pngBase64,pngBase64);
 assigned=false;await assert.rejects(call(tos,'next'),{httpStatus:404});assigned=true;
 const playId='test-runtime-play-1';
 await call(tos,'start',{...query,playId,revision:1});
 await call(tos,'finish',{...query,playId,outcome:'interrupted'});
 assert.equal((await call(actor,'head')).receipts[0].outcome,'interrupted');
 await call(actor,'withdraw',{...query,expectedRevision:1});
 assert.equal((await call(tos,'next')).ad,null);
 assert.ok(seen.includes('pinoria.tv.ads.receipt'));assert.ok(seen.includes('pinoria.tv.config.publish'));
});

test('mp4 video returns same-origin mediaUrl and serves exact byte range chunk',async()=>{
 const bucket=new Bucket();
 const mp4=Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex');
 const creativeId='a'.repeat(64);
 const root='private/pap1438/staging/'+centerId+'/';
 await bucket.put(root+creativeId+'.mp4',mp4);
 const state={revisions:[{number:1,actor:'founder',time:now,action:'publish',campaign:{
  id:'pilot',revision:1,centerId,policyRef,active:true,startMs:now-1000,endMs:now+3600000,
  priority:5,gapMinutes:5,hourlyLimit:12,dailyLimit:20,weekdays:[0,1,2,3,4,5,6],windows:[],exclusions:[],
  media:[{id:creativeId,mime:'video/mp4',bytes:mp4.length,seconds:14,approved:true}]
 }}],receipts:[]};
 await bucket.put(root+'head.json',JSON.stringify(state));
 const st=new HouseAdStore(bucket,target);
 const offered=(await st.playback('next',query)).ad;
 assert.equal(offered.mime,'video/mp4');
 assert.equal(offered.seconds,14);
 assert.equal(offered.pngBase64,undefined);
 assert.ok(offered.mediaUrl.includes('/api/tos-learning/pinoria/tv-ads/house/media?'));
 const chunk=await st.mediaChunk({...query,creativeId,offset:4,length:8});
 assert.equal(chunk.totalBytes,mp4.length);
 assert.equal(chunk.offset,4);
 assert.equal(chunk.length,8);
 assert.deepEqual(Buffer.from(chunk.chunkBase64,'base64'),mp4.subarray(4,12));
 await assert.rejects(st.mediaChunk({...query,creativeId:'b'.repeat(64),offset:0,length:8}),{httpStatus:404});
});

test('upload-chunk and publish-playlist assemble MP4 + PNG playlist safely',async()=>{
 const bucket=new Bucket();
 const st=new HouseAdStore(bucket,target);
 const mp4=Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex');
 const uploadId='upload-pilot-mp4-01';
 assert.equal((await st.manage('upload-chunk',{...query,uploadId,mime:'video/mp4',chunkIndex:0,totalChunks:2,dataBase64:mp4.subarray(0,12).toString('base64')},'founder')).received,true);
 assert.equal((await st.manage('upload-chunk',{...query,uploadId,mime:'video/mp4',chunkIndex:1,totalChunks:2,dataBase64:mp4.subarray(12).toString('base64')},'founder')).received,true);
 const pub=await st.manage('publish-playlist',{
  ...query,expectedRevision:0,approved:true,startMs:now-1000,endMs:now+3600000,
  gapMinutes:1,hourlyLimit:30,dailyLimit:100,
  items:[{uploadId,totalChunks:2,mime:'video/mp4',seconds:14}]
 },'founder');
 assert.equal(pub.revision,1);
 assert.equal(pub.enabled,true);
 const offered=(await st.playback('next',query)).ad;
 assert.equal(offered.mime,'video/mp4');
 assert.equal(offered.seconds,14);
});
