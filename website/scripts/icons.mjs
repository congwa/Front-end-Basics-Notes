// 从站点的矢量标识直接生成各尺寸安装图标。更换 favicon.svg 后重新运行此脚本。
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const output = new URL('../public/icons/', import.meta.url);
const logo = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8');
await mkdir(output, { recursive: true });

// 可遮罩图标的标识限制在居中半径 40% 的安全区内，由系统裁切外边缘。
for (const [file, size, inset, radius] of [
  ['icon-192.png', 192, 8, 20],
  ['icon-512.png', 512, 8, 20],
  ['maskable-512.png', 512, 16, 0],
  ['apple-touch-icon.png', 180, 9, 0],
]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="${radius}" fill="#f4f9f8"/>
    <g transform="translate(${inset} ${inset}) scale(${1 - 2 * inset / 100})">${logo}</g>
  </svg>`;
  const icon = sharp(Buffer.from(svg));
  if (radius === 0) icon.removeAlpha();
  await icon.png().toFile(fileURLToPath(new URL(file, output)));
}
