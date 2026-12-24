/** Turns the tiles of build_ui_art.py into WebP. */
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)), from = process.argv[2] ?? `${ROOT}.cache/ui`;
for (const name of ['ui_brass', 'ui_leather']) {
  const { size } = await sharp(`${from}/${name}.png`).webp({ quality: 72 }).toFile(`${ROOT}assets/processed/${name}.webp`);
  console.log(name, size);
}
