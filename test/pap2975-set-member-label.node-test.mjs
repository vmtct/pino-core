import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

test("a published SET accepts CMS labels but still protects its member", () => {
 const db=new DatabaseSync(":memory:");
 try {
  const migration=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
  const original=migration("0155_pinoria_set_item_and_members.sql").match(/CREATE TRIGGER pinoria_item_set_published_member_guard[\s\S]*?\nEND;/)[0];
  const fields=[...new Set([...original.matchAll(/NEW\.(\w+)/g)].map(m=>m[1]))];
  db.exec(`CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,published_membership_revision INTEGER,${fields.join(",")});
    CREATE TABLE pinoria_item_set_members(member_item_id,set_item_id,set_revision);
    INSERT INTO pinoria_items(id,item_type,status,published_membership_revision) VALUES ('set','SET','PUBLISHED',1),('face','WEARABLE','PUBLISHED',NULL);
    INSERT INTO pinoria_item_set_members VALUES ('face','set',1);`+original);
  const change=field=>db.exec("UPDATE pinoria_items SET "+field+"='Cười mỉm' WHERE id='face'");
  const blocked=/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/;
  assert.throws(()=>change("display_name"),blocked);
  db.exec(migration("0245_pinoria_set_member_display_name.sql"));
  change("display_name");
  assert.equal(db.prepare("SELECT display_name FROM pinoria_items WHERE id='face'").get().display_name,"Cười mỉm");
  for(const field of fields.filter(f=>f!=="display_name")) assert.throws(()=>change(field),blocked);
 } finally {db.close()}
});
