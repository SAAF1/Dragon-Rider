/**
 * node pipeline/blender/ktx2.mjs [--colour] in.png out.ktx2
 *
 * GPU-compressed texture with mipmaps: a quarter of the memory of a plain image. --colour marks sRGB colour. Leave it
 * out for normals and masks.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';

/** image: the bytes of a PNG or WebP. largest: shrink it to at most this many pixels a side. */
export async function toKtx2(image, { colour = false, largest = 4096 } = {}) {
  const log = console.log;
  console.log = () => {}; // The encoder prints a line per mip level.
  try {
    return await encodeToKTX2(image, {
      isUASTC: true,
      uastcLDRQualityLevel: 1,
      enableRDO: true,
      rdoQualityLevel: 2,
      needSupercompression: true,
      generateMipmap: true,
      isPerceptual: colour,
      isSetKTX2SRGBTransferFunc: colour,
      isNormalMap: false,
      imageDecoder: async (buffer) => {
        const { data, info } = await sharp(buffer).resize({ width: largest, height: largest, fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height };
      },
    });
  } finally {
    console.log = log;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const colour = args[0] === '--colour' && !!args.shift();
  const [input, output] = args;
  const ktx = await toKtx2(readFileSync(input), { colour });
  writeFileSync(output, ktx);
  console.log(`${output.split('/').pop()}: ${(ktx.length / 1048576).toFixed(2)} MB`);
}
