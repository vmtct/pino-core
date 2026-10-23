/** PAP-664 polygon geometry for Founder-approved 16:9 House Areas. */
export type SpatialPoint = {x:number;y:number};
const cross=(a:SpatialPoint,b:SpatialPoint,c:SpatialPoint)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
export function polygonBounds(points:readonly SpatialPoint[]) {
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
  const x=Math.min(...xs),y=Math.min(...ys);
  return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
}
export function polygonSignedArea(points:readonly SpatialPoint[]){
  let sum=0;
  for(let i=0;i<points.length;i++){const p=points[i]!,q=points[(i+1)%points.length]!;sum+=p.x*q.y-q.x*p.y;}
  return sum/2;
}
export function polygonHasSelfIntersection(points:readonly SpatialPoint[]){
  const n=points.length;
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    if(j===i+1||(i===0&&j===n-1))continue;
    const a=points[i]!,b=points[(i+1)%n]!,c=points[j]!,d=points[(j+1)%n]!;
    const ab1=cross(a,b,c),ab2=cross(a,b,d),cd1=cross(c,d,a),cd2=cross(c,d,b);
    if(ab1*ab2<0&&cd1*cd2<0)return true;
    const on=(p:SpatialPoint,u:SpatialPoint,v:SpatialPoint)=>
      Math.abs(cross(u,v,p))<1e-6&&p.x>=Math.min(u.x,v.x)&&p.x<=Math.max(u.x,v.x)&&p.y>=Math.min(u.y,v.y)&&p.y<=Math.max(u.y,v.y);
    if(on(c,a,b)||on(d,a,b)||on(a,c,d)||on(b,c,d))return true;
  }
  return false;
}
export function isValidHousePolygon(points:readonly SpatialPoint[]){
  if(points.length<3||points.length>32)return false;
  if(points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>1920||p.y<0||p.y>1080))return false;
  if(Math.abs(polygonSignedArea(points))<100)return false;
  return !polygonHasSelfIntersection(points);
}
export function pointInsideHousePolygon(point:SpatialPoint,polygon:readonly SpatialPoint[]){
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[i]!,b=polygon[j]!;
    if(Math.abs(cross(a,b,point))<1e-7&&point.x>=Math.min(a.x,b.x)&&point.x<=Math.max(a.x,b.x)
      &&point.y>=Math.min(a.y,b.y)&&point.y<=Math.max(a.y,b.y))return true;
    if(((a.y>point.y)!==(b.y>point.y))&&(point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x))inside=!inside;
  }
  return inside;
}
