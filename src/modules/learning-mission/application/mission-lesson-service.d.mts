export type Principal = {surface:"TOS"|"BO";userId:string;staffMemberId:string|null};
export interface Scope {centerId:string;studentId:string;runningClassId:string;localDate:string;teachingContextKey:string}
export interface LessonContext {principal:Principal;scope:Scope;assignmentId:string;missionId:string}
export interface Mapping {missionId:string;reference:string|null;revision:string;admitted:boolean;title?:string}
export interface Assignment {id:string;missionId:string;centerId:string;studentId:string;contextKey:string;status:string;version:number}
export interface Grant {missionId:string;reference:string;revision:string;assignmentVersion:number;admitted:true;title?:string}
export interface ProviderClient {page(id:string):Promise<unknown>;children(id:string,cursor?:string):Promise<unknown>}
export function createMissionLessonAuthority<C extends LessonContext>(options:{allowedRoots:readonly string[];authorizeOccurrence:(p:Principal,s:Scope)=>Promise<boolean>;authorizeLessonRead:(p:Principal,s:Scope)=>Promise<boolean>;getAssignment:(p:Principal,centerId:string,assignmentId:string)=>Promise<Assignment|null>;getEditorialMapping:(missionId:string)=>Promise<Mapping|null>}):(context:C)=>Promise<Grant>;
export function createBoundedNotionClient(options:{token:string;version:string;fetcher?:typeof fetch;timeoutMs?:number}):ProviderClient;
export function createMissionLessonService<C extends LessonContext>(options:{authorize:(context:C)=>Promise<Grant>;client:ProviderClient;allowedMediaHosts?:readonly string[];fetchMedia?:typeof fetch;ttlMs?:number}):{read(context:C):Promise<{document:unknown;headers:Record<string,string>}>;media(context:C,blockId:string):Promise<{bytes:Uint8Array;headers:Record<string,string>}>};
