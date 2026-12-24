"""
Makes every sound file of the game from public domain (CC0) recordings.

    python3 -m venv .venv && .venv/bin/pip install numpy scipy
    .venv/bin/python pipeline/audio/build_audio.py [music] [sounds] [name-prefix ... | act-four | scenes]

Downloads go to .cache/audio/ and are only ever decoded by ffmpeg. Each source page is read again on every fresh
download, and the build stops if the page no longer says CC0. Writes assets/raw/music and assets/raw/sounds, each with
a SOURCES.json that lists page, title, author and licence for every file. Run pipeline/audio/check_audio.py afterwards.
"""
import html
import json
import re
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / '.cache' / 'audio'
SR = 44100
CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/'
rng = np.random.default_rng(5)

# ---------------------------------------------------------------- downloads

def curl(url: str, to: Path) -> Path:
    if not to.exists() or not to.stat().st_size:
        to.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(['curl', '-sfL', '--max-time', '120', '-o', to, url], check=True)
    return to


def cc0_only(page: str, text: str) -> None:
    found = set(re.findall(r'creativecommons\.org/((?:licenses|publicdomain)/[a-z-]+)', text))
    if found != {'publicdomain/zero'}:
        raise SystemExit(f'{page} is not plainly CC0: {found or "no licence found"}')


used: dict[str, dict] = {}


def freesound(number: int) -> Path:
    page = f'https://freesound.org/s/{number}/'
    text = curl(page, CACHE / f'{number}.html').read_text(errors='replace')
    cc0_only(page, text)
    title, author = re.search(r'<title>\s*Freesound - (.*) by (.*?)\s*</title>', text, re.S).groups()
    preview = re.search(rf'https://cdn\.freesound\.org/previews/\d+/{number}_\d+-', text)[0]
    used[page] = {'page': page, 'title': html.unescape(title).strip(), 'author': html.unescape(author).strip(), 'licence': 'CC0 1.0', 'licence_url': CC0}
    return curl(preview + 'hq.ogg', CACHE / f'{number}.ogg')


def opengameart(slug: str, ending: str, title: str, author: str) -> Path:
    page = f'https://opengameart.org/content/{slug}'
    text = curl(page, CACHE / f'{slug}.html').read_text(errors='replace')
    cc0_only(page, text)
    url = next(u for u in re.findall(r'https://opengameart\.org/sites/default/files/[^"]+', text) if u.endswith(ending) and 'audio_preview' not in u)
    used[page] = {'page': page, 'title': title, 'author': author, 'licence': 'CC0 1.0', 'licence_url': CC0, 'file': url}
    return curl(url, CACHE / f'{slug}{Path(ending).suffix}')


def member(slug: str, ending: str, title: str, author: str, name: str) -> Path:
    """One file out of a zip from OpenGameArt. Only that file's bytes are taken, under a name made here."""
    pack = opengameart(slug, ending, title, author)
    to = CACHE / 'members' / f'{slug}_{Path(name).name}'
    if not to.exists():
        to.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(pack) as z:
            to.write_bytes(z.read(next(i for i in z.infolist() if Path(i.filename).name == name)))
    return to


decoded: dict[tuple, np.ndarray] = {}


def decode(path: Path, channels: int) -> np.ndarray:
    """Samples as (channels, n)."""
    if (path, channels) not in decoded:
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', str(channels), '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
        decoded[path, channels] = np.frombuffer(raw, 'f4').reshape(-1, channels).T.astype(float)
    return decoded[path, channels]

# ---------------------------------------------------------------- tools. A sound is a 1-D array unless said otherwise

db = lambda v: 10 ** (v / 20)
seconds = lambda t: np.arange(int(t * SR)) / SR


def fade(x, a=0.006, b=0.03):
    x = x.copy()
    n, m = min(int(a * SR), x.shape[-1] // 2), min(int(b * SR), x.shape[-1] // 2)
    x[..., :n] *= np.sin(np.linspace(0, np.pi / 2, n)) ** 2
    x[..., x.shape[-1] - m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def level(x, window=0.08):
    """The loudest moment, as RMS over a short window."""
    n = max(int(window * SR), 1)
    power = np.convolve(np.pad(x, n) ** 2, np.ones(n) / n, 'same')
    return np.sqrt(power.max()) + 1e-9


def band(x, low=None, high=None, order=2):
    if low:
        x = signal.sosfilt(signal.butter(order, low, 'high', fs=SR, output='sos'), x)
    if high:
        x = signal.sosfilt(signal.butter(order, high, 'low', fs=SR, output='sos'), x)
    return x


def cut(number, start, length, low=60, high=None, a=0.006, b=0.03):
    """A piece of a recording, cleaned of rumble and brought to a common level. number is one from Freesound, or a file."""
    x = decode(freesound(number) if isinstance(number, int) else number, 1)[0]
    pad = int(0.05 * SR)  # lets the filter settle before the piece begins
    i, n = int(start * SR), int(length * SR)
    piece = band(x[max(i - pad, 0):i + n], low, high)[-n:] if i >= pad else band(x[i:i + n], low, high)
    piece = fade(piece, a, b)
    return piece / level(piece)


def cut_all(pack, name, low=60, high=None):
    """A whole short file of a pack."""
    return pack(name, 0, 9, low, high, .003, .04)


def cut_long(x, start, length, low, high):
    piece = fade(band(x[int(start * SR):int((start + length) * SR)], low, high), .05, .3)
    return piece / level(piece, .4)


def bend(x, *points):
    """Play faster or slower. points are speeds spread evenly over the sound; more than one makes the voice slide."""
    guess = np.interp(np.linspace(0, 1, 512), np.linspace(0, 1, len(points)), points) if len(points) > 1 else np.full(512, points[0])
    if len(points) > 2:
        guess = signal.savgol_filter(guess, 151, 2)
    speed = np.interp(np.linspace(0, 1, len(x)), np.linspace(0, 1, 512), guess)
    when = np.concatenate([[0], np.cumsum(1 / speed)[:-1]])
    nyquist = SR / 2
    if max(points) > 1.05:  # keep what would fold over out of the way first
        x = band(x, None, min(nyquist / max(points), nyquist * 0.98), 6)
    return np.interp(np.arange(int(when[-1])), when, x)


def mix(*layers):
    """Layers are (sound, gain in dB, start in seconds)."""
    total = max(int(at * SR) + len(x) for x, _, at in layers)
    out = np.zeros(total)
    for x, gain, at in layers:
        i = int(at * SR)
        out[i:i + len(x)] += x * db(gain)
    return out


def tremble(x, rate, depth):
    t = np.arange(len(x)) / SR
    return x * (1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t + rng.uniform(0, 6))))


def noise(length, low, high):
    x = band(rng.standard_normal(int(length * SR)), low, high)
    return x / level(x)


def shape(x, *points):
    """Multiply by a curve given as evenly spread gains."""
    return x * np.interp(np.linspace(0, 1, len(x)), np.linspace(0, 1, len(points)), points)


def sparks(length, count):
    """Tiny electric ticks."""
    out = np.zeros(int(length * SR))
    for at in np.sort(rng.uniform(0, length * 0.8, count)):
        n = int(rng.uniform(0.0008, 0.004) * SR)
        i = int(at * SR)
        tick = rng.standard_normal(n) * np.exp(-np.linspace(0, 5, n)) * rng.uniform(0.3, 1)
        out[i:i + n] += tick[:len(out) - i]
    return band(out, 1800, None)


def echo(x, *taps):
    """Far away between cliffs: later copies, each duller."""
    return mix((x, 0, 0), *[(band(x, None, 2400 / (i + 1)), gain, at) for i, (at, gain) in enumerate(taps)])


def ended(x):
    """Without the silence after the last sound."""
    loud = np.flatnonzero(np.abs(x) > np.abs(x).max() * db(-42))
    return x[:loud[-1] + 1]


def seamless(x, over=1.0):
    """Blend the end into the beginning, so the sound can go round for ever. Takes (channels, n) or (n)."""
    n = int(over * SR)
    t = np.linspace(0, np.pi / 2, n)
    out = x[..., :-n].copy()
    out[..., :n] = x[..., :n] * np.sin(t) + x[..., -n:] * np.cos(t)
    return out


