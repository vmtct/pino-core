// PAP-2951 Sky Garden. Pure projection of manual, revision-pinned events.
type EventKind="SEASON"|"WEATHER"|"ENCOUNTER";
type EventRow=Readonly<{id:string;center:string;kind:EventKind;definition:string;revision:number;start:number;end:number;seasonId:string}>;
function valid(ok:unknown):asserts ok {if(!ok)throw new RangeError("GARDEN_ENVIRONMENT_INVALID");}
function validate(row:EventRow){
 valid(row.id.trim()&&row.center.trim()&&row.definition.trim()&&row.seasonId.trim()&&["SEASON","WEATHER","ENCOUNTER"].includes(row.kind));
 valid(Number.isSafeInteger(row.revision)&&row.revision>0&&Number.isSafeInteger(row.start)&&row.start>=0&&Number.isSafeInteger(row.end)&&row.end>row.start);
 if(row.kind==="SEASON")valid(row.id===row.seasonId);
}
export function planGardenEvent(center:string,history:readonly EventRow[],next:EventRow,now:number,replaceWeatherId?:string){
 validate(next);
 valid(center===next.center&&Number.isSafeInteger(now)&&now>=0&&next.start>=now);
 const rows=history.map(row=>{validate(row);valid(row.center===center&&row.id!==next.id);return Object.freeze({...row});});
 if(next.kind!=="SEASON")valid(rows.some(row=>row.kind==="SEASON"&&row.id===next.seasonId&&row.start<=next.start&&next.end<=row.end));
 const conflicts=rows.filter(row=>row.kind===next.kind&&row.start<next.end&&next.start<row.end);
 if(replaceWeatherId!==undefined){
  const previous=conflicts[0];
  valid(next.kind==="WEATHER"&&conflicts.length===1&&previous&&previous.id===replaceWeatherId&&previous.start<next.start);
  rows[rows.indexOf(previous)]=Object.freeze({...previous,end:next.start});
 }else valid(next.kind==="ENCOUNTER"||conflicts.length===0);
 return Object.freeze([...rows,Object.freeze({...next})]);
}
export function gardenEnvironmentAt(center:string,rows:readonly EventRow[],at:number,encounterCap:number){
 valid(center.trim()&&Number.isSafeInteger(at)&&at>=0&&Number.isSafeInteger(encounterCap)&&encounterCap>=0);
 const active=rows.filter(row=>row.center===center&&row.start<=at&&at<row.end);
 active.forEach(validate);
 const seasons=active.filter(row=>row.kind==="SEASON");
 valid(seasons.length<=1);
 const season=seasons[0];
 const current=season?active.filter(row=>row.seasonId===season.id):[];
 const weather=current.filter(row=>row.kind==="WEATHER");
 valid(weather.length<=1);
 const snapshot=(row:EventRow)=>Object.freeze({...row,remainingMs:row.end-at});
 const encounters=current.filter(row=>row.kind==="ENCOUNTER").sort((a,b)=>a.start-b.start||(a.id<b.id?-1:a.id>b.id?1:0));
 return Object.freeze({at,season:season?snapshot(season):null,weather:weather[0]?snapshot(weather[0]):null,encounters:Object.freeze(encounters.slice(0,encounterCap).map(snapshot))});
}
