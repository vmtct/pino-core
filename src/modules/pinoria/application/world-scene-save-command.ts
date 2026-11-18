import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
// PAP-2139 candidate, pure command parser; persistence/authorization remain separate.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const asset=/^pinoria\/world\/uploads\/[0-9a-f]{64}\.(png|gif|webm)$/;
function fail(s:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"INVALID_SCENE_SAVE: "+s,category:"validation",httpStatus:400})}
function obj(v:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v))fail("object");
 const o=v as Record<string,unknown>;if(Object.keys(o).some(k=>!keys.includes(k)))fail("unknown field");return o;
}
function version(v:unknown):number{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1||v>Number.MAX_SAFE_INTEGER-2)fail("version");return v}
function id(v:unknown):string{if(typeof v!=="string"||!uuid.test(v))fail("id");return v}
function text(v:unknown,max:number,allowEmpty=false):string{if(typeof v!=="string"||v.length>max||(!allowEmpty&&!v.trim()))fail("text");return v.trim()}
function finite(v:unknown,min:number,max:number):number{if(typeof v!=="number"||!Number.isFinite(v)||v<min||v>max)fail("geometry");return v}
function mediaAsset(v:unknown,type:"PNG"|"GIF"|"WEBM"):string{if(typeof v!=="string"||!asset.test(v)||!v.endsWith("."+type.toLowerCase()))fail("asset");return v}
type Existing={id:string;version:number};
type Geometry={positionX:number;positionY:number;scale:number;rotationDegrees:number;zIndex:number};
type Character=Geometry&{kind:"CHARACTER";id:string};
type Media=Geometry&{kind:"MEDIA";id:string|null;key:string;displayName:string;mediaType:"PNG"|"GIF"|"WEBM";assetKey:string;posterAssetKey:string|null;enabled:boolean};
export function parseSceneSave(sceneId:string,payload:unknown){
 id(sceneId);const b=obj(payload,["expectedVersion","expectedLayers","displayName","descriptionText","baseAssetKey","layers"]);
 const expectedVersion=version(b.expectedVersion),displayName=text(b.displayName,140,true),descriptionText=text(b.descriptionText,2000,true),baseAssetKey=mediaAsset(b.baseAssetKey,"PNG");
 if(!Array.isArray(b.expectedLayers)||b.expectedLayers.length<1||b.expectedLayers.length>40||!Array.isArray(b.layers)||b.layers.length<1||b.layers.length>40)fail("layer count");
 const expectedLayers:Existing[]=b.expectedLayers.map(v=>{const el=obj(v,["id","version"]);return{id:id(el.id),version:version(el.version)}});
 const expected=new Set(expectedLayers.map(x=>x.id));if(expected.size!==expectedLayers.length||!expected.has(sceneId))fail("expected set");
 const seen=new Set<string>(),keys=new Set<string>();let characters=0;
 const layers:(Character|Media)[]=b.layers.map((v,i)=>{
  const l=obj(v,["kind","id","key","displayName","mediaType","assetKey","posterAssetKey","enabled","positionX","positionY","scale","rotationDegrees"]);
  const geometry={positionX:finite(l.positionX,-8192,8192),positionY:finite(l.positionY,-8192,8192),scale:finite(l.scale,0.000001,10),rotationDegrees:finite(l.rotationDegrees,-360,360),zIndex:(b.layers as unknown[]).length-i};
  if(l.kind==="CHARACTER"){const cid=id(l.id);if(cid!==sceneId||characters++!==0||Object.keys(l).some(k=>!["kind","id","positionX","positionY","scale","rotationDegrees"].includes(k)))fail("character");seen.add(cid);return{kind:"CHARACTER",id:cid,...geometry}}
  if(l.kind!=="MEDIA")fail("kind");
  const mid=l.id===null?null:id(l.id);
  if(mid!==null&&(mid===sceneId||!expected.has(mid)||seen.has(mid)))fail("unexpected existing layer");
  if(mid!==null)seen.add(mid);
  const key=text(l.key,100);if(!/^[a-z0-9][a-z0-9._-]*$/.test(key)||key==="character"||keys.has(key))fail("layer key");keys.add(key);
  const mediaType=l.mediaType;if(mediaType!=="PNG"&&mediaType!=="GIF"&&mediaType!=="WEBM")fail("media type");
  if(mediaType==="WEBM"&&mid===null)fail("legacy WEBM only");
  if(typeof l.enabled!=="boolean")fail("enabled");
  return{kind:"MEDIA",id:mid,key,displayName:text(l.displayName,140),mediaType,assetKey:mediaAsset(l.assetKey,mediaType),posterAssetKey:l.posterAssetKey===null?null:mediaAsset(l.posterAssetKey,"PNG"),enabled:l.enabled,...geometry};
 });
 if(characters!==1)fail("missing character");
 return{expectedVersion,expectedLayers,displayName,descriptionText,baseAssetKey,layers,deletedLayerIds:expectedLayers.filter(x=>!seen.has(x.id)).map(x=>x.id)};
}
