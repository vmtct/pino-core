import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const sql = readFileSync(new URL('../migrations/0123_pinoria_tv_replay_commands.sql', import.meta.url), 'utf8');
const idHash = 'a'.repeat(64);
function dbWithSchema() { const db = new DatabaseSync(':memory:'); for (const name of ['centers','display_definitions','display_runtime_sessions','display_devices','pinoria_tv_presentation_events']) db.exec('CREATE TABLE '+name+' (id TEXT PRIMARY KEY)'); db.exec(sql); for (const [table,id] of [['centers','center'],['display_definitions','tv'],['display_runtime_sessions','session'],['display_devices','device'],['pinoria_tv_presentation_events','presentation']]) db.prepare('INSERT INTO '+table+'(id) VALUES (?)').run(id); return db; }
function insert(db, id, display, revision, hash) {
  db.prepare(`INSERT INTO pinoria_tv_replay_commands(id,center_id,display_id,session_id,device_id,presentation_id,command_revision,idempotency_key_hash,request_fingerprint,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id,'center',display,'session','device','presentation',revision,hash,'b'.repeat(64),'2026-10-19T00:00:00Z');
}
test('only one pending replay per display; resolved replay admits successor',()=>{
  const db=dbWithSchema();
  insert(db,'first','tv',1,idHash);
  assert.throws(()=>insert(db,'second','tv',2,'c'.repeat(64)),/UNIQUE constraint failed/);
  db.prepare('UPDATE pinoria_tv_replay_commands SET resolution=?,resolved_at=? WHERE id=?').run('CANCELED','2026-10-19T00:01:00Z','first');
  insert(db,'second','tv',2,'c'.repeat(64));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pinoria_tv_replay_commands').get().n,2);
  db.close();
});
test('ACK cannot regress, replay identity is immutable, commands cannot delete',()=>{
  const db=dbWithSchema();insert(db,'first','tv',1,idHash);
  db.prepare('UPDATE pinoria_tv_replay_commands SET resolution=?,resolved_at=? WHERE id=?').run('ACKED','2026-10-19T00:01:00Z','first');
  assert.throws(()=>db.prepare('UPDATE pinoria_tv_replay_commands SET resolution=?,resolved_at=? WHERE id=?').run('PENDING',null,'first'),/PINORIA_TV_REPLAY_RESOLUTION_INVALID/);
  assert.throws(()=>db.prepare('UPDATE pinoria_tv_replay_commands SET presentation_id=? WHERE id=?').run('forged','first'),/PINORIA_TV_REPLAY_IDENTITY_IMMUTABLE/);
  assert.throws(()=>db.prepare('DELETE FROM pinoria_tv_replay_commands WHERE id=?').run('first'),/PINORIA_TV_REPLAY_DELETE_FORBIDDEN/);
  db.close();
});
