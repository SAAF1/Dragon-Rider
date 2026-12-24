"""
Measures every sound file, since nobody here can listen: loudness, peak, silence, energy where small speakers can play it,
and how well loops join. Prints a table and fails on anything out of bounds.

    .venv/bin/python pipeline/audio/check_audio.py [name-prefix ...]
"""
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SR = 44100
LOOPS = {'glade', 'rain', 'skim', 'timber_burn', 'murmur', 'beam', 'tempest_beam', 'storm_drink', 'fire_breath', 'waterfall', 'sea', 'glider_canvas', 'torch_burn', 'village_day', 'village_night', 'vael_hatchling_purr', 'vael_scout_purr', 'vael_grown_purr'}


def measure(path: Path, music: dict) -> tuple[str, list[str]]:
    run = lambda *a: subprocess.run(['ffmpeg', '-nostats', *a], capture_output=True, check=True)
    x = np.frombuffer(run('-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-').stdout, 'f4').astype(float)
    log = run('-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-').stderr.decode()
    lufs, peak = float(re.findall(r'I:\s+(-?[\d.]+|-inf) LUFS', log)[-1]), float(re.findall(r'Peak:\s+(-?[\d.]+|-inf) dBFS', log)[-1])
    n = SR // 20
    blocks = 10 * np.log10((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1) + 1e-10)
    quiet = blocks < max(blocks.max() - 45, -65)
    longest = max((len(r) for r in ''.join('q' if q else ' ' for q in quiet).split()), default=0) / 20
    spectrum = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1 / SR)
    centre = (f * spectrum).sum() / spectrum.sum()
    heard = spectrum[f > 180].sum() / spectrum.sum()
    faults = []
    is_music = path.parent.name == 'music'
    if peak > -0.3: faults.append('peak')
    if abs(x.mean()) > 0.003: faults.append('offset')
    if is_music and abs(lufs + 18) > 1: faults.append('loudness')
    if is_music and path.stat().st_size > 2.5e6: faults.append('size')
    if not is_music and heard < 0.15: faults.append('too deep for small speakers')
    if longest > (1.0 if is_music else 0.35 if path.stem not in LOOPS else 0.6): faults.append(f'{longest:.1f}s silence')
    seam = ''
    if is_music or path.stem in LOOPS:
        a, b = (int(t * SR) for t in music[path.name]['loop']) if is_music else (0, len(x))
        b = min(b, len(x))
        # The step across the join next to the steps inside the sound, and the loudness either side of it
        inside = np.abs(np.diff(x[a:b]))
        step = abs(x[a] - x[b - 1]) / (np.percentile(inside, 99.9) + 1e-9)
        m = SR // 4
        jump = 10 * np.log10((np.mean(x[a:a + m] ** 2) + 1e-10) / (np.mean(x[b - m:b] ** 2) + 1e-10))
        usual = np.percentile(np.abs(np.diff(10 * np.log10((x[a:b][:(b - a) // m * m].reshape(-1, m) ** 2).mean(1) + 1e-10))), 97)
        seam = f'join step {step:.2f} level {jump:+.1f} dB (usual {usual:.1f})'
        if step > 1.5: faults.append('click at the join')
        # Music may well start again on a loud downbeat after a quiet bar
        if abs(jump) > max(usual, 3) + 1 and not (is_music and 0 < jump < 10): faults.append('level jumps at the join')
    return f'{path.stem:24}{len(x) / SR:7.2f}s {lufs:6.1f} LUFS  peak {peak:5.1f}  middle {centre:5.0f} Hz  above 180 Hz {heard:4.0%}  {seam}', faults


def main() -> int:
    music = json.loads((ROOT / 'assets/raw/music/SOURCES.json').read_text())['files']
    sounds = json.loads((ROOT / 'assets/raw/sounds/SOURCES.json').read_text())['files']
    files = sorted((ROOT / 'assets/raw').glob('music/*.ogg')) + sorted((ROOT / 'assets/raw').glob('sounds/*.ogg'))
    bad = 0
    for path in files:
        if path.name not in music and path.name not in sounds:
            print(f'{path.name} has no listed source')
            bad += 1
    if sys.argv[1:]:
        files = [p for p in files if p.stem.startswith(tuple(sys.argv[1:]))]
    with ThreadPoolExecutor(4) as pool:
        for line, faults in pool.map(lambda p: measure(p, music), files):
            print(line, '  <-- ' + ', '.join(faults) if faults else '')
            bad += bool(faults)
    total = sum(p.stat().st_size for p in (ROOT / 'assets/raw').glob('*/*.ogg'))
    print(f'{len(files)} files, {total / 1e6:.1f} MB in all, {bad} with faults')
    return 1 if bad or total > 20e6 else 0


if __name__ == '__main__':
    sys.exit(main())
