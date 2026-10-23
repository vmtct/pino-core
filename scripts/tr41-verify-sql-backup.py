"""Offline backup restore rehearsal; never prints or persists SQL contents."""
import sqlite3
import sys
import tempfile
from pathlib import Path

if len(sys.argv) != 2:
    raise SystemExit('expected SQL dump path')
source = Path(sys.argv[1])
if not source.is_file() or source.stat().st_size < 100:
    raise SystemExit('missing or empty production backup')
with tempfile.TemporaryDirectory(prefix='tr41-backup-rehearsal-') as folder:
    db = sqlite3.connect(str(Path(folder) / 'restore.db'))
    try:
        db.executescript(source.read_text(encoding='utf-8'))
        if db.execute('PRAGMA integrity_check').fetchone() != ('ok',):
            raise SystemExit('backup restore integrity failed')
        count = db.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
        if count < 1:
            raise SystemExit('backup restore missing tables')
    finally:
        db.close()
print('TR41_BACKUP_RESTORE_REHEARSAL_PASS')