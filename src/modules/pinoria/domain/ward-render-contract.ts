export type WardRenderMode="LAYER"|"STANDALONE"|"WEBM";
type JsonObject=Record<string,unknown>;
export interface WardRenderContractInput{
  renderMode:WardRenderMode;assetKey:string|null;posterAssetKey:string|null;renderMetadata:JsonObject;
  assetRevision:string|null;assetChecksum:string|null;
}
const ALLOWED_KEYS=new Set(["anchor","zIndex","offset","offsetX","offsetY","scale","rotation","occlusionGroup","compatibilityTags","loop"]);

export function wardRenderMetadataValidationIssue(metadata:JsonObject):string|null{
  if(!isObject(metadata))return"Render metadata must be an object";
  for(const key of Object.keys(metadata))if(!ALLOWED_KEYS.has(key))return`Unsupported render metadata field: ${key}`;
  if("anchor" in metadata&&!boundedString(metadata.anchor,80))return"Render anchor is invalid";
  if("zIndex" in metadata&&(!Number.isSafeInteger(metadata.zIndex)||Number(metadata.zIndex)<-1000||Number(metadata.zIndex)>1000))return"Render zIndex is invalid";
  if("offsetX" in metadata&&!boundedNumber(metadata.offsetX,-10000,10000))return"Render offsetX is invalid";
  if("offsetY" in metadata&&!boundedNumber(metadata.offsetY,-10000,10000))return"Render offsetY is invalid";
  if("offset" in metadata&&!offset(metadata.offset))return"Render offset is invalid";
  if("scale" in metadata&&!boundedNumber(metadata.scale,0.01,20))return"Render scale is invalid";
  if("rotation" in metadata&&!boundedNumber(metadata.rotation,-360,360))return"Render rotation is invalid";
  if("occlusionGroup" in metadata&&metadata.occlusionGroup!==null&&!boundedString(metadata.occlusionGroup,80))return"Render occlusionGroup is invalid";
  if("compatibilityTags" in metadata&&!tags(metadata.compatibilityTags))return"Render compatibilityTags are invalid";
  if("loop" in metadata&&typeof metadata.loop!=="boolean")return"Render loop is invalid";
  return null;
}

export function wardRenderValidationIssue(input:WardRenderContractInput):string|null{
  const metadataIssue=wardRenderMetadataValidationIssue(input.renderMetadata);if(metadataIssue)return metadataIssue;
  if(!asset(input.assetKey))return"ACTIVE variant requires an asset";
  if(!asset(input.assetRevision))return"ACTIVE variant requires asset revision evidence";
  if(!asset(input.assetChecksum))return"ACTIVE variant requires asset checksum evidence";
  if(input.renderMode==="LAYER"){
    if(!boundedString(input.renderMetadata.anchor,80))return"ACTIVE LAYER variant requires an anchor";
    if(!Number.isSafeInteger(input.renderMetadata.zIndex))return"ACTIVE LAYER variant requires integer zIndex";
  }
  if(input.renderMode==="WEBM"){
    if(!asset(input.posterAssetKey))return"ACTIVE WEBM variant requires a poster asset";
    if(typeof input.renderMetadata.loop!=="boolean")return"ACTIVE WEBM variant requires explicit loop behavior";
  }
  return null;
}
export function isUsableWardRender(input:WardRenderContractInput):boolean{return wardRenderValidationIssue(input)===null;}
function asset(value:string|null){return typeof value==="string"&&value.trim().length>0&&value.length<=300;}
function boundedString(value:unknown,max:number){return typeof value==="string"&&value.trim().length>0&&value.length<=max;}
function boundedNumber(value:unknown,min:number,max:number){return typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;}
function offset(value:unknown){return isObject(value)&&boundedNumber(value.x,-10000,10000)&&boundedNumber(value.y,-10000,10000)&&Object.keys(value).every(key=>key==="x"||key==="y");}
function tags(value:unknown){return Array.isArray(value)&&value.length<=32&&value.every(tag=>boundedString(tag,80));}
function isObject(value:unknown):value is JsonObject{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
