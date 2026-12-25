#!/usr/bin/python3 -I
"""Forced SSH command for the unprivileged sub2-notes account."""
import fcntl
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import tempfile

ROOT = Path('/opt/sub2-notes')
RELEASES = ROOT / 'releases'


def unpack(stream, target):
    """Accept regular files only, with bounded extracted size and count."""
    size = 0
    with tarfile.open(mode='r|gz', fileobj=stream) as archive:
        for count, member in enumerate(archive, 1):
            name = Path(member.name)
            if name.is_absolute() or '..' in name.parts or count > 20000:
                raise ValueError('Invalid archive')
            if member.isdir():
                continue
            size += member.size
            if not member.isfile() or member.size < 0 or size > 512 * 1024**2:
                raise ValueError('Invalid release file')
            dest = target / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as src, dest.open('xb') as out:
                shutil.copyfileobj(src, out)
    for name in ('index.html', 'library/index.html', 'rss.xml', 'pagefind/pagefind.js', '404.html'):
        if not (target / name).stat().st_size:
            raise ValueError('Incomplete release')


def link(name, dest):
    tmp = ROOT / (name + '.new')
    tmp.unlink(missing_ok=True)
    tmp.symlink_to(dest)
    tmp.replace(ROOT / name)


def publish():
    revision = os.environ.get('SSH_ORIGINAL_COMMAND', '')
    if not re.fullmatch('[a-f0-9]{40}', revision):
        sys.exit('Expected a Git revision')
    os.umask(0o022)
    with (ROOT / '.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=ROOT) as staging:
            site = Path(staging) / 'site'
            site.mkdir()
            unpack(sys.stdin.buffer, site)
            (site / 'revision.txt').write_text(revision + '\n')
            release = RELEASES / (revision + '-' + Path(staging).name)
            site.rename(release)
        current = ROOT / 'current'
        if current.is_symlink():
            link('previous', current.readlink())
        link('current', release.relative_to(ROOT))
        keep = {current.resolve(), (ROOT / 'previous').resolve()}
        versions = sorted(RELEASES.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in versions[5:]:
            if old not in keep and re.fullmatch('[a-f0-9]{40}-tmp[\\w-]+', old.name):
                shutil.rmtree(old)
        print('Published', revision)


if __name__ == '__main__':
    publish()
