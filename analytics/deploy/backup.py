"""Create consistent online snapshots. Retain the seven most recent successful runs."""
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
import shutil
import sqlite3
import tempfile


def backup(data, target):
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
    staging = Path(tempfile.mkdtemp(dir=target))
    try:
        for name in ('users.sqlite', 'analytics.sqlite'):
            uri = (data / name).resolve().as_uri() + '?mode=ro'
            with closing(sqlite3.connect(uri, uri=True)) as src, closing(sqlite3.connect(staging / name)) as dst:
                src.backup(dst, pages=128)
                if dst.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                    raise RuntimeError('SQLite integrity check failed')
        staging.rename(target / stamp)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    for old in sorted(target.glob('????????T??????.??????Z'))[:-7]:
        shutil.rmtree(old)


if __name__ == '__main__':
    backup(Path('data'), Path('/var/backups/sub2-analytics'))