def write(path: Path, x, quality: float) -> None:
    x = np.atleast_2d(x)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(len(x)), '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact',
                    '-c:a', 'libvorbis', '-q:a', str(quality), path], input=x.T.astype('f4').tobytes(), check=True)


def loudness(x) -> float:
    x = np.atleast_2d(x)
    log = subprocess.run(['ffmpeg', '-v', 'info', '-nostats', '-f', 'f32le', '-ar', str(SR), '-ac', str(len(x)), '-i', '-', '-af', 'ebur128', '-f', 'null', '-'],
                         input=x.T.astype('f4').tobytes(), capture_output=True, check=True).stderr.decode()
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', log)[-1])


def safe(x, ceiling=-3):
    """Round off peaks above the ceiling."""
    top = db(ceiling)
    knee = top * 0.7
    over = np.abs(x) > knee
    y = x.copy()
    y[over] = np.sign(x[over]) * (knee + (top - knee) * np.tanh((np.abs(x[over]) - knee) / (top - knee)))
    return y

# ---------------------------------------------------------------- music

# name: page, end of the file name, title, author, (start, loop from, loop to, blend), (length of a bar, first bar line in the finished file).
# All in seconds; no loop is the whole file, for pieces that their author already made to go round. Music changes over on bar lines.
MUSIC = {
    'title': ('fantasy-orchestral-theme', 'FantasyOrchestralTheme_1.mp3', 'Fantasy Orchestral Theme', 'Joth', (0, 25.56, 87.5, 1.0), (60 / 124 * 4, .4)),
    'calm_flight': ('shades-of-a-forest', 'shades_of_a_forest_loop.flac', 'Shades of a Forest', 'Tsorthan Grove', (0, 6.66, 146.29, 1.5), (60 / 82.5 * 4, 1.63)),
    'grotto': ('lonely-echoes', 'lonely_echoes_loop_0.flac', 'Lonely Echoes', 'Tsorthan Grove', None, (2.4, .05)),
    'village_night': ('medieval-exploration', 'Exploration_0.mp3', 'Medieval: Exploration', 'RandomMind', (82.2, 82.2, 160.75, 2.0), (60 / 110 * 4, 1.84)),
    'fight': ('determined-pursuit-epic-orchestra-loop', 'determined_pursuit_loop.wav', 'Determined Pursuit (epic orchestra loop)', 'Emma_MA', (0, 25.26, 97.27, 0.3), (1.5, .02)),
    'last_fight': ('boss-battle-music', 'Looping%5D.wav', 'Boss Battle Music', 'Juhani Junkala (SubspaceAudio)', None, (60 / 153.125 * 3, .27)),
    'tension': ('stealth-music', 'Woods_0.mp3', 'Stealth in the Woods', 'Lisboa', (32.76, 32.76, 102.53, 1.0), (60 / 137.6 * 4, 0)),
    'soar': ('adventurers-path', 'adventurers_path_0.mp3', "Adventurer's Path", 'vitalezzz', (0, 57.56, 120.06, 1.2), (2.5, .06)),
    'duel': ('hopeorchestral-battle-music', 'bpm165_0.ogg', 'Hope (Orchestral battle music)', 'MintoDog', None, (240 / 165, .01)),
    'awakening': ('epic-transformation-124', 'Transformation.ogg', 'Epic transformation', 'Dizzy Crow', (0, 34.3, 75.44, .4), (240 / 140, .01)),
    'academy': ('the-ancient-legend', 'the_ancient_legend_2.mp3', 'The Ancient Legend', 'vitalezzz', (0, 1.77, 65.86, 1.36), (240 / 176, .41)),
}


