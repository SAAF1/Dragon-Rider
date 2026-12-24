import spec from '../../art_bible/art_bible_spec.json';

/** A colour measured on the art plates. */
export const swatch = (name: keyof typeof spec.swatches): string => spec.swatches[name].hex;
