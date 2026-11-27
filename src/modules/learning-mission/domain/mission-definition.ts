import type {MissionCategory} from './mission-category';

export type MissionPaperSize='B5'|'A4'|'A3';
export type MissionStatus='ACTIVE'|'INACTIVE';
export interface MissionDefinitionInput {
 code:string;name:string;level:number;status:MissionStatus;plsValue:number;
 category?:MissionCategory|null;
 supplementalUrl?:string|null;
 description?:string|null;guideline?:string|null;paperSize?:MissionPaperSize|null;
 pathProgramId?:string|null;pathKeySnapshot?:string|null;
 prerequisiteMissionId?:string|null;prerequisiteCodeSnapshot?:string|null;
}
export interface NormalizedMissionDefinition extends MissionDefinitionInput {
 description:string|null;guideline:string|null;paperSize:MissionPaperSize|null;
 pathProgramId:string|null;pathKeySnapshot:string|null;
 prerequisiteMissionId:string|null;prerequisiteCodeSnapshot:string|null;
 reconciliation:'READY'|'PENDING';diagnostics:string[];
}
export class MissionDefinitionError extends Error {
 constructor(readonly code:string){super(code);this.name='MissionDefinitionError';}
}
const trim=(value:string|null|undefined):string|null=>typeof value==='string'?value.trim()||null:null;
export function normalizeMissionCode(value:string):string{
 if(typeof value!=='string')throw new MissionDefinitionError('MISSION_CODE_REQUIRED');
 const code=value.trim().toUpperCase();
 if(!/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(code))throw new MissionDefinitionError('MISSION_CODE_INVALID');
 return code;
}
/** Validate hard local invariants, never block on missing soft Path/prerequisite links. */
export function normalizeMissionDefinition(input:MissionDefinitionInput):NormalizedMissionDefinition{
 if(!input||typeof input!=='object')throw new MissionDefinitionError('MISSION_INVALID');
 const code=normalizeMissionCode(input.code),name=trim(input.name);
 if(!name||name.length>160)throw new MissionDefinitionError('MISSION_NAME_INVALID');
 if(!Number.isInteger(input.level)||input.level<1||input.level>5)throw new MissionDefinitionError('MISSION_LEVEL_INVALID');
 if(input.status!=='ACTIVE'&&input.status!=='INACTIVE')throw new MissionDefinitionError('MISSION_STATUS_INVALID');
 if(!Number.isSafeInteger(input.plsValue)||input.plsValue<0)throw new MissionDefinitionError('MISSION_PLS_INVALID');
 if(input.paperSize!=null&&!['B5','A4','A3'].includes(input.paperSize))throw new MissionDefinitionError('MISSION_PAPER_SIZE_INVALID');
 const description=trim(input.description),guideline=trim(input.guideline);
 if(description&&description.length>4000)throw new MissionDefinitionError('MISSION_DESCRIPTION_TOO_LONG');
 if(guideline&&guideline.length>8000)throw new MissionDefinitionError('MISSION_GUIDELINE_TOO_LONG');
 const pathProgramId=trim(input.pathProgramId),pathKeySnapshot=trim(input.pathKeySnapshot);
 const prerequisiteMissionId=trim(input.prerequisiteMissionId),prerequisiteCodeSnapshot=trim(input.prerequisiteCodeSnapshot);
 const diagnostics:string[]=[];
 if(pathProgramId||pathKeySnapshot)diagnostics.push('PATH_UNRESOLVED');
 if(prerequisiteMissionId||prerequisiteCodeSnapshot)diagnostics.push('PREREQUISITE_UNRESOLVED');
 if(prerequisiteCodeSnapshot?.toUpperCase()===code)diagnostics.push('SELF_PREREQUISITE_SUSPECTED');
 return {code,name,level:input.level,status:input.status,plsValue:input.plsValue,
  description,guideline,paperSize:input.paperSize??null,pathProgramId,pathKeySnapshot,
  prerequisiteMissionId,prerequisiteCodeSnapshot,
  reconciliation:diagnostics.length?'PENDING':'READY',diagnostics};
}
export function assertMissionVersion(expected:number,actual:number):void{
 if(!Number.isSafeInteger(expected)||expected<1||expected!==actual)throw new MissionDefinitionError('MISSION_VERSION_CONFLICT');
}
