// Build the cache manifest from actual output so a new shell installs atomically.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const shell = ['/', '/library/', '/topics/', '/timeline/', '/offline/', '/favicon.svg', '/manifest.webmanifest'];
for (const dir of ['icons', '_astro']) {
  const files = await readdir(join(dist, dir), { recursive: true, withFileTypes: true });
  shell.push(...files.filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(dist.length - 1)).sort());
}
const worker = await readFile(new URL('../src/sw.js', import.meta.url), 'utf8');
const hash = createHash('sha256').update(worker);
for (const url of shell) {
  hash.update(url).update(await readFile(join(dist, url, url.endsWith('/') ? 'index.html' : '')));
}
const version = hash.digest('hex').slice(0, 16);
await writeFile(join(dist, 'sw.js'),
  `const SHELL = "sub2-shell-${version}";\nconst PRELOAD = ${JSON.stringify(shell)};\n${worker}`);
