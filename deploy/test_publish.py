"""Exercise the actual release receiver in a disposable directory."""
import io
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import publish


def bundle(extra=None):
    stream = io.BytesIO()
    with tarfile.open(mode='w:gz', fileobj=stream) as tar:
        for name in ['index.html', 'library/index.html', 'rss.xml', 'pagefind/pagefind.js', '404.html']:
            info = tarfile.TarInfo('./' + name)
            info.size = 2
            tar.addfile(info, io.BytesIO(b'ok'))
        if extra:
            tar.addfile(extra)
    stream.seek(0)
    return stream


class ReleaseTest(unittest.TestCase):
    def test_switch_and_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            releases = root / 'releases'
            releases.mkdir()
            with patch.multiple(publish, ROOT=root, RELEASES=releases), patch.dict(os.environ):
                for revision in '123456':
                    os.environ['SSH_ORIGINAL_COMMAND'] = revision * 40
                    with patch.object(sys, 'stdin', io.TextIOWrapper(bundle())):
                        publish.publish()
                self.assertEqual(len(list(releases.iterdir())), 5)
                for name in ['../bad', '/bad', 'link']:
                    member = tarfile.TarInfo(name)
                    if name == 'link':
                        member.type = tarfile.SYMTYPE
                        member.linkname = '/etc'
                    with patch.object(sys, 'stdin', io.TextIOWrapper(bundle(member))):
                        with self.assertRaises(ValueError):
                            publish.publish()
                for link, rev in [('current', '6'), ('previous', '5')]:
                    self.assertEqual((root / link / 'revision.txt').read_text().strip(), rev * 40)


if __name__ == '__main__':
    unittest.main()
