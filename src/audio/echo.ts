import type { Room } from './mixer';

/** What a place answers to a single clap: clear early echoes, and then a tail of noise that dies away, the bright part first. */
export function echoOf(ctx: BaseAudioContext, { long, top, taps }: Room): AudioBuffer {
  const { sampleRate: rate } = ctx, length = Math.ceil(long * rate), out = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: rate });
  for (let c = 0; c < 2; c++) {
    const data = out.getChannelData(c);
    let low = 0, sum = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length, share = 1 - Math.exp((-2 * Math.PI * top * (1 - 0.75 * t)) / rate);
      low += ((Math.random() * 2 - 1) - low) * share;
      // It needs a moment to build up, and is 60 dB down at the end
      data[i] = low * Math.exp(-6.9 * t) * Math.min(1, i / (0.02 * rate));
      sum += data[i]! ** 2;
    }
    const even = 1 / Math.sqrt(sum || 1);
    for (let i = 0; i < length; i++) data[i]! *= even;
    for (const [at, gain] of taps) {
      // A little apart in the two ears, and softened by the rock
      const from = Math.floor((at * (c ? 1.07 : 1)) * rate), wide = Math.ceil(rate / top);
      for (let i = 0; i < wide * 2 && from + i < length; i++) data[from + i]! += (gain / wide) * Math.sin((Math.PI * i) / (wide * 2)) ** 2;
    }
  }
  return out;
}
