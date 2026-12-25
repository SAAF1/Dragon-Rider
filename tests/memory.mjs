/**
 * Watches what a page holds on to: script memory, everything three.js counts, every buffer, texture and shader that is really alive on
 * the card, and the memory of each process of the browser. For tests/story.play.mjs --memory and tests/memory.play.mjs.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

/** Runs in the page before anything else, and counts what lives on the card. traced: also remember who made it. */
function countCard(traced) {
  const P = WebGL2RenderingContext.prototype, kinds = ['Buffer', 'Texture', 'Renderbuffer', 'Program', 'Shader', 'VertexArray', 'Framebuffer', 'Query', 'Sampler'];
  const live = Object.fromEntries(kinds.map((k) => [k, new Map()])), made = Object.fromEntries(kinds.map((k) => [k, 0])), sent = { buffers: 0, textures: 0, calls: 0 };
  const after = (name, then) => { const was = P[name]; if (was) P[name] = function (...a) { const r = was.apply(this, a); then(this, a, r); return r; }; };
  const who = () => traced ? new Error().stack.split('\n').slice(3, 40).map((l) => l.trim().replace(/^at (?:async )?/, '').replace(/ \(.*/, '')).filter((l) => !/^http|<anonymous>/.test(l)).slice(0, traced).join(' < ') : '';
  for (const kind of kinds) {
    after(`create${kind}`, (_, a, r) => { if (r) { made[kind]++; live[kind].set(r, { bytes: 0, who: who() }); } });
    after(`delete${kind}`, (_, [r]) => live[kind].delete(r));
  }
  after('fenceSync', () => sent.calls++);
  const BOUND = { 0x8892: 0x8894, 0x8893: 0x8895, 0x8A11: 0x8A28, 0x8F36: 0x8F36, 0x8F37: 0x8F37, 0x88EB: 0x88ED, 0x88EC: 0x88EF, 0x8C8E: 0x8C8F };
  const size = (data, at = 0, n = 0) => typeof data === 'number' ? data : data ? n ? n * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength - at * (data.BYTES_PER_ELEMENT ?? 1) : 0;
  after('bufferData', (gl, [target, data, usage, at, n]) => {
    const it = live.Buffer.get(gl.getParameter(BOUND[target]));
    if (it) { it.bytes = size(data, at, n); it.target = target; it.usage = usage; }
    if (typeof data !== 'number') sent.buffers += size(data, at, n);
  });
  after('bufferSubData', (gl, [target, , data, at, n]) => {
    const bytes = size(data, at, n), it = traced && live.Buffer.get(gl.getParameter(BOUND[target]));
    sent.buffers += bytes;
    if (it) it.sent = (it.sent ?? 0) + bytes;
  });
  // Bits in a pixel, or in 16 of a compressed one
  const BITS = { 0x8814: 128, 0x881A: 64, 0x8815: 96, 0x881B: 48, 0x8230: 64, 0x822F: 32, 0x822E: 32, 0x822D: 16, 0x8229: 8, 0x822B: 16, 0x8C3A: 32, 0x8058: 32, 0x8C43: 32, 0x8059: 32, 0x81A5: 16, 0x81A6: 32, 0x8CAC: 32, 0x88F0: 32, 0x8CAD: 64, 0x1908: 32, 0x8D70: 128, 0x8D76: 64, 0x8236: 32, 0x8D7C: 32, 0x9278: 8, 0x9279: 8, 0x9274: 4, 0x9275: 4, 0x8E8C: 8, 0x8E8D: 8, 0x8E8F: 8, 0x83F3: 8, 0x83F0: 4, 0x93B0: 8, 0x93D0: 8 };
  const strange = new Set();
  const bits = (f) => { if (!BITS[f]) strange.add(f.toString(16)); return BITS[f] ?? 32; };
  const texture = (gl, target) => live.Texture.get(gl.getParameter({ 0x0DE1: 0x8069, 0x8513: 0x8514, 0x806F: 0x806A, 0x8C1A: 0x8C1D }[target] ?? 0x8514));
  const store = (target, levels, f, w, h, d, gl) => {
    const it = texture(gl, target);
    if (!it) return;
    let n = 0;
    for (let i = 0; i < levels; i++) n += Math.max(1, w >> i) * Math.max(1, h >> i) * (target === 0x806F ? Math.max(1, d >> i) : d);
    it.bytes = (n * bits(f) * (target === 0x8513 ? 6 : 1)) / 8;
    it.size = `${w}x${h}${d > 1 ? `x${d}` : ''} ${f.toString(16)} levels ${levels}`;
  };
  after('texStorage2D', (gl, [t, l, f, w, h]) => store(t, l, f, w, h, 1, gl));
  after('texStorage3D', (gl, [t, l, f, w, h, d]) => store(t, l, f, w, h, d, gl));
  after('texImage2D', (gl, [t, l, f, w, h]) => { if (typeof h === 'number' && !l) store(t, 1, f, w, h, 1, gl); });
  after('texImage3D', (gl, [t, l, f, w, h, d]) => { if (!l) store(t, 1, f, w, h, d, gl); });
  const boxed = (gl, f, w, h, n) => { const it = live.Renderbuffer.get(gl.getParameter(0x8CA7)); if (it) it.bytes = (w * h * Math.max(1, n) * bits(f)) / 8; };
  after('renderbufferStorage', (gl, [, f, w, h]) => boxed(gl, f, w, h, 1));
  after('renderbufferStorageMultisample', (gl, [, n, f, w, h]) => boxed(gl, f, w, h, n));
  for (const name of ['texSubImage2D', 'texSubImage3D', 'compressedTexSubImage2D', 'compressedTexSubImage3D']) after(name, (_, a) => { for (const x of a) sent.textures += ArrayBuffer.isView(x) ? x.byteLength : 0; });
  // Sound that has been unpacked
  let sounds = 0, soundBytes = 0;
  const gone = new FinalizationRegistry((n) => { sounds--; soundBytes -= n; });
  const keep = (b) => { const n = b.length * b.numberOfChannels * 4; sounds++; soundBytes += n; gone.register(b, n); };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (...a) { const b = await decode.apply(this, a); keep(b); return b; };
  window.__CARD__ = () => {
    const sum = (kind, only = () => true) => { let bytes = 0; for (const it of live[kind].values()) if (only(it)) bytes += it.bytes; return bytes; };
    return {
      live: Object.fromEntries(kinds.map((k) => [k, live[k].size])), made: { ...made }, sent: { ...sent }, sounds, soundBytes, strange: [...strange],
      bytes: { vertices: sum('Buffer', (b) => b.target !== 0x8A11), uniforms: sum('Buffer', (b) => b.target === 0x8A11), textures: sum('Texture'), boxes: sum('Renderbuffer') },
    };
  };
  /** Who holds what, most bytes or most pieces first. */
  /** What has been sent again to buffers since the last call: how often it is asked for tells how much each picture sends. */
  window.__SENT__ = () => { const all = []; for (const it of live.Buffer.values()) if (it.sent) { all.push({ sent: it.sent, bytes: it.bytes, target: it.target }); it.sent = 0; } return all.sort((a, b) => b.sent - a.sent); };
  window.__HOLDERS__ = (kind, by = 'bytes', n = 40) => {
    const groups = new Map();
    for (const it of live[kind].values()) {
      const key = `${it.size ?? ''} ${it.target === 0x8A11 ? 'uniforms' : ''} ${it.who}`, g = groups.get(key) ?? { n: 0, bytes: 0 };
      g.n++; g.bytes += it.bytes;
      groups.set(key, g);
    }
    return [...groups].map(([key, g]) => ({ key, ...g })).sort((a, b) => b[by] - a[by]).slice(0, n);
  };
}

const MB = (n) => Math.round((n ?? 0) / 104857.6) / 10;
/** Memory in MB of each process of the browser: what is its own, and what it shares with the others. */
async function processes(session) {
  const { processInfo } = await session.send('SystemInfo.getProcessInfo'), out = {};
  for (const { type, id } of processInfo) {
    try {
      const s = readFileSync(`/proc/${id}/status`, 'utf8'), kb = (k) => Number(s.match(new RegExp(`${k}:\\s+(\\d+)`))?.[1] ?? 0) / 1024;
      const o = out[type] ??= { own: 0, shared: 0 };
      o.own = Math.round(o.own + kb('RssAnon'));
      o.shared = Math.round(o.shared + kb('RssShmem'));
    } catch { /* it has just ended */ }
  }
  return out;
}

/** Call before the page is opened. Then take(note) gives one look at everything, and watch() takes one every few seconds into a file, one line of JSON each. */
export async function memoryOf(browser, page, { traced = 0 } = {}) {
  await page.addInitScript(countCard, traced);
  const all = await browser.newBrowserCDPSession(), own = await page.context().newCDPSession(page), began = Date.now();
  const take = async (note, collect) => {
    if (collect) await own.send('HeapProfiler.collectGarbage');
    const [rss, heap, seen] = await Promise.all([processes(all), own.send('Runtime.getHeapUsage'), page.evaluate(() => {
      const info = window.__GAME__?.().renderer?.info, s = window.__STORY__?.();
      return { card: window.__CARD__(), three: info && { ...info.memory }, scene: s?.scene, step: s?.step, clock: s?.clock };
    })]);
    const { card, three } = seen;
    return {
      t: Math.round((Date.now() - began) / 100) / 10, note, scene: seen.scene, step: seen.step, clock: seen.clock && Math.round(seen.clock * 10) / 10, rss,
      heap: MB(heap.usedSize), arrays: MB(heap.backingStorageSize), card: { ...Object.fromEntries(Object.entries(card.bytes).map(([k, n]) => [k, MB(n)])), ...card.live },
      made: card.made, sentMB: { buffers: MB(card.sent.buffers), textures: MB(card.sent.textures) }, sounds: card.sounds, soundsMB: MB(card.soundBytes), strange: card.strange, three,
    };
  };
  return {
    take,
    /** One look every few seconds, until the function it gives back is called. */
    watch(file, seconds = 4) {
      writeFileSync(file, '');
      let on = true;
      const line = (o) => appendFileSync(file, `${JSON.stringify(o)}\n`);
      // The processes are looked at more often than the page, which cannot answer while it loads
      const turn = (async () => { while (on) { try { line({ t: Math.round((Date.now() - began) / 100) / 10, rss: await processes(all) }); } catch { return; } await new Promise((r) => setTimeout(r, 1000)); } })();
      const looks = (async () => { while (on) { try { line(await take()); } catch { /* the page is changing */ } await new Promise((r) => setTimeout(r, seconds * 1000)); } })();
      return async () => { on = false; await Promise.race([Promise.all([turn, looks]), new Promise((r) => setTimeout(r, 3000))]); };
    },
  };
}
