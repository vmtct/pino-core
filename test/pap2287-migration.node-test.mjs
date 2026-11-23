import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const root = new URL('../migrations/', import.meta.url);
const id=(n)=>'019abf00-1111-7000-8000-'+String(n).padStart(12,'0');
test('PAP-2287 household schema is additive, preserves acquisition and enforces relationships',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const f of ['0068_shared_acquisition_lead.sql','0203_acquisition_lead_household.sql'])db.exec(readFileSync(new URL(f,root),'utf8'));
 const at='2026-11-23T00:00:00Z';
 db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE','0901234567','ACTIVE',?,?,1)").run(id(1),at,at);
 db.prepare("INSERT INTO acquisition_lead_members(id,lead_id,display_name,intended_roles_json,created_at,updated_at) VALUES(?,?,?,?,?,?)").run(id(2),id(1),'Fixture','["Student","Guest"]',at,at);
 db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=?").run(id(2),id(1));
 assert.equal(db.prepare('SELECT primary_contact_member_id FROM acquisition_leads').get().primary_contact_member_id,id(2));
 assert.throws(()=>db.prepare('DELETE FROM acquisition_lead_members WHERE id=?').run(id(2)),/DELETE_FORBIDDEN/);
 assert.throws(()=>db.prepare("INSERT INTO acquisition_lead_relationship_intents(id,lead_id,from_member_id,to_member_id,relation_label,status,created_at,updated_at) VALUES(?,?,?,?,?,'DECLARED',?,?)").run(id(3),id(1),id(2),id(2),'Guardian',at,at),/CHECK constraint/);
 assert.throws(()=>db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=?").run(id(4),id(1)),/PRIMARY_MEMBER_INVALID/);
 db.close();
});
