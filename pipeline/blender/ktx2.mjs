/**
 * node pipeline/blender/ktx2.mjs [--colour] in.png out.ktx2
 *
 * GPU-compressed texture with mipmaps: a quarter of the memory of a plain image. --colour marks sRGB colour. Leave it
 * out for normals and masks.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';

const args = process.argv.slice(2);
const colour = args[0] === '--colour' && !!args.shift();
const [input, output] = args;

const log = console.log;
console.log = () => {}; // The encoder prints a line per mip level.
const ktx = await encodeToKTX2(readFileSync(input), {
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
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  },
});
writeFileSync(output, ktx);
log(`${output.split('/').pop()}: ${(ktx.length / 1048576).toFixed(2)} MB`);