def line_up(x, at, length) -> int:
    """Shift a loop's length by up to 40 ms so that the two passages that get blended are in step."""
    w, reach = SR, int(.04 * SR)
    here, there = x[at - w // 4:at + w], x[at - w // 4 + length - reach:at + w + length + reach]
    return length - reach + int(np.argmax(signal.fftconvolve(there, here[::-1], 'valid')))


def build_music(only) -> None:
    folder = ROOT / 'assets/raw/music'
    listing = json.loads((folder / 'SOURCES.json').read_text()) if (folder / 'SOURCES.json').exists() else {'files': {}}
    for name, (slug, ending, title, author, loop, bar) in MUSIC.items():
        if only and not any(name.startswith(o) for o in only):
            continue
        used.clear()
        x = decode(opengameart(slug, ending, title, author), 2)
        begin = 0.0
        if loop:
            start, a, b, over = loop
            n, i, j, s = int(over * SR), int(a * SR), int(b * SR), int(start * SR)
            j = i + line_up(x.mean(0), i, j - i)
            t = np.linspace(0, np.pi / 2, n)
            x = x.copy()
            # What leads up to the loop's start is faded in over the loop's end, so jumping back is no jump
            x[:, j - n:j] = x[:, j - n:j] * np.cos(t) + x[:, i - n:i] * np.sin(t)
            x, begin = x[:, s:j], a - start
        x = safe(x * db(-18 - loudness(x)))
        write(folder / f'{name}.ogg', x, 2.5)
        listing['files'][f'{name}.ogg'] = {'loop': [round(begin, 4), round(x.shape[1] / SR, 4)], 'bar': [round(bar[0], 4), bar[1]], 'changes': 'trimmed, blended at the loop, level set to -18 LUFS', 'sources': list(used.values())}
        print(name, f'{x.shape[1] / SR:.1f}s', (folder / f'{name}.ogg').stat().st_size // 1024, 'KB')
        listing['files'] = dict(sorted(listing['files'].items()))
        (folder / 'SOURCES.json').write_text(json.dumps(listing, indent=2, ensure_ascii=False) + '\n')

# ---------------------------------------------------------------- Vael

# Pieces of real animals that have a voice. Speeds below turn them into one creature: the same gestures at every age,
# made of small animals while he is small, and of the same ones slowed down with bigger animals beneath as he grows.
trill = lambda: cut(850104, 0.17, 0.68, 200, b=.09)              # house cat, short trill
trill2 = lambda: cut(200336, 3.45, 0.72, 200, b=.09)             # another cat, longer
trill3 = lambda: cut(200336, 7.73, 0.63, 200, b=.09)
mew = lambda: cut(149191, 1.94, 0.56, 500, a=.03, b=.12)         # very young kittens
mew2 = lambda: cut(196251, 4.74, 0.8, 400, a=.03, b=.15)
mew3 = lambda: cut(196251, 2.8, 0.58, 400, a=.03, b=.12)
coo = lambda: cut(583078, 18.55, 1.3, 250, b=.08)                # guinea pig, quickening and rising
eagle = lambda: cut(832476, 9.29, 0.5, 500, a=.03, b=.12)        # bald eagle
eagle2 = lambda: cut(832476, 12.7, 0.61, 500, a=.03, b=.12)
eagles = lambda: cut(832476, 1.08, 1.98, 500, a=.03, b=.15)      # its yelping laugh
scream = lambda: cut(675962, 13.88, 1.12, 350, a=.08, b=.2)      # and its long cry
pup = lambda: cut(662556, 8.02, 1.78, 220, a=.05, b=.15)         # grey seal pup
pup2 = lambda: cut(662556, 21.9, 1.12, 220, a=.05, b=.15)
pup3 = lambda: cut(662556, 23.88, 0.45, 220, a=.03, b=.1)
pup4 = lambda: cut(662556, 34.08, 1.4, 220, a=.05, b=.2)
gator = lambda n=2.4: cut(675513, 1.45, n, 90, a=.15, b=n * .45) # alligator
sealion = lambda: cut(849186, 0.8, 0.55, 80, a=.02, b=.15)
sealion2 = lambda: cut(849186, 2.12, 0.6, 80, a=.02, b=.2)
camel = lambda: cut(693564, 17.75, 2.1, 130, a=.1, b=.5)         # dromedary
growl = lambda a=0.2, n=2.4: cut(679954, a, n, 120, a=.05, b=.3) # house cats: a steady yowl
mad = lambda: cut(656619, 0.42, 2.0, 120, a=.03, b=.4)           # and a rough growl
mad2 = lambda: cut(656619, 3.06, 1.9, 120, a=.03, b=.5)
lynx = lambda: cut(844316, 0.2, 0.98, 150, a=.03, b=.3)          # Siberian lynx


def body(x, size):
    """The short ring of a chest and the air round it, which ties the layers together. size is in seconds."""
    t = seconds(size * 6)
    ring = band(rng.standard_normal(len(t)) * np.exp(-t / size), 200, 3500)
    ring /= np.sqrt((ring ** 2).sum())
    wet = signal.fftconvolve(x, ring)
    out = wet * db(-11)
    out[:len(x)] += x
    return fade(out, .003, size * 2)


def vael() -> dict:
    out = {}
    b = bend
    # hatchling: cat trills, kittens, guinea pig, a little eagle
    calls = {
        'chirp_1': mix((b(trill(), 1.25, 1.6), 0, 0), (b(eagle(), 1.05, 1.25), -13, 0.04)),
        'chirp_2': mix((b(trill3(), 1.35, 1.75), 0, 0), (b(trill(), 1.5, 1.9), -2, 0.47)),
        'chirp_3': mix((b(coo()[-int(.42 * SR):], 1.2, 1.5), 0, 0), (b(mew3(), .8, 1.0), -12, 0.03)),
        'question_1': mix((b(trill2(), 1.1, 1.2, 1.95), 0, 0), (b(mew(), .62, .95), -14, 0.12)),
        'question_2': mix((b(trill3(), 1.0, 1.25, 2.0), 0, 0), (b(eagle(), .8, 1.25), -17, 0.08)),
        'joy_1': mix((b(trill(), 1.35, 1.7), -2, 0), (b(trill(), 1.5, 1.9), -1, 0.36), (b(trill2(), 1.6, 2.1, 1.8), 0, 0.68), (b(eagles(), 1.3, 1.7), -15, 0.4)),
        'joy_2': mix((b(coo(), 1.1, 1.5), 0, 0), (b(trill3(), 1.6, 2.1), -1, 0.85), (b(mew(), .85, 1.1), -11, 0.95)),
        'worry_1': tremble(mix((b(mew2(), .95, .72), 0, 0), (b(trill2(), 1.2, .85), -8, 0.1)), 8, 0.35),
        'worry_2': tremble(mix((b(pup2(), 1.75, 1.3), 0, 0), (b(mew3(), .9, .65), -6, 0.05)), 9, 0.3),
        'anger_1': mix((b(mad(), 1.7, 2.0), 0, 0), (b(lynx(), 1.45), -5, 0.1)),
        'anger_2': mix((b(mad2(), 1.9, 1.6), 0, 0), (b(growl(1.2, 1.2), 1.7, 1.5), -9, 0), (b(lynx(), 1.6), -3, 0.35)),
        'roar_1': mix((b(mad(), 1.5, 2.1, 1.8), -2, 0), (b(mew2(), .8, 1.05, .85), -2, 0.2), (b(lynx(), 1.3, 1.6), -5, 0.2)),
        'roar_2': mix((b(mew3(), .75, 1.1, .7), 0, 0.15), (b(mad2(), 1.6, 2.0), -3, 0)),
    }
    sneeze = cut(877399, 0.12, 0.2, 200)
    calls['sneeze_1'] = mix((shape(b(cut(742465, 0.38, 0.44, 300), 1.05, 1.5), .2, 1), -9, 0), (b(sneeze, 1.1), 0, 0.33), (sparks(0.35, 26), -4, 0.36))
    calls['sneeze_2'] = mix((b(sneeze, 1.25, 1.0), 0, 0), (sparks(0.45, 34), -4, 0.03), (b(trill(), 1.6, 1.9), -9, 0.5))
    out |= {f'vael_hatchling_{k}': body(x, .035) for k, x in calls.items()}
    # scout: the same trills lower, with a seal pup's chest and more eagle
    calls = {
        'chirp_1': mix((b(trill(), .8, 1.05), 0, 0), (b(pup3(), .85, 1.05), -5, 0.05), (b(eagle(), .62, .8), -11, 0.06)),
        'chirp_2': mix((b(trill3(), .85, 1.1), 0, 0), (b(eagle2(), .6, .78), -9, 0.05), (b(pup3(), .9, 1.15), -4, 0.62)),
        'question_1': mix((b(trill2(), .72, .82, 1.3), 0, 0), (b(pup2(), .75, .8, 1.2), -5, 0.05)),
        'question_2': mix((b(trill3(), .7, .85, 1.35), 0, 0), (b(eagle2(), .45, .8), -12, 0.1), (b(pup3(), .7, 1.1), -6, 0.1)),
        'joy_1': mix((b(pup2(), .85, 1.25, 1.1), 0, 0), (b(trill2(), 1.0, 1.4, 1.2), -2, 0.15), (b(eagles(), .75, 1.0, .85), -5, 0.35)),
        'joy_2': mix((b(trill(), .85, 1.15), -1, 0), (b(trill(), .95, 1.3), 0, 0.5), (b(scream(), .6, .85, .7), -4, 0.9), (b(pup2(), .9, 1.3, 1.0), -2, 0.9)),
        'worry_1': tremble(mix((b(pup2(), .95, .72), 0, 0), (b(mew2(), .6, .45), -8, 0.1)), 6, 0.3),
        'worry_2': tremble(mix((b(pup(), .9, .85, .68), 0, 0), (b(trill2(), .7, .55), -7, 0.3)), 6.5, 0.3),
        'anger_1': mix((b(mad(), 1.0, 1.15), 0, 0), (b(gator(1.8), 1.1), -6, 0.05), (b(lynx(), .95), -4, 0.4)),
        'anger_2': mix((b(lynx(), .85, 1.0), 0, 0), (b(mad2(), 1.0, .85), -1, 0.1), (b(sealion(), 1.0), -5, 0.2)),
        'roar_1': mix((b(pup4(), .7, .95, .7), 0, 0.05), (b(sealion2(), .85, .75), -2, 0), (b(sealion(), .8, .65), -3, 0.5), (b(gator(2.0), .9), -7, 0.1), (b(scream(), .5, .7, .5), -8, 0.2)),
        'roar_2': mix((b(pup(), .75, 1.05, .75), 0, 0.05), (b(mad(), .9, .75), -3, 0), (b(sealion2(), .75, .65), -2, 0.35), (b(gator(2.0), .85), -8, 0.2)),
    }
    out |= {f'vael_scout_{k}': body(x, .06) for k, x in calls.items()}
    # grown: slow and deep, seal and eagle still on top so the hatchling can be heard in him
    calls = {
        'chirp_1': mix((b(trill(), .48, .66), 0, 0), (b(pup3(), .5, .66), -2, 0.1), (b(gator(1.0), .6), -14, 0.05)),
        'chirp_2': mix((b(trill3(), .5, .7), 0, 0), (b(eagle2(), .36, .48), -9, 0.1), (b(sealion(), .5, .6), -7, 0.1)),
        'question_1': mix((b(trill2(), .44, .5, .85), 0, 0), (b(pup2(), .45, .5, .8), -3, 0.1), (b(camel(), .9, 1.2), -9, 0)),
        'question_2': mix((b(trill3(), .42, .52, .88), 0, 0), (b(pup3(), .4, .7), -4, 0.3), (b(sealion(), .45, .6), -9, 0.1)),
        'joy_1': mix((b(pup2(), .5, .8, .66), 0, 0), (b(trill2(), .6, .9, .7), -3, 0.3), (b(eagles(), .42, .62, .46), -6, 0.6), (b(sealion2(), .5, .6), -7, 0.1)),
        'joy_2': mix((b(pup4(), .5, .8, .62), 0, 0), (b(scream(), .36, .52, .4), -5, 0.4), (b(trill(), .6, .85), -3, 1.6), (b(sealion(), .5), -8, 0.05)),
        'worry_1': tremble(mix((b(pup(), .56, .52, .42), 0, 0), (b(trill2(), .45, .34), -6, 0.6), (b(camel(), .6, .5), -8, 0.1)), 4.5, 0.25),
        'worry_2': tremble(mix((b(pup2(), .6, .44), 0, 0), (b(sealion2(), .5, .4), -9, 0.3)), 5, 0.25),
        'anger_1': mix((b(mad(), .5, .62), 0, 0), (b(gator(2.4), .7), -6, 0.1), (b(sealion2(), .6, .5), -3, 0.9), (b(lynx(), .5), -5, 0.4), (b(camel(), .5, .6), -4, 0)),
        'anger_2': mix((b(lynx(), .48, .56), -1, 0), (b(mad2(), .52, .46), 0, 0.1), (b(gator(2.2), .62, .55), -6, 0.1), (b(sealion(), .55), -4, 0.5)),
        'roar_1': mix((b(pup4(), .42, .6, .5, .38), 0, 0.12), (b(sealion2(), .5, .42), -1, 0), (b(sealion(), .5, .38), -2, 0.8), (b(gator(3.0), .72, .6), -6, 0.05),
                      (b(mad(), .5, .6, .42), -4, 0.1), (b(scream(), .3, .42, .3), -7, 0.3)),
        'roar_2': mix((b(camel(), .55, .75, .5), 0, 0.05), (b(pup(), .45, .65, .4), -1, 0.15), (b(sealion2(), .45, .4), -1, 0), (b(sealion2(), .5, .38), -2, 1.3), (b(gator(3.2), .66, .56), -6, 0.05),
                      (b(eagles(), .3, .42, .32), -10, 0.5)),
    }
    out |= {f'vael_grown_{k}': body(x, .11) for k, x in calls.items()}
    # Purrs go round. The recording fades, so its breaths are evened out first
    purr = band(decode(freesound(807969), 1)[0], 45, 2500)[int(.35 * SR):int(3.1 * SR)]
    swell = np.sqrt(np.convolve(purr ** 2, np.hanning(int(.3 * SR)) / (.15 * SR), 'same'))
    purr = purr / np.maximum(swell, swell.max() * .12)
    for stage, speed, breaths, deep in [('hatchling', 1.5, 3, .5), ('scout', 1.0, 3, .8), ('grown', .62, 3, 1.4)]:
        x = np.tile(seamless(b(purr, speed), .3), 2)
        # In and out, in whole breaths, and overtones so that a deep purr is heard on small speakers
        x *= .7 + .3 * np.sin(np.arange(len(x)) / len(x) * 2 * np.pi * breaths)
        x /= level(x)
        rough = signal.sosfiltfilt(signal.butter(2, [180, 1400], 'band', fs=SR, output='sos'), np.tile(np.tanh(2 * x), 3))[len(x):2 * len(x)]
        out[f'vael_{stage}_purr'] = x + rough * deep
    return out

# ---------------------------------------------------------------- everything else

def effects() -> dict:
    out = vael()
    b = bend
    # Wings: a big sheet's push, with umbrella and bird wings for the skin, kept off the lowest octaves that small speakers lose
    for i, (at, bird) in enumerate([(0.23, 0.1), (1.62, 1.0), (3.24, 2.0), (5.70, 3.0)], 1):
        body = cut(572216, at, 0.55, 70, 2500, 0.03, 0.2)
        skin = cut(395242, bird, 0.5, 300, 6000, 0.08, 0.25)
        air = shape(noise(0.75, 180, 1400), 0, 1, .55, .2, 0)
        out[f'wing_beat_{i}'] = mix((b(body, .82, .7), 0, 0), (shape(b(skin, .7), .1, 1, .3), -13, 0), (air, -11, 0))
    for i, at in enumerate([3.2, 4.0], 1):
        out[f'wing_fold_{i}'] = mix((shape(b(cut(395242, at, 0.75, 200, None, .02, .3), .9, .6), .3, 1, .5, .1), 0, 0), (shape(noise(.6, 250, 2600), 0, 1, .2, 0), -8, 0),
                                    (b(cut(428336, 0.06, 0.4, 110), .8), -9, 0.28))
        out[f'wing_flare_{i}'] = mix((b(cut(428336, 0.06, 0.45, 90), .75 - .08 * i), 0, 0), (b(cut(572216, at, .55, 70, 3000, .02, .25), .75), -4, 0.03),
                                     (shape(noise(1.1, 200, 1800), 0, 1, .5, .25, 0), -8, 0.02))
    # Water and air, going round
    out['waterfall'] = seamless(band(decode(freesound(829633), 1)[0][SR:14 * SR], 60), 1.5) + 0.6 * seamless(band(decode(freesound(690224), 1)[0][SR:14 * SR], 40, 5000), 1.5)
    out['sea'] = seamless(band(decode(freesound(829629), 2)[:, 2 * SR:32 * SR], 45), 3)
    tent, flag = cut(569538, 4.0, 14, 120), cut(448975, 7.7, 5.2, 90)
    out['glider_canvas'] = seamless(mix((tent / level(tent), -3, 0), *[(flag, -7, at) for at in (0.2, 4.9, 8.6)])[:13 * SR], 1.0)
    out['glider_open_1'] = mix((b(cut(428336, .06, .5, 90), 1.0), 0, 0.12), (shape(b(cut(395242, 1.5, .8, 250), .9), .3, 1, .4), -8, 0), (b(cut(569538, 7.97, .65, 150), 1), -10, 0.25))
    out['glider_close_1'] = mix((shape(b(cut(395242, 2.6, .8, 250), 1.1, .8), 1, .8, .2), 0, 0), (b(cut(428336, .06, .35, 150), 1.3), -8, 0.35))
    # Hook on a rope
    out['hook_throw_1'] = mix((cut(719638, 0.9, 0.9, 150), 0, 0), (cut(802697, 0.33, 0.33, 200), -5, 0.45))
    out['hook_throw_2'] = mix((b(cut(719638, 0.9, 0.9, 150), 1.12), 0, 0), (cut(802697, 2.49, 0.36, 200), -5, 0.4))
    clank, clank2, ring = cut(366249, 6.15, 0.35, 200), cut(366249, 4.44, 0.7, 250), cut(264206, 2.94, 0.48, 400)
    rope = cut(137711, 2.6, 0.8, 70)
    out['hook_catch_1'] = mix((b(clank, .8), 0, 0), (b(ring, .7), -6, 0.01), (rope, -5, 0.12))
    out['hook_catch_2'] = mix((b(clank2, .75), 0, 0), (b(ring, .8), -8, 0.02), (b(rope, 1.1), -5, 0.15))
    # Torch
    crackle = decode(freesound(650574), 1)[0]
    near = decode(freesound(813328), 1)[0]
    out['torch_burn'] = seamless(mix((band(crackle[:5 * SR], 90) / level(crackle), -3, 0), (band(crackle[:5 * SR], 90) / level(crackle), -3, 4.4), (band(near[3 * SR:12 * SR], 60) / level(near), -5, 0),
                                     (tremble(noise(9.3, 80, 420), 3.1, .5), -13, 0))[:9 * SR], 1.0)
    for i, at in enumerate([0.25, 0.7, 1.1], 1):
        flame = shape(b(cut(244926, at, 0.9, 90, 5000), 1.25, 1.0), 0, 1, .7, .15, 0)
        out[f'torch_whoosh_{i}'] = mix((flame, 0, 0), (shape(noise(.65, 300, 2600), 0, 1, .3, 0), -9, 0), (b(cut(813328, 5 + i, .7, 800), 1), -12, 0.05))
    # Crag lynx: a real lynx, with house cats slowed to its size
    out['lynx_growl_1'] = mix((b(mad(), .72, .82), 0, 0), (b(growl(0.1, 2.0), .62, .7), -8, 0), (b(lynx(), .85), -4, 0.9))
    out['lynx_growl_2'] = mix((b(mad2(), .66, .74), 0, 0), (b(growl(1.5, 2.0), .58, .66), -7, 0.1))
    out['lynx_growl_3'] = mix((b(lynx(), .8, .9), 0, 0), (b(cut(656619, 6.0 + 1.2, 1.7, 150, a=.03, b=.4), .7), -4, 0))
    out['lynx_snarl_1'] = mix((b(cut(656619, 9.5, 1.75, 200, a=.02, b=.3), .72, .8), 0, 0), (b(lynx(), 1.0), -4, 0.05))
    out['lynx_snarl_2'] = mix((b(cut(656619, 10.0, 1.2, 200, a=.02, b=.3), .62, .7), 0, 0), (b(cut(146972, 2.48, 1.0, 200), .8), -4, 0), (b(lynx(), .9, 1.05), -2, 0.1))
    out['lynx_yelp_1'] = mix((b(cut(146972, 1.39, .9, 250), 1.0, 1.35, .9), 0, 0), (b(cut(350593, 0.0, .5, 300), .7, .55), -3, 0.02))
    out['lynx_yelp_2'] = mix((b(cut(350593, 0.0, .6, 300), .8, .55), 0, 0), (b(mew3(), .8, .6), -3, 0.03))
    # Egg: a thick glassy shell, so real eggshell slowed down, with a stony knock underneath
    knock = lambda f: np.exp(-seconds(.25) * 26) * np.sin(2 * np.pi * f * seconds(.25)) + .5 * np.exp(-seconds(.25) * 40) * np.sin(2 * np.pi * f * 2.76 * seconds(.25))
    for i, (at, n, f) in enumerate([(2.66, .4, 340), (0.94, .7, 290), (3.65, .8, 390)], 1):
        out[f'egg_crack_{i}'] = mix((b(cut(757512, at, n, 200), .6), 0, 0), (cut(843346, .12, .4, 500), -8, 0), (knock(f), -8, 0))
    out['egg_hatch_1'] = mix((b(cut(757512, 2.66, .4, 200), .5), 0, 0), (b(cut(203228, .7, 2.2, 200), .65), -3, 0.2), (b(cut(757512, .94, 1.4, 200), .55), -3, 0.5),
                             (knock(250), -4, 0), (knock(330), -7, 0.42), (knock(290), -8, 0.95), (sparks(2, 60), -9, 0.1))
    # Feet
    for i, at in enumerate([0.45, 1.54, 2.65, 5.92, 7.53], 1):
        out[f'step_rock_{i}'] = cut(770085, at, 0.26, 70, None, .004, .08)
    for i, at in enumerate([6.82, 7.83, 8.86, 13.48, 14.65], 1):
        out[f'step_wood_{i}'] = cut(543685, at, 0.36, 60, None, .004, .1)
    for i, at in enumerate([1.02, 2.13, 4.44, 6.62, 7.10], 1):
        out[f'step_grass_{i}'] = cut(764531, at, 0.2, 120, 9000, .01, .08)
    out.update(storm())
    out.update(scenes())
    out.update(village())
    return out


def storm() -> dict:
    """Act IV: thunder near and far, lightning that runs over wings, Tempest-Fire, a dragon's flames, and the voice of Ignis-Maw."""
    b, out = bend, {}
    # Close strokes tear the air first and roll afterwards
    for i, (number, at, n) in enumerate([(840628, .42, 4.6), (434359, 2.85, 5.4), (243614, 7.15, 5.2)], 1):
        out[f'thunder_{i}'] = shape(cut(number, at, n, 45, None, .004, 1.8), 1, .95, .7, .45, .2)
    for i, (number, at, n) in enumerate([(717844, 3.3, 9.5), (717888, 9.0, 8.5)], 1):
        out[f'thunder_far_{i}'] = cut(number, at, n, 130, 1500, .25, 3.5)
    snap = lambda at, n: cut(362975, at, n, 500, None, .003, .12)
    crack = cut(840628, .48, .9, 90, None, .002, .6)
    for i in (1, 2):
        out[f'storm_bolt_{i}'] = mix((b(crack, 1.15 if i == 1 else .95), 0, 0), (snap(3.0 + 4 * i, .8), -7, .02), (sparks(1.3, 90), -9, .05), (b(cut(434359, 3.3, 2.0, 60, 1500, .01, 1.4), .8), -6, .05))
    # Tempest-Fire: coils and arcs above, a torn roar of air beneath
    long = 6.0
    coil, weld, bed = cut(362975, 8, long, 350), cut(264827, 0.05, 1.45, 300), cut(871766, .3, long, 700)
    hum = noise(long, 85, 420)
    out['tempest_beam'] = seamless(mix((tremble(coil, 23, .4), -3, 0), (bed, -9, 0), *[(weld, -10, .1 + 1.45 * k) for k in range(4)], (hum, -1, 0), (tremble(noise(long, 200, 1500), 11, .5), -5, 0))[:int(long * SR)], .8)
    out['storm_drink'] = seamless(mix((tremble(bed, 7, .6), -4, 0), (tremble(noise(long, 160, 900), 1.3, .5), -3, 0), (sparks(long, 260), -8, 0))[:int(long * SR)], .8)
    out['tempest_start_1'] = mix((b(crack, 1.3), -2, .1), (shape(noise(.5, 300, 5000), 0, .4, 1, .3, 0), -5, 0), (snap(20, .5), -5, .08), (sparks(.8, 60), -8, .1))
    fire = decode(freesound(813328), 1)[0]
    gust = noise(long, 70, 900)
    out['fire_breath'] = seamless(mix((tremble(gust, 6.3, .45), 0, 0), (tremble(noise(long, 500, 3200), 9.7, .5), -9, 0), (band(fire[3 * SR:9 * SR], 90) / level(fire), -5, 0))[:int(long * SR)], .8)
    # Older and far bigger than any other: a chest like a cave, stone and thunder in the breath
    rumble = cut(717844, 5.0, 4.0, 45, 500, .5, 2.0)
    out['ignis_roar_1'] = body(mix((b(sealion2(), .3, .24), 0, 0), (b(pup4(), .24, .36, .28, .2), -1, .15), (b(mad(), .3, .38, .24), -2, .1), (b(gator(3.0), .5, .4), -3, 0), (b(camel(), .36, .3), -3, .4), (rumble, -5, .2)), .19)
    out['ignis_roar_2'] = body(mix((b(camel(), .34, .46, .28), 0, 0), (b(sealion(), .3, .22), -1, .2), (b(lynx(), .28, .34, .24), -2, .3), (b(gator(3.2), .46, .36), -3, 0), (b(sealion2(), .28, .22), -2, 1.7), (rumble, -5, .3)), .19)
    out['ignis_pain_1'] = body(tremble(mix((b(pup(), .32, .3, .22), 0, 0), (b(sealion2(), .28, .2), -4, .2), (b(gator(2.4), .42, .34), -5, 0)), 4, .3), .19)
    out['ignis_calm_1'] = body(mix((b(coo(), .22, .26), -2, .3), (b(pup2(), .24, .27, .2), 0, 0), (b(gator(2.4), .4, .34), -7, 0)), .19)
    return out


def scenes() -> dict:
    """What the story's scenes need beyond flight and storm: feet, claws, water, stone, fire, crowds, horns, and Vael's smaller moods."""
    b, out = bend, {}
    water, crash, gear, ice = '40-cc0-water-splash-slime-sfx', '75-cc0-breaking-falling-hit-sfx', 'fantasy-weapons-and-apparel-sfx-library', 'ice-breakingshattering'
    drop = lambda name, *a, **k: cut(member(water, '.zip', '40 CC0 water / splash / slime SFX', 'rubberduck', name + '.ogg'), *a, **k)
    hit = lambda name, *a, **k: cut(member(crash, '.zip', '75 CC0 breaking / falling / hit sfx', 'rubberduck', f'bfh1_{name}.ogg'), *a, **k)
    strap = lambda name, *a, **k: cut(member(gear, '.zip', 'Fantasy Weapons and Apparel SFX Library', 'Vehicle', name + '.wav'), *a, **k)
    shard = lambda name, *a, **k: cut(member(ice, '.zip', 'Ice breaking/shattering', 'IgnasD', name + '.ogg'), *a, **k)
    sole = lambda name, *a, **k: cut(member('footsteps-leather-cloth-armor', '.zip', 'Footsteps Leather, Cloth, Armor', 'HaelDB', name + '.ogg'), *a, **k)
    thump = lambda f, n=.35: shape(np.sin(2 * np.pi * np.cumsum(f * (1 + 1.4 * np.exp(-seconds(n) * 38))) / SR), 1, .5, .15, 0)

    # Feet. Moss is grass without its crackle on something soft
    for i, (at, cloth) in enumerate([(1.02, 1), (2.13, 2), (4.44, 3), (6.62, 1), (7.10, 2)], 1):
        out[f'step_moss_{i}'] = mix((b(cut(764531, at, 0.2, 110, 2600, .012, .08), .72), 0, 0), (cut_all(sole, f'step_cloth{cloth}', 70, 1800), -5, .01), (drop('slime_12', 0, .2, 200, 2500), -17, .02))
    # A hatchling's claws tick; a grown one's paws land with all their weight
    for i, at in enumerate([.62, 1.9, 3.3, 5.1], 1):
        out[f'claws_small_{i}'] = mix((b(cut(386063, at, .13, 500, 9000, .003, .06), .9), 0, 0), (cut_all(sole, f'step_cloth{1 + i % 3}', 120, 2200), -9, .005))
    for i, (at, claw) in enumerate([(0.45, .5), (1.54, 1.59), (2.65, 2.39), (7.53, 3.37)], 1):
        out[f'paw_{i}'] = mix((b(cut(770085, at, .26, 60, 3000, .006, .1), .55), 0, 0), (thump(68, .3), -3, 0), (b(cut(844109, claw, .2, 600, None, .01, .08), .7), -13, .05))
    for i, (one, two) in enumerate([('quiver-leather-squeeze-04', 'quiver-leather-squeeze-09'), ('quiver-leather-squeeze-06', 'quiver-leather-squeeze-01'), ('sheath-squeeze-04', 'quiver-leather-squeeze-02')], 1):
        out[f'leather_{i}'] = mix((b(cut_all(strap, one, 120, 7000), .8), 0, 0), (b(cut_all(strap, two, 120, 7000), .7), -7, .3))
    out['buckle_1'] = mix((cut_all(strap, 'belt-buckle-03', 200), 0, 0), (b(cut_all(strap, 'quiver-leather-squeeze-04', 120, 7000), .75), -3, .2), (b(cut_all(strap, 'belt-buckle-02', 200), .8), -5, .75))
    out['buckle_2'] = mix((b(cut_all(strap, 'quiver-leather-squeeze-06', 120, 7000), .7), 0, 0), (b(cut_all(strap, 'belt-buckle-05', 200), .8), -2, .9))

    # Water
    for i, name in enumerate(['splash_04', 'splash_11', 'splash_12'], 1):
        out[f'fish_{i}'] = b(cut_all(drop, name, 200, 7000), 1.05)
    out['splash_1'] = mix((b(cut_all(drop, 'splash_07', 70), .5), 0, 0), (b(cut_all(drop, 'splash_01', 70), .62), -3, .05), (thump(60, .5), -4, 0))
    out['splash_2'] = mix((b(cut_all(drop, 'splash_11', 70), .5), 0, 0), (b(cut_all(drop, 'splash_08', 70), .55), -3, .1), (thump(66, .5), -4, 0))
    for i, (wet, dry) in enumerate([('slime_09', .94), ('slime_15', 2.68)], 1):
        out[f'munch_{i}'] = mix((cut_all(drop, wet, 150, 5000), 0, 0), (b(cut(757512, dry, .3, 200, 4500), .8), -6, .16), (b(cut_all(drop, 'slime_16', 150, 4000), 1.2), -3, .42), (b(cut(757512, 3.7, .3, 200, 4500), .9), -9, .62))
    drips = 'dripping-water-loop', '.flac', 'Dripping water loop', 'Independent.nu'
    wet = decode(opengameart(*drips), 2)
    brook = decode(freesound(829633), 2)[:, SR:SR + int(18.5 * SR)]
    room = np.stack([np.interp(np.arange(int(18.5 * SR)) * .8 % wet.shape[1], np.arange(wet.shape[1]), w) for w in wet])
    # Drops near the walls, and the great fall outside as a dull rush through the cleft
    out['glade'] = seamless(np.stack([band(r, 250) / level(r) + band(f, 90, 900) / level(f, .4) * db(-13) for r, f in zip(room, brook)]), 1.5)
    rains = [decode(member('rain-loopable', 'OGG.zip', 'Rain (loopable)', 'Ylmir', f'{i}.ogg'), 1)[0] for i in (1, 3)]
    out['rain'] = seamless(np.stack([band(r[2 * SR:20 * SR], 150, 9000) / level(r[2 * SR:20 * SR], .4) for r in rains]), 2)
    spray = band(brook[0][:9 * SR], 700, 9000)
    out['skim'] = seamless(mix((spray / level(spray, .4), 0, 0), (tremble(noise(9, 200, 1400), 2.3, .5), -5, 0)), 1)

    # Stone, bodies and wood
    out['gate_stone_1'] = shape(mix((b(cut(844329, 5.2, 4.2, 50, 3500, .3, 1.2), .8), 0, 0), (b(cut(844329, .3, 3.0, 50, 2500, .2, 1), .6), -5, .4), (b(cut_all(hit, 'rock_falling_01', 80), .6), -8, 3.9)), .5, 1, 1, .7)
    bowl = lambda f, n=2.6: shape(b(cut(202004, 12, n * f, 150, None, .004, .4), f), 1, .75, .45, .22, .08, 0)
    out['gate_pass_1'] = mix((bowl(1.12), 0, 0), (bowl(1.68), -5, .02), (bowl(2.24, 1.8), -10, .04), (b(cut_all(hit, 'rock_hit_01', 100), .5), -12, 0), (shape(noise(.8, 300, 3000), 0, 1, .3, 0), -11, 0))
    out['gate_pass_2'] = mix((bowl(1.26), 0, 0), (bowl(1.89), -5, .02), (bowl(2.52, 1.8), -10, .04), (shape(noise(.8, 300, 3000), 0, 1, .3, 0), -11, 0))
    out['gate_miss_1'] = mix((bowl(.84, 1.6), 0, 0), (bowl(.89, 1.6), -2, .03), (b(cut_all(hit, 'rock_falling_02', 80), .5), -5, 0))
    out['medal_1'] = mix(*[(bowl(f, 2.2), g, t) for f, g, t in [(1.0, 0, 0), (1.26, -1, .16), (1.5, -1, .32), (2.0, -2, .52)]])
    for i, (one, two) in enumerate([('hit_06', .5), ('hit_07', 1.59), ('hit_02', 2.39)], 1):
        out[f'strike_{i}'] = mix((b(cut_all(hit, one, 60, 5000), .6), 0, 0), (thump(74, .32), -1, 0), (cut(572216, .23 + i, .4, 70, 2500, .01, .2), -4, .02), (b(cut(844109, two, .24, 500, None, .01, .08), .8), -8, .01))
    for i, (one, two) in enumerate([('rock_falling_01', 'hit_02'), ('rock_breaking_02', 'hit_07')], 1):
        out[f'knock_{i}'] = mix((b(cut_all(hit, one, 60, 6000), .65), -2, .05), (b(cut_all(hit, two, 55), .55), 0, 0), (thump(58, .4), -1, 0))
    fire = decode(freesound(386560), 1)[0]
    near = band(decode(freesound(650574), 1)[0], 200)
    cracks = [cut_all(hit, f'wood_breaking_0{i}', 150) for i in (1, 2, 3, 4)]
    big = band(fire[2 * SR:15 * SR], 70, 7000)
    out['timber_burn'] = seamless(mix((big / level(big, .4), 0, 0), (tremble(noise(13, 80, 500), 2.3, .5), -5, 0), *[(near[:int(4.9 * SR)] / level(near), -8, t) for t in (0, 4.3, 8)],
                                      *[(b(cracks[i % 4], .55 + .1 * (i % 3)), -4 - i % 4, t) for i, t in enumerate([1.1, 3.2, 4.0, 6.7, 8.8, 10.9])])[:13 * SR], 1.2)
    out['timber_fall_1'] = mix((b(cracks[2], .5), 0, 0), (b(cracks[3], .55), -1, .3), (b(cut_all(hit, 'wood_falling_01', 60), .5), 0, .55), (thump(62, .5), -2, .8), (shape(noise(1.6, 200, 3000), 0, 1, .4, 0), -9, .7))
    flash = b(cut(244926, .25, .9, 90, 5000), 1.15)
    out['ember_1'] = mix((shape(flash, 0, 1, .7, .15, 0), 0, 0), (b(gator(.8), 1.4), -7, 0), (thump(110, .2), -5, .02), (b(cut(813328, 5, .7, 900), 1), -10, .1))
    out['ember_2'] = mix((shape(b(flash, .9), 0, 1, .7, .15, 0), 0, 0), (b(gator(.8), 1.25), -7, 0), (thump(98, .2), -5, .02), (b(cut(813328, 6.2, .7, 900), 1), -10, .1))
    for i, f in enumerate((52, 60), 1):
        out[f'fire_burst_{i}'] = mix((shape(b(flash, .55), .6, 1, .6, .2, 0), 0, 0), (thump(f, .7), 0, 0), (shape(noise(1.5, 90, 1500), 1, .5, .2, .05, 0), -4, 0), (b(cracks[i], .5), -9, .05))

    # Static: a spark is a handful of ticks and a short buzz
    for i, (n, count, f) in enumerate([(.28, 22, 95), (.4, 34, 120), (.2, 14, 140), (.5, 46, 105)], 1):
        t = seconds(n)
        buzz = band((signal.sawtooth(2 * np.pi * f * t) > .82) * rng.standard_normal(len(t)), 1200, 9000)
        out[f'static_{i}'] = mix((sparks(n, count), 0, 0), (shape(buzz / level(buzz), 1, .4, .7, .1, 0), -13, 0))
    out['ice_groan_1'] = mix((b(cut(844329, 6, 2.2, 60, 4000, .1, .7), 1.4), -4, 0), (b(cut_all(shard, 'LedasLuzta33', 150), .32), 0, 0), (b(cut_all(shard, 'LedasLuzta4', 150), .3), -2, .9), (b(cut_all(shard, 'LedasLuzta5', 150), .36), -3, 1.9), (thump(48, .8), -4, .05))
    out['ice_shatter_1'] = mix((b(cut_all(shard, 'LedasLuzta5', 120), .5), 0, 0), (b(cut_all(shard, 'LedasLuzta33', 120), .55), 0, .3), (cut_all(shard, 'LedasLuzta4', 300), -7, .5), (b(cut_all(hit, 'glass_breaking_06', 200), .6), -5, .25), (thump(50, .9), 0, .1), (b(cut_all(shard, 'LedasLuzta', 300), .9), -11, 1.3), (cut_all(shard, 'LedasLuzta2', 300), -13, 1.8))

    # Horns: a real one, slowed to the size of the great brass horn, with the bright edge of brass on top
    lip = lambda n: cut(704440, 1.6, n, 120, None, .12, .35)
    def call(notes):
        out = []
        for f, n, at in notes:
            x = b(lip(n * f), f * .9, f, f, f * .985)
            bright = band(np.tanh(3.2 * x / np.abs(x).max()), 250, 3800)
            out += [(x, 0, at), (bright / level(bright), 0, at + .03), (shape(noise(n, 300, 2400), 1, .3, .3, 0), -27, at)]
        return mix(*out)
    # Far above, another horn answers it
    answer = band(echo(call([(.54, 1.4, 0), (.72, 2.6, 1.2)]), (.5, -6), (1.1, -10), (1.9, -14)), 150, 1500)
    out['horn_1'] = mix((echo(call([(.36, 1.25, 0), (.54, 2.5, 1.05)]), (.42, -11), (.95, -15), (1.7, -20)), 0, 0), (answer / level(answer), -11, 5.4))
    out['watch_horn_1'] = echo(call([(.8, .42, 0), (.8, .42, .5), (.8, 1.3, 1.0)]), (.3, -11), (.7, -15))

    # People, never close enough for words
    crowd = decode(opengameart('crowd-shoutingspeaking-ambience', '.ogg', 'Crowd Shouting/Speaking Ambience', 'StarNinjas'), 1)[0]
    far = lambda at, speed: b(cut_long(crowd, at, 13, 170, 1100), speed)[:12 * SR]
    out['murmur'] = seamless(np.stack([mix((far(1, .8), 0, 0), (far(9, .7), -2, 0)), mix((far(4, .75), 0, 0), (far(12, .82), -2, 0))]), 1.5)
    cheer = decode(freesound(675102), 1)[0]
    out['cheer_1'] = echo(shape(cut_long(cheer, 31.4, 5.2, 200, 3200), .2, 1, .9, .5, .1, 0), (.25, -8), (.6, -13))
    out['cheer_2'] = echo(shape(cut_long(cheer, 23.9, 4.4, 200, 3200), .2, 1, .8, .4, 0), (.25, -8), (.6, -13))
    # The beam of a lantern: its iron swivel, and a flame that hums behind glass
    glow = np.sin(2 * np.pi * 196 * seconds(8)) * .5 + np.sin(2 * np.pi * 294.5 * seconds(8)) * .3 + np.sin(2 * np.pi * 393 * seconds(8)) * .2
    out['beam'] = seamless(mix((tremble(glow / level(glow), 5.1, .4), -3, 0), (tremble(noise(8, 250, 1600), 9, .6), -7, 0), (b(cut(844329, 6, 3, 300, 2500, .8, .8), 1.7), -12, 2)), 1)
    # Glimmer-Rays sing to each other
    for i, points in enumerate([(1.4, 1.9, 1.6), (1.9, 1.5, 2.1), (1.2, 1.6, 1.3)], 1):
        out[f'ray_{i}'] = body(tremble(mix((b(shape(cut(202004, 8 + i * 4, 3.2, 200, None, .4, .8), 0, 1, .8, 0), *points), 0, 0), (b(shape(cut(850104, .17, .68, 200, 3000, .2, .3), 0, 1, 0), .5, .8, .45), -9, .2)), 5.5, .35), .1)
    out['gull_1'] = band(echo(b(eagles(), .82, .95, .7), (.3, -12)), 400, 5000)
    out['gull_2'] = band(echo(mix((b(eagle2(), .9, .7), 0, 0), (b(eagle(), .95, .7), -2, .5), (b(eagle2(), .85, .62), -4, .95)), (.35, -12)), 400, 5000)

    # Lynx
    hiss = lambda at, n: cut(656619, at, n, 900, None, .02, .25)
    out['lynx_hiss_1'] = mix((shape(b(noise(.9, 1500, 7000), .9), .3, 1, .8, .2, 0), -5, 0), (b(hiss(10.2, .9), .85), 0, 0), (b(lynx(), 1.1), -4, 0))
    out['lynx_hiss_2'] = mix((shape(noise(.7, 1300, 6500), .2, 1, .6, 0), -5, .03), (b(hiss(10.7, .8), .8), 0, 0), (b(lynx(), .95), -5, 0))
    for i, (at, claw) in enumerate([(.45, 1.59), (1.54, 3.37)], 1):
        out[f'lynx_land_{i}'] = mix((b(cut(770085, at, .26, 60, 2500, .006, .1), .7), 0, 0), (thump(92, .22), -4, 0), (b(cut(844109, claw, .24, 700, None, .01, .08), 1.0), -6, .03))
        out[f'lynx_climb_{i}'] = mix(*[(b(cut(844109, [.5, 1.59, 2.39, 3.37][(k + i) % 4], .23, 500, None, .01, .08), 1.1 + .1 * (k % 2)), -k, .19 * k) for k in range(5)], (b(cut_all(hit, 'rock_falling_05', 200), .9), -9, .5))

    # Vael's smaller moods, at every age
    breath = lambda n, low, high: shape(noise(n, low, high), 0, .6, 1, .7, .3, 0)
    small = {
        'hiss_1': mix((b(hiss(10.2, .9), 1.7), 0, 0), (breath(.6, 2000, 9000), -4, 0), (b(lynx(), 1.6), -6, 0)),
        'hiss_2': mix((b(hiss(10.7, .7), 1.8), 0, 0), (breath(.4, 2200, 9000), -4, 0)),
        'beg_1': mix((b(mew3(), .95, 1.2), 0, 0), (b(trill(), 1.5, 1.8), -4, .5), (b(mew3(), 1.05, 1.35), 0, .85), (b(mew(), .8, 1.05), -7, 1.3)),
        'beg_2': mix((b(mew2(), .95, 1.2, 1.05), 0, 0), (b(trill3(), 1.5, 1.9), -3, .75)),
        'sulk_1': mix((b(trill2(), 1.25, .85), 0, 0), (breath(.45, 700, 5000), -11, .55)),
        'sulk_2': mix((b(coo()[:int(.5 * SR)], 1.3, .85), 0, 0), (b(mew3(), .75, .5), -7, .25)),
        'sigh_1': mix((breath(1.0, 500, 4500), -7, 0), (b(trill2(), 1.0, .7), -9, .15), (b(mew3(), .6, .42), -12, .2)),
    }
    middle = {
        'hiss_1': mix((b(gator(1.4), 1.3), 0, 0), (b(hiss(10.2, .9), 1.0), -3, 0), (b(lynx(), 1.0), -4, .05)),
        'beg_1': mix((b(mew3(), .62, .8), -2, 0), (b(pup3(), .95, 1.2), 0, .02), (b(trill(), .9, 1.2), -3, .6), (b(pup3(), 1.0, 1.3), 0, 1.0)),
        'sulk_1': mix((b(trill2(), .8, .55), 0, 0), (b(pup2(), .75, .5), -6, .1), (breath(.7, 400, 3500), -10, .8)),
        'sigh_1': mix((breath(1.5, 300, 3000), -7, 0), (b(trill2(), .62, .45), -8, .2), (b(pup3(), .5, .4), -9, .4)),
    }
    large = {
        'hiss_1': mix((b(gator(2.0), .8), 0, 0), (b(lynx(), .55), -2, .05), (b(hiss(10.2, .9), .6), -6, 0)),
        'beg_1': mix((b(pup2(), .55, .75), 0, 0), (b(trill(), .5, .7), -2, .9), (b(pup3(), .5, .72), 0, 1.7)),
        'sulk_1': mix((b(trill2(), .5, .34), 0, 0), (b(camel(), .7, .5), -4, 0), (breath(1.1, 200, 2200), -9, 1.3)),
        'sigh_1': mix((breath(2.2, 150, 1900), -6, 0), (b(trill2(), .4, .3), -8, .3), (b(camel(), .5, .42), -10, .3)),
    }
    for stage, moods, size in (('hatchling', small, .035), ('scout', middle, .06), ('grown', large, .11)):
        out |= {f'vael_{stage}_{name}': body(x, size) for name, x in moods.items()}

    # Two that came without a recipe: Kael's whistle through the fingers, and the first breath of Tempest-Fire
    t = seconds(.95)
    glide = np.interp(t, [0, .1, .28, .36, .5, .95], [1650, 2350, 2350, 1750, 2700, 2500])
    pipe = np.sin(2 * np.pi * np.cumsum(glide * (1 + .006 * np.sin(2 * np.pi * 31 * t))) / SR) * np.interp(t, [0, .04, .3, .36, .42, .85, .95], [0, 1, .9, .35, 1, .8, 0])
    out['whistle_1'] = echo(mix((pipe / level(pipe), 0, 0), (noise(.95, 1500, 6000) * np.interp(t, [0, .05, .9, .95], [0, 1, .6, 0]), -20, 0)), (.33, -15), (.8, -20))
    roar = mix((shape(noise(2.6, 80, 1600), .2, 1, .9, .7, .3, 0), 0, 0), (b(mad(), .5, .62, .45), -4, .05), (b(gator(2.4), .8), -4, .05), (sparks(2.5, 240), -5, .05), (thump(55, .6), -3, .05))
    out['tempest_1'] = body(roar, .11)
    return out


def village() -> dict:
    """Two beds for Skarhold, made of single events on a slow wind so that no recorded voice or engine gets in."""
    length = 44
    def bed(wind_gain, events):
        out = np.stack([noise(length, 90, 700) * (0.6 + 0.4 * np.sin(2 * np.pi * seconds(length) * f / length + p)) for f, p in ((3, 0), (2, 1.3))]) * db(wind_gain)
        for x, gain, at, pan in events:
            i = int(at * SR)
            n = min(len(x), out.shape[1] - i)
            for ch, share in enumerate((np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4))):
                out[ch, i:i + n] += x[:n] * db(gain) * share
        return seamless(out, 2)
    far = lambda x, high=3000: echo(band(x, 150, high), (.21, -9), (.47, -14), (.8, -19))
    anvil = [far(cut(615240, *a, 300)) for a in ((1.31, 0.6), (1.77, 0.6))]
    raven = [far(cut(519591, a, 1.0, 350)) for a in RAVEN]
    bells = far(cut(350743, 22.2, 9, 350, None, 2, 3), 5000)
    creak = [far(bend(cut(590171, a, 1.0, 150), .8), 2500) for a in (0.05, 0.85)]
    fire = cut(650574, 0, 5, 200, 5000, 1, 1)
    day = [(anvil[i % 2], -9 - (i % 3), 3 + 1.15 * i, .35) for i in range(6)] + [(anvil[i % 2], -10, 25 + 1.2 * i, .35) for i in range(5)]
    day += [(raven[0], -10, 1.5, -.7), (raven[1], -13, 16, .8), (raven[0], -14, 17.4, .7), (raven[1], -11, 35, -.4), (bells, -10, 11, -.5), (bells, -13, 30, .1)]
    day += [(creak[0], -10, 9.5, -.2), (creak[1], -12, 22, .5), (creak[0], -11, 38, .1)]
    night = [(fire, -10, 4.0 * i, -.3) for i in range(10)] + [(creak[0], -8, 5, .5), (creak[1], -10, 13.5, -.6), (creak[0], -9, 27, -.1), (creak[1], -9, 36, .6), (bells, -19, 17, .6), (raven[1], -18, 31, -.8)]
    return {'village_day': bed(-9, day), 'village_night': bed(-8, night)}


RAVEN = (3.87, 4.5)
LOOPS = {'glade', 'rain', 'skim', 'timber_burn', 'murmur', 'beam', 'tempest_beam', 'storm_drink', 'fire_breath', 'waterfall', 'sea', 'glider_canvas', 'torch_burn', 'village_day', 'village_night', 'vael_hatchling_purr', 'vael_scout_purr', 'vael_grown_purr'}


def build_sounds(only) -> None:
    folder = ROOT / 'assets/raw/sounds'
    used.clear()
    # `sounds act-four` or `sounds scenes` makes only those, without the recordings that everything else needs
    alone = only in (['act-four'], ['scenes'])
    made = {'act-four': storm, 'scenes': scenes}[only[0]]() if alone else effects()
    if alone:
        only = []
    def finish(name, x):
        if name in LOOPS:
            x = x * db(-23 - loudness(np.tile(x, 3)))
        else:
            x = fade(ended(band(x, 40)), .003, .06)
            x = x / level(x) * db(-15)
        # Compression adds a little to short peaks, most of all to the crackle of a fire and to sparks
        write(folder / f'{name}.ogg', safe(x, -7 if name == 'torch_burn' else -6 if name.startswith(('static', 'lynx_climb')) else -3), 3 if x.ndim == 1 else 2)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda n: finish(n, made[n]), [n for n in made if not only or any(n.startswith(o) for o in only)]))
    changes = 'cut, filtered, pitched and layered by pipeline/audio/build_audio.py'
    files, sources = {f'{n}.ogg' for n in made}, {s['page']: s for s in used.values()}
    if alone:
        before = json.loads((folder / 'SOURCES.json').read_text())
        files, sources = files | set(before['files']), {s['page']: s for s in before['sources']} | sources
    files = {f for f in files if (folder / f).exists()}
    (folder / 'SOURCES.json').write_text(json.dumps({'files': sorted(files), 'changes': changes, 'sources': sorted(sources.values(), key=lambda s: s['page'])}, indent=2, ensure_ascii=False) + '\n')
    print(len(made), 'sounds,', sum(p.stat().st_size for p in folder.glob('*.ogg')) // 1024, 'KB')


if __name__ == '__main__':
    words = sys.argv[1:]
    kinds = [w for w in words if w in ('music', 'sounds')] or ['music', 'sounds']
    names = [w for w in words if w not in ('music', 'sounds')]
    if 'music' in kinds:
        build_music(names)
    if 'sounds' in kinds:
        build_sounds(names)
