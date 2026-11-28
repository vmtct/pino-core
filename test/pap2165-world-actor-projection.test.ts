/** PAP-2165 / PNR-WORLD: CI-covered synthetic D1 actor attribution regression. */
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { verifiedWorldActorNames } from "../src/modules/pinoria/application/world-audit-projection";

it("returns only verified active Staff legal names; incomplete and conflicting proofs fail closed", async () => {
 const db=(env as Cloudflare.Env & {MIGRATION_REHEARSAL_DB:D1Database}).MIGRATION_REHEARSAL_DB;
 const schema=[
  "CREATE TABLE access_users(id TEXT,staff_member_id TEXT,status TEXT)",
  "CREATE TABLE workforce_staff_members(id TEXT,status TEXT,display_label TEXT)",
  "CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_access_user_id TEXT,approved_staff_member_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT)",
  "CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)",
 ];
 await db.batch(schema.map(sql=>db.prepare(sql)));
 const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
 const statements:D1PreparedStatement[]=[];
 const add=(n:number,{actorStatus="active",staffStatus="active",approval="APPROVED",reviewed=true,last4="1234",name="Synthetic "+n,registeredName=name,front=true,back=true,staffLink=id(n+100)}:{actorStatus?:string;staffStatus?:string;approval?:string;reviewed?:boolean;last4?:string|null;name?:string;registeredName?:string;front?:boolean;back?:boolean;staffLink?:string}={})=>{
  statements.push(db.prepare("INSERT INTO access_users VALUES(?,?,?)").bind(id(n),staffLink,actorStatus));
  statements.push(db.prepare("INSERT INTO workforce_staff_members VALUES(?,?,?)").bind(id(n+100),staffStatus,name));
  statements.push(db.prepare("INSERT INTO workforce_staff_registration_requests VALUES(?,?,?,?,?,?,?,?)").bind(id(n+200),id(n),id(n+100),approval,reviewed?"2026-11-28T00:00:00Z":null,reviewed?id(999):null,last4,registeredName));
  for(const side of [front?"front":null,back?"back":null].filter(Boolean)) statements.push(db.prepare("INSERT INTO workforce_staff_registration_documents VALUES(?,'government_id',?)").bind(id(n+200),side));
 };
 add(1);add(2,{actorStatus:"inactive"});add(3,{staffStatus:"inactive"});add(4,{approval:"PENDING"});add(5,{reviewed:false});add(6,{last4:null});add(7,{front:false});add(8,{back:false});add(9,{registeredName:"Different synthetic name"});add(10,{staffLink:id(999)});add(11,{name:"X".repeat(161)});add(12,{name:" "});add(13);
 statements.push(db.prepare("INSERT INTO workforce_staff_registration_requests SELECT ?,approved_access_user_id,approved_staff_member_id,status,reviewed_at,reviewed_by_user_id,government_id_last4,? FROM workforce_staff_registration_requests WHERE id=?").bind(id(500),"Conflicting synthetic label",id(213)));
 for(const side of ["front","back"]) statements.push(db.prepare("INSERT INTO workforce_staff_registration_documents VALUES(?,'government_id',?)").bind(id(500),side));
 await db.batch(statements);
 const names=await verifiedWorldActorNames(db,[...Array.from({length:13},(_,i)=>id(i+1)),id(1),id(999),"invalid"]);
 expect([...names]).toEqual([[id(1),"Synthetic 1"]]);
});
