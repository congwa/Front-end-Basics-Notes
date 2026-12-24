// Use the complete square original for every platform. OS masks are applied at display time.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const output = new URL('../public/icons/', import.meta.url);
const source = fileURLToPath(new URL('../assets/gouge.jpg', import.meta.url));
await mkdir(output, { recursive: true });
for (const size of [64, 180, 192, 512]) {
  const destination = new URL(`gouge-${size}.png`, output);
  await sharp(source).resize(size, size).png().toFile(fileURLToPath(destination));
}
