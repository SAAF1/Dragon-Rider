/** Records what a page plays, for pipeline/audio/check_mix.py: both sides of the mix, and Vael, music, and wind and water each on their own. */
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function record(page, folder, name) {
  mkdirSync(folder, { recursive: true });
  const file = createWriteStream(join(folder, `${name}.s16`));
  await page.exposeBinding('__TAPE__', (_, data) => void file.write(Buffer.from(data, 'base64')));
  const start = await page.evaluate(async () => {
    const parts = window.__TAP__(), ctx = parts.out.context;
    const code = `registerProcessor('tape', class extends AudioWorkletProcessor {
      constructor() { super(); this.at = 0; this.block = new Int16Array(5 * 16384); }
      process([input]) {
        for (let i = 0; i < 128; i++) for (let c = 0; c < 5; c++) this.block[this.at++] = Math.max(-1, Math.min(1, input[c]?.[i] ?? 0)) * 32767;
        if (this.at === this.block.length) { this.port.postMessage(this.block); this.at = 0; }
        return true;
      }
    })`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const all = new ChannelMergerNode(ctx, { numberOfInputs: 5 }), sides = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    parts.out.connect(sides);
    sides.connect(all, 0, 0);
    sides.connect(all, 1, 1);
    ['vael', 'music', 'ambience'].forEach((part, i) => parts[part].connect(new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' })).connect(all, 0, i + 2));
    const tape = new AudioWorkletNode(ctx, 'tape', { channelCount: 5, channelCountMode: 'explicit', channelInterpretation: 'discrete', numberOfOutputs: 1 });
    tape.port.onmessage = ({ data }) => {
      const bytes = new Uint8Array(data.buffer);
      let text = '';
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      window.__TAPE__(btoa(text));
    };
    all.connect(tape).connect(new GainNode(ctx, { gain: 0 })).connect(ctx.destination);
    window.__STOPTAPE__ = () => { tape.port.onmessage = null; tape.disconnect(); };
    return { time: ctx.currentTime, rate: ctx.sampleRate };
  });
  let first;
  return {
    /** The game may run ahead of its sound: wait until as much real time has passed. */
    async keepTime(clock) {
      first ??= { clock, wall: Date.now() };
      const ahead = (clock - first.clock) * 1000 - (Date.now() - first.wall);
      if (ahead > 4) await new Promise((done) => setTimeout(done, ahead));
      else if (ahead < -400) first = { clock, wall: Date.now() }; // it fell behind, and must not rush to make up for it
    },
    async stop() {
      const { trace } = await page.evaluate(() => { window.__STOPTAPE__(); return window.__AUDIO__(); });
      await new Promise((done) => file.end(done));
      writeFileSync(join(folder, `${name}.json`), JSON.stringify({ ...start, trace }));
    },
  };
}
