import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

type Row = Record<string, unknown>;
function invalid(message: string): never {
  throw new DomainError({code:ErrorCode.InvalidInput, category:"validation",httpStatus:400,message});
}
function conflict(message: string): never {
  throw new DomainError({code:ErrorCode.Conflict, category:"conflict",httpStatus:409,message});
}
function object(x:unknown):Row {
  if(!x||typeof x!=="object"||Array.isArray(x)) invalid("Object required");
  return x as Row;
}
function text(x:unknown,max=120) {
  if(typeof x!=="string"||!x.trim()||x.trim()!==x||x.length>max) invalid("Invalid text");
  return x;
}
function integer(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER) {
  if(typeof x!=="number"||!Number.isSafeInteger(x)||x<min||x>max) invalid("Invalid number");
  return x;
}
function id(value:unknown) {
  if(typeof value!=="string"||!isCanonicalId(value)) invalid("Canonical ID required");
  return value;
}
const tiers:Record<string,number[]>={Pina:[0],Common:[1,2],Rare:[3],Starter:[4],Guardian:[4],Legendary:[5],Mythical:[5]};
const fields=new Set("id name kind stars element role gen active activeSkill passive resonance reaction shinyDenominator hatchSessions breed forms lore season visualStatus mentor xpPerLevel releasePLS food power draftBalance variants levelCap".split(" "));
function canonical(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonical);
  if(value===null||typeof value!=="object")return value;
  const row=object(value);
  return Object.fromEntries(Object.keys(row).sort().map(k=>[k,canonical(row[k])]));
}
function normalize(value:unknown) {
  const f=object(value),key=text(f.id,60).toLowerCase(),kind=text(f.kind),stars=integer(f.stars,0,5);
  if(!/^[A-Z0-9_-]{2,60}$/.test(String(f.id))||Object.keys(f).some(k=>!fields.has(k)))invalid("Invalid family");
  if(!Object.hasOwn(tiers,kind)||!tiers[kind]?.includes(stars)||(key==="pina")!==(kind==="Pina"))invalid("Invalid tier");
  const name=text(f.name,160);
  integer(f.gen);
  if(key==="pina"?f.element!=="AUTO":!["WIND","EARTH","NATURE","WATER","METAL","FIRE","ICE","LIGHTNING"].includes(text(f.element)))invalid("Invalid element");
  if(f.hatchSessions!=null&&(stars<1||stars>3||!integer(f.hatchSessions,1)))invalid("Invalid egg policy");
  if(!Array.isArray(f.forms)||!f.forms.length||f.forms.length>50)invalid("Invalid forms");
  const depth=new Map<string,number>(),levels=new Map<string,number>(),local=new Set<string>();
  for(const [index,item] of f.forms.entries()){
    const t=object(item),gid=text(t.globalId),lid=text(t.genId);
    text(t.name,160);
    if(depth.has(gid)||local.has(lid))invalid("Duplicate form");
    const from=index?text(t.from):"",level=index?integer(t.level,1,[90,60,70,80,90,90][stars]):1;
    if(index?(!depth.has(from)||depth.get(from)!>=2||levels.get(from)!>=level||!["Common","Rare","Starter"].includes(kind)):!!t.from)invalid("Invalid evolution branch");
    if(t.bond!=null)integer(t.bond,0,100);
    depth.set(gid,index?depth.get(from)!+1:0);levels.set(gid,level);local.add(lid);
  }
  const family={...f};
  delete family.active;
  if(JSON.stringify(family).length>32000)invalid("Family too large");
  return {key,name,stars,family};
}
function asset(x:unknown) {
  const key=text(x,240);
  if(!/^[a-zA-Z0-9_/-][a-zA-Z0-9_./-]*$/.test(key)||key.startsWith("/")||key.includes("..")||/^(spec|placeholder|draft)([./_-]|$)/i.test(key))invalid("Bind a published asset key");
  return key;
}
type Revision={species_key:string;version:number;id:string;family_json:string;source_version:number};
type Grant={id:string;species_id:string;center_id:string;kind:string;required_sessions:number};
export class CompanionV2 {
  constructor(private readonly db:D1Database,private readonly ctx:RequestContext){
    if(ctx.actor?.actorType!=="founder"||!ctx.actor.subject.trim()||ctx.environment==="production")
      throw new DomainError({code:ErrorCode.Unauthorized,category:"unauthorized",httpStatus:401,message:"Staging Founder required"});
  }
  private async write(sql:D1PreparedStatement,action:string,subject:CanonicalId,detail:Row){
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(this.ctx,"PINORIA_COMPANION_"+action,"pinoria_companion",subject,detail));
    try{await this.db.batch([sql,audit]);}
    catch(e){if(/COMPANION_|UNIQUE constraint|FOREIGN KEY/.test(String(e)))conflict("Companion state changed or operation ineligible");throw e;}
  }
  private async inventory(){
    const latest=await this.db.prepare("SELECT r.* FROM pinoria_companion_revisions r WHERE version=(SELECT MAX(version) FROM pinoria_companion_revisions WHERE species_key=r.species_key)").all<Revision>();
    const existing=await this.db.prepare("SELECT species_key,id,status,version FROM pinoria_companion_species").all<{species_key:string;id:string;status:string;version:number}>();
    return {drafts:new Map(latest.results.map(x=>[x.species_key,x])),locked:new Map(existing.results.map(x=>[x.species_key,x]))};
  }
  async catalog(){
    const {drafts,locked}=await this.inventory();
    return [...new Set([...drafts.keys(),...locked.keys()])].sort().map(key=>{
      const r=drafts.get(key),p=locked.get(key);
      return {key,status:p?.status??"DRAFT",version:r?.version??p?.version,revisionId:r?.id,speciesId:p?.id,sourceVersion:r?.source_version,family:r?object(JSON.parse(r.family_json)):null};
    });
  }
  async sync(body:Row,review:boolean){
    if(body.schema!=="pinoria.companion.library.v1"||!Array.isArray(body.library)||!body.library.length||body.library.length>40)invalid("Expected 1-40 Pi3 families");
    const source=integer(body.version),expected=object(body.expectedVersions);
    const {drafts,locked}=await this.inventory();
    if(Object.keys(body).some(k=>!["schema","version","library","expectedVersions"].includes(k)))invalid("Library data only");
    const rows=body.library.map(normalize);
    const keys=new Set(rows.map(x=>x.key));
    if(keys.size!==rows.length)invalid("Duplicate species");
    const ids=new Set<string>(),genIds=new Set<string>();
    function index(f:Row){
      for(const item of f.forms as Row[]){
        const gid=text(item.globalId),lid=String(f.gen)+"|"+text(item.genId);
        if(ids.has(gid)||genIds.has(lid))invalid("Duplicate form across families");
        ids.add(gid);genIds.add(lid);
      }
    }
    for(const r of drafts.values())if(!keys.has(r.species_key))index(object(JSON.parse(r.family_json)));
    const statements:D1PreparedStatement[]=[];
    const result=rows.map(({key,family})=>{
      index(family);
      const old=drafts.get(key),version=old?.version??0,raw=JSON.stringify(canonical(family));
      const action=locked.has(key)?"LOCKED":expected[key]!==version||(old&&source<old.source_version)?"CONFLICT":old?.family_json===raw?"UNCHANGED":old?"UPDATE":"CREATE";
      if(!review){
        if(action==="LOCKED"||action==="CONFLICT")conflict("Reload catalog before applying "+key);
        if(action!=="UNCHANGED"){
          const revision=createCanonicalId(),at=new Date().toISOString();
          statements.push(this.db.prepare("INSERT INTO pinoria_companion_revisions(id,species_key,version,family_json,source_version,created_at) VALUES(?,?,?,?,?,?)").bind(revision,key,version+1,raw,source,at));
          statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(this.ctx,"PINORIA_COMPANION_DRAFT","pinoria_companion_revision",revision,{key,version:version+1,source})));
        }
      }
      return {key,action,version,nextVersion:version+Number(action==="UPDATE"||action==="CREATE")};
    });
    if(statements.length){
      try{await this.db.batch(statements);}catch(e){if(/COMPANION_|UNIQUE constraint/.test(String(e)))conflict("Reload catalog");throw e;}
    }
    return {review,source,rows:result};
  }
  async publish(body:Row){
    const revision=id(body.revisionId),version=integer(body.expectedVersion,1);
    const r=await this.db.prepare("SELECT * FROM pinoria_companion_revisions WHERE id=? AND version=?").bind(revision,version).first<Revision>();
    if(!r)conflict("Draft not found");
    const {key,name,family}=normalize(JSON.parse(r.family_json)),bindings=object(body.forms);
    if(family.kind==="Pina"){
      const variants=object(body.variants);
      if(!Array.isArray(family.variants)||family.variants.length!==4)invalid("Pina needs four variants");
      family.variants=family.variants.map((entry:unknown)=>{
        const variant=object(entry);
        return {...variant,visualKey:asset(variants[text(variant.region)])};
      });
    }
    const forms=(family.forms as Row[]).map(t=>({...t,image:asset(bindings[text(t.globalId)])}));
    const chain=family.forms as Row[];
    if(family.kind==="Common"&&forms.length<2)invalid("Incomplete evolution");
    if(family.kind==="Starter"&&(forms.length<3||chain.slice(1).some(t=>t.from===chain[0]!.globalId&&!chain.some(next=>next.from===t.globalId))))invalid("Incomplete starter evolution");
    const speciesId=createCanonicalId(),at=new Date().toISOString();
    const metadata={catalogV2:{revisionId:revision,version,family:{...family,forms}}};
    const sql=this.db.prepare("INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,1)")
      .bind(speciesId,key,name,asset(body.eggAssetKey),forms[0]!.image,asset(text(body.presentationProfileKey)),JSON.stringify(metadata),at,at);
    await this.write(sql,"PUBLISHED_V2",speciesId,{key,revision});
    return {speciesId,key,status:"ACTIVE"};
  }
  private async scope(body:Row){
    const student=id(body.studentProfileId),center=id(body.centerId);
    if(!await this.db.prepare("SELECT 1 FROM pinoria_companion_scope WHERE student_profile_id=? AND center_id=?").bind(student,center).first())conflict("Learner not eligible at this Center");
    return {student,center};
  }
  async grant(body:Row){
    const {student,center}=await this.scope(body);
    const species=id(body.speciesId),source=text(body.sourceKey),kind=body.kind;
    if(kind!=="EGG"&&kind!=="DIRECT")invalid("Unknown grant kind");
    const prior=await this.db.prepare("SELECT * FROM pinoria_companion_grants WHERE student_profile_id=? AND source_key=?").bind(student,source).first<Grant>();
    if(prior){
      if(prior.species_id!==species||prior.kind!==kind||prior.center_id!==center)conflict("Grant key reused");
      return {grantId:prior.id,kind,replay:true};
    }
    const row=await this.db.prepare("SELECT r.family_json FROM pinoria_companion_species p JOIN pinoria_companion_revisions r ON r.id=json_extract(p.metadata_json,'$.catalogV2.revisionId') WHERE p.id=? AND p.status='ACTIVE'").bind(species).first<Revision>();
    if(!row)conflict("Active V2 species required");
    const {stars,family}=normalize(JSON.parse(row.family_json));
    if(kind==="DIRECT"&&["Starter","Mythical"].includes(text(family.kind)))conflict("Use the dedicated acquisition flow");
    const count=kind==="EGG"?integer(family.hatchSessions,1):0;
    const grantId=createCanonicalId();
    const sql=this.db.prepare("INSERT INTO pinoria_companion_grants(id,species_id,student_profile_id,center_id,source_key,kind,required_sessions,stars,granted_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(grantId,species,student,center,source,kind,count,stars,new Date().toISOString());
    await this.write(sql,"GRANTED_V2",grantId,{species,student,center,kind});
    return {grantId,kind,replay:false};
  }
  async owned(body:Row){
    const {student,center}=await this.scope(body);
    return (await this.db.prepare(`SELECT g.id grantId,g.species_id speciesId,g.required_sessions requiredSessions,
      CASE WHEN g.kind='DIRECT' OR h.grant_id IS NOT NULL THEN 'OWNED' ELSE 'EGG' END state,
      CASE WHEN h.grant_id IS NOT NULL THEN json_array_length(h.sessions_json) ELSE
      (SELECT COUNT(*) FROM pinoria_companion_present_sessions e WHERE e.grant_id=g.id) END creditedSessions
      FROM pinoria_companion_grants g LEFT JOIN pinoria_companion_hatches h ON h.grant_id=g.id
      WHERE g.student_profile_id=? AND g.center_id=? ORDER BY g.granted_at,g.id`).bind(student,center).all()).results;
  }
  async hatch(body:Row){
    const {student,center}=await this.scope(body),grant=id(body.grantId);
    const egg=await this.db.prepare("SELECT * FROM pinoria_companion_grants WHERE id=? AND student_profile_id=? AND center_id=? AND kind='EGG'").bind(grant,student,center).first<Grant>();
    if(!egg)conflict("Egg not found");
    if(await this.db.prepare("SELECT 1 FROM pinoria_companion_hatches WHERE grant_id=?").bind(grant).first())return {instanceId:grant,replay:true};
    const visit=await this.db.prepare("SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1").bind(student,center).first<{id:string}>();
    if(!visit)conflict("Open visit required");
    const sql=this.db.prepare(`INSERT INTO pinoria_companion_hatches(grant_id,visit_id,hatched_at,sessions_json)
      VALUES(?,?,?,(SELECT json_group_array(session_id) FROM (SELECT session_id FROM pinoria_companion_present_sessions WHERE grant_id=? ORDER BY session_id LIMIT ?)))`)
      .bind(grant,visit.id,new Date().toISOString(),grant,egg.required_sessions);
    await this.write(sql,"HATCHED_V2",grant,{student,center,visitId:visit.id});
    return {instanceId:grant,replay:false};
  }
}
