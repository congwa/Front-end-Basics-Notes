"""Initialize private credentials and register one site with the local Go service."""
from http.cookiejar import CookieJar
from pathlib import Path
import json
import os
import pwd
import secrets
import sys
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPCookieProcessor, ProxyHandler
from uuid import UUID

os.umask(0o077)
base = 'http://127.0.0.1:19481'
if sys.argv[1:] == ['init']:
    account = pwd.getpwnam('sub2-analytics')
    Path('.env').write_text(f'NANO_UID={account.pw_uid}\nNANO_GID={account.pw_gid}\n')
    if not Path('nano.env').exists():
        with open('nano.env', 'x') as out:
            out.write(f'NANOLYTICA_USERNAME=admin\nNANOLYTICA_PASSWORD={secrets.token_hex(24)}\n'
                      f'SESSION_SECRET={secrets.token_hex(32)}\nBASE_URL={base}\n')
elif sys.argv[1:] == ['register']:
    if Path('site.env').exists():
        raise SystemExit('Already registered')
    env = dict(line.split('=', 1) for line in Path('nano.env').read_text().splitlines())
    jar = CookieJar()
    client = build_opener(ProxyHandler({}), HTTPCookieProcessor(jar))

    def request(path, **fields):
        if fields:
            fields['_csrf'] = next(cookie.value for cookie in jar if cookie.name == '_csrf')
        with client.open(base + path, urlencode(fields).encode() if fields else None, timeout=10) as response:
            return response.read()

    request('/login')
    request('/login', email=env['NANOLYTICA_USERNAME'], password=env['NANOLYTICA_PASSWORD'])
    site = json.loads(request('/dashboard/api/sites', site_name='sub2.org', site_type='web'))
    with open('site.env', 'x') as out:
        out.write(f"SITE_ID={UUID(site['site_id'])}\n")
else:
    raise SystemExit('Usage: bootstrap.py init|register')
