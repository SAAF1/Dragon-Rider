"""
Looks at whole scenes the way an engineer without ears can. First play and record them, at the speed of the clock:

    npx vite build && node tests/story.play.mjs --quick --record renders/mix [--leg hatch,flight]
    .venv/bin/python pipeline/audio/check_mix.py renders/mix

For each scene: loudness and true peak; how far Vael's voice stands above music, wind and water together; clicks; sounds that start too
often; and whether anything stays at one side. Fails on whatever is out of bounds.
"""
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy import signal

LOUD, TOLERANCE, PEAK, ABOVE, OFTEN, ASIDE = -18, 4, -1, 6, 8, 3.0


def loudness(stereo, rate):
    log = subprocess.run(['ffmpeg', '-nostats', '-f', 'f32le', '-ar', str(rate), '-ac', '2', '-i', '-', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                         input=stereo.T.astype('f4').tobytes(), capture_output=True, check=True).stderr.decode()
    last = lambda what: float(re.findall(what, log)[-1])
    return last(r'I:\s+(-?[\d.]+) LUFS'), last(r'Peak:\s+(-?[\d.]+) dBFS'), last(r'LRA:\s+([\d.]+) LU')


def ear(x, rate):
    """Roughly what the ear makes of it: less of the lowest and the highest."""
    return signal.sosfilt(signal.butter(2, [250, 7000], 'band', fs=rate, output='sos'), x)


def power(x, n):
    return (x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1) + 1e-12


def scene(path: Path) -> list[str]:
    about = json.loads(path.with_suffix('.json').read_text())
    rate, zero = int(about['rate']), about['time']
    x = np.fromfile(path, '<i2').reshape(-1, 5).T / 32768
    left, right, vael, music, around = x
    lufs, peak, spread = loudness(x[:2], rate)
    faults, long = [], x.shape[1] / rate
    trace = [t for t in about['trace'] if t['time'] >= zero]

    # Every word of Vael's, at its loudest 0.2 s, against what plays under it in the same moment
    n = rate // 5
    voice, under = power(ear(vael, rate), n), power(ear(music, rate) + ear(around, rate), n)
    stands = []
    for t in trace:
        if not t['name'].startswith('vael_') or 'purr' in t['name'] or 'sigh' in t['name'] or 'sulk' in t['name'] or t['level'] < 0.08 or t['speed'] < 0.8:  # slowed down, it is a rival's
            continue
        i = int((t['time'] - zero) * 5)
        if i + 8 >= len(voice):
            continue
        k = i + int(np.argmax(voice[i:i + 8]))
        stands.append((10 * np.log10(voice[k] / under[k]), t['name'], t['time'] - zero))
    stands.sort()

    # A click is a step in the waveform far beyond its surroundings, in the continuous parts where none belongs. A plucked string reaches about 18
    clicks = 0
    for part in (music, around):
        bend = np.abs(np.diff(part, 2))
        usual = np.sqrt(signal.fftconvolve(bend ** 2, np.ones(1024) / 1024, 'same').clip(1e-14))
        far = np.flatnonzero((bend > 22 * usual) & (bend > 0.02))
        clicks += len(np.flatnonzero(np.diff(far, prepend=-rate) > rate // 50))

    starts = defaultdict(list)
    for t in trace:
        starts[t['name']].append(t['time'])
    most = max(((max(sum(1 for b in ts if a <= b < a + 1) for a in ts), name) for name, ts in starts.items()), default=(0, '-'))

    # Seconds on end in which one side is 10 dB louder, while there is anything to hear
    n = rate // 4
    a, b = power(left, n), power(right, n)
    lopsided = (np.abs(10 * np.log10(a / b)) > 10) & (a + b > 1e-5)
    aside = max((len(r) for r in ''.join('x' if v else ' ' for v in lopsided).split()), default=0) / 4

    if abs(lufs - LOUD) > TOLERANCE: faults.append('loudness')
    if peak > PEAK: faults.append('peak')
    if stands and stands[0][0] < ABOVE: faults.append('Vael is covered: ' + ', '.join(f'{name[5:]} {db:+.0f} dB at {at:.0f} s' for db, name, at in stands[:4] if db < ABOVE))
    if clicks: faults.append(f'{clicks} clicks')
    if most[0] > OFTEN: faults.append(f'{most[1]} {most[0]} times a second')
    if aside > ASIDE: faults.append(f'one side for {aside:.1f} s')
    print(f'{path.stem:14}{long:6.0f}s {lufs:6.1f} LUFS  range {spread:4.1f}  peak {peak:5.1f}  Vael {f"{stands[0][0]:+.0f} dB, usually {np.median([s[0] for s in stands]):+.0f}" if stands else "silent":24} most often {most[0]:2} {most[1]:22}', '  <-- ' + '; '.join(faults) if faults else '', flush=True)
    return faults


if __name__ == '__main__':
    found = sorted(Path(sys.argv[1]).glob('*.s16'))
    sys.exit(1 if not found or sum(bool(scene(p)) for p in found) else 0)
