export type Roadmap={
 schema:number;code:string;revision:number;specialty:string;title:string;notes:string;
 stages:{id:string;name:string;role:string;order:string;units:number;optional:boolean;notes:string;
 lessons:{id:string;code:string|null;name:string;sessions:number}[]}[];
};
export function validPlan(value:unknown):value is Roadmap{
 const p=value as Roadmap;
 const label=(x:unknown)=>typeof x==="string"&&!!x.trim()&&x.length<=240;
 const note=(x:unknown)=>typeof x==="string"&&x.length<=3000;
 if(!p||p.schema!==1||!label(p.code)||!label(p.specialty)||!label(p.title)||!note(p.notes)||
 !Number.isSafeInteger(p.revision)||p.revision<1||!Array.isArray(p.stages)||!p.stages.length||p.stages.length>40)return false;
 const ids=new Set<string>(),codes=new Set<string>();
 const unique=(set:Set<string>,s:string)=>label(s)&&!set.has(s)&&!!set.add(s);
 return p.stages.every(s=>s&&unique(ids,s.id)&&label(s.name)&&label(s.role)&&note(s.notes)&&
 typeof s.optional==="boolean"&&["Linear","Free"].includes(s.order)&&Array.isArray(s.lessons)&&s.lessons.length>0&&
 s.lessons.every(l=>l&&unique(ids,l.id)&&label(l.name)&&(l.code===null||unique(codes,l.code))&&
 Number.isSafeInteger(l.sessions)&&l.sessions>0&&l.sessions<=100)&&s.units===s.lessons.reduce((n,l)=>n+l.sessions,0))&&ids.size<=240;
}
